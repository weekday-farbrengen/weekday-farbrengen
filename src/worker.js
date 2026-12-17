import {HebrewCalendar, Location, Zmanim, flags, getSedra} from '@hebcal/core';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const body=async r=>{try{return await r.json()}catch{return {}}};
function streetPattern(value){
 const escaped=String(value||'').trim().replace(/([\\^$.*+?()[\]{}|])/g,'\\$1').replace(/\s+/g,'\\s+');
 const suffixes=[[/\bStreet$/i,'(?:Street|St)'],[/\bAvenue$/i,'(?:Avenue|Ave)'],[/\bBoulevard$/i,'(?:Boulevard|Blvd)'],[/\bRoad$/i,'(?:Road|Rd)'],[/\bDrive$/i,'(?:Drive|Dr)'],[/\bPlace$/i,'(?:Place|Pl)'],[/\bLane$/i,'(?:Lane|Ln)']];
 for(const [re,alt] of suffixes)if(re.test(escaped))return '^'+escaped.replace(re,alt)+'$';
 return '^'+escaped+'$';
}
function regionalOverpass(lat,lon){
 if(lat>=-5&&lat<=35&&lon>=-120&&lon<=-60)return 'https://ovp.dresel.systems/api-ca/interpreter';
 if(lat< -5&&lat>=-60&&lon>=-100&&lon<=-30)return 'https://ovp.dresel.systems/api-sa/interpreter';
 if(lat>=-40&&lat<=40&&lon>=-25&&lon<=55)return 'https://ovp.dresel.systems/api-af/interpreter';
 if(lat>=-50&&lat< -10&&lon>=110&&lon<=180)return 'https://ovp.dresel.systems/api-oc/interpreter';
 if(lat>=34&&lat<=85&&lon>=-25&&lon<45)return 'https://ovp.dresel.systems/api/interpreter';
 if(lat>=-15&&lat<=80&&lon>=45&&lon<=180)return 'https://ovp.dresel.systems/api-as/interpreter';
 return 'https://ovp.dresel.systems/api-na/interpreter';
}
async function lookupIntersections(data){
 const a=String(data.streetA||'').trim(),b=String(data.streetB||'').trim();
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(!a||!b||a.length>120||b.length>120||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Please select two streets and a valid city or neighborhood.');
 // Keep the search tightly anchored to the selected city/neighborhood.
 // Broad bounding boxes make generic street names expensive and trigger provider throttling.
 const bbox=[lat-.02,lon-.025,lat+.02,lon+.025].join(',');
 const query='[out:json][timeout:8];way( '+bbox+' )["highway"]["name"~"^'+streetPattern(a)+'$",i]->.a;way( '+bbox+' )["highway"]["name"~"^'+streetPattern(b)+'$",i]->.b;node(w.a)(w.b);out body;';
 // Use the regional global-data service first, then independent global instances.
 // Do not rely on the overloaded legacy overpass.kumi.systems hostname.
 const endpoints=[...new Set([
  regionalOverpass(lat,lon),
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter'
 ])];
 let last='The worldwide street map services are temporarily unavailable.',answered=false,rateLimited=false;
 for(const endpoint of endpoints){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(endpoint,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Accept':'application/json','Referer':'https://weekday-farbrengen.farbrengen.workers.dev/'},body:'data='+encodeURIComponent(query)});
   if(response.status===429){rateLimited=true;last='A map provider is rate-limiting requests.';continue}
   if(!response.ok){last='A map provider returned HTTP '+response.status+'.';continue}
   answered=true;
   const result=await response.json();
   const points=(result.elements||[]).filter(x=>x.type==='node'&&Number.isFinite(x.lat)&&Number.isFinite(x.lon)).map(x=>({lat:x.lat,lon:x.lon}));
   if(points.length)return points;
   last='No exact crossing was found in the available map data.';
  }catch(error){last=error.name==='AbortError'?'A worldwide map provider timed out.':'A worldwide map provider could not be reached.'}
  finally{clearTimeout(timer)}
 }
 if(answered)return [];
 if(rateLimited)throw new Error('The worldwide map providers are temporarily rate-limited. Please try again shortly.');
 throw new Error(last);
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
async function validDate(dateStr,env,day,time,latitude,longitude,tzid='America/New_York'){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)||!/^\d{2}:\d{2}$/.test(time||''))return false;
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

async function notifyAdmin(env,type,title,details){
 const id=crypto.randomUUID(),created=new Date().toISOString();
 await env.DB.prepare('INSERT INTO admin_notifications(id,type,title,details,created_at) VALUES(?,?,?,?,?)').bind(id,type,title,details,created).run();
 if(env.RESEND_API_KEY&&env.ADMIN_EMAIL){
  try{await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:env.NOTIFICATION_FROM||'Weekday Farbrengen <onboarding@resend.dev>',to:[env.ADMIN_EMAIL],subject:'Weekday Farbrengen: '+title,text:details+'\\n\\nReceived: '+created})})}catch{}
 }
}

async function admin(req,env){const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();return !!configured&&supplied==='Bearer '+configured}
export default {async fetch(req,env){const u=new URL(req.url);try{
if(u.pathname==='/api/calendar-export'&&req.method==='GET'){
 const {results:rows=[]}=await env.DB.prepare("SELECT id,name,day,time,cadence,first_date,latitude,longitude,timezone,format FROM circles WHERE status='open' ORDER BY neighborhood,day,time").all();
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 const escapeIcs=v=>String(v||'').replaceAll('\\','\\\\').replaceAll(';','\\;').replaceAll(',','\\,').replaceAll('\n','\\n');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Weekday Farbrengen//EN','CALSCALE:GREGORIAN'];
 for(const c of rows){
  if(!c.first_date||!c.time||!c.timezone)continue;
  let d=new Date(c.first_date+'T12:00:00Z');
  const ordinal=Math.ceil(d.getUTCDate()/7),weekday=d.getUTCDay();
  let added=0;
  for(let i=0;i<60&&added<12;i++){
   const ds=d.toISOString().slice(0,10);
   if(await validDate(ds,env,c.day,c.time,c.latitude,c.longitude,c.timezone)){
    const start=localTimeAsDate(ds,c.time,c.timezone),end=new Date(start.getTime()+90*60000);
    const fmt=x=>x.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
    lines.push('BEGIN:VEVENT','UID:'+c.id+'-'+ds+'@weekday-farbrengen','DTSTAMP:'+stamp,'DTSTART:'+fmt(start),'DTEND:'+fmt(end),'SUMMARY:'+escapeIcs(c.name),'DESCRIPTION:'+escapeIcs((c.format||'Farbrengen')+' farbrengen'),'END:VEVENT');
    added++;
   }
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
 return new Response(lines.join('\r\n'),{headers:{'content-type':'text/calendar; charset=utf-8','content-disposition':'attachment; filename="weekday-farbrengen.ics"','cache-control':'no-store'}});
}
if(u.pathname==='/api/calendar'&&req.method==='GET'){'),'DESCRIPTION:'+String(c.format||'Farbrengen')+' farbrengen','END:VEVENT');added++;}if(c.cadence==='Weekly')d.setUTCDate(d.getUTCDate()+7);else{const y=d.getUTCFullYear(),m=d.getUTCMonth()+1;const next=new Date(Date.UTC(y,m,1,12));const shift=(weekday-next.getUTCDay()+7)%7;next.setUTCDate(1+shift+7*(ordinal-1));if(next.getUTCMonth()!==((m)%12))next.setUTCDate(next.getUTCDate()-7);d=next;}}}lines.push('END:VCALENDAR');return new Response(lines.join('\\r\\n'),{headers:{'content-type':'text/calendar; charset=utf-8','content-disposition':'attachment; filename="weekday-farbrengen.ics"','cache-control':'no-store'}})}
if(u.pathname==='/api/calendar'&&req.method==='GET'){const lat=Number(u.searchParams.get('lat')),lon=Number(u.searchParams.get('lon')),tzid=String(u.searchParams.get('tz')||'America/New_York');const dateStr=u.searchParams.get('date')||new Intl.DateTimeFormat('en-CA',{timeZone:tzid}).format(new Date());if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return json({error:'Valid coordinates are required.'},400);try{new Intl.DateTimeFormat('en-US',{timeZone:tzid});}catch{return json({error:'Choose a valid IANA time zone, such as America/New_York.'},400)}const [yy,mm,dd]=dateStr.split('-').map(Number);const noon=new Date(Date.UTC(yy,mm-1,dd,12));const loc=new Location(lat,lon,false,tzid,'Selected circle','');const requestedTime=String(u.searchParams.get('time')||'12:00');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(requestedTime))return json({error:'Invalid local time.'},400);const instant=localTimeAsDate(dateStr,requestedTime,tzid);const hd=Zmanim.makeSunsetAwareHDate(loc,instant,false);const events=HebrewCalendar.getHolidaysOnDate(hd,false)||[];const sedra=getSedra(hd.getFullYear(),false).lookup(hd);const yoma=[{month:8,day:20,name:'Birthday of the Rebbe Rashab'},{month:9,day:9,name:'Birthday of the Mitteler Rebbe'},{month:9,day:10,name:'Liberation of the Mitteler Rebbe'},{month:9,day:14,name:'Wedding of the Rebbe and Rebbetzin'},{month:9,day:19,name:'Yud-Tes Kislev — liberation of the Alter Rebbe'},{month:10,day:5,name:'Didan Notzach'},{month:10,day:24,name:'Yud-Daled Teves — histalkus of the Alter Rebbe'},{month:11,day:10,name:'Yud Shevat — histalkus of the Frierdiker Rebbe / acceptance of nesius'},{month:1,day:11,name:'Birthday of the Rebbe'},{month:4,day:3,name:'Gimmel Tammuz'},{month:4,day:12,name:'Yud-Beis Tammuz'},{month:4,day:13,name:'Yud-Gimmel Tammuz'},{month:6,day:18,name:'Chai Elul'}].filter(x=>x.month===hd.getMonth()&&x.day===hd.getDate()).map(x=>x.name);return json({gregorian:dateStr,hebrew:hd.toString(),hebrewYear:hd.getFullYear(),parsha:(sedra?.parsha||[]).join('–')||null,observances:events.map(e=>e.render('en')),chassidicDates:yoma,note:'Hebrew date uses the selected location and its local sunset. Parsha follows the Diaspora schedule.'})}
if(u.pathname==='/api/location/intersections'&&req.method==='POST'){const d=await body(req);try{return json({points:await lookupIntersections(d,env)})}catch(e){return json({error:e.message||'Location lookup failed.'},503)}}
if(u.pathname==='/api/circles'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,place_type,public_location,latitude,longitude,timezone,first_date,day,time,cadence,format,audience,language,separate_gender,description,status FROM circles WHERE status='open' ORDER BY neighborhood,day,time").all();return json({circles:results})}
if(u.pathname==='/api/circles'&&req.method==='POST'){const d=await body(req);if(!['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'].includes(d.day))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);if(!['Weekly','Monthly'].includes(d.cadence))return json({error:'Choose weekly or monthly.'},400);if(!d.public_location||!Number.isFinite(Number(d.latitude))||!Number.isFinite(Number(d.longitude)))return json({error:'Please provide an approximate public location so the map and local calendar can work.'},400);if(!await validDate(d.first_date,env,d.day,d.time,d.latitude,d.longitude,d.timezone||'America/New_York'))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO circles(id,name,neighborhood,place_type,address,public_location,latitude,longitude,timezone,first_date,day,time,cadence,format,audience,language,separate_gender,description,host_name,host_email,mashpia,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,d.name,d.neighborhood,d.place_type,d.address||'',d.public_location,Number(d.latitude),Number(d.longitude),d.timezone||'America/New_York',d.first_date,d.day,d.time,d.cadence,d.format,d.audience,d.language||'',d.separate_gender?1:0,d.description||'',d.host_name,d.email,d.mashpia||'', 'pending',new Date().toISOString()).run();await notifyAdmin(env,'circle','New circle submission: '+String(d.name||'Unnamed circle'), 'Circle: '+String(d.name||'')+'\\nHost: '+String(d.host_name||'')+' ('+String(d.email||'')+')\\nLocation: '+String(d.neighborhood||'')+'\\nMeeting: '+String(d.day||'')+' '+String(d.time||''));return json({ok:true,id},201)}
if(u.pathname==='/api/join-requests'&&req.method==='POST'){const d=await body(req);if(!d.circle_id||!String(d.name||'').trim())return json({error:'Circle and name are required.'},400);const circle=await env.DB.prepare("SELECT id,name FROM circles WHERE id=? AND status='open'").bind(d.circle_id).first();if(!circle)return json({error:'This circle is no longer accepting requests.'},404);const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO join_requests(id,circle_id,name,message,status,created_at) VALUES(?,?,?,?,?,?)').bind(id,d.circle_id,d.name,d.message||'','pending',new Date().toISOString()).run();await notifyAdmin(env,'join','New join request: '+String(d.name), 'Applicant: '+String(d.name)+'\\nCircle: '+circle.name+'\\nMessage: '+String(d.message||''));return json({ok:true},201)}
if(u.pathname==='/api/notifications'&&req.method==='POST'){const d=await body(req);await env.DB.prepare('INSERT INTO notifications(id,email,location,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),d.email,d.location,new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/admin-diagnostic'&&req.method==='GET'){const configured=String(env.ADMIN_TOKEN||'').trim();const authorization=String(req.headers.get('authorization')||'').trim();const supplied=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';return json({secretConfigured:!!configured,authorizationPresent:!!authorization,bearerScheme:authorization.startsWith('Bearer '),tokenMatches:!!configured&&!!supplied&&supplied===configured})}
if(u.pathname.startsWith('/api/admin/')){if(!await admin(req,env))return json({error:'Admin authorization required.'},401);
if(u.pathname==='/api/admin/overview'&&req.method==='GET'){const {results:pending=[]}=await env.DB.prepare("SELECT id,name,neighborhood,host_name,host_email,day,time,cadence,public_location,created_at FROM circles WHERE status='pending' ORDER BY created_at").all();const {results:joins=[]}=await env.DB.prepare("SELECT j.id,j.circle_id,j.name,j.message,j.created_at,c.name circle_name,c.host_name,c.host_email FROM join_requests j JOIN circles c ON c.id=j.circle_id WHERE j.status='pending' ORDER BY j.created_at").all();const {results:notifications=[]}=await env.DB.prepare('SELECT id,type,title,details,created_at,read_at FROM admin_notifications ORDER BY created_at DESC LIMIT 100').all();const metrics={active_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE status='open'").first()).n,new_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE created_at>=date('now','-30 day')").first()).n,pending_joins:joins.length,unread_notifications:notifications.filter(n=>!n.read_at).length};return json({pending,joins,notifications,metrics,excluded_dates:await setting(env,'excluded_dates',[]),allow_motzaei:await setting(env,'allow_motzaei',true)})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','open','rejected'].includes(d.status))return json({error:'Invalid status'},400);const status=d.status==='approved'?'open':d.status;await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();return json({ok:true})}
if(u.pathname.startsWith('/api/admin/join-requests/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','rejected'].includes(d.status))return json({error:'Invalid status'},400);const r=await env.DB.prepare("UPDATE join_requests SET status=? WHERE id=? AND status='pending'").bind(d.status,id).run();if(!r.meta?.changes)return json({error:'Request not found or already handled.'},404);return json({ok:true})}
if(u.pathname.startsWith('/api/admin/notifications/')&&req.method==='POST'){const id=u.pathname.split('/').pop();await env.DB.prepare('UPDATE admin_notifications SET read_at=? WHERE id=?').bind(new Date().toISOString(),id).run();return json({ok:true})}
if(u.pathname==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('excluded_dates',?)").bind(JSON.stringify(d.excluded_dates||[])).run();await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('allow_motzaei',?)").bind(JSON.stringify(!!d.allow_motzaei)).run();return json({ok:true})}
}
return env.ASSETS.fetch(req)}catch(e){return json({error:e.message||'Server error'},500)}}}