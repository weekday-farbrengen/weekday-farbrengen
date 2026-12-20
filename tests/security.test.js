import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

function envWithRateCount(count=1){
  const db={prepare(sql){return {bind(){return this},async first(){return {count}},async run(){return {meta:{changes:1}}}}}};
  return {DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
}

test('API responses include baseline security headers',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json','content-length':'70000'},body:'{}'}),envWithRateCount());
  assert.equal(response.status,413);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  assert.equal(response.headers.get('x-frame-options'),'SAMEORIGIN');
});

test('public submission endpoints reject oversized request bodies',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json','content-length':'70000'},body:'{}'}),envWithRateCount());
  assert.equal(response.status,413);
  assert.deepEqual(await response.json(),{error:'Request body is too large.'});
});

test('public submission endpoints are rate limited',async()=>{
  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})}),envWithRateCount(7));
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'60');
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

test('JSON endpoints reject simple cross-origin content types',async()=>{\n  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'}),envWithRateCount());\n  assert.equal(response.status,415);\n});\n
test('streamed request bodies are capped even without Content-Length',async()=>{\n  const response=await worker.fetch(new Request('https://example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:'x'.repeat(70000)})}),envWithRateCount());\n  assert.equal(response.status,413);\n});\n