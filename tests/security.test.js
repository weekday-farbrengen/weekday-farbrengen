import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';

const nativeFetch=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
  const url=typeof input==='string'?input:input?.url||String(input);
  if(url.includes('/turnstile/v0/siteverify'))return new Response(JSON.stringify({success:true,hostname:'example.test',action:'public_submit'}),{status:200,headers:{'content-type':'application/json'}});
  return nativeFetch(input,options);
};

function envWithRateCount(count=1){
  const db={prepare(sql){return {bind(){return this},async first(){return {count}},async run(){return {meta:{changes:1}}}}}};
  return {DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},TURNSTILE_SECRET:'test-secret'};
}

test('API responses include baseline security headers',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json','content-length':'70000'},body:'{}'}),envWithRateCount());
  assert.equal(response.status,413);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  assert.equal(response.headers.get('x-frame-options'),'DENY');
  assert.equal(response.headers.get('strict-transport-security'),'max-age=31536000');
  const policy=response.headers.get('content-security-policy-report-only');
  assert.ok(policy.includes("script-src 'self'"));
  assert.ok(policy.includes("https://cdn.jsdelivr.net"));
  assert.ok(policy.includes("https://image.mux.com"));
  assert.ok(policy.includes("https://stream.mux.com"));
  assert.ok(policy.includes("https://api.realtime.cloudflare.com"));
  assert.ok(policy.includes("wss://*.realtime.cloudflare.com"));
  assert.ok(policy.includes("https://r2.cloudflarestorage.com"));
  assert.ok(policy.includes("https://rtk-assets.realtime.cloudflare.com"));
  assert.ok(policy.includes("media-src 'self' blob: https://stream.mux.com https://rtk-assets.realtime.cloudflare.com"));
});

test('static asset responses include baseline security headers',async()=>{
  const response=await worker.fetch(new Request('https://example.test/'),envWithRateCount());
  assert.equal(response.status,404);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  assert.equal(response.headers.get('x-frame-options'),'DENY');
  assert.equal(response.headers.get('strict-transport-security'),'max-age=31536000');
  const policy=response.headers.get('content-security-policy-report-only');
  assert.ok(policy.includes("script-src 'self'"));
  assert.ok(policy.includes("https://cdn.jsdelivr.net"));
  assert.ok(policy.includes("https://image.mux.com"));
  assert.ok(policy.includes("https://stream.mux.com"));
  assert.ok(policy.includes("https://api.realtime.cloudflare.com"));
  assert.ok(policy.includes("wss://*.realtime.cloudflare.com"));
  assert.ok(policy.includes("https://r2.cloudflarestorage.com"));
  assert.ok(policy.includes("https://rtk-assets.realtime.cloudflare.com"));
  assert.ok(policy.includes("media-src 'self' blob: https://stream.mux.com https://rtk-assets.realtime.cloudflare.com"));
});

test('public submission endpoints reject oversized request bodies',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json','content-length':'70000'},body:'{}'}),envWithRateCount());
  assert.equal(response.status,413);
  assert.deepEqual(await response.json(),{error:'Request body is too large.'});
});

test('streamed request bodies are capped even without Content-Length',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:'x'.repeat(70000)})}),envWithRateCount());
  assert.equal(response.status,413);
});

test('public submission endpoints are rate limited',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})}),envWithRateCount(7));
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'60');
});

test('JSON endpoints reject simple cross-origin content types',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'}),envWithRateCount());
  assert.equal(response.status,415);
});

test('admin diagnostic endpoint is no longer exposed',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/admin-diagnostic'),envWithRateCount());
  assert.equal(response.status,404);
});

test('internal exception messages are not returned to clients',async()=>{
  const env=envWithRateCount();
  env.DB.prepare=()=>{throw new Error('sensitive internal database detail')};
  const response=await worker.fetch(new Request('https://example.test/api/calendar-export'),env);
  assert.equal(response.status,500);
  assert.deepEqual(await response.json(),{error:'Server error.'});
});

function creatorEnv(circle,expectedToken){
  const expectedHash=createHash('sha256').update(expectedToken).digest('hex');
  const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};if(sql.includes('FROM circles WHERE id=? AND host_token_hash=?'))return this.args[0]===circle.id&&this.args[1]===expectedHash?circle:null;return null},async run(){return {meta:{changes:1}}}}}};
  return {DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
}

test('creator management token can be sent in Authorization header without URL query token',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'pending'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1',{headers:{authorization:'Bearer private-test-token'}}),creatorEnv(circle,'private-test-token'));
  assert.equal(response.status,200);
  assert.equal((await response.json()).circle.id,'circle-1');
});

test('creator change requests reject invalid meeting weekdays before queuing',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'open',first_date:'2026-12-21',day:'Monday',time:'19:00',end_time:null,event_type:'series',end_date:null,cadence:'Weekly',format:'Learning',neighborhood:'Brooklyn',place_type:'Home',address:'',public_location:'Main St & First Ave',latitude:40.65,longitude:-73.95,timezone:'America/New_York',description:'',language:'English'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer private-test-token'},body:JSON.stringify({changes:{day:'Funday'}})}),creatorEnv(circle,'private-test-token'));
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/permitted weekday/i);
});

test('new circle submissions require bounded identity and contact fields',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/circles',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({event_type:'series',turnstileToken:'test-token'})}),envWithRateCount());
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/Farbrengen name/);
});

test('calendar preview requests are rate limited',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/calendar?lat=40&lon=-73'),envWithRateCount(31));
  assert.equal(response.status,429);
});

test('mutating API requests reject foreign origins',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json',origin:'https://attacker.example'},body:JSON.stringify({})}),envWithRateCount());
  assert.equal(response.status,403);
});

test('mutating API requests accept same-origin browser requests',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json',origin:'https://example.test'},body:JSON.stringify({turnstileToken:'test-token'})}),envWithRateCount());
  assert.equal(response.status,400);
});

test('valid circle creation returns a fragment-only creator link without exposing the token in JSON',async()=>{
  const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};return null},async run(){return {meta:{changes:1}}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},TURNSTILE_SECRET:'test-secret'};
  const payload={turnstileToken:'test-token',name:'Test Circle',host_name:'Test Host',email:'host@example.com',neighborhood:'Brooklyn, NY',place_type:'Home',format:'Learning',public_location:'Church Avenue & Flatbush Avenue',latitude:40.65,longitude:-73.95,timezone:'America/New_York',first_date:'2026-12-21',day:'Monday',time:'19:00',event_type:'series',cadence:'Weekly',audience:'Men',description:'',language:'',mashpia:''};
  const response=await worker.fetch(new Request('https://example.test/api/circles',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),env);
  assert.equal(response.status,201);
  const result=await response.json();
  assert.match(result.manage_url,/#token=/);
  assert.doesNotMatch(result.manage_url,/\?[^#]*token=/);
  assert.equal(Object.hasOwn(result,'management_token'),false);
});

test('calendar preview rejects impossible Gregorian dates',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/calendar?lat=40&lon=-73&date=2026-02-30'),envWithRateCount());
  assert.equal(response.status,400);
});

test('join requests accept ordinary valid email addresses containing s',async()=>{
  const circle={id:'circle-1',name:'Test Circle',host_name:'Host',host_email:'host@example.com'};
  const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};if(sql.includes('FROM circles WHERE id=?'))return circle;return null},async run(){return {meta:{changes:1}}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},TURNSTILE_SECRET:'test-secret'};
  const response=await worker.fetch(new Request('https://example.test/api/join-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({circle_id:'circle-1',name:'Host',email:'host@example.com',message:'Please let me join.',turnstileToken:'test-token'})}),env);
  assert.equal(response.status,201);
});

test('malformed JSON is rejected with a client error',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:'{bad json'}),envWithRateCount());
  assert.equal(response.status,400);
  assert.deepEqual(await response.json(),{error:'Invalid JSON request body.'});
});

test('admin overview requires bearer authentication',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/admin/overview'),envWithRateCount());
  assert.equal(response.status,401);
});

test('a signed-in hosted-media account session cannot access admin endpoints',async()=>{
  const ordinaryUserSession='a'.repeat(64);
  const cookieResponse=await worker.fetch(new Request('https://example.test/api/admin/overview',{headers:{cookie:'__Host-wf_media_session='+ordinaryUserSession}}),envWithRateCount());
  assert.equal(cookieResponse.status,401);
  assert.deepEqual(await cookieResponse.json(),{error:'Admin authorization required.'});

  const bearerResponse=await worker.fetch(new Request('https://example.test/api/admin/overview',{headers:{authorization:'Bearer '+ordinaryUserSession}}),envWithRateCount());
  assert.equal(bearerResponse.status,401);
  assert.deepEqual(await bearerResponse.json(),{error:'Admin authorization required.'});
});


test('legacy creator management links with query-string tokens remain valid',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'pending'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1?token=legacy-private-token'),creatorEnv(circle,'legacy-private-token'));
  assert.equal(response.status,200);
  assert.equal((await response.json()).circle.id,'circle-1');
});

test('legacy creator POST bodies with tokens remain valid during link transition',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'pending'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1',{
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({token:'legacy-private-token',changes:{}})
  }),creatorEnv(circle,'legacy-private-token'));
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/No changes were entered/);
});

test('creator management rejects a token that does not match the stored hash',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'pending'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1',{headers:{authorization:'Bearer wrong-token'}}),creatorEnv(circle,'correct-token'));
  assert.equal(response.status,403);
});


test('join requests notify the circle host and approved requests receive the private meeting address',async()=>{
  const sent=[];
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(_url,options)=>{
    if(String(_url).includes('/turnstile/v0/siteverify'))return new Response(JSON.stringify({success:true,hostname:'example.test',action:'public_submit'}),{status:200,headers:{'content-type':'application/json'}});
    sent.push(JSON.parse(options.body));
    return new Response('{}',{status:200,headers:{'content-type':'application/json'}});
  };
  const circle={id:'circle-1',name:'Test Circle',host_name:'Host',host_email:'host@example.com',address:'12 Private Street',public_location:'Church Avenue & Flatbush Avenue',neighborhood:'Brooklyn, NY',place_type:'Home'};
  const request={name:'Applicant',email:'applicant@example.com',circle_name:'Test Circle',host_name:'Host',address:circle.address,public_location:circle.public_location,neighborhood:circle.neighborhood,place_type:'Home'};
  const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};if(sql.includes('FROM circles WHERE id=?'))return circle;if(sql.includes('SELECT j.name,j.email,c.name circle_name'))return request;return null},async run(){return {meta:{changes:1}}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},RESEND_API_KEY:'test-key',NOTIFICATION_FROM:'Weekday Farbrengen <hello@example.com>',ADMIN_TOKEN:'test-admin',TURNSTILE_SECRET:'test-secret'};
  try{
    const join=await worker.fetch(new Request('https://example.test/api/join-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({circle_id:'circle-1',name:'Applicant',email:'applicant@example.com',message:'I would like to join.',turnstileToken:'test-token'})}),env);
    assert.equal(join.status,201);
    const hostEmail=sent.find(x=>x.to?.includes('host@example.com'));
    assert.ok(hostEmail,'the circle host should receive an email');
    assert.match(hostEmail.text,/Applicant \(applicant@example.com\) requested to join/);
    assert.match(hostEmail.text,/I would like to join/);

    const approval=await worker.fetch(new Request('https://example.test/api/admin/join-requests/join-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer test-admin'},body:JSON.stringify({status:'approved'})}),env);
    assert.equal(approval.status,200);
    const applicantEmail=sent.find(x=>x.to?.includes('applicant@example.com')&&/approved/.test(x.subject));
    assert.ok(applicantEmail,'the applicant should receive the approval email');
    assert.match(applicantEmail.text,/12 Private Street, Brooklyn, NY/);
  }finally{
    globalThis.fetch=originalFetch;
  }
});

 
test('host join-request list requires the circle creator token and never returns private address',async()=>{const token='host-private-token',hash=createHash('sha256').update(token).digest('hex'),circle={id:'circle-1',name:'Circle',host_email:'host@example.com',host_name:'Host'},rows=[{id:'join-1',name:'Applicant',email:'applicant@example.com',message:'Please join',created_at:'2026-12-20'}];const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql.includes('FROM circles WHERE id=? AND host_token_hash=?'))return this.args[0]===circle.id&&this.args[1]===hash?circle:null;return null},async all(){return{results:rows}}}}};const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};const denied=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests',{headers:{authorization:'Bearer wrong'}}),env);assert.equal(denied.status,403);const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests',{headers:{authorization:'Bearer '+token}}),env);assert.equal(response.status,200);const result=await response.json();assert.equal(result.requests.length,1);assert.equal(result.requests[0].id,'join-1');assert.equal(Object.hasOwn(result.requests[0],'address'),false)});
test('host approval is scoped to its circle, changes pending status once, and emails the private address only to the applicant',async()=>{const token='host-private-token',hash=createHash('sha256').update(token).digest('hex'),sent=[],writes=[];const circle={id:'circle-1',name:'Circle',host_email:'host@example.com',host_name:'Host',status:'open',creator_status:'active',address:'12 Private Street',neighborhood:'Brooklyn, NY'};const request={id:'join-1',name:'Applicant',email:'applicant@example.com',circle_name:'Circle',host_name:'Host',address:'12 Private Street',neighborhood:'Brooklyn, NY',public_location:'Church Ave & Flatbush Ave',day:'Monday',time:'19:00',end_time:null};let pending=true;const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql.includes('FROM circles WHERE id=? AND host_token_hash=?'))return this.args[0]===circle.id&&this.args[1]===hash?circle:null;if(sql.includes('FROM join_requests j JOIN circles c'))return pending&&this.args[0]==='join-1'&&this.args[1]==='circle-1'?request:null;return null},async run(){writes.push({sql,args:this.args});if(sql.includes('UPDATE join_requests')){if(!pending)return{meta:{changes:0}};pending=false}return{meta:{changes:1}}}}}};const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},RESEND_API_KEY:'test-key',NOTIFICATION_FROM:'Weekday Farbrengen <hello@example.com>'};const originalFetch=globalThis.fetch;globalThis.fetch=async(_url,options)=>{sent.push(JSON.parse(options.body));return new Response('{}',{status:200,headers:{'content-type':'application/json'}})};try{const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests/join-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({status:'approved'})}),env);assert.equal(response.status,200);const result=await response.json();assert.equal(result.status,'approved');const email=sent.find(x=>x.to?.includes('applicant@example.com'));assert.ok(email);assert.match(email.text,/12 Private Street, Brooklyn, NY/);assert.equal(sent.some(x=>x.to?.includes('host@example.com')&&/12 Private Street/.test(x.text)),false);const duplicate=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests/join-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({status:'approved'})}),env);assert.equal(duplicate.status,404)}finally{globalThis.fetch=originalFetch}});
test('host rejection email never includes the private meeting address',async()=>{const token='host-private-token',hash=createHash('sha256').update(token).digest('hex'),sent=[];const circle={id:'circle-1',name:'Circle',host_email:'host@example.com',host_name:'Host',status:'open',creator_status:'active'},request={id:'join-1',name:'Applicant',email:'applicant@example.com',circle_name:'Circle',address:'12 Private Street',neighborhood:'Brooklyn, NY'};const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql.includes('FROM circles WHERE id=? AND host_token_hash=?'))return this.args[0]===circle.id&&this.args[1]===hash?circle:null;if(sql.includes('FROM join_requests j JOIN circles c'))return request;return null},async run(){return{meta:{changes:1}}}}}};const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},RESEND_API_KEY:'test-key',NOTIFICATION_FROM:'Weekday Farbrengen <hello@example.com>'};const originalFetch=globalThis.fetch;globalThis.fetch=async(_url,options)=>{sent.push(JSON.parse(options.body));return new Response('{}',{status:200,headers:{'content-type':'application/json'}})};try{const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests/join-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({status:'rejected'})}),env);assert.equal(response.status,200);const email=sent.find(x=>x.to?.includes('applicant@example.com'));assert.ok(email);assert.match(email.text,/declined/);assert.doesNotMatch(email.text,/12 Private Street|Brooklyn, NY/)}finally{globalThis.fetch=originalFetch}});
test('failed email delivery creates an admin diagnostic alert and returns failure status',async()=>{
 const records=[];
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url)=>String(url).includes('/turnstile/v0/siteverify')?new Response(JSON.stringify({success:true,hostname:'example.test',action:'public_submit'}),{status:200,headers:{'content-type':'application/json'}}):new Response(JSON.stringify({name:'validation_error'}),{status:422,headers:{'content-type':'application/json'}});
 const circle={id:'circle-1',name:'Test Circle',host_name:'Host',host_email:'host@example.com'};
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};if(sql.includes('FROM circles WHERE id=?'))return circle;return null},async run(){records.push({sql,args:this.args});return {meta:{changes:1}}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},RESEND_API_KEY:'test-key',NOTIFICATION_FROM:'Weekday Farbrengen <hello@example.com>',TURNSTILE_SECRET:'test-secret'};
 try{
  const response=await worker.fetch(new Request('https://example.test/api/join-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({circle_id:'circle-1',name:'Applicant',email:'applicant@example.com',message:'Please let me join.',turnstileToken:'test-token'})}),env);
  assert.equal(response.status,201);
  const result=await response.json();
  assert.deepEqual(result.email_status,{applicant:'failed',host:'failed'});
  const failures=records.filter(x=>x.sql.includes('INSERT INTO admin_notifications')&&x.args?.[1]==='email_delivery_failed');
  assert.equal(failures.length,2);
  assert.ok(failures.every(x=>x.args[3].includes('HTTP 422')));
 }finally{globalThis.fetch=originalFetch}
});


test('Cloudflare Worker rate limiter rejects API traffic before D1 work',async()=>{
  let dbTouched=false;
  const env={
    DB:{prepare(){dbTouched=true;throw new Error('D1 should not be reached');}},
    ASSETS:{async fetch(){return new Response('not found',{status:404})}},
    API_RATE_LIMITER:{async limit({key}){assert.match(key,/^[a-f0-9]{64}$/);return {success:false}}}
  };
  const response=await worker.fetch(new Request('https://example.test/api/circles',{headers:{'CF-Connecting-IP':'203.0.113.10'}}),env);
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'60');
  assert.equal(dbTouched,false);
});

test('Cloudflare Worker rate limiter failures fall back to existing application limits',async()=>{
  const env=envWithRateCount(41);
  env.API_RATE_LIMITER={async limit(){throw new Error('temporary platform issue')}};
  const response=await worker.fetch(new Request('https://example.test/api/circles'),env);
  assert.equal(response.status,429);
});



test('content suggestions fail closed when Turnstile is not configured',async()=>{
 const env=envWithRateCount();delete env.TURNSTILE_SECRET;
 const response=await worker.fetch(new Request('https://example.test/api/content-suggestions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({page:'resources',request_type:'suggest_resource',title:'A resource',description:'A useful resource description.'})}),env);
 assert.equal(response.status,503);
});

test('content suggestions require Turnstile and are accepted after successful verification',async()=>{
 const writes=[];
 const env=envWithRateCount();
 env.DB={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};return null},async run(){writes.push({sql,args:this.args});return{meta:{changes:1}}}}}};
 const response=await worker.fetch(new Request('https://example.test/api/content-suggestions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({page:'resources',request_type:'suggest_resource',title:'A useful resource',description:'A useful resource description.',turnstileToken:'valid-test-token'})}),env);
 assert.equal(response.status,201);
 assert.equal(writes.length,1);
 assert.match(writes[0].sql,/INSERT INTO content_suggestions/);
 assert.ok(writes[0].sql.includes("'pending'"));
});

test('content suggestion pages load the shared Turnstile protection script',()=>{
 for(const path of ['../public/hachlotos.html','../public/resources.html']){
  const page=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.ok(page.includes('<script src="/turnstile.js" defer></script>'));
 }
 const script=readFileSync(new URL('../public/turnstile.js',import.meta.url),'utf8');
 assert.ok(script.includes("'/api/content-suggestions'"));
});

test('public submissions fail closed when the Turnstile secret is missing',async()=>{
  const env=envWithRateCount();delete env.TURNSTILE_SECRET;
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({turnstileToken:'test-token'})}),env);
  assert.equal(response.status,503);
});

test('public submissions reject invalid Turnstile verification',async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>new Response(JSON.stringify({success:false}),{status:200,headers:{'content-type':'application/json'}});
  try{
    const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({turnstileToken:'bad-token'})}),envWithRateCount());
    assert.equal(response.status,403);
  }finally{globalThis.fetch=originalFetch}
});


test('admin endpoints reject an incorrect bearer token',async()=>{
  const env=envWithRateCount();env.ADMIN_TOKEN='correct-admin-token';
  const response=await worker.fetch(new Request('https://example.test/api/admin/overview',{headers:{authorization:'Bearer wrong-admin-token'}}),env);
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:'Admin authorization required.'});
});

test('unauthenticated admin mutations are rejected before any database write',async()=>{
  let writes=0;
  const env={
    DB:{prepare(sql){return {bind(){return this},async first(){return {count:1}},async run(){writes++;return {meta:{changes:1}}}}}},
    ASSETS:{async fetch(){return new Response('not found',{status:404})}}
  };
  const response=await worker.fetch(new Request('https://example.test/api/admin/circles/circle-1',{method:'DELETE'}),env);
  assert.equal(response.status,401);
  assert.equal(writes,0);
});

test('public circle directory response excludes private address and credential fields',async()=>{
  const fullRow={
    id:'circle-1',name:'Public circle',neighborhood:'Brooklyn',place_type:'Shul',
    public_location:'Main Street & First Avenue',latitude:40.65,longitude:-73.95,
    timezone:'America/New_York',first_date:'2026-12-28',day:'Monday',time:'19:00',
    end_time:null,event_type:'series',end_date:null,cadence:'Weekly',
    format:'Learning',audience:'Men',language:'English',separate_gender:null,
    description:'A public description',status:'open',
    address:'99 Private Home Address',host_email:'host@example.com',
    host_token_hash:'private-token-hash'
  };
  let query='';
  const env={
    DB:{prepare(sql){query=sql;return {bind(){return this},async first(){return sql.includes('SELECT value FROM settings')?null:{count:1}},async all(){return {results:[Object.fromEntries(Object.entries(fullRow).filter(([key])=>!['address','host_email','host_token_hash'].includes(key)))]}}}}},
    ASSETS:{async fetch(){return new Response('not found',{status:404})}}
  };
  const response=await worker.fetch(new Request('https://example.test/api/circles'),env);
  assert.equal(response.status,200);
  assert.doesNotMatch(query,/address|host_email|host_token_hash/i);
  const payload=await response.json();
  assert.equal(payload.circles.length,1);
  assert.equal(Object.hasOwn(payload.circles[0],'address'),false);
  assert.equal(Object.hasOwn(payload.circles[0],'host_email'),false);
  assert.equal(Object.hasOwn(payload.circles[0],'host_token_hash'),false);
});


test('scheduled retention cleanup deletes only resolved or rejected records older than 12 months',async()=>{
  let batch=[];
  const db={
    prepare(sql){return {sql,bind(){return this},async first(){return null},async all(){return {results:[]}},async run(){return {meta:{changes:0}}}}},
    async batch(statements){batch=statements.map(x=>x.sql);return []}
  };
  await worker.scheduled({cron:"17 4 * * *"}, {DB:db}, {});
  assert.equal(batch.length,13);
  assert.match(batch[0],/join_requests WHERE status IN \('approved','rejected'\)/);
  assert.match(batch[1],/blog_posts WHERE status='rejected'/);
  assert.match(batch[2],/circle_change_requests WHERE status IN \('approved','rejected'\)/);
  assert.match(batch[3],/contact_messages WHERE status='resolved'/);
  assert.match(batch[4],/admin_notifications WHERE created_at/);
  assert.match(batch[4],/read_at IS NOT NULL OR type='email_delivery_failed'/);
  assert.match(batch[5],/DELETE FROM api_rate_limits WHERE window_start/);
  assert.match(batch[6],/DELETE FROM user_auth_tokens WHERE expires_at/);
  assert.match(batch[7],/DELETE FROM user_sessions WHERE expires_at/);
  assert.match(batch[7],/revoked_at/);
  assert.match(batch[8],/DELETE FROM admin_invites WHERE expires_at/);
  assert.match(batch[9],/DELETE FROM admin_sessions WHERE expires_at/);
  assert.match(batch[10],/DELETE FROM media_auth_tokens WHERE expires_at/);
  assert.match(batch[11],/DELETE FROM youtube_oauth_states WHERE expires_at/);
  assert.match(batch[12],/DELETE FROM media_sessions WHERE expires_at/);
  assert.match(batch[12],/revoked_at/);
  for(const sql of batch.slice(0,5)){
    assert.match(sql,/strftime\('%Y-%m-%dT%H:%M:%fZ','now','-12 months'\)/);
    assert.doesNotMatch(sql,/DELETE FROM circles|DELETE FROM notifications|status='pending'|status='published'/);
  }
});

test('notification signup stores a hashed management token and emails a fragment-only removal link',async()=>{
 const writes=[],sent=[],originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{if(String(url).includes('/turnstile/v0/siteverify'))return new Response(JSON.stringify({success:true,hostname:'example.test',action:'public_submit'}),{status:200,headers:{'content-type':'application/json'}});sent.push(JSON.parse(options.body));return new Response('{}',{status:200})};
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};return null},async run(){writes.push({sql,args:this.args});return {meta:{changes:1}}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},TURNSTILE_SECRET:'test-secret',RESEND_API_KEY:'test-key',NOTIFICATION_FROM:'Weekday Farbrengen <hello@example.com>'};
 try{
  const response=await worker.fetch(new Request('https://example.test/api/notifications',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'reader@example.com',location:'Brooklyn',turnstileToken:'test-token'})}),env);
  assert.equal(response.status,201);assert.equal((await response.json()).email_status,'sent');
  const insert=writes.find(x=>x.sql.includes('INSERT INTO notifications'));
  assert.equal(insert.args.length,6);assert.ok(Date.parse(insert.args[5])>Date.now());assert.match(insert.args[4],/^[a-f0-9]{64}$/);
  const email=sent.find(x=>x.to?.includes('reader@example.com'));assert.ok(email);assert.match(email.text,/notification-preferences\.html#token=/);assert.doesNotMatch(email.text,/notification-preferences\.html\?token=/);
 }finally{globalThis.fetch=originalFetch}
});

test('notification removal requires a valid private token and deletes only the matching email subscription',async()=>{
 const records=[],email='reader@example.com',token='a'.repeat(64),hash=createHash('sha256').update(token).digest('hex');
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};if(sql.includes('SELECT email FROM notifications'))return this.args[0]===hash&&typeof this.args[1]==='string'?{email}:null;return null},async run(){records.push({sql,args:this.args});return {meta:{changes:1}}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
 const bad=await worker.fetch(new Request('https://example.test/api/notifications/unsubscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:'wrong-token'})}),env);
 assert.equal(bad.status,400);
 const response=await worker.fetch(new Request('https://example.test/api/notifications/unsubscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token})}),env);
 assert.equal(response.status,200);assert.match((await response.json()).message,/deleted/i);
 assert.equal(records.length,1);assert.match(records[0].sql,/DELETE FROM notifications WHERE lower\(email\)=lower\(\?\)/);
 assert.equal(records[0].args[0],email);
});


test('CSP reports are accepted, safely summarized, and do not retain URL query strings',async()=>{
  const messages=[],originalWarn=console.warn;
  console.warn=(...args)=>messages.push(args.join(' '));
  try{
    const response=await worker.fetch(new Request('https://example.test/api/csp-report',{method:'POST',headers:{'content-type':'application/csp-report'},body:JSON.stringify({'csp-report':{'document-uri':'https://example.test/nigunim.html?secret=private','violated-directive':'script-src-elem','blocked-uri':'inline','source-file':'https://example.test/nigunim.js?token=private','line-number':12}})}),envWithRateCount());
    assert.equal(response.status,204);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(messages.length,1);
    assert.match(messages[0],/CSP violation/);
    assert.match(messages[0],/nigunim.html/);
    assert.doesNotMatch(messages[0],/secret|private|token/);
  }finally{console.warn=originalWarn}
});

test('CSP report endpoint rejects unsupported content types and oversized reports',async()=>{
  const unsupported=await worker.fetch(new Request('https://example.test/api/csp-report',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'}),envWithRateCount());
  assert.equal(unsupported.status,415);
  const oversized=await worker.fetch(new Request('https://example.test/api/csp-report',{method:'POST',headers:{'content-type':'application/csp-report'},body:JSON.stringify({report:'x'.repeat(9000)})}),envWithRateCount());
  assert.equal(oversized.status,413);
});

test('report-only CSP explicitly allows local scripts and the Chabad.org archive frame',async()=>{
  const response=await worker.fetch(new Request('https://example.test/'),envWithRateCount());
  const policy=response.headers.get('content-security-policy-report-only');
  assert.match(policy,/script-src 'self'/);
  assert.ok(policy.includes('frame-src https://js.stripe.com https://hooks.stripe.com https://www.chabad.org'));
  assert.ok(policy.includes('script-src \'self\' https://js.stripe.com'));
  assert.ok(policy.includes('connect-src \'self\' https://api.stripe.com'));
  assert.match(policy,/report-uri \/api\/csp-report/);
});


test('browser recording is permitted only for same-origin media capture and blob playback',async()=>{
 const response=await worker.fetch(new Request('https://example.test/'),envWithRateCount());
 const policy=response.headers.get('content-security-policy-report-only');
 const permissions=response.headers.get('permissions-policy');
 assert.match(permissions,/camera=\(self\)/);
 assert.match(permissions,/microphone=\(self\)/);
 assert.match(policy,/media-src 'self' blob:/);
});


test('browser recording is strictly local and requires explicit technical acknowledgement',()=>{
 const page=readFileSync(new URL('../public/record.html',import.meta.url),'utf8');
 const script=readFileSync(new URL('../public/recording.js',import.meta.url),'utf8');
 assert.match(page,/id="record-warning" type="checkbox"/);
 assert.match(page,/not uploaded to Weekday Farbrengen/);
 assert.match(page,/Stop & save recording/);
 assert.match(script,/navigator\.mediaDevices\.getUserMedia/);
 assert.match(script,/new Blob\(chunks/);
 assert.match(script,/URL\.createObjectURL/);
 assert.doesNotMatch(script,/fetch\s*\(|XMLHttpRequest|sendBeacon|\/api\//i);
});

test("RealtimeKit browser SDK signaling and UI assets are allowed by report-only CSP", async () => {
  const response = await worker.fetch(new Request("https://example.test/"), envWithRateCount());
  const policy = response.headers.get("content-security-policy-report-only");
  assert.ok(policy.includes("connect-src 'self'"));
  assert.ok(policy.includes("https://api.realtime.cloudflare.com"));
  assert.ok(policy.includes("wss://*.realtime.cloudflare.com"));
  assert.ok(policy.includes("https://r2.cloudflarestorage.com"));
  assert.ok(policy.includes("https://rtk-assets.realtime.cloudflare.com"));
  assert.ok(policy.includes("font-src 'self' data: https://unpkg.com https://rtk-assets.realtime.cloudflare.com"));
});


test('private livestream links are not retained in browser history or referrer headers',()=>{
  const html=readFileSync(new URL('../public/livestream-watch.html',import.meta.url),'utf8');
  const script=readFileSync(new URL('../public/livestream-watch.js',import.meta.url),'utf8');
  assert.match(html,/<meta name="referrer" content="no-referrer">/);
  assert.match(script,/if\(privateToken\)history\.replaceState\(null,"",location\.pathname\)/);
  assert.match(script,/referrerPolicy:"no-referrer"/);
});


test('admin livestream payment review includes the correct initial-refund amount and explanation',()=>{
  const workerSource=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  const adminSource=readFileSync(new URL('../public/admin.js',import.meta.url),'utf8');
  assert.match(workerSource,/b\.initial_payment_status,b\.initial_payment_cents,b\.initial_payment_ref,b\.final_payment_status/);
  assert.match(workerSource,/b\.initial_payment_status='refunded'/);
  assert.match(adminSource,/Amount requiring review: \$'/);
  assert.match(adminSource,/The initial \$2\.50 payment was refunded after the broadcast started/);
  assert.match(adminSource,/Hosted media storage requests/);
});


test('admin livestream payment review exposes provider, archive, and Stripe retry state',()=>{
  const workerSource=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  const adminSource=readFileSync(new URL('../public/admin.js',import.meta.url),'utf8');
  for (const field of [
    'b.initial_payment_ref','b.final_payment_ref','b.final_payment_attempted_at',
    'b.provider_shutdown_status','b.mux_shutdown_status','b.realtimekit_shutdown_status',
    'b.realtimekit_host_revocation_status','b.recording_import_status',
    'b.recording_import_error_code','b.recording_import_lease_until','b.mux_asset_cleanup_status'
  ]) assert.ok(workerSource.includes(field), 'Admin query must expose '+field);
  assert.match(adminSource,/Provider shutdown:/);
  assert.match(adminSource,/Recording archive:/);
  assert.match(adminSource,/Stripe references:/);
  assert.match(adminSource,/Last final-payment attempt:/);
  assert.match(workerSource,/b\.recording_import_status IN \('pending','failed','importing'\)/);
  assert.match(workerSource,/b\.mux_asset_cleanup_status='pending'/);
  assert.match(adminSource,/Livestream payment &amp; reconciliation issues/);
  assert.match(adminSource,/Provider shutdown or host-token revocation is still retrying/);
  assert.match(adminSource,/Recording archive import is pending, retrying, or still leased/);
});

test('livestream end requests are rate limited before provider shutdown calls',async()=>{
  const id='12345678-1234-4234-8234-123456789abc';
  const response=await worker.fetch(new Request('https://example.test/api/livestream/broadcasts/'+id+'/end',{
    method:'POST',headers:{'content-type':'application/json'}
  }),envWithRateCount(6));
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'60');
});


test('new circle submissions accept the Mixed format',async()=>{
  const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};return null},async run(){return {meta:{changes:1}}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},TURNSTILE_SECRET:'test-secret'};
  const payload={turnstileToken:'test-token',name:'Test Circle',host_name:'Test Host',email:'host@example.com',neighborhood:'Brooklyn, NY',place_type:'Home',format:'Mixed',public_location:'Church Avenue & Flatbush Avenue',latitude:40.65,longitude:-73.95,timezone:'America/New_York',first_date:'2026-12-21',day:'Monday',time:'19:00',event_type:'series',cadence:'Weekly',audience:'Men'};
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(url)=>String(url).includes('/turnstile/v0/siteverify')?new Response(JSON.stringify({success:true,hostname:'example.test',action:'public_submit'}),{status:200,headers:{'content-type':'application/json'}}):new Response('{}',{status:200});
  const response=await worker.fetch(new Request('https://example.test/api/circles',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),env);
  globalThis.fetch=originalFetch;
  assert.equal(response.status,201);
});

test('creator change requests do not reject Mixed as an invalid format',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'open',first_date:'2026-12-21',day:'Monday',time:'19:00',end_time:null,event_type:'series',end_date:null,cadence:'Weekly',format:'Learning',neighborhood:'Brooklyn',place_type:'Home',address:'',public_location:'Main St & First Ave',latitude:40.65,longitude:-73.95,timezone:'America/New_York',description:'',language:'English'};
  const response=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer private-test-token'},body:JSON.stringify({changes:{format:'Mixed'}})}),creatorEnv(circle,'private-test-token'));
  assert.equal(response.status,201);
  const result=await response.json();
  assert.ok(result.request_id);
});

test('admin circle deletion removes dependent join and change requests before deleting the circle',async()=>{
  const statements=[];
  const db={
    prepare(sql){return{sql,args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql==='SELECT id FROM circles WHERE id=?')return this.args[0]==='circle-1'?{id:'circle-1'}:null;return null}}},
    async batch(items){statements.push(...items.map(item=>({sql:item.sql,args:item.args})));return[]}
  };
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},ADMIN_TOKEN:'test-admin'};
  const response=await worker.fetch(new Request('https://example.test/api/admin/circles/circle-1',{method:'DELETE',headers:{authorization:'Bearer test-admin'}}),env);
  assert.equal(response.status,200);
  assert.deepEqual(statements.map(x=>x.sql),[
    'DELETE FROM join_requests WHERE circle_id=?',
    'DELETE FROM circle_change_requests WHERE circle_id=?',
    'DELETE FROM circles WHERE id=?'
  ]);
  assert.deepEqual(statements.map(x=>x.args),[['circle-1'],['circle-1'],['circle-1']]);
});

test('admin circle deletion preserves circles referenced by livestream records',async()=>{
  let batches=0;
  const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql==='SELECT id FROM circles WHERE id=?')return this.args[0]==='circle-1'?{id:'circle-1'}:null;if(sql==='SELECT id,status FROM live_broadcasts WHERE circle_id=? LIMIT 1')return this.args[0]==='circle-1'?{id:'broadcast-1',status:'ended'}:null;return null}}},async batch(){batches++}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}},ADMIN_TOKEN:'test-admin'};
  const response=await worker.fetch(new Request('https://example.test/api/admin/circles/circle-1',{method:'DELETE',headers:{authorization:'Bearer test-admin'}}),env);
  assert.equal(response.status,409);
  assert.match((await response.json()).error,/livestream record/i);
  assert.equal(batches,0);
});


test('creator join-request inbox is scoped to the circle and requires its private token',async()=>{
  const circle={id:'circle-1',name:'Test circle',host_email:'host@example.com',host_name:'Host',creator_status:'active',status:'open',address:'Private address'};
  const privateRequest={id:'join-1',name:'Applicant',email:'applicant@example.com',message:'Please let me join.',created_at:'2026-12-27T12:00:00.000Z'};
  const expectedHash=createHash('sha256').update('circle-private-token').digest('hex');
  let inboxQuery='';
  const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};if(sql.includes('FROM circles WHERE id=? AND host_token_hash=?'))return this.args[0]===circle.id&&this.args[1]===expectedHash?circle:null;return null},async all(){inboxQuery=sql;return{results:[privateRequest]}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
  const denied=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests',{headers:{authorization:'Bearer wrong-token'}}),env);
  assert.equal(denied.status,403);
  const allowed=await worker.fetch(new Request('https://example.test/api/host/circles/circle-1/join-requests',{headers:{authorization:'Bearer circle-private-token'}}),env);
  assert.equal(allowed.status,200);
  assert.match(inboxQuery,/WHERE circle_id=\? AND status='pending'/);
  const payload=await allowed.json();
  assert.deepEqual(payload.requests,[privateRequest]);
});

test('Staging deployment requires its own Turnstile secret before remote migrations',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/deploy-staging.yml',import.meta.url),'utf8');
  const guard=workflow.indexOf('Require Staging Turnstile verification before deployment');
  const migration=workflow.indexOf('Apply remote Staging D1 migrations');
  const deploy=workflow.indexOf('Deploy Worker and assets to Staging only');
  assert.ok(guard>=0&&migration>guard&&deploy>migration);
  const preflight=workflow.slice(guard,migration);
  assert.match(preflight,/test -n "\$STAGING_TURNSTILE_SECRET"/);
  assert.match(preflight,/secrets\.STAGING_TURNSTILE_SECRET/);
});

test('public circle directory returns only public location fields and never private host data',async()=>{
  const circle={id:'circle-public',name:'Community learning',neighborhood:'Brooklyn, NY',place_type:'Shul',public_location:'Main Street & First Avenue · possible block 1',latitude:40.65,longitude:-73.95,timezone:'America/New_York',first_date:'2027-01-04',day:'Monday',time:'19:00',end_time:null,event_type:'one_off',end_date:null,cadence:null,format:'Learning',audience:'Men',language:'English',separate_gender:1,description:'Weekly learning',status:'open',creator_status:'active',address:'99 Private Home Street',host_email:'host@example.com',host_token_hash:'private-hash'};
  let directoryQuery='';
  const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return{count:1};return null},async all(){directoryQuery=sql;const {address,host_email,host_token_hash,host_name,...publicCircle}=circle;return{results:[publicCircle]}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
  const response=await worker.fetch(new Request('https://example.test/api/circles'),env);
  assert.equal(response.status,200);
  const payload=await response.json();
  assert.equal(payload.circles.length,1);
  const listed=payload.circles[0];
  assert.doesNotMatch(directoryQuery,/address|host_email|host_token_hash|host_name/);
  assert.equal(listed.public_location,'Main Street & First Avenue');
  for(const key of ['address','host_email','host_token_hash','host_name'])assert.equal(Object.hasOwn(listed,key),false);
  assert.equal(listed.neighborhood,'Brooklyn, NY');
});

test('temporary livestream provider test endpoint requires administrator authorization',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/admin/livestream-provider-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'start'})}),envWithRateCount());
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:'Admin authorization required.'});
});

test('temporary livestream provider test endpoint rejects non-owner administrator sessions',async()=>{
  const token='a'.repeat(64);
  const db={prepare(){return {bind(){return this},async first(){return {id:'admin-editor',role:'editor'}},async run(){return {meta:{changes:1}}}}}};
  const env={DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
  const response=await worker.fetch(new Request('https://example.test/api/admin/livestream-provider-test',{method:'POST',headers:{'content-type':'application/json',cookie:'__Host-wf_admin_session='+token},body:JSON.stringify({action:'start'})}),env);
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:'Admin authorization required.'});
});
