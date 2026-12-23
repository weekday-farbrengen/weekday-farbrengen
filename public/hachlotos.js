const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hList=document.querySelector('#hachlotos-list'),hSearch=document.querySelector('#hachlota-search'),tohuList=document.querySelector('#tohu-list'),tohuSearch=document.querySelector('#tohu-search'),sList=document.querySelector('#sources-list'),sSearch=document.querySelector('#source-search');let hItems=[],sItems=[];
function card(h){
 const scoreKeys=['emphasis_score','ripple_score','doability_score','reach_score'];
 const scoreNames=['Emphasis','Ripple','Doability','Reach'];
 const dots='<span class="hachlota-score-dots" role="img" aria-label="'+scoreNames.map((name,i)=>name+': '+(Number(h[scoreKeys[i]])>=1&&Number(h[scoreKeys[i]])<=5?'score '+Number(h[scoreKeys[i]]):'not scored')).join('; ')+'">'+scoreKeys.map(key=>{const score=Number(h[key]);const level=Number.isInteger(score)&&score>=1&&score<=5?score:'unset';return '<i class="score-dot score-'+level+'" aria-hidden="true"></i>';}).join('')+'</span>';
 const level=h.level==='tohu'?'Tohu challenge':'';
 const summaryMeta=level;
 const refs=h.sources?.length?'<div class="library-related"><strong>Sources</strong><ul>'+h.sources.map(s=>'<li><a href="#source-'+esc(s.id)+'">'+esc([s.title,s.work,s.volume,s.page,s.letter].filter(Boolean).join(' · '))+'</a>'+(s.verification_status==='verified'?' <span class="source-status">Verified</span>':s.verification_status==='partial'?' <span class="source-status">Partially verified</span>':s.verification_status==='reference_only'?' <span class="source-status">Reference details only</span>':' <span class="source-status">Not yet verified</span>')+'</li>').join('')+'</ul></div>':'';
 const resources=h.resources?.length?'<div class="library-related"><strong>Resources</strong><ul>'+h.resources.map(r=>r.group_id?'<li><a href="/resources.html#'+esc(r.group_slug)+'">'+esc(r.group_title)+' — view resources</a></li>':'<li><a href="/resources.html#resource-'+esc(r.id)+'">'+esc(r.title)+'</a></li>').join('')+'</ul></div>':'';
 return '<details class="library-hachlota-card" id="'+esc(h.slug)+'"><summary><span class="hachlota-summary-title">'+esc(h.title)+'</span>'+dots+(summaryMeta?'<span class="hachlota-summary-meta">'+esc(summaryMeta)+'</span>':'')+'<span class="hachlota-toggle" aria-hidden="true"></span></summary><div class="hachlota-card-content">'+(h.description?'<p>'+esc(h.description).replace(/\n/g,'<br>')+'</p>':'')+refs+resources+'</div></details>';
}
function renderGroupedHachlotos(container,items,emptyMessage){
 if(!items.length){container.innerHTML='<p class="library-empty">'+emptyMessage+'</p>';return;}
 const groups=new Map();
 items.forEach(item=>{const name=item.category||'Other Hachlotos';if(!groups.has(name))groups.set(name,[]);groups.get(name).push(item);});
 container.innerHTML=Array.from(groups.entries()).map(([name,entries])=>'<section class="library-category"><h3 class="library-category-banner">'+esc(name)+'</h3><div class="library-category-items">'+entries.map(card).join('')+'</div></section>').join('');
}
function renderHachlotos(){
 const q=hSearch.value.trim().toLowerCase();
 const filtered=hItems.filter(x=>(x.title+' '+x.description+' '+x.category+' '+x.level).toLowerCase().includes(q));
 renderGroupedHachlotos(hList,filtered,'No published Hachlotos match that search.');
}
function renderTohu(){
 const q=tohuSearch.value.trim().toLowerCase();
 const filtered=hItems.filter(x=>x.level==='tohu'&&(x.title+' '+x.description+' '+x.category).toLowerCase().includes(q));
 renderGroupedHachlotos(tohuList,filtered,'No published Tohu challenges match that search.');
}
function renderSources(){
 const q=sSearch.value.trim().toLowerCase();
 const filtered=sItems.filter(x=>[x.title,x.work,x.volume,x.page,x.letter,x.passage,x.description].join(' ').toLowerCase().includes(q));
 sList.innerHTML=filtered.length?filtered.map(s=>'<article class="library-card" id="source-'+esc(s.id)+'"><div class="library-card-meta">'+esc(({verified:'Verified reference',partial:'Partially verified',unverified:'Not yet verified',reference_only:'Reference details only'})[s.verification_status]||'Source')+'</div><h3>'+esc(s.title)+'</h3><p>'+esc([s.work,s.volume,s.page,s.letter].filter(Boolean).join(' · '))+'</p>'+(s.passage?'<p>'+esc(s.passage)+'</p>':'')+(s.description?'<p>'+esc(s.description)+'</p>':'')+(s.url?'<p><a href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">Open source</a></p>':'')+'</article>').join(''):'<p class="library-empty">No published sources match that search.</p>';
}
hSearch.addEventListener('input',renderHachlotos);tohuSearch.addEventListener('input',renderTohu);sSearch.addEventListener('input',renderSources);
Promise.all([fetch('/api/hachlotos').then(r=>{if(!r.ok)throw Error();return r.json()}),fetch('/api/sources').then(r=>{if(!r.ok)throw Error();return r.json()})]).then(([h,s])=>{hItems=h.hachlotos||[];sItems=s.sources||[];renderHachlotos();renderTohu();renderSources()}).catch(()=>{hList.innerHTML='<p class="library-empty">Hachlotos are temporarily unavailable. Please try again later.</p>';tohuList.innerHTML='<p class="library-empty">Tohu challenges are temporarily unavailable. Please try again later.</p>';sList.innerHTML='<p class="library-empty">Sources are temporarily unavailable. Please try again later.</p>'});
const suggestionForm=document.querySelector('#content-suggestion-form');
if(suggestionForm)suggestionForm.addEventListener('submit',async event=>{event.preventDefault();const status=suggestionForm.querySelector('.suggestion-status'),button=suggestionForm.querySelector('button[type="submit"]'),data=Object.fromEntries(new FormData(suggestionForm).entries());data.page=suggestionForm.dataset.page;status.textContent='Sending…';button.disabled=true;try{const response=await fetch('/api/content-suggestions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw Error(result.error||'Could not send your suggestion.');suggestionForm.reset();status.textContent=result.message||'Thank you. Your suggestion has been sent for review.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}});
