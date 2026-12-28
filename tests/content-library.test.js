import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';

function env(){
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('api_rate_limits'))return {count:1};return null},async all(){return {results:[]}},async run(){return {meta:{changes:1}}},async raw(){return []}}},async batch(){return []}};
 return {DB:db,ASSETS:{async fetch(){return new Response('not found',{status:404})}}};
}

test('public Hachlotos, Sources and Resources endpoints return independent collections',async()=>{
 for(const [path,key] of [['/api/hachlotos','hachlotos'],['/api/sources','sources'],['/api/resources','groups']]){
  const response=await worker.fetch(new Request('https://example.test'+path),env());
  assert.equal(response.status,200,path);
  const data=await response.json();
  assert.ok(Array.isArray(data[key]),path);
 }
});

test('all content editing collections require admin bearer authentication',async()=>{
 for(const collection of ['hachlotos','sources','resource-groups','resources']){
  const response=await worker.fetch(new Request('https://example.test/api/admin/content/'+collection),env());
  assert.equal(response.status,401,collection);
  assert.deepEqual(await response.json(),{error:'Admin authorization required.'});
 }
});

test('content schema permits Hachlotos without sources or resources',()=>{
 const schema=readFileSync(new URL('../migrations/0029_hachlotos_sources_resources.sql',import.meta.url),'utf8');
 assert.match(schema,/CREATE TABLE IF NOT EXISTS hachlotos/);
 assert.match(schema,/CREATE TABLE IF NOT EXISTS hachlota_sources/);
 assert.match(schema,/CREATE TABLE IF NOT EXISTS hachlota_resources/);
 assert.doesNotMatch(schema,/source_id TEXT NOT NULL REFERENCES sources\(id\).*hachlotos/);
});

test('public Sources API does not select private verification notes',()=>{
 const source=readFileSync(new URL('../src/content.js',import.meta.url),'utf8');
 const query=source.match(/SELECT id,title,work,volume,page,letter,passage,description,url,verification_status[^']* FROM sources/);
 assert.ok(query);
 assert.doesNotMatch(query[0],/notes/);
});

test('public pages provide separate Hachlotos, Sources and Resources navigation',()=>{
 const home=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.ok(home.includes('/hachlotos.html'));assert.ok(!home.includes('/sources.html'));assert.ok(home.includes('/resources.html'));const combined=readFileSync(new URL('../public/hachlotos.html',import.meta.url),'utf8');assert.ok(combined.includes('<h1>Hachlotos / Sources</h1>'));assert.ok(combined.includes('id="sources-list"'));assert.ok(combined.includes('content-suggestion-form'));
 const resources=readFileSync(new URL('../public/resources.html',import.meta.url),'utf8');
 assert.match(resources,/<h1>Resources<\/h1>/);assert.ok(resources.includes('content-suggestion-form'));
});

test('suggestion migration and review endpoints are implemented',()=>{
 const schema=readFileSync(new URL('../migrations/0030_content_suggestions.sql',import.meta.url),'utf8');
 assert.ok(schema.includes('CREATE TABLE IF NOT EXISTS content_suggestions'));
 const source=readFileSync(new URL('../src/content.js',import.meta.url),'utf8');
 assert.ok(source.includes('/api/content-suggestions'));
 assert.ok(source.includes('/api/admin/content-suggestions'));
 assert.ok(source.includes("status='converted'"));
});
test('admin suggestions queue has no arbitrary record cap',()=>{
 const source=readFileSync(new URL('../src/content.js',import.meta.url),'utf8');
 const start=source.indexOf('SELECT * FROM content_suggestions ORDER BY');
 const end=source.indexOf('").all()',start);
 assert.ok(start>=0&&end>start);
 assert.doesNotMatch(source.slice(start,end),/\bLIMIT\b/i);
});
test('direct resource relationship binds sort order before resource ID',()=>{
 const source=readFileSync(new URL('../src/content.js',import.meta.url),'utf8');
 assert.ok(source.includes('.bind(id,i,resourceIds[i])'));
});

test('Hachlota score migration adds four optional validated factor scores',()=>{
 const schema=readFileSync(new URL('../migrations/0033_hachlota_factor_scores.sql',import.meta.url),'utf8');
 for(const field of ['emphasis_score','ripple_score','doability_score','reach_score']){
  assert.match(schema,new RegExp('ADD COLUMN '+field+' INTEGER'));
  assert.match(schema,new RegExp(field+' IS NULL OR \\('+field+' BETWEEN 1 AND 5\\)'));
 }
});
test('public Hachlota cards display four factor dots instead of numeric ranks',()=>{
 const source=readFileSync(new URL('../public/hachlotos.js',import.meta.url),'utf8');
 assert.match(source,/emphasis_score.*ripple_score.*doability_score.*reach_score/);
 assert.match(source,/hachlota-score-dots/);
 assert.doesNotMatch(source,/Rank '\+Number\(h\.sort_order\)/);
 const page=readFileSync(new URL('../public/hachlotos.html',import.meta.url),'utf8');
 assert.match(page,/How to read the four indicators/);
 assert.match(page,/score-5/);
});
test('admin Hachlota editor exposes all four factor scores',()=>{
 const admin=readFileSync(new URL('../public/admin.js',import.meta.url),'utf8');
 for(const field of ['emphasis_score','ripple_score','doability_score','reach_score'])assert.ok(admin.includes(field));
 assert.match(admin,/Not scored/);
});


test('Nigunim page restores the Nichoach archive, volume index, and individual search results without unfinished lyrics placeholder',()=>{
 const page=readFileSync(new URL('../public/nigunim.html',import.meta.url),'utf8');
 const script=readFileSync(new URL('../public/nigunim.js',import.meta.url),'utf8');
 assert.match(page,/Heichal Haneginah – Niggunei Chassidim/);
 assert.match(page,/id="nichoach-archive"/);
 assert.match(page,/Chabad.org Nichoach Chabad Melodies archive/);
 assert.doesNotMatch(page,/nichoach-track-index|Browse all 172 Nichoach tracks by volume/);
 assert.match(script,/const nichoachVolumes=/);
 assert.match(script,/Nichoach · Volume/);
 assert.match(script,/tracks\.push\(\[title,'Nichoach · Volume '\+volume,url/);
 assert.match(script,/Nigun Hisvaadus/);
 assert.doesNotMatch(page,/Lyrics collection coming soon/);
});
