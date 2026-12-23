const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hList=document.querySelector('#hachlotos-list'),hSearch=document.querySelector('#hachlota-search'),tohuList=document.querySelector('#tohu-list'),tohuSearch=document.querySelector('#tohu-search'),sList=document.querySelector('#sources-list'),sSearch=document.querySelector('#source-search');let hItems=[],sItems=[];
function card(h){
 const rank=Number(h.sort_order)>=1&&Number(h.sort_order)<=30?'<span class="source-status">Rank '+Number(h.sort_order)+'</span>':'';
 const level=h.level==='tohu'?'<span class="source-status">Tohu challenge</span>':'';
 const category='<div class="library-card-meta">'+esc(h.category||'Hachlota')+' '+rank+' '+level+'</div>';
 const refs=h.sources?.length?'<div class="library-related"><strong>Sources</strong><ul>'+h.sources.map(s=>'<li><a href="#source-'+esc(s.id)+'">'+esc([s.title,s.work,s.volume,s.page,s.letter].filter(Boolean).join(' · '))+'</a>'+(s.verification_status==='verified'?' <span class="source-status">Verified</span>':s.verification_status==='partial'?' <span class="source-status">Partially verified</span>':s.verification_status==='reference_only'?' <span class="source-status">Reference details only</span>':' <span class="source-status">Not yet verified</span>')+'</li>').join('')+'</ul></div>':'';
 const resources=h.resources?.length?'<div class="library-related"><strong>Resources</strong><ul>'+h.resources.map(r=>r.group_id?'<li><a href="/resources.html#'+esc(r.group_slug)+'">'+esc(r.group_title)+' — view resources</a></li>':'<li><a href="/resources.html#resource-'+esc(r.id)+'">'+esc(r.title)+'</a></li>').join('')+'</ul></div>':'';
 return '<article class="library-card" id="'+esc(h.slug)+'">'+category+'<h3>'+esc(h.title)+'</h3>'+(h.description?'<p>'+esc(h.description).replace(/\n/g,'<br>')+'</p>':'')+refs+resources+'</article>';
}
function renderHachlotos(){
 const q=hSearch.value.trim().toLowerCase();
 const filtered=hItems.filter(x=>(x.title+' '+x.description+' '+x.category+' '+x.level).toLowerCase().includes(q));
 hList.innerHTML=filtered.length?filtered.map(card).join(''):'<p class="library-empty">No published Hachlotos match that search.</p>';
}
function renderTohu(){
 const q=tohuSearch.value.trim().toLowerCase();
 const filtered=hItems.filter(x=>x.level==='tohu'&&(x.title+' '+x.description+' '+x.category).toLowerCase().includes(q));
 tohuList.innerHTML=filtered.length?filtered.map(card).join(''):'<p class="library-empty">No published Tohu challenges match that search.</p>';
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
