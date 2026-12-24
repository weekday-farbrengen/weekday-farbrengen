const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanLocation=v=>String(v||'').replace(/\s*[·,]\s*(?:possible block|match)\s*#?\d+\s*/ig,'').trim().replace(/[·,]\s*$/,'');
const timeLabel=t=>{if(!t)return '';const [h,m]=t.split(':').map(Number);return (h%12||12)+':'+String(m).padStart(2,'0')+' '+(h>=12?'PM':'AM')};
const englishDate=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}):'No upcoming session scheduled';
const livestreamDate=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?'':date.toLocaleString(undefined,{weekday:'long',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})};
let circles=[];let liveByCircle=new Map();let upcomingByCircle=new Map();let recordingsByCircle=new Map();
function card(c){const publicLocation=cleanLocation(c.public_location||'');return '<article class="all-card"><div class="all-card-top"><div><h3>'+esc(c.name)+'</h3><p class="all-location">'+esc(c.neighborhood||'Location not specified')+'</p>'+(publicLocation&&publicLocation!==c.neighborhood?'<p class="all-public-location">'+esc(publicLocation)+'</p>':'')+'</div><span class="all-format">'+esc(c.format)+'</span></div><p class="all-meeting"><strong>'+esc(c.day)+'</strong> · '+esc(timeLabel(c.time))+(c.end_time?'–'+esc(timeLabel(c.end_time)):'')+' · '+(c.event_type==='one_off'?'One-off · '+esc(c.first_date):esc(c.cadence)+(c.end_date?' · through '+esc(c.end_date):''))+'</p><p class="all-next-session"><strong>Next session:</strong> '+esc(englishDate(c.next_session_date))+(c.next_session_hebrew?' <span dir="rtl">· '+esc(c.next_session_hebrew)+'</span>':'')+'</p><p class="all-description">'+esc(c.description||'A regular circle for connection and growth.')+'</p><p class="all-meta">Men · '+esc(c.place_type||'Meeting place shared by host')+'</p>'+(liveByCircle.has(c.id)?liveByCircle.get(c.id).map(l=>'<a class="btn" href="/livestream-watch.html?id='+encodeURIComponent(l.id)+'">Watch live</a>').join(' '):'')+(upcomingByCircle.has(c.id)?upcomingByCircle.get(c.id).map(s=>'<p class="map-note"><strong>UPCOMING LIVESTREAM</strong> · '+esc(livestreamDate(s.scheduledStartAt))+' · The host will start manually.</p>').join(''):'')+(recordingsByCircle.has(c.id)?recordingsByCircle.get(c.id).map(r=>'<p class="all-meta">Recording views: '+esc(r.viewCount??0)+'</p><a class="btn" href="/api/media/public/'+encodeURIComponent(r.mediaItemId)+'/content">Watch recording</a>').join(' '):'')+'<button class="btn all-join" type="button" data-join="'+esc(c.id)+'">Request to join</button></article>'}
function show(items,label){$('#all-list').innerHTML=items.length?items.map(card).join(''):'<p class="muted">No active farbrengens match those filters. Try changing or clearing them.</p>';$('#all-shown').textContent=items.length+' shown';$('#all-status').textContent=label;$('#all-list').querySelectorAll('[data-join]').forEach(b=>b.onclick=()=>joinRequest(b.dataset.join))}
function applyFilters(e){if(e)e.preventDefault();const q=$('#all-search').value.trim().toLowerCase(),day=$('#all-day').value,cadence=$('#all-cadence').value,format=$('#all-format').value,place=$('#all-place').value,dateFrom=$('#all-date-from').value,dateTo=$('#all-date-to').value;const found=circles.filter(c=>{const text=[c.name,c.neighborhood,c.public_location,c.description].join(' ').toLowerCase();return(!q||text.includes(q))&&(!day||c.day===day)&&(!cadence||(cadence==='One-off'?c.event_type==='one_off':c.event_type!=='one_off'&&c.cadence===cadence))&&(!format||c.format===format)&&(!place||c.place_type===place)&&(!dateFrom||(c.next_session_date&&c.next_session_date>=dateFrom))&&(!dateTo||(c.next_session_date&&c.next_session_date<=dateTo))});show(found,'Showing '+found.length+' of '+circles.length+' approved active farbrengen(s).')}
async function joinRequest(id){const name=prompt('Your name for the host:');if(!name)return;const email=prompt('Your email address (required for the decision notification):');if(!email)return;const message=prompt('A short message to the host:')||'';try{const r=await fetch('/api/join-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({circle_id:id,name,email,message})});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');let notice='Your request has been sent. We will email you when the host decides.';if(d.email_status?.applicant==='failed'&&d.email_status?.host==='failed')notice='Your request is saved, but neither confirmation nor host notification email could be sent. The site admin has been alerted.';else if(d.email_status?.applicant==='failed')notice='Your request is saved and the host was notified, but your confirmation email could not be sent. The site admin has been alerted.';else if(d.email_status?.host==='failed')notice='Your request is saved, but the host notification email could not be sent. The site admin has been alerted.';alert(notice)}catch(e){alert(e.message)}}
$('#all-menu').onclick=()=>$('#all-nav').classList.toggle('open');
$('#all-filters').addEventListener('submit',applyFilters);['all-day','all-cadence','all-format','all-place','all-date-from','all-date-to'].forEach(id=>$('#'+id).addEventListener('change',applyFilters));$('#all-search').addEventListener('input',applyFilters);
$('#all-reset').onclick=()=>{$('#all-filters').reset();show(circles,'Showing all '+circles.length+' approved active farbrengen(s).')};
Promise.all([
 fetch('/api/circles').then(r=>{if(!r.ok)throw Error('Could not load the directory');return r.json()}),
 fetch('/api/livestream/public',{cache:'no-store'}).then(r=>r.ok?r.json():{broadcasts:[],upcoming:[]}).catch(()=>({broadcasts:[],upcoming:[]})),
 fetch('/api/livestream/public-recordings',{cache:'no-store'}).then(r=>r.ok?r.json():{recordings:[]}).catch(()=>({recordings:[]}))
]).then(([d,live,recordings])=>{
 circles=d.circles||[];
 liveByCircle=new Map();
 for(const stream of live.broadcasts||[]){
  const circleId=stream.circle?.id;if(!circleId)continue;
  if(!liveByCircle.has(circleId))liveByCircle.set(circleId,[]);
  liveByCircle.get(circleId).push(stream);
 }
 upcomingByCircle=new Map();
 for(const stream of live.upcoming||[]){
  const circleId=stream.circle?.id;if(!circleId||!stream.scheduledStartAt)continue;
  if(!upcomingByCircle.has(circleId))upcomingByCircle.set(circleId,[]);
  upcomingByCircle.get(circleId).push(stream);
 }
 recordingsByCircle=new Map();
 for(const recording of recordings.recordings||[]){
  const circleId=recording.circle?.id;if(!circleId)continue;
  if(!recordingsByCircle.has(circleId))recordingsByCircle.set(circleId,[]);
  recordingsByCircle.get(circleId).push(recording);
 }
 $('#all-total').textContent=circles.length+' approved active farbrengen(s)';
 show(circles,'Showing all '+circles.length+' approved active farbrengen(s).');
}).catch(()=>{$('#all-total').textContent='Unavailable';$('#all-status').textContent='The directory could not be loaded. Please refresh to try again.'});
