import {HebrewCalendar, Location, Zmanim, flags} from '@hebcal/core';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const body=async r=>{try{return await r.json()}catch{return {}}};
function streetPattern(value){
 const escaped=String(value||'').trim().replace(/([\\^$.*+?()[\]{}|])/g,'\\$1').replace(/\s+/g,'\\s+');
 const suffixes=[[/\bStreet$/i,'(?:Street|St)'],[/\bAvenue$/i,'(?:Avenue|Ave)'],[/\bBoulevard$/i,'(?:Boulevard|Blvd)'],[/\bRoad$/i,'(?:Road|Rd)'],[/\bDrive$/i,'(?:Drive|Dr)'],[/\bPlace$/i,'(?:Place|Pl)'],[/\bLane$/i,'(?:Lane|Ln)']];
 for(const [re,alt] of suffixes)if(re.test(escaped))return '^'+escaped.replace(re,alt)+'$';
 return '^'+escaped+'$';
}
async function lookupIntersections(data){
 const a=String(data.streetA||'').trim(),b=String(data.streetB||'').trim();
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(!a||!b||a.length>120||b.length>120||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Please select two streets and a valid city or neighborhood.');
 const bbox=[lat-.06,lon-.08,lat+.06,lon+.08].join(',');
 const query='[out:json][timeout:8];way["highway"]["name"~"'+streetPattern(a)+'",i]('+bbox+')->.a;way["highway"]["name"~"'+streetPattern(b)+'",i]('+bbox+')->.b;node(w.a)(w.b);out body;';
 const endpoints=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
 let last='The map providers did not respond.',answered=false;
 for(const endpoint of endpoints){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
   const response=await fetch(endpoint,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Accept':'application/json'},body:'data='+encodeURIComponent(query)});
   if(!response.ok){last='Map provider returned HTTP '+response.status+'.';continue}
   answered=true;
   const result=await response.json();
   const points=(result.elements||[]).filter(x=>x.type==='node'&&Number.isFinite(x.lat)&&Number.isFinite(x.lon)).map(x=>({lat:x.lat,lon:x.lon}));
   if(points.length)return points;
   last='No exact crossing was found by this map provider.';
  }catch(error){last=error.name==='AbortError'?'The map provider timed out.':'The map provider could not be reached.'}
  finally{clearTimeout(timer)}
 }
 if(answered)return [];
 throw new Error(last+' Please try again in a moment.');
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
async function validDate(dateStr,env,day,time,latitude,longitude){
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
   ?new Location(lat,lon,false,'America/New_York','Circle location','US')
   :Location.lookup('New York');
 const gloc=loc;
 const meeting=localTimeAsDate(dateStr,time);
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
async function admin(req,env){const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();return !!configured&&supplied==='Bearer '+configured}
export default {async fetch(req,env){const u=new URL(req.url);try{
if(u.pathname==='/api/location/intersections'&&req.method==='POST'){const d=await body(req);try{return json({points:await lookupIntersections(d)})}catch(e){return json({error:e.message||'Location lookup failed.'},503)}}
if(u.pathname==='/api/circles'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,place_type,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,status FROM circles WHERE status='open' ORDER BY neighborhood,day,time").all();return json({circles:results})}
if(u.pathname==='/api/circles'&&req.method==='POST'){const d=await body(req);if(!['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'].includes(d.day))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);if(!['Weekly','Monthly'].includes(d.cadence))return json({error:'Choose weekly or monthly.'},400);if(!d.public_location||!Number.isFinite(Number(d.latitude))||!Number.isFinite(Number(d.longitude)))return json({error:'Please provide an approximate public location so the map and local calendar can work.'},400);if(!await validDate(d.first_date,env,d.day,d.time,d.latitude,d.longitude))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO circles(id,name,neighborhood,place_type,address,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,host_name,host_email,mashpia,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,d.name,d.neighborhood,d.place_type,d.address||'',d.public_location,Number(d.latitude),Number(d.longitude),d.day,d.time,d.cadence,d.format,d.audience,d.language||'',d.separate_gender?1:0,d.description||'',d.host_name,d.email,d.mashpia||'', 'pending',new Date().toISOString()).run();return json({ok:true,id},201)}
if(u.pathname==='/api/join-requests'&&req.method==='POST'){const d=await body(req);const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO join_requests(id,circle_id,name,message,status,created_at) VALUES(?,?,?,?,?,?)').bind(id,d.circle_id,d.name,d.message||'','pending',new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/notifications'&&req.method==='POST'){const d=await body(req);await env.DB.prepare('INSERT INTO notifications(id,email,location,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),d.email,d.location,new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/admin-diagnostic'&&req.method==='GET'){const configured=String(env.ADMIN_TOKEN||'').trim();const authorization=String(req.headers.get('authorization')||'').trim();const supplied=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';return json({secretConfigured:!!configured,authorizationPresent:!!authorization,bearerScheme:authorization.startsWith('Bearer '),tokenMatches:!!configured&&!!supplied&&supplied===configured})}
if(u.pathname.startsWith('/api/admin/')){if(!await admin(req,env))return json({error:'Admin authorization required.'},401);
if(u.pathname==='/api/admin/overview'&&req.method==='GET'){const {results:pending=[]}=await env.DB.prepare("SELECT id,name,neighborhood FROM circles WHERE status='pending'").all();const metrics={active_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE status='open'").first()).n,sessions_held:0,resolutions:0,new_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE created_at>=date('now','-30 day')").first()).n};return json({pending,metrics,excluded_dates:await setting(env,'excluded_dates',[]),allow_motzaei:await setting(env,'allow_motzaei',true)})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','open','rejected'].includes(d.status))return json({error:'Invalid status'},400);const status=d.status==='approved'?'open':d.status;await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();return json({ok:true})}
if(u.pathname==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('excluded_dates',?)").bind(JSON.stringify(d.excluded_dates||[])).run();await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('allow_motzaei',?)").bind(JSON.stringify(!!d.allow_motzaei)).run();return json({ok:true})}
}
return env.ASSETS.fetch(req)}catch(e){return json({error:e.message||'Server error'},500)}}};;
 return '^'+escaped+'
async function setting(env,key,fallback){const row=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();return row?JSON.parse(row.value):fallback}
function localTimeAsDate(dateStr,timeStr,tzid='America/New_York'){
 const [y,m,d]=dateStr.split('-').map(Number),[hh,mm]=timeStr.split(':').map(Number);
 const guess=Date.UTC(y,m-1,d,hh,mm);
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:tzid,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(guess));
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const represented=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
 return new Date(guess+(guess-represented));
}
async function validDate(dateStr,env,day,time,latitude,longitude){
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
   ?new Location(lat,lon,false,'America/New_York','Circle location','US')
   :Location.lookup('New York');
 const gloc=loc;
 const meeting=localTimeAsDate(dateStr,time);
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
async function admin(req,env){const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();return !!configured&&supplied==='Bearer '+configured}
export default {async fetch(req,env){const u=new URL(req.url);try{
if(u.pathname==='/api/circles'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,place_type,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,status FROM circles WHERE status='open' ORDER BY neighborhood,day,time").all();return json({circles:results})}
if(u.pathname==='/api/circles'&&req.method==='POST'){const d=await body(req);if(!['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'].includes(d.day))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);if(!['Weekly','Monthly'].includes(d.cadence))return json({error:'Choose weekly or monthly.'},400);if(!d.public_location||!Number.isFinite(Number(d.latitude))||!Number.isFinite(Number(d.longitude)))return json({error:'Please provide an approximate public location so the map and local calendar can work.'},400);if(!await validDate(d.first_date,env,d.day,d.time,d.latitude,d.longitude))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO circles(id,name,neighborhood,place_type,address,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,host_name,host_email,mashpia,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,d.name,d.neighborhood,d.place_type,d.address||'',d.public_location,Number(d.latitude),Number(d.longitude),d.day,d.time,d.cadence,d.format,d.audience,d.language||'',d.separate_gender?1:0,d.description||'',d.host_name,d.email,d.mashpia||'', 'pending',new Date().toISOString()).run();return json({ok:true,id},201)}
if(u.pathname==='/api/join-requests'&&req.method==='POST'){const d=await body(req);const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO join_requests(id,circle_id,name,message,status,created_at) VALUES(?,?,?,?,?,?)').bind(id,d.circle_id,d.name,d.message||'','pending',new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/notifications'&&req.method==='POST'){const d=await body(req);await env.DB.prepare('INSERT INTO notifications(id,email,location,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),d.email,d.location,new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/admin-diagnostic'&&req.method==='GET'){const configured=String(env.ADMIN_TOKEN||'').trim();const authorization=String(req.headers.get('authorization')||'').trim();const supplied=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';return json({secretConfigured:!!configured,authorizationPresent:!!authorization,bearerScheme:authorization.startsWith('Bearer '),tokenMatches:!!configured&&!!supplied&&supplied===configured})}
if(u.pathname.startsWith('/api/admin/')){if(!await admin(req,env))return json({error:'Admin authorization required.'},401);
if(u.pathname==='/api/admin/overview'&&req.method==='GET'){const {results:pending=[]}=await env.DB.prepare("SELECT id,name,neighborhood FROM circles WHERE status='pending'").all();const metrics={active_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE status='open'").first()).n,sessions_held:0,resolutions:0,new_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE created_at>=date('now','-30 day')").first()).n};return json({pending,metrics,excluded_dates:await setting(env,'excluded_dates',[]),allow_motzaei:await setting(env,'allow_motzaei',true)})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','open','rejected'].includes(d.status))return json({error:'Invalid status'},400);const status=d.status==='approved'?'open':d.status;await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();return json({ok:true})}
if(u.pathname==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('excluded_dates',?)").bind(JSON.stringify(d.excluded_dates||[])).run();await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('allow_motzaei',?)").bind(JSON.stringify(!!d.allow_motzaei)).run();return json({ok:true})}
}
return env.ASSETS.fetch(req)}catch(e){return json({error:e.message||'Server error'},500)}}};;
}
async function lookupIntersections(data){
 const a=String(data.streetA||'').trim(),b=String(data.streetB||'').trim();
 const lat=Number(data.latitude),lon=Number(data.longitude);
 if(!a||!b||a.length>120||b.length>120||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Please select two streets and a valid city or neighborhood.');
 const bbox=[lat-.06,lon-.08,lat+.06,lon+.08].join(',');
 const query='[out:json][timeout:8];way["highway"]["name"~"'+streetPattern(a)+'",i]('+bbox+')->.a;way["highway"]["name"~"'+streetPattern(b)+'",i]('+bbox+')->.b;node(w.a)(w.b);out body;';
 const endpoints=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
 let last='The map providers did not respond.';
 for(const endpoint of endpoints){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
   const response=await fetch(endpoint,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Accept':'application/json'},body:'data='+encodeURIComponent(query)});
   if(!response.ok){last='Map provider returned HTTP '+response.status+'.';continue}
   const result=await response.json();
   const points=(result.elements||[]).filter(x=>x.type==='node'&&Number.isFinite(x.lat)&&Number.isFinite(x.lon)).map(x=>({lat:x.lat,lon:x.lon}));
   return points;
  }catch(error){last=error.name==='AbortError'?'The map provider timed out.':'The map provider could not be reached.'}
  finally{clearTimeout(timer)}
 }
 throw new Error(last+' Please try again in a moment.');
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
async function validDate(dateStr,env,day,time,latitude,longitude){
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
   ?new Location(lat,lon,false,'America/New_York','Circle location','US')
   :Location.lookup('New York');
 const gloc=loc;
 const meeting=localTimeAsDate(dateStr,time);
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
async function admin(req,env){const configured=String(env.ADMIN_TOKEN||'').trim();const supplied=String(req.headers.get('authorization')||'').trim();return !!configured&&supplied==='Bearer '+configured}
export default {async fetch(req,env){const u=new URL(req.url);try{
if(u.pathname==='/api/circles'&&req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,place_type,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,status FROM circles WHERE status='open' ORDER BY neighborhood,day,time").all();return json({circles:results})}
if(u.pathname==='/api/circles'&&req.method==='POST'){const d=await body(req);if(!['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'].includes(d.day))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);if(!['Weekly','Monthly'].includes(d.cadence))return json({error:'Choose weekly or monthly.'},400);if(!d.public_location||!Number.isFinite(Number(d.latitude))||!Number.isFinite(Number(d.longitude)))return json({error:'Please provide an approximate public location so the map and local calendar can work.'},400);if(!await validDate(d.first_date,env,d.day,d.time,d.latitude,d.longitude))return json({error:'This platform is for regular weekday and weeknight farbrengens. Please pick another day.'},400);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO circles(id,name,neighborhood,place_type,address,public_location,latitude,longitude,day,time,cadence,format,audience,language,separate_gender,description,host_name,host_email,mashpia,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,d.name,d.neighborhood,d.place_type,d.address||'',d.public_location,Number(d.latitude),Number(d.longitude),d.day,d.time,d.cadence,d.format,d.audience,d.language||'',d.separate_gender?1:0,d.description||'',d.host_name,d.email,d.mashpia||'', 'pending',new Date().toISOString()).run();return json({ok:true,id},201)}
if(u.pathname==='/api/join-requests'&&req.method==='POST'){const d=await body(req);const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO join_requests(id,circle_id,name,message,status,created_at) VALUES(?,?,?,?,?,?)').bind(id,d.circle_id,d.name,d.message||'','pending',new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/notifications'&&req.method==='POST'){const d=await body(req);await env.DB.prepare('INSERT INTO notifications(id,email,location,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),d.email,d.location,new Date().toISOString()).run();return json({ok:true},201)}
if(u.pathname==='/api/admin-diagnostic'&&req.method==='GET'){const configured=String(env.ADMIN_TOKEN||'').trim();const authorization=String(req.headers.get('authorization')||'').trim();const supplied=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';return json({secretConfigured:!!configured,authorizationPresent:!!authorization,bearerScheme:authorization.startsWith('Bearer '),tokenMatches:!!configured&&!!supplied&&supplied===configured})}
if(u.pathname.startsWith('/api/admin/')){if(!await admin(req,env))return json({error:'Admin authorization required.'},401);
if(u.pathname==='/api/admin/overview'&&req.method==='GET'){const {results:pending=[]}=await env.DB.prepare("SELECT id,name,neighborhood FROM circles WHERE status='pending'").all();const metrics={active_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE status='open'").first()).n,sessions_held:0,resolutions:0,new_circles:(await env.DB.prepare("SELECT COUNT(*) n FROM circles WHERE created_at>=date('now','-30 day')").first()).n};return json({pending,metrics,excluded_dates:await setting(env,'excluded_dates',[]),allow_motzaei:await setting(env,'allow_motzaei',true)})}
if(u.pathname.startsWith('/api/admin/circles/')&&req.method==='POST'){const id=u.pathname.split('/').pop(),d=await body(req);if(!['approved','open','rejected'].includes(d.status))return json({error:'Invalid status'},400);const status=d.status==='approved'?'open':d.status;await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();return json({ok:true})}
if(u.pathname==='/api/admin/settings'&&req.method==='POST'){const d=await body(req);await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('excluded_dates',?)").bind(JSON.stringify(d.excluded_dates||[])).run();await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('allow_motzaei',?)").bind(JSON.stringify(!!d.allow_motzaei)).run();return json({ok:true})}
}
return env.ASSETS.fetch(req)}catch(e){return json({error:e.message||'Server error'},500)}}};