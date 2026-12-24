const $=s=>document.querySelector(s);
const map=L.map('farbrengen-map').setView([20,0],2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
let circles=[],markers=[],userPoint=null,mapFocus=null,mapSearchTimer=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const timeLabel=t=>{if(!t)return '';const [h,m]=t.split(':').map(Number);return (h%12||12)+':'+String(m).padStart(2,'0')+' '+(h>=12?'PM':'AM')};
const distance=(a,b)=>{const r=3958.8,rad=x=>x*Math.PI/180,dl=rad(b.lat-a.lat),dn=rad(b.lon-a.lon),q=Math.sin(dl/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dn/2)**2;return 2*r*Math.asin(Math.sqrt(q))};
function cleanLocation(value){return String(value||'').replace(/\s*[·,]\s*(?:possible block|match)\s*#?\d+\s*/ig,'').trim().replace(/[·,]\s*$/,'')}
function filtered(){const q=mapFocus?'':$('#map-search').value.trim().toLowerCase(),day=$('#map-day').value,time=$('#map-time').value;return circles.filter(c=>{const s=(c.neighborhood+' '+(c.public_location||'')+' '+c.name).toLowerCase();if(q&&!s.includes(q))return false;if(day&&c.day!==day)return false;const h=Number((c.time||'00:00').split(':')[0]);if(time==='morning'&&h>=12)return false;if(time==='afternoon'&&(h<12||h>=17))return false;if(time==='evening'&&(h<17||h>=21))return false;if(time==='late'&&h<21)return false;return true})}
function render(){const found=filtered();const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Motzaei Shabbos'];$('#day-summary').innerHTML=days.map(day=>'<span class="map-day-chip">'+day+': <b>'+circles.filter(c=>c.day===day).length+'</b></span>').join('');if(userPoint)found.sort((a,b)=>{const da=a.latitude?distance(userPoint,{lat:+a.latitude,lon:+a.longitude}):Infinity,db=b.latitude?distance(userPoint,{lat:+b.latitude,lon:+b.longitude}):Infinity;return da-db});markers.forEach(m=>map.removeLayer(m));markers=[];const located=found.filter(c=>Number.isFinite(Number(c.latitude))&&Number.isFinite(Number(c.longitude)));located.forEach(c=>{const marker=L.marker([Number(c.latitude),Number(c.longitude)]).addTo(map);marker.bindPopup('<b>'+esc(c.name)+'</b><br>'+esc(c.day)+' · '+esc(timeLabel(c.time))+(c.end_time?'–'+esc(timeLabel(c.end_time)):'')+'<br>'+(c.event_type==='one_off'?'One-off · '+esc(c.first_date):esc(c.cadence)+(c.end_date?' through '+esc(c.end_date):''))+' · '+esc(c.format)+'<br>'+esc(c.neighborhood||'')+(c.public_location&&cleanLocation(c.public_location)!==c.neighborhood?'<br>'+esc(cleanLocation(c.public_location)):'') );markers.push(marker)});$('#total-count').textContent=circles.length;$('#shown-count').textContent=found.length;$('#near-count').textContent=userPoint?found.filter(c=>c.latitude&&distance(userPoint,{lat:+c.latitude,lon:+c.longitude})<=2).length:'—';$('#map-results').innerHTML=found.length?found.map(c=>{const miles=userPoint&&c.latitude?distance(userPoint,{lat:+c.latitude,lon:+c.longitude}):null;return '<article class="map-card"><h3>'+esc(c.name)+'</h3><b>'+esc(c.day)+' · '+esc(timeLabel(c.time))+(c.end_time?'–'+esc(timeLabel(c.end_time)):'')+'</b><p><strong>Next session:</strong> '+esc(c.next_session_date?new Date(c.next_session_date+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}):'None scheduled')+(c.next_session_hebrew?' · '+esc(c.next_session_hebrew):'')+'</p><p>'+(c.event_type==='one_off'?'One-off · '+esc(c.first_date):esc(c.cadence)+(c.end_date?' through '+esc(c.end_date):''))+' · '+esc(c.format)+' · '+esc(c.audience)+'</p><p><strong>Neighborhood / city:</strong> '+esc(c.neighborhood||'Not specified')+'</p>'+(c.public_location&&cleanLocation(c.public_location)!==c.neighborhood?'<p>'+esc(cleanLocation(c.public_location))+'</p>':'')+(miles!==null?'<small>'+miles.toFixed(1)+' miles away</small>':'')+'</article>'}).join(''):'<p class="muted">No approved circles match these filters yet.</p>';if(located.length&&markers.length){const group=L.featureGroup(markers);if(!userPoint)map.fitBounds(group.getBounds().pad(.15),{maxZoom:14})}$('#map-status').textContent=found.length+' approved circle(s) match your filters. '+(found.length-located.length)+' do not yet have map coordinates.'}
$('#map-menu').onclick=()=>$('#map-nav').classList.toggle('open');
$('#map-search').addEventListener('input',()=>{
 mapFocus=null;render();clearTimeout(mapSearchTimer);
 const input=$('#map-search'),list=$('#map-search-suggestions'),q=input.value.trim();
 list.innerHTML='';list.hidden=true;if(q.length<2)return;
 mapSearchTimer=setTimeout(async()=>{
  try{
   const r=await fetch('https://photon.komoot.io/api/?limit=8&lang=en&q='+encodeURIComponent(q));
   if(!r.ok)return;
   const d=await r.json();
   (d.features||[]).forEach(f=>{
    const p=f.properties||{},coords=f.geometry?.coordinates;if(!coords)return;
    const label=[p.name,p.street,p.city||p.district,p.state,p.country].filter(Boolean).filter((v,i,a)=>a.indexOf(v)===i).join(', ');
    if(!label)return;
    const b=document.createElement('button');b.type='button';b.className='location-option';b.setAttribute('role','option');b.textContent=label;
    b.addEventListener('click',()=>{
     mapFocus={lat:coords[1],lon:coords[0]};input.value=label;list.hidden=true;
     map.setView([mapFocus.lat,mapFocus.lon],13);render();
     $('#map-status').textContent='Map centered on '+label+'.';
    });
    list.appendChild(b);
   });
   list.hidden=!list.children.length;
  }catch{}
 },350);
});
$('#map-search').addEventListener('blur',()=>setTimeout(()=>$('#map-search-suggestions').hidden=true,180));
['map-day','map-time'].forEach(id=>$('#'+id).addEventListener('input',render));
$('#near-me').onclick=()=>{const button=$('#near-me'),status=$('#map-status');if(!navigator.geolocation){status.textContent='Location services are not available in this browser. You can still search by neighborhood.';return}button.disabled=true;button.textContent='Finding location…';status.textContent='Finding your location…';let settled=false;const finish=(message)=>{if(settled)return;settled=true;clearTimeout(watchdog);button.disabled=false;button.textContent='Find near me';if(message)status.textContent=message};const watchdog=setTimeout(()=>finish('Location lookup timed out. Check browser location permission or search by neighborhood.'),12000);navigator.geolocation.getCurrentPosition(p=>{if(settled)return;userPoint={lat:p.coords.latitude,lon:p.coords.longitude};map.setView([userPoint.lat,userPoint.lon],13);L.circleMarker([userPoint.lat,userPoint.lon],{radius:8,color:'#173b36'}).addTo(map).bindPopup('You are here').openPopup();render();finish('Showing circles near your location.');},error=>{const message=error?.code===1?'Location permission was denied. Allow location access or search by neighborhood.':error?.code===2?'Your location could not be determined. Check device location settings or search by neighborhood.':'Location lookup timed out. Check browser location permission or search by neighborhood.';finish(message)},{enableHighAccuracy:false,timeout:10000,maximumAge:60000})};
fetch('/api/circles').then(r=>{if(!r.ok)throw Error('Could not load circles');return r.json()}).then(d=>{circles=d.circles||[];render();if(!circles.length)$('#map-status').textContent='No approved circles are listed yet. Approved circles will appear here.'}).catch(()=>$('#map-status').textContent='The directory could not be loaded. Please try again later.');
