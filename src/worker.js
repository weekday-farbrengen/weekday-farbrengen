export default {
 async fetch(request, env) {
  const url=new URL(request.url);
  if(url.pathname==='/api/circles'&&request.method==='GET'){
   if(!env.DB)return Response.json({circles:[]});
   const {results=[]}=await env.DB.prepare("SELECT id,name,neighborhood,weekday,time,cadence,format,venue FROM circles WHERE status='approved' ORDER BY weekday,time").all();
   return Response.json({circles:results});
  }
  if(url.pathname==='/api/circles'&&request.method==='POST'){
   if(!env.DB)return Response.json({error:'Submissions are temporarily unavailable.'},{status:503});
   const data=await request.json();
   const required=['name','neighborhood','weekday','time','cadence','format','venue','email'];
   if(required.some(k=>!String(data[k]||'').trim()))return Response.json({error:'Please complete all required fields.'},{status:400});
   if(!['Sunday','Monday','Tuesday','Wednesday','Thursday'].includes(data.weekday))return Response.json({error:'Only weekday gatherings can be listed.'},{status:400});
   if(!['Weekly','Monthly'].includes(data.cadence))return Response.json({error:'Invalid cadence.'},{status:400});
   const id=crypto.randomUUID();
   await env.DB.prepare("INSERT INTO circles (id,name,neighborhood,weekday,time,cadence,format,venue,host_email,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,'pending',?)").bind(id,data.name,data.neighborhood,data.weekday,data.time,data.cadence,data.format,data.venue,data.email,new Date().toISOString()).run();
   return Response.json({ok:true,id},{status:201});
  }
  if(url.pathname.startsWith('/api/admin/circles/')&&request.method==='POST'){
   if(!env.ADMIN_TOKEN||request.headers.get('authorization')!=='Bearer '+env.ADMIN_TOKEN)return Response.json({error:'Unauthorized'},{status:401});
   if(!env.DB)return Response.json({error:'Database is not configured.'},{status:503});
   const id=url.pathname.split('/').pop(),body=await request.json();
   const status=body.status;
   if(!['approved','rejected'].includes(status))return Response.json({error:'Invalid status.'},{status:400});
   await env.DB.prepare('UPDATE circles SET status=? WHERE id=?').bind(status,id).run();
   return Response.json({ok:true});
  }
  return env.ASSETS.fetch(request);
 }
};