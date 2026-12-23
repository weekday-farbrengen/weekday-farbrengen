import {isAdmin} from './admin-auth.js';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY'}});
const now=()=>new Date().toISOString();
async function parseBody(req){const type=String(req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();if(type!=='application/json')throw Object.assign(new Error('JSON content type required'),{status:415});const declared=Number(req.headers.get('content-length')||0);if(declared>65536)throw Object.assign(new Error('Request body too large'),{status:413});const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>65536)throw Object.assign(new Error('Request body too large'),{status:413});try{return JSON.parse(raw)}catch{throw Object.assign(new Error('Invalid JSON'),{status:400})}}
const text=(v,max=4000)=>typeof v==='string'?v.trim().slice(0,max):'';
const slugify=value=>text(value,180).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,160);
const list=value=>Array.isArray(value)?[...new Set(value.filter(x=>typeof x==='string'&&x.length<=100))].slice(0,100):[];
const validUrl=value=>{if(!value)return true;try{const u=new URL(value);return u.protocol==='https:'||u.protocol==='http:'}catch{return false}};
const fields={
 hachlotos:{table:'hachlotos',columns:['slug','title','description','category','level','emphasis_score','ripple_score','doability_score','reach_score','sort_order','published'],required:['title'],defaults:{description:'',category:'',level:'regular',emphasis_score:null,ripple_score:null,doability_score:null,reach_score:null,sort_order:0,published:0}},
 sources:{table:'sources',columns:['title','work','volume','page','letter','passage','description','url','verification_status','notes','sort_order','published'],required:['title'],defaults:{work:'',volume:'',page:'',letter:'',passage:'',description:'',url:'',verification_status:'unverified',notes:'',sort_order:0,published:1}},
 'resource-groups':{table:'resource_groups',columns:['slug','title','description','sort_order','published'],required:['title'],defaults:{description:'',sort_order:0,published:0}},
 resources:{table:'resources',columns:['group_id','title','description','url','resource_type','sort_order','published'],required:['title'],defaults:{group_id:null,description:'',url:'',resource_type:'link',sort_order:0,published:0}}
};
const publicHachlotos=async DB=>{
 const {results=[]}=await DB.prepare("SELECT * FROM hachlotos WHERE published=1 ORDER BY sort_order,title").all();
 return Promise.all(results.map(async h=>{
  const {results:sources=[]}=await DB.prepare("SELECT s.id,s.title,s.work,s.volume,s.page,s.letter,s.passage,s.description,s.url,s.verification_status FROM hachlota_sources hs JOIN sources s ON s.id=hs.source_id WHERE hs.hachlota_id=? AND s.published=1 ORDER BY hs.sort_order,s.sort_order,s.title").bind(h.id).all();
  const {results:resources=[]}=await DB.prepare("SELECT r.id,r.title,r.description,r.url,r.resource_type,g.id group_id,g.slug group_slug,g.title group_title FROM hachlota_resources hr LEFT JOIN resources r ON r.id=hr.resource_id AND r.published=1 LEFT JOIN resource_groups g ON g.id=hr.resource_group_id AND g.published=1 WHERE hr.hachlota_id=? AND ((r.id IS NOT NULL) OR (g.id IS NOT NULL)) ORDER BY hr.sort_order").bind(h.id).all();
  return {...h,sources,resources};
 }));
};
const publicResources=async DB=>{
 const {results:groups=[]}=await DB.prepare("SELECT id,slug,title,description,sort_order FROM resource_groups WHERE published=1 ORDER BY sort_order,title").all();
 const {results:resources=[]}=await DB.prepare("SELECT id,group_id,title,description,url,resource_type,sort_order FROM resources WHERE published=1 ORDER BY sort_order,title").all();
 return {groups:groups.map(g=>({...g,resources:resources.filter(r=>r.group_id===g.id)})),resources:resources.filter(r=>!r.group_id)};
};
const publicSources=async DB=>{
 const {results=[]}=await DB.prepare("SELECT id,title,work,volume,page,letter,passage,description,url,verification_status FROM sources WHERE published=1 ORDER BY sort_order,title").all();
 return {sources:results};
};
async function adminCollection(req,env,u){
 if(!await isAdmin(req,env))return json({error:'Admin authorization required.'},401);
 const parts=u.pathname.split('/').filter(Boolean),collection=parts[3],id=parts[4],cfg=fields[collection];
 if(!cfg)return json({error:'Unknown content collection.'},404);
 if(req.method==='GET'){
  const {results=[]}=await env.DB.prepare('SELECT * FROM '+cfg.table+' ORDER BY sort_order, '+(collection==='sources'?'title':'title')).all();
  if(collection==='hachlotos'){
   for(const item of results){
    item.source_ids=(await env.DB.prepare('SELECT source_id FROM hachlota_sources WHERE hachlota_id=? ORDER BY sort_order').bind(item.id).all()).results.map(x=>x.source_id);
    const rel=await env.DB.prepare('SELECT resource_id,resource_group_id FROM hachlota_resources WHERE hachlota_id=? ORDER BY sort_order').bind(item.id).all();
    item.resource_ids=rel.results.filter(x=>x.resource_id).map(x=>x.resource_id);item.resource_group_ids=rel.results.filter(x=>x.resource_group_id).map(x=>x.resource_group_id);
   }
  }
  return json({items:results});
 }
 if(req.method==='POST'||req.method==='PUT'){
  let d;try{d=await parseBody(req)}catch(error){return json({error:error.message},error.status||400)}if(!d||typeof d!=='object'||Array.isArray(d))return json({error:'Send a valid JSON object.'},400);
  const value={...cfg.defaults};for(const key of cfg.columns)if(Object.prototype.hasOwnProperty.call(d,key))value[key]=d[key];
  if(cfg.required.some(k=>!text(value[k],300)))return json({error:'A title is required.'},400);
  if(collection==='hachlotos'||collection==='resource-groups'){value.slug=slugify(value.slug||value.title)||('entry-'+crypto.randomUUID().slice(0,8));const duplicate=await env.DB.prepare('SELECT id FROM '+cfg.table+' WHERE slug=? AND id IS NOT ? LIMIT 1').bind(value.slug,id||'').first();if(duplicate)return json({error:'That URL slug is already in use. Choose a different one.'},409)}
  if(collection==='sources'&&!['verified','partial','unverified','reference_only'].includes(value.verification_status))return json({error:'Choose a valid source verification status.'},400);
  if(collection==='hachlotos'&&!['regular','tohu'].includes(value.level))return json({error:'Choose regular or tohu.'},400);
  if(collection==='hachlotos'){for(const key of ['emphasis_score','ripple_score','doability_score','reach_score']){const raw=value[key];if(raw===''||raw===null||raw===undefined)value[key]=null;else{const score=Number(raw);if(!Number.isInteger(score)||score<1||score>5)return json({error:'Each Hachlota score must be an integer from 1 to 5, or left unscored.'},400);value[key]=score;}}}
  if(collection==='resources'&&!['link','document','video','audio','tool','other'].includes(value.resource_type))return json({error:'Choose a valid resource type.'},400);
  if(collection==='resources'&&value.group_id){const g=await env.DB.prepare('SELECT id FROM resource_groups WHERE id=?').bind(value.group_id).first();if(!g)return json({error:'The selected resource heading does not exist.'},400)}
  if(collection==='sources'&&!validUrl(text(value.url,1000)))return json({error:'Source URL must be a valid HTTP or HTTPS link.'},400);
  if(collection==='resources'&&!validUrl(text(value.url,1000)))return json({error:'Resource URL must be a valid HTTP or HTTPS link.'},400);
  value.title=text(value.title,240);for(const key of ['description','category','work','volume','page','letter','passage','notes','url','resource_type'])if(key in value)value[key]=text(value[key],key==='description'?6000:2000);
  value.sort_order=Number.isInteger(Number(value.sort_order))?Math.max(-100000,Math.min(100000,Number(value.sort_order))):0;
  value.published=value.published===true||value.published===1||value.published==='1'?1:0;
  const stamp=now();
  if(req.method==='POST'){
   const newId=crypto.randomUUID();value.id=newId;value.created_at=stamp;value.updated_at=stamp;
   const cols=['id',...cfg.columns,'created_at','updated_at'],vals=cols.map(k=>value[k]??null),sql='INSERT INTO '+cfg.table+' ('+cols.join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')';
   await env.DB.prepare(sql).bind(...vals).run();
   if(collection==='hachlotos')await saveRelations(env.DB,newId,d);
   return json({ok:true,id:newId},201);
  }
  if(!id)return json({error:'An item ID is required.'},400);
  const existing=await env.DB.prepare('SELECT id FROM '+cfg.table+' WHERE id=?').bind(id).first();if(!existing)return json({error:'Item not found.'},404);
  value.updated_at=stamp;const keys=[...cfg.columns,'updated_at'];await env.DB.prepare('UPDATE '+cfg.table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?').bind(...keys.map(k=>value[k]??null),id).run();
  if(collection==='hachlotos')await saveRelations(env.DB,id,d);
  return json({ok:true,id});
 }
 if(req.method==='DELETE'){
  if(!id)return json({error:'An item ID is required.'},400);
  const existing=await env.DB.prepare('SELECT id FROM '+cfg.table+' WHERE id=?').bind(id).first();if(!existing)return json({error:'Item not found.'},404);
  await env.DB.prepare('DELETE FROM '+cfg.table+' WHERE id=?').bind(id).run();return json({ok:true});
 }
 return json({error:'Method not allowed.'},405);
}
async function saveRelations(DB,id,d){
 const sourceIds=list(d.source_ids),resourceIds=list(d.resource_ids),groupIds=list(d.resource_group_ids);
 await DB.prepare('DELETE FROM hachlota_sources WHERE hachlota_id=?').bind(id).run();
 await DB.prepare('DELETE FROM hachlota_resources WHERE hachlota_id=?').bind(id).run();
 const statements=[];
 for(let i=0;i<sourceIds.length;i++)statements.push(DB.prepare('INSERT INTO hachlota_sources(hachlota_id,source_id,sort_order) SELECT ?,id,? FROM sources WHERE id=?').bind(id,i,sourceIds[i]));
 for(let i=0;i<resourceIds.length;i++)statements.push(DB.prepare('INSERT INTO hachlota_resources(hachlota_id,resource_id,resource_group_id,sort_order) SELECT ?,id,NULL,? FROM resources WHERE id=?').bind(id,i,resourceIds[i]));
 for(let i=0;i<groupIds.length;i++)statements.push(DB.prepare('INSERT INTO hachlota_resources(hachlota_id,resource_id,resource_group_id,sort_order) SELECT ?,NULL,id,? FROM resource_groups WHERE id=?').bind(id,i,groupIds[i]));
 if(statements.length)await DB.batch(statements);
}

async function suggestionsRoute(req,env,u,adminCheck){
 if(u.pathname==='/api/content-suggestions'&&req.method==='POST'){
  let d;try{d=await parseBody(req)}catch(error){return json({error:error.message},error.status||400)}
  if(!d||typeof d!=='object'||Array.isArray(d))return json({error:'Send a valid request.'},400);
  const page=text(d.page,40),type=text(d.request_type,60),title=text(d.title,240),description=text(d.description,4000),url=text(d.url,1000),email=text(d.contact_email,254);
  if(!['hachlotos-sources','resources'].includes(page))return json({error:'Choose a valid page.'},400);
  if(!title||!description)return json({error:'A title and description are required.'},400);
  if(!validUrl(url))return json({error:'Please enter a valid HTTP or HTTPS link.'},400);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:'Please enter a valid contact email.'},400);
  const allowed=page==='resources'?['suggest_resource','suggest_heading','correction']:['suggest_hachlota','suggest_source','correction'];
  if(!allowed.includes(type))return json({error:'Choose a valid request type for this page.'},400);
  const id=crypto.randomUUID(),stamp=now();
  await env.DB.prepare("INSERT INTO content_suggestions(id,page,request_type,title,description,url,contact_email,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)").bind(id,page,type,title,description,url,email,stamp,stamp).run();
  return json({ok:true,message:'Thank you. Your suggestion has been sent for review.'},201);
 }
 if(u.pathname==='/api/admin/content-suggestions'){
  if(!await adminCheck(req,env))return json({error:'Admin authorization required.'},401);
  if(req.method==='GET'){const {results=[]}=await env.DB.prepare("SELECT * FROM content_suggestions ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC").all();return json({items:results})}
  return json({error:'Method not allowed.'},405);
 }
 if(u.pathname.startsWith('/api/admin/content-suggestions/')){
  if(!await adminCheck(req,env))return json({error:'Admin authorization required.'},401);
  if(req.method!=='POST')return json({error:'Method not allowed.'},405);
  const id=u.pathname.split('/').filter(Boolean).at(-1);
  const existing=await env.DB.prepare('SELECT * FROM content_suggestions WHERE id=?').bind(id).first();
  if(!existing)return json({error:'Suggestion not found.'},404);
  let d;try{d=await parseBody(req)}catch(error){return json({error:error.message},error.status||400)}
  const title=text(d.title??existing.title,240),description=text(d.description??existing.description,4000),url=text(d.url??existing.url,1000),action=text(d.action,20);
  if(!title||!description)return json({error:'A title and description are required.'},400);
  if(!validUrl(url))return json({error:'Please enter a valid HTTP or HTTPS link.'},400);
  const stamp=now();
  if(action==='update'){
   await env.DB.prepare('UPDATE content_suggestions SET title=?,description=?,url=?,updated_at=? WHERE id=?').bind(title,description,url,stamp,id).run();
   return json({ok:true,status:existing.status});
  }
  if(action==='reject'){
   await env.DB.prepare("UPDATE content_suggestions SET title=?,description=?,url=?,status='rejected',updated_at=? WHERE id=?").bind(title,description,url,stamp,id).run();
   return json({ok:true,status:'rejected'});
  }
  if(action!=='convert')return json({error:'Choose update, reject, or convert.'},400);
  const kind=text(d.content_type,30),newId=crypto.randomUUID();
  if(kind==='hachlotos'){
   const slug=slugify(title)||('entry-'+newId.slice(0,8));
   const dup=await env.DB.prepare('SELECT id FROM hachlotos WHERE slug=?').bind(slug).first();
   if(dup)return json({error:'A Hachlota already uses this URL slug.'},409);
   await env.DB.prepare("INSERT INTO hachlotos(id,slug,title,description,category,level,sort_order,published,created_at,updated_at) VALUES(?,?,?,?,?,'regular',0,0,?,?)").bind(newId,slug,title,description,'',stamp,stamp).run();
  }else if(kind==='sources'){
   await env.DB.prepare("INSERT INTO sources(id,title,description,url,verification_status,work,volume,page,letter,passage,notes,sort_order,published,created_at,updated_at) VALUES(?,?,?,?,'unverified','','','','','','',0,0,?,?)").bind(newId,title,description,url,stamp,stamp).run();
  }else if(kind==='resources'){
   await env.DB.prepare("INSERT INTO resources(id,group_id,title,description,url,resource_type,sort_order,published,created_at,updated_at) VALUES(?,NULL,?,?,?,'link',0,0,?,?)").bind(newId,title,description,url,stamp,stamp).run();
  }else if(kind==='resource-groups'){
   const slug=slugify(title)||('group-'+newId.slice(0,8));
   const dup=await env.DB.prepare('SELECT id FROM resource_groups WHERE slug=?').bind(slug).first();
   if(dup)return json({error:'A resource heading already uses this URL slug.'},409);
   await env.DB.prepare("INSERT INTO resource_groups(id,slug,title,description,sort_order,published,created_at,updated_at) VALUES(?,?,?,?,0,0,?,?)").bind(newId,slug,title,description,stamp,stamp).run();
  }else return json({error:'Choose a valid content type.'},400);
  await env.DB.prepare("UPDATE content_suggestions SET title=?,description=?,url=?,status='converted',converted_content_type=?,converted_content_id=?,updated_at=? WHERE id=?").bind(title,description,url,kind,newId,stamp,id).run();
  return json({ok:true,status:'converted',content_id:newId,content_type:kind});
 }
 return null;
}

export async function handleContentRoute(req,env,u,adminCheck){
 const suggestionResponse=await suggestionsRoute(req,env,u,adminCheck);if(suggestionResponse)return suggestionResponse;
 if(u.pathname==='/api/hachlotos'&&req.method==='GET')return json({hachlotos:await publicHachlotos(env.DB)});
 if(u.pathname==='/api/sources'&&req.method==='GET')return json(await publicSources(env.DB));
 if(u.pathname==='/api/resources'&&req.method==='GET')return json(await publicResources(env.DB));
 if(u.pathname==='/api/admin/content'){
  if(!await adminCheck(req,env))return json({error:'Admin authorization required.'},401);
  if(req.method==='GET')return json({collections:['hachlotos','sources','resource-groups','resources']});
 }
 if(u.pathname.startsWith('/api/admin/content/'))return adminCollection(req,env,u);
 return null;
}
