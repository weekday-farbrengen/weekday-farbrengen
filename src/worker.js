import {HebrewCalendar, Location, Zmanim, flags, getSedra} from '@hebcal/core';
import {sanitizePublicLocation} from './public-location.js';
import {handleMediaAuthRoute} from './media/auth.js';
import {handleAccountAuthRoute,currentAdmin,accountForRequest} from './account-auth.js';
import {handlePasswordAuthRoute} from './account-password-auth.js';
import {handleMediaAccountIssueRoute,handleAdminMediaAccountIssueRoute} from './media/issues.js';
import {handleAdminCostRoute} from './admin-costs.js';
import {handleHostedStorageSubscriptionRoute} from './media/subscription-routes.js';
import {handleHostedStorageStripeWebhookRoute} from './media/subscription-webhook.js';
import {processHostedStorageArchiveJobs} from './media/subscription-archive.js';
import {handleMediaUploadRoute,purgeExpiredUploadReservations,purgeDeletingMediaItems} from './media/uploads.js';
import {handleContentRoute} from './content.js';
import {handleMediaStorageRequestRoute,handleMediaStorageAdminRoute} from './media/storage-requests.js';
import {handleLivestreamRoute} from './livestream/routes.js';
import {handleLivestreamProviderTestRoute} from './livestream/provider-test.js';
import {handleYouTubeRoute,processYouTubePublications} from './youtube.js';
import {handleMuxWebhookRoute} from './livestream/mux-webhook.js';
import {handleStripeWebhookRoute} from './livestream/stripe-webhook.js';
import {processLivestreamEmailOutbox} from './livestream/notifications.js';
import {enforceLivestreamDeadlines,processPendingRecordingImports,cleanupCompletedMuxAssets,processPendingLivestreamSettlements,processUnstartedLivestreamRefunds} from './livestream/scheduler.js';
import {classifyScheduledOutcome,recoverStaleScheduledRuns} from './scheduled-job-history.js';
const SECURITY_HEADERS={'x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','strict-transport-security':'max-age=31536000','permissions-policy':'camera=(self), microphone=(self), geolocation=(self)','content-security-policy-report-only':"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://js.stripe.com https://unpkg.com https://cdn.jsdelivr.net https://challenges.cloudflare.com; style-src 'self' https://unpkg.com https://cdn.jsdelivr.net https://rtk-assets.realtime.cloudflare.com; img-src 'self' data: https://*.tile.openstreetmap.org https://unpkg.com https://cdn.jsdelivr.net https://image.mux.com https://rtk-assets.realtime.cloudflare.com https://challenges.cloudflare.com; font-src 'self' data: https://unpkg.com https://rtk-assets.realtime.cloudflare.com; connect-src 'self' https://api.stripe.com https://timeapi.io https://stream.mux.com https://image.mux.com https://api.realtime.cloudflare.com wss://*.realtime.cloudflare.com https://r2.cloudflarestorage.com https://rtk-assets.realtime.cloudflare.com https://challenges.cloudflare.com; frame-src https://js.stripe.com https://hooks.stripe.com https://www.chabad.org https://challenges.cloudflare.com; media-src 'self' blob: https://stream.mux.com https://rtk-assets.realtime.cloudflare.com; worker-src 'self' blob:; report-uri /api/csp-report"};
const json=(data,status=200,extraHeaders={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store',...SECURITY_HEADERS,...extraHeaders}});
const secureResponse=response=>{const headers=new Headers(response.headers);for(const [key,value] of Object.entries(SECURITY_HEADERS))headers.set(key,value);return new Response(response.body,{status:response.status,statusText:response.statusText,headers})};
async function receiveCspReport(req){
 const type=String(req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 if(!['application/csp-report','application/reports+json','application/json'].includes(type))return json({error:'Unsupported report content type.'},415);
 const declared=Number(req.headers.get('content-length')||0);if(declared>8192)return json({error:'Report too large.'},413);
 const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>8192)return json({error:'Report too large.'},413);
 let payload;try{payload=JSON.parse(raw)}catch{return json({error:'Invalid report JSON.'},400)}
 const cleanUrl=value=>{if(typeof value!=='string'||!value)return '';try{const u=new URL(value);return u.origin+u.pathname}catch{return value.slice(0,120)}};
 const source=Array.isArray(payload)?payload.slice(0,10):[payload?.['csp-report']||payload];
 for(const item of source){
  const report=item?.body||item?.['csp-report']||item||{};
  const summary={
   document:cleanUrl(report['document-uri']||report.documentURL||report.url),
   violated: String(report['violated-directive']||report.effectiveDirective||report['effective-directive']||'').slice(0,160),
   blocked:cleanUrl(report['blocked-uri']||report.blockedURL||report.blockedUri)||String(report['blocked-uri']||report.blockedURL||report.blockedUri||'').slice(0,120),
   source:cleanUrl(report['source-file']||report.sourceFile),
   line:Number(report['line-number']||report.lineNumber)||0,
   disposition:String(report.disposition||'report').slice(0,20)
  };
  console.warn('CSP violation',JSON.stringify(summary));
 }
 return new Response(null,{status:204,headers:{...SECURITY_HEADERS,'cache-control':'no-store'}});
}

const MAX_JSON_BODY_BYTES=64*1024;
const body=async r=>{const contentType=String(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();if(contentType!=='application/json')throw Object.assign(new Error('JSON content type required'),{status:415});const declared=Number(r.headers.get('content-length')||0);if(declared>MAX_JSON_BODY_BYTES)throw Object.assign(new Error('Request body too large'),{status:413});if(!r.body)return {};const reader=r.body.getReader(),chunks=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_JSON_BODY_BYTES){await reader.cancel();throw Object.assign(new Error('Request body too large'),{status:413})}chunks.push(value)}}finally{reader.releaseLock()}const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}const raw=new TextDecoder().decode(bytes);if(!raw.trim())return {};try{return JSON.parse(raw)}catch{throw Object.assign(new Error('Invalid JSON'),{status:400})}};
async function providerJson(url,options={},timeoutMs=9000){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await fetch(url,{...options,signal:controller.signal});
  let payload={};try{payload=await response.json()}catch{}
  return {response,payload};
 }finally{clearTimeout(timer)}
}
function validPoint(lat,lon,anchorLat,anchorLon){
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return false;
 const rad=x=>x*Math.PI/180;
 const dLat=rad(lat-anchorLat),dLon=rad(lon-anchorLon);
 const h=Math.sin(dLat/2)**2+Math.cos(rad(anchorLat))*Math.cos(rad(lat))*Math.sin(dLon/2)**2;
 return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h))<=100000;
}
async function lookupIntersections(data,env){
 const a=String(data.streetA||'').trim(),b=String(data.streetB||'').trim();
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(!a||!b||a.length>120||b.length>120||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Please select two streets and a valid city or neighborhood.');
 const key=String(env.GOOGLE_MAPS_API_KEY||'').trim();
 if(!key)throw new Error('Google Maps location verification is not configured for this environment. Please contact the site administrator.');
 const context=String(data.locationLabel||data.neighborhood||data.city||data.region||data.country||'').trim();
 const queries=[a+' & '+b,a+' and '+b,a+', '+b].map(q=>[q,context].filter(Boolean).join(', '));
 for(const query of [...new Set(queries)]){
  const url=new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address',query);
  url.searchParams.set('key',key);
  url.searchParams.set('bounds',(lat-.25)+','+(lon-.25)+'|'+(lat+.25)+','+(lon+.25));
  const {response,payload}=await providerJson(url.toString(),{headers:{'Accept':'application/json'}});
  if(!response.ok)throw new Error('Google Geocoding HTTP '+response.status);
  if(payload.status==='REQUEST_DENIED')throw new Error('Google Maps Geocoding is unavailable. Check that the Geocoding API is enabled, billing is active, and the key permits this API.');
  if(payload.status==='OVER_QUERY_LIMIT')throw new Error('Google Maps Geocoding quota exceeded. Please try again later.');
  if(payload.status!=='OK'&&payload.status!=='ZERO_RESULTS')throw new Error('Google Maps Geocoding returned status '+String(payload.status||'unknown')+'.');
  const results=Array.isArray(payload.results)?payload.results:[];
  const match=results.find(x=>(x.types||[]).includes('intersection')&&validPoint(Number(x.geometry?.location?.lat),Number(x.geometry?.location?.lng),lat,lon));
  if(match)return [{lat:Number(match.geometry.location.lat),lon:Number(match.geometry.location.lng)}];
 }
 return [];
}
async function googlePlaceSuggestions(data,env){
 const input=String(data.input||'').trim().slice(0,180),kind=String(data.kind||'').trim();
 if(input.length<2)throw new Error('Enter at least two characters.');
 const key=String(env.GOOGLE_MAPS_API_KEY||'').trim();
 if(!key)throw new Error('Google Maps location search is not configured for this environment.');
 const types={street:['route'],area:['locality','neighborhood','sublocality'],address:['street_address','premise','subpremise']};
 if(!types[kind])throw new Error('Invalid location search type.');
 const request={input,languageCode:'en'};request.includedPrimaryTypes=kind==='area'?['(regions)']:types[kind];
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180)request.locationBias={circle:{center:{latitude:lat,longitude:lon},radius:50000}};
 const {response,payload}=await providerJson('https://places.googleapis.com/v1/places:autocomplete',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':key,'X-Goog-FieldMask':'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat.mainText.text,suggestions.placePrediction.structuredFormat.secondaryText.text'},body:JSON.stringify(request)});
 if(!response.ok)throw new Error('Google Places suggestions are unavailable (HTTP '+response.status+'). Check that Places API (New) is enabled for the Google key.');
 const suggestions=(payload.suggestions||[]).map(x=>x.placePrediction).filter(x=>x&&x.placeId).map(x=>({placeId:String(x.placeId),label:String(x.text&&x.text.text||x.structuredFormat&&x.structuredFormat.mainText&&x.structuredFormat.mainText.text||''),mainText:String(x.structuredFormat&&x.structuredFormat.mainText&&x.structuredFormat.mainText.text||x.text&&x.text.text||''),secondaryText:String(x.structuredFormat&&x.structuredFormat.secondaryText&&x.structuredFormat.secondaryText.text||'')})).filter(x=>x.label);
 if(suggestions.length||kind!=='area')return suggestions;
 // Places Autocomplete can omit neighborhood-only results for some queries.
 // Fall back to Geocoding results so a valid city/borough can still be selected.
 const fallbackUrl=new URL('https://maps.googleapis.com/maps/api/geocode/json');
 fallbackUrl.searchParams.set('address',input);fallbackUrl.searchParams.set('key',key);
 const fallback=await providerJson(fallbackUrl.toString());
 if(!fallback.response.ok)throw new Error('Google location search is unavailable (HTTP '+fallback.response.status+').');
 if(fallback.payload.status==='OVER_QUERY_LIMIT')throw new Error('Google Maps Geocoding quota exceeded. Please try again later.');
 if(fallback.payload.status!=='OK'&&fallback.payload.status!=='ZERO_RESULTS')throw new Error('Google Maps Geocoding returned status '+String(fallback.payload.status||'unknown')+'.');
 const areaTypes=new Set(['locality','neighborhood','sublocality','sublocality_level_1','postal_town','administrative_area_level_3','administrative_area_level_2']);
 return (fallback.payload.results||[]).filter(x=>(x.types||[]).some(t=>areaTypes.has(t))&&x.place_id&&x.formatted_address).slice(0,6).map(x=>({placeId:String(x.place_id),label:String(x.formatted_address),mainText:String(x.formatted_address),secondaryText:''}));
}
async function googlePlaceCoordinates(data,env){
 const placeId=String(data.placeId||'').trim();
 if(!placeId||placeId.length>256)throw new Error('Choose a location from the Google suggestions.');
 const key=String(env.GOOGLE_MAPS_API_KEY||'').trim();
 if(!key)throw new Error('Google Maps location search is not configured for this environment.');
 const url=new URL('https://maps.googleapis.com/maps/api/geocode/json');url.searchParams.set('place_id',placeId);url.searchParams.set('key',key);
 const {response,payload}=await providerJson(url.toString(),{headers:{'Accept':'application/json'}});
 if(!response.ok)throw new Error('Google Geocoding HTTP '+response.status+'.');
 if(payload.status==='REQUEST_DENIED')throw new Error('Google Maps Geocoding is unavailable. Check API enablement, billing, and key restrictions.');
 if(payload.status==='OVER_QUERY_LIMIT')throw new Error('Google Maps Geocoding quota exceeded. Please try again later.');
 if(payload.status!=='OK'||!payload.results||!payload.results.length)throw new Error('Google could not resolve the selected location. Choose another suggestion.');
 const match=payload.results.find(x=>Number.isFinite(Number(x.geometry&&x.geometry.location&&x.geometry.location.lat))&&Number.isFinite(Number(x.geometry&&x.geometry.location&&x.geometry.location.lng)));
 if(!match)throw new Error('Google did not return coordinates for the selected location.');
 return {label:String(match.formatted_address||''),latitude:Number(match.geometry.location.lat),longitude:Number(match.geometry.location.lng)};
}
async function googleTimezoneForCoordinates(data,env){
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('A valid selected map location is required to detect the time zone.');
 const key=String(env.GOOGLE_MAPS_API_KEY||'').trim();
 if(!key)throw new Error('Google Maps time-zone lookup is not configured for this environment.');
 const url=new URL('https://maps.googleapis.com/maps/api/timezone/json');
 url.searchParams.set('location',lat+','+lon);
 url.searchParams.set('timestamp',String(Math.floor(Date.now()/1000)));
 url.searchParams.set('key',key);
 const {response,payload}=await providerJson(url.toString(),{headers:{'Accept':'application/json'}});
 if(!response.ok)throw new Error('Google Time Zone HTTP '+response.status+'.');
 if(payload.status==='REQUEST_DENIED')throw new Error('Google Maps Time Zone is unavailable. Check that the Time Zone API is enabled, billing is active, and the key permits this API.');
 if(payload.status==='OVER_QUERY_LIMIT')throw new Error('Google Maps Time Zone quota exceeded. Please try again later.');
 if(payload.status!=='OK'||typeof payload.timeZoneId!=='string'||!payload.timeZoneId)throw new Error('Google Maps could not determine the time zone for this location.');
 try{new Intl.DateTimeFormat('en-US',{timeZone:payload.timeZoneId})}catch{throw new Error('Google returned an invalid time-zone identifier.')}
 return {timezone:payload.timeZoneId};
}
async function setting(env,key,fallback){const row=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();return row?JSON.parse(row.value):fallback}
function localTimeAsDate(dateStr,timeStr,tzid='America/New_York'){
 const [y,m,d]=dateStr.split('-').map(Number),[hh,mm]=timeStr.split(':').map(Number);
 const guess=Date.UTC(y,m-1,d,hh,mm);
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:tzid,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(guess));
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const represented=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
 return new Date(guess+(guess-represented));
}
export function isUpcomingLocalSession(dateStr,timeStr,tzid='America/New_York',now=new Date()){
 try{return localTimeAsDate(dateStr,timeStr,tzid).getTime()>=now.getTime()}catch{return false}
}
export function calendarEventTimes(dateStr,startTime,endTime,tzid='America/New_York'){
 const start=localTimeAsDate(dateStr,startTime,tzid);
 if(!endTime)return{start,end:new Date(start.getTime()+90*60000)};
 const [y,m,d]=dateStr.split('-').map(Number);
 const endDate=endTime<startTime?new Date(Date.UTC(y,m-1,d+1,12)).toISOString().slice(0,10):dateStr;
 return{start,end:localTimeAsDate(endDate,endTime,tzid)};
}
export function isValidLocalDateTime(dateStr,timeStr,tzid='America/New_York'){
 if(typeof dateStr!=='string'||typeof timeStr!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr))return false;
 try{
  const [y,m,d]=dateStr.split('-').map(Number),[hh,mm]=timeStr.split(':').map(Number);
  const wallTime=Date.UTC(y,m-1,d,hh,mm);
  const format=new Intl.DateTimeFormat('en-US',{timeZone:tzid,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  for(const hours of [-24,-12,-6,0,6,12,24]){
   const sample=new Date(wallTime+hours*60*60*1000);
   const p=Object.fromEntries(format.formatToParts(sample).map(x=>[x.type,x.value]));
   const represented=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
   const candidate=new Date(wallTime-(represented-sample.getTime()));
   const actual=Object.fromEntries(format.formatToParts(candidate).map(x=>[x.type,x.value]));
   if(actual.year+'-'+actual.month+'-'+actual.day===dateStr&&actual.hour+':'+actual.minute===timeStr)return true;
  }
  return false;
 }catch{return false}
}
export async function validDate(dateStr,env,day,time,latitude,longitude,tzid='America/New_York'){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)||!/^\d{2}:\d{2}$/.test(time||''))return false;
 if(!isValidLocalDateTime(dateStr,time,tzid))return false;
 const [y,m,d]=dateStr.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d,12));
 if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)return false;
 const dow=date.getUTCDay(),motzaei=day==='Motzaei Shabbos';
 const expected={Sunday:0,Monday:1,Tuesday:2,Wednesday:3,Thursday:4,'Motzaei Shabbos':6}[day];
 if(dow!==expected)return false;
 if(motzaei&&!(await setting(env,'allow_motzaei',true)))return false;
 const excluded=await setting(env,'excluded_dates',[]);
 if(excluded.includes(dateStr))return false;
 const lat=Number(latitude),lon=Number(longitude);
 const loc=Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180
   ?new Location(lat,lon,false,tzid,'Circle location','')
   :Location.lookup('New York');
 const gloc=loc;
 const meeting=localTimeAsDate(dateStr,time,tzid);
 const zmanim=new Zmanim(gloc,date,false);
 const sunset=zmanim.sunset(),nightfall=zmanim.tzeit(8.5);
 if(!Number.isFinite(sunset.getTime())||!Number.isFinite(nightfall.getTime()))return false;
 if(motzaei&&meeting<nightfall)return false;
 if(!motzaei&&dow===6)return false;
 const hdate=Zmanim.makeSunsetAwareHDate(gloc,meeting,false);
 const events=HebrewCalendar.getHolidaysOnDate(hdate,false)||[];
 const blocked=flags.CHAG|flags.CHOL_HAMOED|flags.ROSH_CHODESH|flags.SHABBAT_MEVARCHIM|flags.MAJOR_FAST|flags.MINOR_FAST|flags.MINOR_HOLIDAY|flags.MODERN_HOLIDAY|flags.CHANUKAH_CANDLES|flags.YOM_KIPPUR_KATAN;
 if(events.some(ev=>(ev.getFlags()&blocked)!==0))return false;
 return true;
}

async function nextSessionForCircle(c,env){
 if(!c.first_date||!c.time||!c.timezone)return null;
 const now=new Date();
 let today;
 try{today=new Intl.DateTimeFormat('en-CA',{timeZone:c.timezone}).format(now)}catch{today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(now)}
 const start=new Date(c.first_date+'T12:00:00Z');
 if(!Number.isFinite(start.getTime()))return null;
 const expected={Sunday:0,Monday:1,Tuesday:2,Wednesday:3,Thursday:4,'Motzaei Shabbos':6}[c.day];
 if(expected===undefined)return null;
 const ordinal=Math.ceil(start.getUTCDate()/7);
 const monthlyDate=(year,monthIndex)=>{
  const first=new Date(Date.UTC(year,monthIndex,1,12));
  const candidate=new Date(first);
  candidate.setUTCDate(1+((expected-first.getUTCDay()+7)%7)+7*(ordinal-1));
  if(candidate.getUTCMonth()!==monthIndex)candidate.setUTCDate(candidate.getUTCDate()-7);
  return candidate;
 };
 let d=new Date(start);
 if(c.event_type!=='one_off'&&c.cadence==='Weekly'){
  d.setUTCDate(d.getUTCDate()+((expected-d.getUTCDay()+7)%7));
 }else if(c.event_type!=='one_off'&&c.cadence==='Monthly'){
  d=monthlyDate(start.getUTCFullYear(),start.getUTCMonth());
  if(d<start)d=monthlyDate(start.getUTCFullYear(),start.getUTCMonth()+1);
 }
 for(let i=0;i<520;i++){
  const ds=d.toISOString().slice(0,10);
  if(c.event_type==='one_off'&&ds!==c.first_date)return null;
  if(c.end_date&&ds>c.end_date)return null;
  if(ds>=today&&await validDate(ds,env,c.day,c.time,c.latitude,c.longitude,c.timezone)&&isUpcomingLocalSession(ds,c.time,c.timezone,now)){
   const loc=Number.isFinite(Number(c.latitude))&&Number.isFinite(Number(c.longitude))?new Location(Number(c.latitude),Number(c.longitude),false,c.timezone,'Circle location',''):Location.lookup('New York');
   const instant=localTimeAsDate(ds,c.time,c.timezone);
   const hd=Zmanim.makeSunsetAwareHDate(loc,instant,false);
   return {next_session_date:ds,next_session_hebrew:hd.render('he')};
  }
  if(c.event_type==='one_off')return null;
  if(c.cadence==='Weekly')d.setUTCDate(d.getUTCDate()+7);
  else{
   d=monthlyDate(d.getUTCFullYear(),d.getUTCMonth()+1);
  }
 }
 return null;
}

async function diagnoseCircleListing(c,env){
 const checks={status_open:c.status==='open',creator_active:c.creator_status==='active',men_audience:c.audience==='Men',required_schedule_fields:!!(c.first_date&&c.time&&c.timezone)};
 checks.public_api_event_type_filter=['one_off','series'].includes(c.event_type);
 checks.public_api_date_filter=checks.public_api_event_type_filter&&(c.event_type==='one_off'?String(c.first_date||'')>=String(c.public_api_cutoff||''):(!c.end_date||String(c.end_date)>=String(c.public_api_cutoff||'')));
 let exactSqlMatch=false,sqlError=null,sqlRow=null;
 try{
  const match=await env.DB.prepare("SELECT id FROM circles WHERE id=? AND status='open' AND creator_status='active' AND audience='Men' AND ((event_type='one_off' AND first_date>=date('now','-1 day')) OR (event_type!='one_off' AND (NULLIF(end_date,'') IS NULL OR end_date>=date('now','-1 day'))))").bind(c.id).first();
  exactSqlMatch=!!match;
 }catch(error){sqlError=String(error?.message||'SQL query error').slice(0,180)}
 try{
  sqlRow=await env.DB.prepare("SELECT id,status,creator_status,audience,event_type,first_date,end_date,date('now','-1 day') AS cutoff,CASE WHEN status='open' THEN 1 ELSE 0 END AS sql_status_open,CASE WHEN creator_status='active' THEN 1 ELSE 0 END AS sql_creator_active,CASE WHEN audience='Men' THEN 1 ELSE 0 END AS sql_men_audience,CASE WHEN event_type='one_off' OR event_type!='one_off' THEN 1 ELSE 0 END AS sql_event_type_clause,CASE WHEN (event_type='one_off' AND first_date>=date('now','-1 day')) OR (event_type!='one_off' AND (NULLIF(end_date,'') IS NULL OR end_date>=date('now','-1 day'))) THEN 1 ELSE 0 END AS sql_date_clause,CASE WHEN status='open' AND creator_status='active' AND audience='Men' AND ((event_type='one_off' AND first_date>=date('now','-1 day')) OR (event_type!='one_off' AND (NULLIF(end_date,'') IS NULL OR end_date>=date('now','-1 day')))) THEN 1 ELSE 0 END AS sql_full_predicate FROM circles WHERE id=?").bind(c.id).first();
 }catch(error){sqlError=sqlError||String(error?.message||'SQL probe error').slice(0,180)}
 checks.public_api_sql_match=exactSqlMatch;
 checks.sql_row_found=!!sqlRow;
 checks.sql_status_open=sqlRow?.status==='open';
 checks.sql_creator_active=sqlRow?.creator_status==='active';
 checks.sql_men_audience=sqlRow?.audience==='Men';
 checks.sql_event_type_allowed=['one_off','series'].includes(sqlRow?.event_type);
 checks.sql_date_filter=!!sqlRow&&(sqlRow.event_type==='one_off'?String(sqlRow.first_date||'')>=String(sqlRow.cutoff||''):sqlRow.event_type!=='one_off'&&(!sqlRow.end_date||String(sqlRow.end_date)>=String(sqlRow.cutoff||'')));checks.sql_status_clause=sqlRow?.sql_status_open===1;checks.sql_creator_clause=sqlRow?.sql_creator_active===1;checks.sql_audience_clause=sqlRow?.sql_men_audience===1;checks.sql_event_clause=sqlRow?.sql_event_type_clause===1;checks.sql_date_clause=sqlRow?.sql_date_clause===1;checks.sql_full_predicate=sqlRow?.sql_full_predicate===1;
 try{new Intl.DateTimeFormat('en-CA',{timeZone:c.timezone}).format(new Date());checks.timezone_valid=true}catch{checks.timezone_valid=false}
 const start=new Date(String(c.first_date||'')+'T12:00:00Z');
 checks.first_date_valid=Number.isFinite(start.getTime())&&start.toISOString().slice(0,10)===c.first_date;
 const expected={Sunday:0,Monday:1,Tuesday:2,Wednesday:3,Thursday:4,'Motzaei Shabbos':6}[c.day];
 checks.weekday_matches=expected!==undefined&&checks.first_date_valid&&start.getUTCDay()===expected;
 checks.local_time_valid=checks.timezone_valid&&isValidLocalDateTime(c.first_date,c.time,c.timezone);
 const excluded=await setting(env,'excluded_dates',[]);
 checks.not_excluded=!excluded.includes(c.first_date);
 checks.calendar_valid=false;
 if(checks.required_schedule_fields&&checks.timezone_valid&&checks.first_date_valid&&checks.weekday_matches&&checks.local_time_valid&&checks.not_excluded){
  try{checks.calendar_valid=await validDate(c.first_date,env,c.day,c.time,c.latitude,c.longitude,c.timezone)}catch{checks.calendar_valid=false}
 }
 let next=null,nextError=null;
 try{next=await nextSessionForCircle(c,env)}catch(error){nextError=String(error?.message||'Calendar evaluation error').slice(0,180)}
 checks.upcoming_session_found=!!next;
 return {name:c.name,day:c.day,time:c.time,first_date:c.first_date,timezone:c.timezone,cadence:c.cadence,event_type:c.event_type,end_date:c.end_date||null,public_api_cutoff:c.public_api_cutoff||null,checks,next_session_date:next?.next_session_date||null,error:[nextError,sqlError].filter(Boolean).join(' · ')||null};
}

async function logEmailFailure(env,to,subject,reason){
 try{
  const id=crypto.randomUUID(),created=new Date().toISOString();
  const recipient=String(to||'').trim().slice(0,254)||'(missing recipient)';
  const safeSubject=String(subject||'(no subject)').replace(/[\r\n]+/g,' ').slice(0,160);
  await env.DB.prepare('INSERT INTO admin_notifications(id,type,title,details,created_at) VALUES(?,?,?,?,?)').bind(id,'email_delivery_failed','Email delivery failed: '+safeSubject,'Recipient: '+recipient+'\nReason: '+String(reason||'Unknown delivery error').slice(0,300)+'\nTime: '+created,created).run();
 }catch(error){console.error('Could not record email delivery failure:',error)}
}
async function sendEmail(env,to,subject,textBody,{suppressFailureLog=false,returnFailureReason=false}={}){
 const fail=async reason=>{if(!suppressFailureLog)await logEmailFailure(env,to,subject,reason);return returnFailureReason?{sent:false,error:reason}:false};
 subject=String(subject||'').replace(/[\r\n]+/g,' ').slice(0,200);
 const recipient=String(to||'').trim();
 if(!recipient)return fail('No recipient email address was provided.');
 if(!env.RESEND_API_KEY)return fail('RESEND_API_KEY is not configured in the Worker.');
 try{
  const plain=String(textBody||'');
  const escapeHtml=value=>value.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const linked=escapeHtml(plain).replace(/https?:[^\s<]+/g,'<a href="$&" style="color:#245a8d;text-decoration:underline;word-break:break-all">$&</a>');
  const html='<div style="margin:0;padding:28px 16px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#263238"><div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e4e8ec;border-radius:10px;overflow:hidden"><div style="padding:20px 28px;background:#203b55;color:#ffffff;font-size:18px;font-weight:700">Weekday Farbrengen</div><div style="padding:24px 28px;font-size:15px;line-height:1.65">'+linked.split(/\n{2,}/).map(p=>'<p style="margin:0 0 16px">'+p.replace(/\n/g,'<br>')+'</p>').join('')+'</div><div style="padding:14px 28px;border-top:1px solid #e8ecef;color:#718096;font-size:12px">Weekday Farbrengen</div></div></div>';
  const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:env.NOTIFICATION_FROM||'Weekday Farbrengen <onboarding@resend.dev>',to:[recipient],subject,text:plain,html})});
  if(!response.ok)return fail('Resend rejected the message with HTTP '+response.status+'. Check the Resend sender/domain configuration and account logs.');
  return true;
 }catch(error){return fail('Could not reach Resend: '+String(error?.message||'network error').slice(0,180))}
}
async function notifyAdmin(env,type,title,details){
 const id=crypto.randomUUID(),created=new Date().toISOString();
 await env.DB.prepare('INSERT INTO admin_notifications(id,type,title,details,created_at) VALUES(?,?,?,?,?)').bind(id,type,title,details,created).run();
 if(env.ADMIN_EMAIL)await sendEmail(env,env.ADMIN_EMAIL,'Weekday Farbrengen: '+title,details+'\n\nReceived: '+created);
}
async function hashToken(token){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(token||'')));
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function rateLimit(req,env,scope,limit){const ip=String(req.headers.get('CF-Connecting-IP')||'unknown').slice(0,128);const key=await hashToken(ip+'|'+scope);const window=Math.floor(Date.now()/60000);const row=await env.DB.prepare('INSERT INTO api_rate_limits(key,window_start,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window_start=excluded.window_start THEN count+1 ELSE 1 END,window_start=excluded.window_start RETURNING count').bind(key,window).first();return Number(row?.count||0)<=limit}
async function cloudflareApiRateLimit(req,env){
 if(!env.API_RATE_LIMITER)return null;
 const ip=String(req.headers.get('CF-Connecting-IP')||'').slice(0,128);
 if(!ip)return null;
 try{
  const key=await hashToken(ip);
  const result=await env.API_RATE_LIMITER.limit({key});
  return result?.success?null:json({error:'Too many requests. Please wait a minute and try again.'},429,{'retry-after':'60'});
 }catch(error){
  console.error('Cloudflare API rate limiter unavailable; continuing with application rate limits.',error);
  return null;
 }
}

async function verifyTurnstile(req,env,hostname){
 const secret=String(env.TURNSTILE_SECRET||'').trim();
 if(!secret)return json({error:'Submission security is not configured. Please try again later.'},503);
 const declared=Number(req.headers.get('content-length')||0);
 if(declared>MAX_JSON_BODY_BYTES)return json({error:'Request body is too large.'},413);
 const contentType=String(req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 if(contentType!=='application/json')return null;
 let data;
 try{
  const raw=await req.clone().text();
  if(new TextEncoder().encode(raw).byteLength>MAX_JSON_BODY_BYTES)return json({error:'Request body is too large.'},413);
  data=JSON.parse(raw);
 }catch{return json({error:'Invalid JSON request body.'},400)}
 const token=String(data?.turnstileToken||'').trim();
 if(!token||token.length>2048)return json({error:'Please complete the security check and try again.'},403);
 try{
  const form=new URLSearchParams({secret,response:token});
  const ip=String(req.headers.get('CF-Connecting-IP')||'').trim();
  if(ip)form.set('remoteip',ip);
  const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
   method:'POST',
   headers:{'content-type':'application/x-www-form-urlencoded'},
   body:form.toString()
  });
  if(!response.ok)throw new Error('Siteverify returned HTTP '+response.status);
  const result=await response.json();
  if(result?.success!==true||result.hostname!==hostname||result.action!=='public_submit'){
   return json({error:'The security check could not be verified. Please try again.'},403);
  }
  return null;
 }catch(error){
  console.error('Turnstile verification unavailable:',error);
  return json({error:'The security check is temporarily unavailable. Please try again shortly.'},503);
 }
}

async function validHostToken(env,id,token,request=null){
 if(token){
  const row=await env.DB.prepare('SELECT id,name,host_email,host_name,event_type,first_date,end_date,day,time,end_time,cadence,format,description,neighborhood,place_type,address,public_location,latitude,longitude,timezone,language,status,creator_status FROM circles WHERE id=? AND host_token_hash=?').bind(id,await hashToken(token)).first();
  if(row)return row;
 }
 if(request){
  const account=await accountForRequest(request,env);
  if(account){
   const row=await env.DB.prepare('SELECT id,name,host_email,host_name,event_type,first_date,end_date,day,time,end_time,cadence,format,description,neighborhood,place_type,address,public_location,latitude,longitude,timezone,language,status,creator_status FROM circles WHERE id=? AND owner_account_id=?').bind(id,account.id).first();
   if(row)return row;
  }
 }
 return null;
}

async function admin(req,env){const session=await currentAdmin(req,env);if(session)return true;const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();if(!configured||!supplied.startsWith('Bearer '))return false;const expected=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(configured));const actual=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(supplied.slice(7)));const a=new Uint8Array(expected),b=new Uint8Array(actual);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0}
async function ownerAdmin(req,env){const session=await currentAdmin(req,env);if(session)return session.role==='owner';const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();if(!configured||!supplied.startsWith('Bearer '))return false;const expected=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(configured));const actual=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(supplied.slice(7)));const a=new Uint8Array(expected),b=new Uint8Array(actual);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0}
async function purgeExpiredRecords(env){
 const cutoff="strftime('%Y-%m-%dT%H:%M:%fZ','now','-12 months')";
 const statements=[
  env.DB.prepare("DELETE FROM join_requests WHERE status IN ('approved','rejected') AND created_at < "+cutoff),
  env.DB.prepare("DELETE FROM blog_posts WHERE status='rejected' AND created_at < "+cutoff),
  env.DB.prepare("DELETE FROM circle_change_requests WHERE status IN ('approved','rejected') AND created_at < "+cutoff),
  env.DB.prepare("DELETE FROM contact_messages WHERE status='resolved' AND created_at < "+cutoff),
  env.DB.prepare("DELETE FROM admin_notifications WHERE created_at < "+cutoff+" AND (read_at IS NOT NULL OR type='email_delivery_failed')"),
  env.DB.prepare("DELETE FROM api_rate_limits WHERE window_start < CAST(strftime('%s','now')/60 AS INTEGER)-1"),
  env.DB.prepare("DELETE FROM user_auth_tokens WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM user_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now') OR revoked_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM admin_invites WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now') OR revoked_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now') OR revoked_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM media_auth_tokens WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM youtube_oauth_states WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
  env.DB.prepare("DELETE FROM media_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now') OR revoked_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')")
 ];
 await env.DB.batch(statements);
}
export default {async scheduled(event,env,ctx){
 const runId=crypto.randomUUID(),startedAt=new Date().toISOString(),cron=String(event?.cron||'unknown');
 const jobs=[
  ['enforce_livestream_deadlines',()=>enforceLivestreamDeadlines(env)],
  ['recording_imports',()=>processPendingRecordingImports(env)],
  ['mux_asset_cleanup',()=>cleanupCompletedMuxAssets(env)],
  ['livestream_settlements',()=>processPendingLivestreamSettlements(env,{notifyCustomer:sendEmail})],
  ['unstarted_livestream_refunds',()=>processUnstartedLivestreamRefunds(env,{notifyCustomer:sendEmail})],
  ['livestream_email_outbox',()=>processLivestreamEmailOutbox(env,{sendEmail})],
  ['youtube_publications',()=>processYouTubePublications(env)],
  ['hosted_storage_archives',()=>processHostedStorageArchiveJobs(env,{notifyAdmin,sendEmail})],
  ['owner_media_deletion_cleanup',()=>purgeDeletingMediaItems(env)]
 ];
 if(cron==="17 4 * * *"){
  jobs.push(['expired_record_cleanup',()=>purgeExpiredRecords(env)]);
  jobs.push(['expired_upload_reservation_cleanup',()=>purgeExpiredUploadReservations(env)]);
  jobs.push(['scheduled_job_history_retention',()=>env.DB.prepare("DELETE FROM scheduled_job_runs WHERE created_at < datetime('now','-90 days')").run()]);
 }else{
  jobs.push(['expired_record_cleanup',null],['expired_upload_reservation_cleanup',null],['scheduled_job_history_retention',null]);
 }
 const task=(async()=>{
  let inserted=false;
  try{
   const recovered=await recoverStaleScheduledRuns(env,startedAt);
   if(recovered)console.warn('Recovered stale scheduled job history rows',recovered);
  }catch(error){console.error('Could not recover stale scheduled job history rows',error)}
  try{
   await env.DB.prepare("INSERT INTO scheduled_job_runs(id,source,job_name,status,scheduled_at,started_at,details_json,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .bind(runId,'cloudflare_worker','Worker scheduled task batch','running',new Date(Number(event?.scheduledTime)||Date.now()).toISOString(),startedAt,JSON.stringify({cron}),startedAt).run();
   inserted=true;
  }catch(error){console.error('Could not record scheduled job start',error)}
  const outcomes=await Promise.all(jobs.map(async([name,fn])=>{
   if(!fn)return {name,status:'skipped',reason:'This cleanup runs only on the daily 17 04 * * * cron.'};
   try{
    const result=await fn();
    if(name==='hosted_storage_archives'){
     const blocked=await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM media_archive_jobs WHERE status='blocked' AND updated_at>=?"
     ).bind(startedAt).first();
     if(Number(blocked?.count||0)>0){
      return {name,status:'failed',reason:Number(blocked.count)+' archive job(s) were blocked during this scheduled run.'};
     }
    }
    return classifyScheduledOutcome(name,result);
   }catch(error){console.error('Scheduled task failed: '+name,error);return {name,status:'failed',reason:String(error?.message||error).slice(0,1000)};}
  }));
  const failed=outcomes.filter(x=>x.status==='failed');
  const status=failed.length?'failed':outcomes.every(x=>x.status==='skipped')?'skipped':'succeeded';
  const finishedAt=new Date().toISOString();
  if(inserted){
   try{await env.DB.prepare('UPDATE scheduled_job_runs SET status=?,finished_at=?,duration_ms=?,details_json=? WHERE id=?')
    .bind(status,finishedAt,Math.max(0,Date.parse(finishedAt)-Date.parse(startedAt)),JSON.stringify({cron,outcomes}),runId).run();}
   catch(error){console.error('Could not finalize scheduled job record',error)}
  }
 })();
 if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
},async fetch(req,env){const u=new URL(req.url);try{
 const isMediaUploadPart=req.method==='PUT'&&u.pathname.startsWith('/api/media/uploads/')&&u.pathname.includes('/parts/');if(u.pathname.startsWith('/api/')&&!isMediaUploadPart){const edgeLimited=await cloudflareApiRateLimit(req,env);if(edgeLimited)return edgeLimited;}
 if(req.method!=='GET'&&u.pathname.startsWith('/api/')){const origin=req.headers.get('origin'),fetchSite=req.headers.get('sec-fetch-site');if(origin){try{if(new URL(origin).origin!==u.origin)return json({error:'Cross-origin requests are not allowed.'},403)}catch{return json({error:'Invalid request origin.'},403)}}if(fetchSite==='cross-site')return json({error:'Cross-origin requests are not allowed.'},403)}
 if(u.pathname==='/api/csp-report'){if(req.method!=='POST')return json({error:'Method not allowed.'},405);return receiveCspReport(req)}
 let rateScope='',rateLimitCount=0;if(req.method==='POST'&&['/api/admin/auth/email/request','/api/admin/auth/email/complete'].includes(u.pathname)){rateScope='admin-email-auth';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/account/auth/register-password'){rateScope='account-password-register';rateLimitCount=5}else if(req.method==='POST'&&['/api/account/auth/password','/api/admin/auth/password'].includes(u.pathname)){rateScope='account-password-login';rateLimitCount=5}else if(req.method==='POST'&&['/api/account/credentials','/api/admin/credentials'].includes(u.pathname)){rateScope='account-credentials-set';rateLimitCount=5}else if(req.method==='POST'&&['/api/account/auth/password-reset/request','/api/admin/auth/password-reset/request'].includes(u.pathname)){rateScope='account-password-reset-request';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/auth/password-reset/complete'){rateScope='account-password-reset-complete';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/account/auth/request'){rateScope='account-auth-request';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/account/auth/complete'){rateScope='account-auth-complete';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/account/auth/logout'){rateScope='account-auth-logout';rateLimitCount=20}else if(req.method==='GET'&&u.pathname==='/api/account/session'){rateScope='account-session-read';rateLimitCount=30}else if(req.method==='GET'&&u.pathname==='/api/account/dashboard'){rateScope='account-dashboard-read';rateLimitCount=30}else if(req.method==='POST'&&u.pathname==='/api/admin/auth/bootstrap'){rateScope='admin-auth-bootstrap';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/admin/auth/accept'){rateScope='admin-auth-accept';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/admin/invites'){rateScope='admin-invites';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/media/uploads/intents'){rateScope='media-upload-intent';rateLimitCount=5}else if(req.method==='PUT'&&/^\/api\/media\/uploads\/[0-9a-f-]{36}\/parts\/\d+$/i.test(u.pathname)){rateScope='media-upload-part';rateLimitCount=400}else if(req.method==='POST'&&u.pathname==='/api/media/uploads/complete'){rateScope='media-upload-complete';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/livestream/preflight'){rateScope='livestream-preflight';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/webhooks/mux'){rateScope='mux-webhook';rateLimitCount=300}else if(req.method==='POST'&&u.pathname==='/api/webhooks/stripe'){rateScope='stripe-webhook';rateLimitCount=300}else if(req.method==='POST'&&u.pathname.startsWith('/api/livestream/drafts/')&&u.pathname.endsWith('/payment-intent')){rateScope='livestream-payment-intent';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/livestream/drafts'){rateScope='livestream-draft-create';rateLimitCount=5}else if(req.method==='GET'&&u.pathname==='/api/livestream/mine'){rateScope='livestream-mine';rateLimitCount=30}else if(req.method==='GET'&&u.pathname==='/api/livestream/circles'){rateScope='livestream-circles';rateLimitCount=30}else if(req.method==='GET'&&u.pathname==='/api/livestream/public'){rateScope='livestream-public-list';rateLimitCount=60}else if(req.method==='GET'&&/^\/api\/livestream\/public\/[0-9a-f-]{36}$/i.test(u.pathname)){rateScope='livestream-public-watch';rateLimitCount=60}else if(req.method==='GET'&&u.pathname==='/api/livestream/private'){rateScope='livestream-private-watch';rateLimitCount=30}else if(req.method==='GET'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/final-payment-session$/i.test(u.pathname)){rateScope='livestream-final-payment-session';rateLimitCount=10}else if(req.method==='POST'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/final-payment-retry$/i.test(u.pathname)){rateScope='livestream-final-payment-retry';rateLimitCount=3}else if(req.method==='GET'&&u.pathname.startsWith('/api/livestream/broadcasts/')&&u.pathname.endsWith('/payment-status')){rateScope='livestream-payment-status';rateLimitCount=60}else if(req.method==='GET'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/status$/i.test(u.pathname)){rateScope='livestream-broadcast-status';rateLimitCount=60}else if(req.method==='POST'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/start$/i.test(u.pathname)){rateScope='livestream-start';rateLimitCount=3}else if(req.method==='POST'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/end$/i.test(u.pathname)){rateScope='livestream-end';rateLimitCount=5}else if(req.method==='POST'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/host-token$/i.test(u.pathname)){rateScope='livestream-host-token';rateLimitCount=10}else if(req.method==='POST'&&/^\/api\/livestream\/broadcasts\/[0-9a-f-]{36}\/private-link$/i.test(u.pathname)){rateScope='livestream-private-link';rateLimitCount=5}else if(req.method==='POST'&&u.pathname.startsWith('/api/livestream/drafts/')){rateScope='livestream-draft-cancel';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/media/billing/checkout'){rateScope='hosted-storage-checkout';rateLimitCount=3}else if(req.method==='POST'&&u.pathname==='/api/media/billing/upgrade'){rateScope='hosted-storage-upgrade';rateLimitCount=3}else if(req.method==='POST'&&u.pathname==='/api/media/billing/cancel'){rateScope='hosted-storage-cancel';rateLimitCount=3}else if(req.method==='POST'&&u.pathname==='/api/media/billing/portal'){rateScope='hosted-storage-portal';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/webhooks/stripe/hosted-storage'){rateScope='hosted-storage-stripe-webhook';rateLimitCount=300}else if(req.method==='GET'&&['/api/media/billing/quote','/api/media/billing/status'].includes(u.pathname)){rateScope='hosted-storage-billing-read';rateLimitCount=30}else if(req.method==='POST'&&u.pathname==='/api/media/storage-requests'){rateScope='media-storage-request';rateLimitCount=3}else if(req.method==='GET'&&u.pathname==='/api/media/storage-requests'){rateScope='media-storage-status';rateLimitCount=20}else if(req.method==='GET'&&u.pathname==='/api/media/issues'){rateScope='media-issues-read';rateLimitCount=20}else if(req.method==='POST'&&u.pathname==='/api/media/issues'){rateScope='media-issues-submit';rateLimitCount=3}else if(req.method==='POST'&&u.pathname==='/api/media/auth/request'){rateScope='media-auth-request';rateLimitCount=5}else if(req.method==='POST'&&u.pathname==='/api/media/auth/complete'){rateScope='media-auth-complete';rateLimitCount=10}else if(req.method==='POST'&&u.pathname==='/api/media/auth/logout'){rateScope='media-auth-logout';rateLimitCount=20}else if(req.method==='GET'&&u.pathname==='/api/media/session'){rateScope='media-session-read';rateLimitCount=30}else if(u.pathname.startsWith('/api/admin/')){rateScope='admin';rateLimitCount=30}else if(u.pathname.startsWith('/api/host/circles/')){rateScope='creator';rateLimitCount=20}else if(req.method==='POST'&&u.pathname==='/api/location/intersections'){rateScope='intersection';rateLimitCount=12}else if(req.method==='POST'&&u.pathname==='/api/location/suggestions'){rateScope='location-suggestions';rateLimitCount=30}else if(req.method==='POST'&&u.pathname==='/api/location/place'){rateScope='location-place';rateLimitCount=20}else if(req.method==='POST'&&u.pathname==='/api/location/timezone'){rateScope='location-timezone';rateLimitCount=30}else if(req.method==='POST'&&u.pathname==='/api/notifications/unsubscribe'){rateScope='notification-unsubscribe';rateLimitCount=10}else if(req.method==='POST'&&['/api/contact','/api/blog-posts','/api/circles','/api/join-requests','/api/notifications','/api/content-suggestions'].includes(u.pathname)){rateScope=u.pathname.slice(5);rateLimitCount=6}else if(req.method==='GET'&&u.pathname==='/api/circles'){rateScope='public-circles-read';rateLimitCount=40}else if(req.method==='GET'&&u.pathname==='/api/calendar-export'){rateScope='calendar-export';rateLimitCount=20}else if(req.method==='GET'&&u.pathname==='/api/calendar'){rateScope='calendar-preview';rateLimitCount=30}else if(req.method==='GET'&&u.pathname==='/api/blog-posts'){rateScope='blog-read';rateLimitCount=40}else if(req.method==='GET'&&['/api/hachlotos','/api/sources','/api/resources'].includes(u.pathname)){rateScope='content-read';rateLimitCount=60}if(rateScope&&!await rateLimit(req,env,rateScope,rateLimitCount))return json({error:'Too many requests. Please wait a minute and try again.'},429,{'retry-after':'60'});
 const passwordAuthResponse=await handlePasswordAuthRoute({request:req,env,json,sendEmail});if(passwordAuthResponse)return passwordAuthResponse;
 const accountAuthResponse=await handleAccountAuthRoute({request:req,env,json,sendEmail});if(accountAuthResponse)return accountAuthResponse;
 const mediaAuthResponse=await handleMediaAuthRoute({request:req,env,json,sendEmail});if(mediaAuthResponse)return mediaAuthResponse;
 const mediaIssueResponse=await handleMediaAccountIssueRoute({request:req,env,json,notifyAdmin,sendEmail});if(mediaIssueResponse)return mediaIssueResponse;
 const hostedStorageBillingResponse=await handleHostedStorageSubscriptionRoute({request:req,env,json,sendEmail});if(hostedStorageBillingResponse)return hostedStorageBillingResponse;
 const hostedStorageWebhookResponse=await handleHostedStorageStripeWebhookRoute({request:req,env,json,sendEmail});if(hostedStorageWebhookResponse)return hostedStorageWebhookResponse;
 const mediaStorageResponse=await handleMediaStorageRequestRoute({request:req,env,json,notifyAdmin});if(mediaStorageResponse)return mediaStorageResponse;
  const mediaUploadResponse=await handleMediaUploadRoute({request:req,env,json});if(mediaUploadResponse)return mediaUploadResponse;
 const youtubeResponse=await handleYouTubeRoute({request:req,env,json,body,admin,sendEmail,notifyAdmin});if(youtubeResponse)return youtubeResponse;
 const stripeWebhookResponse=await handleStripeWebhookRoute({request:req,env,json,notifyCustomer:sendEmail});if(stripeWebhookResponse)return stripeWebhookResponse;
 const muxWebhookResponse=await handleMuxWebhookRoute({request:req,env,json});if(muxWebhookResponse)return muxWebhookResponse;
 if(u.pathname.startsWith('/api/admin/livestream-provider-test')){if(!await ownerAdmin(req,env))return json({error:'Admin authorization required.'},401);const testResponse=await handleLivestreamProviderTestRoute({request:req,env,json});if(testResponse)return testResponse;}
 const livestreamResponse=await handleLivestreamRoute({request:req,env,json});if(livestreamResponse)return livestreamResponse;
 const turnstileProtected=req.method==='POST'&&['/api/contact','/api/blog-posts','/api/circles','/api/join-requests','/api/notifications','/api/content-suggestions'].includes(u.pathname);
 if(turnstileProtected){const rejected=await verifyTurnstile(req,env,u.hostname);if(rejected)return rejected;}

if(u.pathname==='/api/calendar-export'&&req.method==='GET'){
 const {results:rows=[]}=await env.DB.prepare("SELECT id,name,day,time,end_time,cadence,event_type,end_date,first_date,latitude,longitude,timezone,format FROM circles WHERE status='open' AND creator_status='active' AND audience='Men' ORDER BY neighborhood,day,time").all();
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 const escapeIcs=v=>String(v||'').replaceAll('\\','\\\\').replaceAll(';','\\;').replaceAll(',','\\,').replaceAll('\n','\\n');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Weekday Farbrengen//EN','CALSCALE:GREGORIAN'];
 for(const c of rows){
  if(!c.first_date||!c.time||!c.timezone)continue;
  const nextSession=await nextSessionForCircle(c,env);
  if(!nextSession)continue;
  let d=new Date(nextSession.next_session_date+'T12:00:00Z');
  const originalDate=new Date(c.first_date+'T12:00:00Z');
  const ordinal=Math.ceil(originalDate.getUTCDate()/7),weekday=originalDate.getUTCDay();
  let added=0;
  for(let i=0;i<60&&added<12;i++){
   const ds=d.toISOString().slice(0,10);
   if(c.event_type==='one_off'&&ds!==c.first_date)break;
   if(c.end_date&&ds>c.end_date)break;
   if(await validDate(ds,env,c.day,c.time,c.latitude,c.longitude,c.timezone)){
    const {start,end}=calendarEventTimes(ds,c.time,c.end_time,c.timezone);
    const fmt=x=>x.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
    lines.push('BEGIN:VEVENT','UID:'+c.id+'-'+ds+'@weekday-farbrengen','DTSTAMP:'+stamp,'DTSTART:'+fmt(start),'DTEND:'+fmt(end),'SUMMARY:'+escapeIcs(c.name),'DESCRIPTION:'+escapeIcs((c.format||'Farbrengen')+' farbrengen'),'END:VEVENT');
    added++;
   }
   if(c.event_type==='one_off')break;
   if(c.cadence==='Weekly')d.setUTCDate(d.getUTCDate()+7);
   else{
    const y=d.getUTCFullYear(),m=d.getUTCMonth()+1;
    const next=new Date(Date.UTC(y,m,1,12));
    const shift=(weekday-next.getUTCDay()+7)%7;
    next.setUTCDate(1+shift+7*(ordinal-1));
    if(next.getUTCMonth()!==(m%12))next.setUTCDate(next.getUTCDate()-7);
    d=next;
   }
  }
 }
 lines.push('END:VCALENDAR');
 return new Response(lines.join('\r\n'),{headers:{...SECURITY_HEADERS,'content-type':'text/calendar; charset=utf-8','content-disposition':'attachment; filename="weekday-farbrengen.ics"','cache-control':'no-store'}});
}
if(u.pathname==='/api/calendar'&&req.method==='GET'){const lat=Number(u.searchParams.get('lat')),lon=Number(u.searchParams.get('lon')),tzid=String(u.searchParams.get('tz')||'America/New_York');const dateStr=u.searchParams.get('date')||new Intl.DateTimeFormat('en-CA',{timeZone:tzid}).format(new Date());if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return json({error:'Valid coordinates are required.'},400);try{new Intl.DateTimeFormat('en-US',{timeZone:tzid});}catch{return json({error:'Choose a valid IANA time zone, such as America/New_York.'},400)}if(!isRealDate(dateStr))return json({error:'Choose a real calendar date in YYYY-MM-DD format.'},400);const [yy,mm,dd]=dateStr.split('-').map(Number);const noon=new Date(Date.UTC(yy,mm-1,dd,12));const loc=new Location(lat,lon,false,tzid,'Selected circle','');const requestedTime=String(u.searchParams.get('time')||'12:00');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(requestedTime))return json({error:'Invalid local time.'},400);const instant=localTimeAsDate(dateStr,requestedTime,tzid);const hd=Zmanim.makeSunsetAwareHDate(loc,instant,false);const events=HebrewCalendar.getHolidaysOnDate(hd,false)||[];const sedra=getSedra(hd.getFullYear(),false).lookup(hd);const yoma=[{month:8,day:20,name:'Birthday of the Rebbe Rashab'},{month:9,day:9,name:'Birthday of the Mitteler Rebbe'},{month:9,day:10,name:'Liberation of the Mitteler Rebbe'},{month:9,day:14,name:'Wedding of the Rebbe and Rebbetzin'},{month:9,day:19,name:'Yud-Tes Kislev — liberation of the Alter Rebbe'},{month:10,day:5,name:'Didan Notzach'},{month:10,day:24,name:'Yud-Daled Teves — histalkus of the Alter Rebbe'},{month:11,day:10,name:'Yud Shevat — histalkus of the Frierdiker Rebbe / acceptance of nesius'},{month:1,day:11,name:'Birthday of the Rebbe'},{month:4,day:3,name:'Gimmel Tammuz'},{month:4,day:12,name:'Yud-Beis Tammuz'},{month:4,day:13,name:'Yud-Gimmel Tammuz'},{month:6,day:18,name:'Chai Elul'}].filter(x=>x.month===hd.getMonth()&&x.day===hd.getDate()).map(x=>x.name);return json({gregorian:dateStr,hebrew:hd.toString(),hebrewYear:hd.getFullYear(),parsha:(sedra?.parsha||[]).join('–')||null,observances:events.map(e=>e.render('en')),chassidicDates:yoma,note:'Hebrew date uses the selected location and its local sunset. Parsha follows the Diaspora schedule.'})}
if(u.pathname==='/api/location/intersections'&&req.method==='POST'){const d=await body(req);try{return json({points:await lookupIntersections(d,env)})}catch(e){return json({error:e.message||'Location lookup failed.'},503)}}
if(u.pathname==='/api/location/suggestions'&&req.method==='POST'){const d=await body(req);try{return json({suggestions:await googlePlaceSuggestions(d,env)})}catch(e){return json({error:e.message||'Google Places lookup failed.'},503)}}
if(u.pathname==='/api/location/place'&&req.method==='POST'){const d=await body(req);try{return json(await googlePlaceCoordinates(d,env))}catch(e){return json({error:e.message||'Google location lookup failed.'},503)}}
if(u.pathname==='/api/location/timezone'&&req.method==='POST'){const d=await body(req);try{return json(await googleTimezoneForCoordinates(d,env))}catch(e){return json({error:e.message||'Google time-zone lookup failed.'},503)}}
if(u.pathname==='/api/contact'&&req.method==='POST'){
 const d=await body(req),name=String(d.name||'').trim(),email=String(d.email||'').trim(),category=String(d.category||'').trim(),subject=String(d.subject||'').trim(),message=String(d.message||'').trim(),rawPageUrl=String(d.page_url||'').trim(),pageUrl=rawPageUrl.startsWith('/')&&!rawPageUrl.startsWith('//')?rawPageUrl.slice(0,500):'',honeypot=String(d.website||'').trim();
 if(honeypot)return json({ok:true},201);
 const categories=['General question','Suggestion','Improvement idea','Report a problem','Farbrengen-related issue','Other'];
 if(!categories.includes(category))return json({error:'Please choose what your message is about.'},400);
 if(name.length>100)return json({error:'Name must be 100 characters or fewer.'},400);
 if(email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return json({error:'Please enter a valid email address or leave it blank.'},400);
 if(subject.length>160)return json({error:'Subject must be 160 characters or fewer.'},400);
 if(message.length<10||message.length>6000)return json({error:'Message must be 10–6,000 characters.'},400);
 const id=crypto.randomUUID(),created=new Date().toISOString();
 await env.DB.prepare("INSERT INTO contact_messages(id,name,email,category,subject,message,page_url,status,created_at) VALUES(?,?,?,?,?,?,?,'open',?)").bind(id,name,email,category,subject,message,pageUrl,created).run();
 await notifyAdmin(env,'contact','New '+category.toLowerCase()+': '+(subject||'Contact message'),'From: '+(name||'Not provided')+' ('+(email||'No reply email provided')+')\nCategory: '+category+'\nSubject: '+(subject||'Not provided')+'\nPage: '+(pageUrl||'Not provided')+'\n\n'+message);
 return json({ok:true,id},201)
}
if(u.pathname==='/api/blog-posts'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,title,author_name,body,published_at FROM blog_posts WHERE status='published' ORDER BY published_at DESC LIMIT 100").all();return json({posts:results})}
if(u.pathname==='/api/blog-posts'&&req.method==='POST'){const d=await body(req),title=String(d.title||'').trim(),author=String(d.author_name||'').trim(),email=String(d.author_email||'').trim(),content=String(d.body||'').trim();if(title.length<5||title.length>140)return json({error:'Title must be 5–140 characters.'},400);if(author.length<2||author.length>80)return json({error:'Please enter your name (2–80 characters).'},400);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return json({error:'Please enter a valid email address.'},400);if(content.length<100||content.length>12000)return json({error:'Article must be 100–12,000 characters.'},400);const id=crypto.randomUUID(),created=new Date().toISOString();await env.DB.prepare("INSERT INTO blog_posts(id,title,author_name,author_email,body,status,created_at) VALUES(?,?,?,?,?,'pending',?)").bind(id,title,author,email,content,created).run();await sendEmail(env,email,'We received your article submission','Hello '+author+',\n\nWe received "'+title+'" and it is awaiting admin review. We will email you when it is approved or if it is not accepted.\n\nWeekday Farbrengen');await notifyAdmin(env,'blog','New blog article submitted: '+title,'Author: '+author+' ('+email+')\nSubmitted: '+created);return json({ok:true,id},201)}
function dateMatchesMeetingDay(date,day){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date||'')))return false;const weekday=new Date(date+'T12:00:00Z').getUTCDay(),expected={Sunday:0,Monday:1,Tuesday:2,Wednesday:3,Thursday:4,'Motzaei Shabbos':6}[day];return expected!==undefined&&weekday===expected}
function isRealDate(date){if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;const [y,m,d]=date.split('-').map(Number),value=new Date(Date.UTC(y,m-1,d));return value.getUTCFullYear()===y&&value.getUTCMonth()===m-1&&value.getUTCDate()===d}
if(u.pathname==='/api/circles'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,place_type,public_location,latitude,longitude,timezone,first_date,day,time,end_time,event_type,end_date,cadence,format,audience,language,separate_gender,description,status FROM circles WHERE status='open' AND creator_status='active' AND audience='Men' AND ((event_type='one_off' AND first_date>=date('now','-1 day')) OR (event_type!='one_off' AND (NULLIF(end_date,'') IS NULL OR end_date>=date('now','-1 day')))) ORDER BY neighborhood,day,time").all();const enriched=await Promise.all(results.map(async c=>{const next=await nextSessionForCircle(c,env);return next?{...c,public_location:sanitizePublicLocation(c.public_location),...next}:null}));return json({circles:enriched.filter(Boolean)})}
if(u.pathname==='/api/circles'&&req.method==='POST'){
 const d=await body(req);if(!['one_off','series'].includes(d.event_type))return json({error:'Choose a one-off event or a recurring series.'},400);const eventType=d.event_type,tz=d.timezone||'America/New_York';try{new Intl.DateTimeFormat('en-US',{timeZone:tz});}catch{return json({error:'We could not recognize the time zone for the selected location. Please choose the public map location again.'},400)}
 if(typeof d.name!=='string'||d.name.trim().length<3||d.name.length>100)return json({error:'Farbrengen name must be 3–100 characters.'},400);if(typeof d.host_name!=='string'||d.host_name.trim().length<2||d.host_name.length>80)return json({error:'Host name must be 2–80 characters.'},400);if(typeof d.email!=='string'||d.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()))return json({error:'Enter a valid host email address.'},400);if(typeof d.neighborhood!=='string'||d.neighborhood.trim().length<2||d.neighborhood.length>120)return json({error:'Neighborhood or city must be 2–120 characters.'},400);if(!['Home','Shul','Community space','Other'].includes(d.place_type))return json({error:'Choose a valid place type.'},400);if(!['Giving','Fire','Learning','Accountability','Gratitude','Mission','Gentle','Mixed'].includes(d.format))return json({error:'Choose a valid farbrengen format.'},400);if(typeof (d.description||'')!=='string'||(d.description||'').length>2000||typeof (d.address||'')!=='string'||(d.address||'').length>300||typeof d.public_location!=='string'||!d.public_location.trim()||d.public_location.length>200)return json({error:'Check the description, private address, and public map location.'},400);if(typeof (d.mashpia||'')!=='string'||(d.mashpia||'').length>100||typeof (d.language||'')!=='string'||(d.language||'').length>60)return json({error:'Check the language and mashpia fields.'},400);if(!['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'].includes(d.day))return json({error:'Choose a permitted weekday or Motzaei Shabbos.'},400);
 if(!dateMatchesMeetingDay(d.first_date,d.day))return json({error:'The first date must fall on the selected meeting day. Please correct the date or weekday.'},400);
 if(eventType==='series'&&!['Weekly','Monthly'].includes(d.cadence))return json({error:'Choose weekly or monthly for a series.'},400);
 if(eventType==='series'&&d.end_date&&(!isRealDate(d.end_date)||d.end_date<d.first_date))return json({error:'A series end date must be a real date on or after its first date.'},400);
 if(eventType==='one_off'&&d.end_date)return json({error:'A one-off event does not need a series end date.'},400);
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(d.time||''))||(d.end_time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(d.end_time))))return json({error:'Enter valid start and end times.'},400);if(d.end_time&&d.end_time===d.time)return json({error:'End time must be different from start time. An earlier end time means the session ends the following day.'},400);
 if(d.audience!=='Men')return json({error:'This platform currently accepts men’s circles only.'},400);
 if(!d.public_location||!Number.isFinite(Number(d.latitude))||!Number.isFinite(Number(d.longitude)))return json({error:'Please provide an approximate public location so the map and local calendar can work.'},400);
 if(!await validDate(d.first_date,env,d.day,d.time,d.latitude,d.longitude,tz))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);
 const userAccount=await accountForRequest(req,env);
 const id=crypto.randomUUID(),managementToken=crypto.randomUUID()+crypto.randomUUID(),tokenHash=await hashToken(managementToken),created=new Date().toISOString();
 await env.DB.prepare("INSERT INTO circles(id,name,neighborhood,place_type,address,public_location,latitude,longitude,timezone,first_date,day,time,end_time,event_type,end_date,cadence,format,audience,language,separate_gender,description,host_name,host_email,mashpia,host_token_hash,status,created_at,owner_account_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,d.name,d.neighborhood,d.place_type,d.address||'',d.public_location,Number(d.latitude),Number(d.longitude),tz,d.first_date,d.day,d.time,d.end_time||null,eventType,eventType==='series'?d.end_date:null,eventType==='series'?d.cadence:'Weekly',d.format,d.audience,d.language||'',0,d.description||'',d.host_name,d.email,d.mashpia||'',tokenHash,'pending',created,userAccount?.id||null).run();
 const manageUrl=new URL('/manage-circle.html',u.origin);manageUrl.searchParams.set('id',id);manageUrl.hash='token='+encodeURIComponent(managementToken);
 await sendEmail(env,d.email,'We received your farbrengen submission', 'Hello '+d.host_name+',\n\nWe received "'+d.name+'" and it is awaiting admin review. We will email you when it is approved or if it needs changes.\n\nPrivate creator management link (save this): '+manageUrl.toString()+'\n\nWeekday Farbrengen');
 await notifyAdmin(env,'circle','New circle submission: '+String(d.name||'Unnamed circle'),'Circle: '+String(d.name||'')+'\nHost: '+String(d.host_name||'')+' ('+String(d.email||'')+')\nLocation: '+String(d.neighborhood||'')+'\nMeeting: '+String(d.day||'')+' '+String(d.time||''));
 return json({ok:true,id,manage_url:manageUrl.toString()},201)
}
if(u.pathname==='/api/join-requests'&&req.method==='POST'){const d=await body(req),email=String(d.email||'').trim();if(!d.circle_id||typeof d.name!=='string'||d.name.trim().length<2||d.name.length>80||typeof (d.message||'')!=='string'||(d.message||'').length>1200)return json({error:'Enter your name (2–80 characters) and a message of 1,200 characters or fewer.'},400);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return json({error:'A valid email is required so we can notify you of the decision.'},400);const circle=await env.DB.prepare("SELECT id,name,host_name,host_email FROM circles WHERE id=? AND status='open' AND creator_status='active' AND audience='Men'").bind(d.circle_id).first();if(!circle)return json({error:'This circle is no longer accepting requests.'},404);const id=crypto.randomUUID(),created=new Date().toISOString();await env.DB.prepare('INSERT INTO join_requests(id,circle_id,name,email,message,status,created_at) VALUES(?,?,?,?,?,?,?)').bind(id,d.circle_id,d.name,email,d.message||'','pending',created).run();const applicantEmailSent=await sendEmail(env,email,'Your farbrengen join request was received','Hello '+d.name+',\n\nYour request to join "'+circle.name+'" has been sent to the host. We will email you when there is a decision.\n\nWeekday Farbrengen');const hostEmailSent=await sendEmail(env,circle.host_email,'New request to join your farbrengen: '+circle.name,'Hello '+circle.host_name+',\n\n'+d.name+' ('+email+') requested to join your farbrengen.\n\nMessage: '+String(d.message||'No message provided')+'\n\nPlease review the request in the Weekday Farbrengen admin area.\n\nWeekday Farbrengen');await notifyAdmin(env,'join','New join request: '+String(d.name),'Applicant: '+String(d.name)+' ('+email+')\nCircle: '+circle.name+'\nHost: '+circle.host_name+' ('+circle.host_email+')\nMessage: '+String(d.message||''));return json({ok:true,email_status:{applicant:applicantEmailSent?'sent':'failed',host:hostEmailSent?'sent':'failed'}},201)}
if(u.pathname==='/api/notifications'&&req.method==='POST'){
 const d=await body(req),email=String(d.email||'').trim();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return json({error:'Enter a valid email address.'},400);
 const token=crypto.randomUUID()+crypto.randomUUID(),tokenHash=await hashToken(token),tokenExpires=new Date(Date.now()+7*24*60*60*1000).toISOString(),manageUrl=new URL('/notification-preferences.html',u.origin);manageUrl.hash='token='+encodeURIComponent(token);
 if(d.action==='manage_link'){
  const existing=await env.DB.prepare('SELECT id FROM notifications WHERE lower(email)=lower(?) LIMIT 1').bind(email).first();
  if(existing){await env.DB.prepare('UPDATE notifications SET manage_token_hash=?,manage_token_expires_at=? WHERE lower(email)=lower(?)').bind(tokenHash,tokenExpires,email).run();await sendEmail(env,email,'Your Weekday Farbrengen email preferences','Use this private link to remove your email address from Weekday Farbrengen notifications: '+manageUrl.toString()+'\n\nIf you did not request this link, you can ignore this email.');}
  return json({ok:true,message:'If that address is subscribed, a private management link has been sent.'});
 }
 const location=String(d.location||'').trim();if(location.length>160)return json({error:'Location must be 160 characters or fewer.'},400);
 const created=new Date().toISOString();
 await env.DB.prepare('INSERT INTO notifications(id,email,location,created_at,manage_token_hash,manage_token_expires_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),email,location,created,tokenHash,tokenExpires).run();
 await env.DB.prepare('UPDATE notifications SET manage_token_hash=?,manage_token_expires_at=? WHERE lower(email)=lower(?)').bind(tokenHash,tokenExpires,email).run();
 const emailSent=await sendEmail(env,email,'Manage your Weekday Farbrengen notifications','You are subscribed to Weekday Farbrengen circle notifications.\n\nTo remove your email address and delete your notification subscription data, use this private link: '+manageUrl.toString()+'\n\nIf you did not sign up, use the link to remove the address.');
 await notifyAdmin(env,'notification_signup','New email notification signup','Email: '+email+'\nLocation: '+(location||'Not provided'));
 return json({ok:true,email_status:emailSent?'sent':'failed'},201)
}
if(u.pathname==='/api/notifications/unsubscribe'&&req.method==='POST'){
 const d=await body(req),token=String(d.token||'').trim();
 if(token.length<32||token.length>100)return json({error:'This private link is invalid or has expired.'},400);
 const tokenHash=await hashToken(token);
 const existing=await env.DB.prepare('SELECT email FROM notifications WHERE manage_token_hash=? AND manage_token_expires_at>? LIMIT 1').bind(tokenHash,new Date().toISOString()).first();
 if(!existing)return json({error:'This private link is invalid or has expired.'},404);
 await env.DB.prepare('DELETE FROM notifications WHERE lower(email)=lower(?)').bind(existing.email).run();
 return json({ok:true,message:'Your email address and notification subscription data have been deleted.'});
}
if(/^\/api\/host\/circles\/[^/]+\/join-requests$/.test(u.pathname)&&req.method==='GET'){const circleId=u.pathname.split('/')[4],token=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'')||u.searchParams.get('token'),circle=await validHostToken(env,circleId,token,req);if(!circle)return json({error:'This private management link is invalid or expired.'},403);const {results:requests=[]}=await env.DB.prepare("SELECT id,name,email,message,created_at FROM join_requests WHERE circle_id=? AND status='pending' ORDER BY created_at").bind(circleId).all();return json({requests})}
if(/^\/api\/host\/circles\/[^/]+\/join-requests\/[^/]+$/.test(u.pathname)&&req.method==='POST'){const parts=u.pathname.split('/'),circleId=parts[4],requestId=parts[6],d=await body(req),token=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'')||d.token,circle=await validHostToken(env,circleId,token,req);if(!circle)return json({error:'This private management link is invalid or expired.'},403);if(circle.status!=='open'||circle.creator_status!=='active')return json({error:'This farbrengen is not currently accepting join-request decisions.'},409);if(!['approved','rejected'].includes(d.status))return json({error:'Choose approve or decline.'},400);const request=await env.DB.prepare("SELECT j.id,j.name,j.email,j.status,c.name circle_name,c.host_name,c.address,c.neighborhood,c.public_location,c.day,c.time,c.end_time FROM join_requests j JOIN circles c ON c.id=j.circle_id WHERE j.id=? AND j.circle_id=? AND j.status='pending'").bind(requestId,circleId).first();if(!request)return json({error:'Request not found or already handled.'},404);const updated=await env.DB.prepare("UPDATE join_requests SET status=? WHERE id=? AND circle_id=? AND status='pending'").bind(d.status,requestId,circleId).run();if(!updated.meta?.changes)return json({error:'Request not found or already handled.'},409);const location=[request.address,request.neighborhood].filter(Boolean).join(', ')||request.public_location||'The host will contact you with location details.';const details=[request.day,request.time+(request.end_time?'–'+request.end_time:'')].filter(Boolean).join(' · ');const decisionText=d.status==='approved'?'Your request to join "'+request.circle_name+'" was approved.\n\nMeeting location: '+location+(details?'\nMeeting time: '+details:''):'Your request to join "'+request.circle_name+'" was declined.';const emailSent=await sendEmail(env,request.email,'Your farbrengen join request was '+d.status,'Hello '+request.name+',\n\n'+decisionText+'\n\nWeekday Farbrengen');await notifyAdmin(env,'host_join_'+d.status,'Host '+d.status+' a join request: '+request.circle_name,'Host: '+circle.host_name+' ('+circle.host_email+')\nApplicant: '+request.name+' ('+request.email+')\nRequest: '+requestId);return json({ok:true,status:d.status,email_status:emailSent?'sent':'failed'})}
if(u.pathname.startsWith('/api/host/circles/')&&req.method==='GET'){const id=u.pathname.split('/').pop(),token=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'')||u.searchParams.get('token'),circle=await validHostToken(env,id,token,req);if(!circle)return json({error:'This private management link is invalid or expired.'},403);return json({circle})}
if(u.pathname.startsWith('/api/host/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req),token=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'')||d.token,circle=await validHostToken(env,id,token,req);if(!circle)return json({error:'This private management link is invalid or expired.'},403);if(d.action){const current=circle.creator_status||'active';let next,title,description;if(d.action==='suspend'){if(current!=='active'||!['open','full'].includes(circle.status))return json({error:'Only an approved active farbrengen can be suspended.'},409);next='suspended';title='Farbrengen suspended: '+circle.name;description='The creator temporarily suspended this farbrengen. It is hidden from the public directory and calendar.'}else if(d.action==='reactivate'){if(current!=='suspended')return json({error:'Only a suspended farbrengen can be reactivated.'},409);next='active';title='Farbrengen reactivated: '+circle.name;description='The creator reactivated this farbrengen. It is visible in the public directory and calendar again.'}else if(d.action==='cancel'){if(current==='cancelled')return json({error:'This farbrengen has already been cancelled.'},409);next='cancelled';title='Farbrengen cancelled: '+circle.name;description='The creator cancelled this farbrengen. It is permanently removed from public listings.'}else return json({error:'Unknown farbrengen action.'},400);await env.DB.prepare('UPDATE circles SET creator_status=? WHERE id=?').bind(next,id).run();await notifyAdmin(env,'creator_'+d.action,title,'Creator: '+circle.host_name+' ('+circle.host_email+')\nCircle ID: '+id+'\n'+description);await sendEmail(env,circle.host_email,'Your farbrengen was '+(d.action==='suspend'?'suspended':d.action==='reactivate'?'reactivated':'cancelled'),'Hello '+circle.host_name+',\n\n'+description+'\n\nWeekday Farbrengen');return json({ok:true,creator_status:next})}const allowed=['name','neighborhood','place_type','address','public_location','latitude','longitude','timezone','first_date','day','time','end_time','event_type','end_date','cadence','format','language','description'];const changes={};for(const key of allowed)if(d.changes&&Object.prototype.hasOwnProperty.call(d.changes,key)&&d.changes[key]!==circle[key])changes[key]=d.changes[key];if(changes.first_date==='')delete changes.first_date;if(!Object.keys(changes).length)return json({error:'No changes were entered.'},400);
 const effective={...circle,...changes},validDays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'],validFormats=['Giving','Fire','Learning','Accountability','Gratitude','Mission','Gentle','Mixed'],validPlaces=['Home','Shul','Community space','Other'];
 if(typeof effective.name!=='string'||effective.name.trim().length<3||effective.name.length>100)return json({error:'Farbrengen name must be 3–100 characters.'},400);
 if(typeof effective.neighborhood!=='string'||effective.neighborhood.trim().length<2||effective.neighborhood.length>120)return json({error:'Neighborhood or city must be 2–120 characters.'},400);
 if(!validDays.includes(effective.day))return json({error:'Choose a permitted weekday or Motzaei Shabbos.'},400);
 if(!validFormats.includes(effective.format)||!validPlaces.includes(effective.place_type))return json({error:'Choose a valid farbrengen format and place type.'},400);
 if(typeof effective.address!=='string'||effective.address.length>300||typeof effective.public_location!=='string'||!effective.public_location.trim()||effective.public_location.length>200)return json({error:'Check the private address and public map location.'},400);
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(effective.time||''))||(effective.end_time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(effective.end_time))))return json({error:'Enter valid start and end times.'},400);
 if(effective.end_time&&effective.end_time===effective.time)return json({error:'End time must be different from start time.'},400);
 if(!['series','one_off'].includes(effective.event_type)|| (effective.event_type==='series'&&!['Weekly','Monthly'].includes(effective.cadence)))return json({error:'Choose a valid event type and recurrence.'},400);
 if(effective.event_type==='one_off'&&effective.end_date)return json({error:'A one-off event cannot have a series end date.'},400);
 if(effective.end_date&&(!isRealDate(effective.end_date)||effective.end_date<effective.first_date))return json({error:'Series end date must be a valid date on or after the first date.'},400);
 if(typeof effective.description!=='string'||effective.description.length>2000)return json({error:'Description must be 2,000 characters or fewer.'},400);
 try{new Intl.DateTimeFormat('en-US',{timeZone:effective.timezone})}catch{return json({error:'Choose a valid IANA time zone.'},400)}
 const lat=Number(effective.latitude),lon=Number(effective.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return json({error:'Choose a valid public map location.'},400);
 if(['first_date','day','time','timezone','latitude','longitude','event_type','cadence','end_date'].some(k=>Object.prototype.hasOwnProperty.call(changes,k))){if(!dateMatchesMeetingDay(effective.first_date,effective.day))return json({error:'The first date must fall on the selected meeting day.'},400);if(!await validDate(effective.first_date,env,effective.day,effective.time,effective.latitude,effective.longitude,effective.timezone))return json({error:'This date is not available for a weekday farbrengen. Please choose another date.'},400)}
 const proposedStartDate=Object.prototype.hasOwnProperty.call(changes,'first_date')?changes.first_date:circle.first_date,proposedDay=Object.prototype.hasOwnProperty.call(changes,'day')?changes.day:circle.day;
 if(!dateMatchesMeetingDay(proposedStartDate,proposedDay))return json({error:'The first date must fall on the selected meeting day. Please correct the date or weekday.'},400);const effectiveStart=changes.time||circle.time,effectiveEnd=Object.prototype.hasOwnProperty.call(changes,'end_time')?changes.end_time:circle.end_time;if(effectiveEnd&&effectiveEnd===effectiveStart)return json({error:'End time must be different from start time. An earlier end time means the session ends the following day.'},400);const requestId=crypto.randomUUID(),created=new Date().toISOString();await env.DB.prepare("INSERT INTO circle_change_requests(id,circle_id,changes_json,status,created_at) VALUES(?,?,?,'pending',?)").bind(requestId,id,JSON.stringify(changes),created).run();await notifyAdmin(env,'circle_change','Farbrengen change requested: '+circle.name,'Creator: '+circle.host_name+' ('+circle.host_email+')\nCircle ID: '+id+'\nRequested changes: '+JSON.stringify(changes));await sendEmail(env,circle.host_email,'Your farbrengen change request was received','Hello '+circle.host_name+',\n\nYour requested changes to "'+circle.name+'" have been sent to the admin for review. We will email you after a decision.\n\nWeekday Farbrengen');return json({ok:true,request_id:requestId},201)}
if(u.pathname.startsWith('/api/admin/')){if(!await admin(req,env))return json({error:'Admin authorization required.'},401);
 const adminCostResponse=await handleAdminCostRoute({request:req,env,json,body});if(adminCostResponse)return adminCostResponse;
 const adminMediaIssueResponse=await handleAdminMediaAccountIssueRoute({request:req,env,json,body,sendEmail});if(adminMediaIssueResponse)return adminMediaIssueResponse;
 const mediaStorageAdminResponse=await handleMediaStorageAdminRoute({request:req,env,json,body,sendEmail});if(mediaStorageAdminResponse)return mediaStorageAdminResponse;
if(u.pathname.startsWith('/api/admin/contact-messages/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['open','resolved'].includes(d.status))return json({error:'Choose open or resolved.'},400);const result=await env.DB.prepare('UPDATE contact_messages SET status=? WHERE id=?').bind(d.status,id).run();if(!result.meta?.changes)return json({error:'Contact message not found.'},404);return json({ok:true})}
if(u.pathname==='/api/admin/overview'&&req.method==='GET'){const {results:pending=[]}=await env.DB.prepare("SELECT id,name,neighborhood,host_name,host_email,day,time,end_time,event_type,end_date,cadence,public_location,created_at FROM circles WHERE status='pending' AND creator_status!='cancelled' ORDER BY created_at").all();const {results:managed_circles=[]}=await env.DB.prepare("SELECT id,name,neighborhood,host_name,host_email,day,time,end_time,event_type,end_date,cadence,public_location,status,creator_status,created_at FROM circles WHERE status IN ('open','full') ORDER BY status,name").all();const {results:listing_candidates=[]}=await env.DB.prepare("SELECT id,name,day,time,timezone,first_date,end_date,cadence,event_type,audience,status,creator_status,latitude,longitude,date('now','-1 day') AS public_api_cutoff FROM circles WHERE status='open' AND creator_status='active' AND audience='Men' ORDER BY name").all();const circle_listing_diagnostics=await Promise.all(listing_candidates.map(c=>diagnoseCircleListing(c,env)));const {results:joins=[]}=await env.DB.prepare("SELECT j.id,j.circle_id,j.name,j.message,j.created_at,c.name circle_name,c.host_name,c.host_email FROM join_requests j JOIN circles c ON c.id=j.circle_id WHERE j.status='pending' ORDER BY j.created_at").all();const {results:notifications=[]}=await env.DB.prepare('SELECT id,type,title,details,created_at,read_at FROM admin_notifications ORDER BY created_at DESC').all();const {results:scheduled_jobs=[]}=await env.DB.prepare('SELECT id,source,job_name,status,scheduled_at,started_at,finished_at,duration_ms,details_json,created_at FROM scheduled_job_runs ORDER BY created_at DESC LIMIT 200').all();const {results:contact_messages=[]}=await env.DB.prepare('SELECT id,name,email,category,subject,message,page_url,status,created_at FROM contact_messages ORDER BY created_at DESC LIMIT 100').all();const {results:pending_blog_posts=[]}=await env.DB.prepare("SELECT id,title,author_name,author_email,body,created_at FROM blog_posts WHERE status='pending' ORDER BY created_at").all();const {results:pending_circle_changes=[]}=await env.DB.prepare("SELECT r.id,r.circle_id,r.changes_json,r.created_at,c.name circle_name,c.host_name,c.host_email FROM circle_change_requests r JOIN circles c ON c.id=r.circle_id WHERE r.status='pending' ORDER BY r.created_at").all();const {results:pending_storage_requests=[]}=await env.DB.prepare("SELECT r.id,r.reason,r.requested_bytes,r.created_at,a.email_normalized FROM media_storage_requests r JOIN media_accounts a ON a.id=r.account_id WHERE r.status='pending' ORDER BY r.created_at").all();const {results:pending_account_issues=[]}=await env.DB.prepare("SELECT id,account_id,account_email_snapshot,category,notes,status,created_at,updated_at,resolved_at FROM media_account_issues ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,created_at DESC").all();const {results:livestream_payment_issues=[]}=await env.DB.prepare("SELECT b.id,b.status,b.started_at,b.ended_at,b.initial_payment_status,b.initial_payment_cents,b.initial_payment_ref,b.final_payment_status,b.final_payment_cents,b.final_payment_ref,b.final_payment_requires_action,b.final_payment_attempted_at,b.provider_shutdown_status,b.mux_shutdown_status,b.realtimekit_shutdown_status,b.realtimekit_host_revocation_status,b.recording_import_status,b.recording_import_attempts,b.recording_import_lease_until,b.recording_import_error_code,b.mux_asset_cleanup_status,b.provider_provisioning_lease_until,b.updated_at,a.email_normalized FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id WHERE (b.started_at IS NOT NULL AND b.status IN ('ending','ended','failed') AND (b.initial_payment_status='refunded' OR b.final_payment_status IN ('not_started','pending','failed','refunded'))) OR (b.status IN ('failed','expired') AND b.started_at IS NULL AND b.initial_payment_status IN ('pending','succeeded')) OR (b.status IN ('ending','failed','ended','cancelled','expired') AND (b.mux_shutdown_status='pending' OR b.realtimekit_shutdown_status='pending' OR b.realtimekit_host_revocation_status='pending')) OR (b.status='ending' AND b.recording_choice IN ('private','public') AND b.recording_import_status IN ('pending','failed','importing')) OR (b.status='ended' AND b.mux_asset_id IS NOT NULL AND b.mux_asset_cleanup_status='pending') ORDER BY b.updated_at DESC LIMIT 100").all();const metrics={active_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE status='open' AND creator_status='active' AND audience='Men'").first()).n,new_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE created_at>=date('now','-30 day')").first()).n,pending_joins:joins.length,unread_notifications:notifications.filter(n=>!n.read_at).length};return json({pending,managed_circles,circle_listing_diagnostics,joins,notifications,scheduled_jobs,contact_messages,pending_blog_posts,pending_circle_changes,pending_storage_requests,pending_account_issues,livestream_payment_issues,metrics,email_configured:!!(env.RESEND_API_KEY&&env.ADMIN_EMAIL&&env.NOTIFICATION_FROM),sender_configured:!!env.NOTIFICATION_FROM,excluded_dates:await setting(env,'excluded_dates',[]),allow_motzaei:await setting(env,'allow_motzaei',true)})}
if(u.pathname.startsWith('/api/admin/blog-posts/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['published','rejected'].includes(d.status))return json({error:'Invalid blog post decision.'},400);const post=await env.DB.prepare('SELECT title,author_name,author_email FROM blog_posts WHERE id=? AND status=\'pending\'').bind(id).first();if(!post)return json({error:'Pending blog post not found or already reviewed.'},404);const publishedAt=d.status==='published'?new Date().toISOString():null;await env.DB.prepare("UPDATE blog_posts SET status=?,published_at=? WHERE id=? AND status='pending'").bind(d.status,publishedAt,id).run();await sendEmail(env,post.author_email,'Your article was '+(d.status==='published'?'approved':'not approved'),'Hello '+post.author_name+',\n\nYour article "'+post.title+'" was '+(d.status==='published'?'approved and published':'not approved for publication')+'.\n\nWeekday Farbrengen');return json({ok:true})}
if(u.pathname.startsWith('/api/admin/circles/')&&u.pathname.endsWith('/manage-link')&&req.method==='POST'){const id=u.pathname.split('/').slice(-2,-1)[0],circle=await env.DB.prepare('SELECT name,host_name,host_email FROM circles WHERE id=?').bind(id).first();if(!circle)return json({error:'Circle not found.'},404);const token=crypto.randomUUID()+crypto.randomUUID(),tokenHash=await hashToken(token),url=new URL('/manage-circle.html',u.origin);url.searchParams.set('id',id);url.hash='token='+encodeURIComponent(token);await env.DB.prepare('UPDATE circles SET host_token_hash=? WHERE id=?').bind(tokenHash,id).run();const sent=await sendEmail(env,circle.host_email,'Your private farbrengen management link','Hello '+circle.host_name+',\n\nUse this private link to request updates to "'+circle.name+'": '+url.toString()+'\n\nKeep this link private.\n\nWeekday Farbrengen');return json({ok:true,email_sent:sent})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='DELETE'){const id=u.pathname.split('/').pop();const circle=await env.DB.prepare('SELECT id FROM circles WHERE id=?').bind(id).first();if(!circle)return json({error:'Circle not found.'},404);const broadcast=await env.DB.prepare('SELECT id,status FROM live_broadcasts WHERE circle_id=? LIMIT 1').bind(id).first();if(broadcast)return json({error:'This circle is linked to a livestream record ('+broadcast.status+'). Preserve the livestream record and hide or revoke the circle instead of deleting it.'},409);await env.DB.batch([env.DB.prepare('DELETE FROM join_requests WHERE circle_id=?').bind(id),env.DB.prepare('DELETE FROM circle_change_requests WHERE circle_id=?').bind(id),env.DB.prepare('DELETE FROM circles WHERE id=?').bind(id)]);return json({ok:true})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','open','rejected','full'].includes(d.status))return json({error:'Invalid status'},400);const circle=await env.DB.prepare('SELECT name,host_name,host_email FROM circles WHERE id=?').bind(id).first();if(!circle)return json({error:'Circle not found.'},404);const status=d.status==='approved'?'open':d.status;await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();if(d.status==='approved'||d.status==='rejected')await sendEmail(env,circle.host_email,'Your farbrengen submission was '+(d.status==='approved'?'approved':'not approved'),'Hello '+circle.host_name+',\n\nYour farbrengen "'+circle.name+'" was '+(d.status==='approved'?'approved and is now listed publicly':'not approved for listing')+'.\n\nWeekday Farbrengen');return json({ok:true})}
if(u.pathname.startsWith('/api/admin/join-requests/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','rejected'].includes(d.status))return json({error:'Invalid status'},400);const request=await env.DB.prepare("SELECT j.name,j.email,c.name circle_name,c.host_name,c.address,c.public_location,c.neighborhood,c.place_type FROM join_requests j JOIN circles c ON c.id=j.circle_id WHERE j.id=? AND j.status='pending'").bind(id).first();if(!request)return json({error:'Request not found or already handled.'},404);const updated=await env.DB.prepare("UPDATE join_requests SET status=? WHERE id=? AND status='pending'").bind(d.status,id).run();if(!updated.meta?.changes)return json({error:'Request not found or already handled.'},404);const location=[request.address,request.neighborhood].filter(Boolean).join(', ')||request.public_location||'The host will contact you with location details.';const decisionText=d.status==='approved'?'Your request to join "'+request.circle_name+'" was approved.\n\nMeeting location: '+location:'Your request to join "'+request.circle_name+'" was rejected.';const emailSent=await sendEmail(env,request.email,'Your farbrengen join request was '+d.status,'Hello '+request.name+',\n\n'+decisionText+'\n\nWeekday Farbrengen');return json({ok:true,email_status:emailSent?'sent':'failed'})}
if(u.pathname.startsWith('/api/admin/circle-changes/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','rejected'].includes(d.status))return json({error:'Invalid change decision.'},400);const reqRow=await env.DB.prepare("SELECT r.circle_id,r.changes_json,c.name,c.host_name,c.host_email FROM circle_change_requests r JOIN circles c ON c.id=r.circle_id WHERE r.id=? AND r.status='pending'").bind(id).first();if(!reqRow)return json({error:'Pending change request not found.'},404);if(d.status==='approved'){const changes=JSON.parse(reqRow.changes_json),allowed=['name','neighborhood','place_type','address','public_location','latitude','longitude','timezone','first_date','day','time','end_time','event_type','end_date','cadence','format','language','description'],keys=Object.keys(changes).filter(k=>allowed.includes(k));if(keys.length){const sql='UPDATE circles SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?';await env.DB.prepare(sql).bind(...keys.map(k=>k==='end_date'&&!changes[k]?null:changes[k]),reqRow.circle_id).run()}}await env.DB.prepare('UPDATE circle_change_requests SET status=?,reviewed_at=? WHERE id=?').bind(d.status,new Date().toISOString(),id).run();await sendEmail(env,reqRow.host_email,'Your farbrengen change request was '+d.status,'Hello '+reqRow.host_name+',\n\nYour requested changes to "'+reqRow.name+'" were '+d.status+'.'+(d.status==='approved'?' The public listing has been updated.':' The current listing remains unchanged.')+'\n\nWeekday Farbrengen');return json({ok:true})}
if(u.pathname.startsWith('/api/admin/notifications/')&&req.method==='POST'){const id=u.pathname.split('/').pop();await env.DB.prepare('UPDATE admin_notifications SET read_at=? WHERE id=?').bind(new Date().toISOString(),id).run();return json({ok:true})}
if(u.pathname.startsWith('/api/admin/notifications/')&&req.method==='DELETE'){const id=u.pathname.split('/').pop();const result=await env.DB.prepare('DELETE FROM admin_notifications WHERE id=?').bind(id).run();if(!result.meta?.changes)return json({error:'Notification not found.'},404);return json({ok:true})}
if(u.pathname==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);const dates=d.excluded_dates;if(!Array.isArray(dates)||dates.length>500||dates.some(x=>typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x+'T00:00:00Z'))||new Date(x+'T00:00:00Z').toISOString().slice(0,10)!==x))return json({error:'Excluded dates must be real dates in YYYY-MM-DD format (maximum 500).'},400);if(typeof d.allow_motzaei!=='boolean')return json({error:'Motzaei Shabbos setting must be true or false.'},400);await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('excluded_dates',?)").bind(JSON.stringify([...new Set(dates)])).run();await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('allow_motzaei',?)").bind(JSON.stringify(d.allow_motzaei)).run();return json({ok:true})}
}
const contentResponse=await handleContentRoute(req,env,u,admin);if(contentResponse)return contentResponse;
if(u.pathname==='/control-room-access-7f3c9a'&&req.method==='GET'){const assetUrl=new URL('/admin-access.html',u.origin);const response=await env.ASSETS.fetch(new Request(assetUrl,req));const headers=new Headers(response.headers);headers.set('X-Robots-Tag','noindex, nofollow, noarchive');return secureResponse(new Response(response.body,{status:response.status,statusText:response.statusText,headers}))}
return secureResponse(await env.ASSETS.fetch(req))}catch(e){if(e?.status===400)return json({error:'Invalid JSON request body.'},400);if(e?.status===413)return json({error:'Request body is too large.'},413);if(e?.status===415)return json({error:'Send this request as JSON.'},415);console.error('Weekday Farbrengen request failed',e);return json({error:'Server error.'},500)}}}