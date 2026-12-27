const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api=async(path,opts={})=>{const r=await fetch(path,opts);const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d};
let selectedLocation=null,areaTimer=null;
async function locationSuggestions(input,kind,extra={}){
 return api('/api/location/suggestions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input,kind,...extra})});
}
function attachAddressAutocomplete(input,list){
 let timer,requestId=0;
 input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',list.id);input.setAttribute('aria-expanded','false');
 const close=()=>{list.hidden=true;input.setAttribute('aria-expanded','false')};
 input.addEventListener('input',()=>{
  clearTimeout(timer);requestId++;list.replaceChildren();close();
  const q=input.value.trim();if(q.length<3)return;
  const current=++requestId;
  timer=setTimeout(async()=>{
   try{
    const data=await locationSuggestions(q,'address');
    if(current!==requestId)return;
    for(const item of data.suggestions||[]){
     const button=document.createElement('button');button.type='button';button.className='location-option';button.textContent=item.label;
     button.addEventListener('click',()=>{input.value=item.label;input.dispatchEvent(new Event('change',{bubbles:true}));list.replaceChildren();close()});list.appendChild(button);
    }
    if(current===requestId&&list.children.length){const attribution=document.createElement('small');attribution.textContent='Google Maps';attribution.setAttribute('translate','no');list.appendChild(attribution);list.hidden=false;input.setAttribute('aria-expanded','true')}
   }catch{if(current===requestId)close()}
  },250);
 });
 input.addEventListener('focus',()=>{if(list.children.length){list.hidden=false;input.setAttribute('aria-expanded','true')}});
 input.addEventListener('blur',()=>setTimeout(close,250));
}
const privateAddress=$('#private-address');if(privateAddress)attachAddressAutocomplete(privateAddress,$('#private-address-suggestions'));
const areaInput=$('#neighborhood-input'),areaList=$('#area-suggestions'),suggestions=$('#location-suggestions');
function closeLocationSuggestions(){suggestions.innerHTML='';suggestions.hidden=true}
let timezoneResolved=false,timezoneRequest=0;
async function resolveLocationTimezone(lat,lon){
 const field=$('#circle-form').querySelector('[name=timezone]'),status=$('#timezone-status'),request=++timezoneRequest;
 timezoneResolved=false;field.value='Detecting…';status.textContent='Detecting time zone from the selected map location…';
 try{
  const url=new URL('https://timeapi.io/api/TimeZone/coordinate');
  url.searchParams.set('latitude',lat);url.searchParams.set('longitude',lon);
  const response=await fetch(url.toString(),{headers:{Accept:'application/json'}});
  if(!response.ok)throw Error('Time-zone lookup unavailable');
  const result=await response.json(),zone=result.timeZone||result.timezone||result.ianaTimeId;
  if(!zone)throw Error('No time zone returned');
  new Intl.DateTimeFormat('en-US',{timeZone:zone});
  if(request!==timezoneRequest)return;
  field.value=zone;timezoneResolved=true;status.textContent='Detected automatically from the selected map location.';
  updateHebrewPreview();
 }catch{
  if(request!==timezoneRequest)return;
  field.value='';timezoneResolved=false;status.textContent='Could not detect the time zone. Please select the public map location again.';
 }
}
function choosePublicLocation(label,lat,lon){selectedLocation={label,latitude:lat,longitude:lon};$('#public-location').value=label;$('#circle-form').querySelector('[name=latitude]').value=lat;$('#circle-form').querySelector('[name=longitude]').value=lon;closeLocationSuggestions();$('#public-location-status').textContent='Selected: '+label+'. This approximate location will appear on the public map.';$('#public-location-status').classList.add('location-selected');$('#circle-status').textContent='Public map location selected.';resolveLocationTimezone(lat,lon);updateHebrewPreview()}
function showLocationMatches(matches){suggestions.innerHTML='';if(!matches.length){suggestions.innerHTML='<div class="location-empty">We could not confirm that crossing in the map data. Check the selected street names and neighborhood, or try a nearby cross street.</div>';suggestions.hidden=false;return}matches.forEach(m=>{const b=document.createElement('button');b.type='button';b.className='location-option';b.textContent=m.label;b.addEventListener('click',()=>choosePublicLocation(m.label,m.lat,m.lon));suggestions.appendChild(b)});suggestions.hidden=false}
let areaRequestId=0;
areaInput.setAttribute('aria-autocomplete','list');areaInput.setAttribute('aria-controls',areaList.id);areaInput.setAttribute('aria-expanded','false');
areaInput.addEventListener('input',()=>{
 delete areaInput.dataset.latitude;delete areaInput.dataset.longitude;clearTimeout(areaTimer);
 const request=++areaRequestId;areaList.replaceChildren();areaList.hidden=true;areaInput.setAttribute('aria-expanded','false');
 const q=areaInput.value.trim();if(selectedLocation){selectedLocation=null;$('#public-location').value='';$('#public-location-status').textContent='City or neighborhood changed. Find and select the public map location again.';$('#public-location-status').classList.remove('location-selected');timezoneResolved=false;$('#circle-form').querySelector('[name=timezone]').value='';$('#timezone-status').textContent='Select a public map location to detect the time zone.';}if(q.length<3)return;
 areaTimer=setTimeout(async()=>{
  try{
   const d=await locationSuggestions(q,'area');if(request!==areaRequestId)return;
   const matches=d.suggestions||[];
   matches.forEach(item=>{
    const b=document.createElement('button');b.type='button';b.className='location-option';b.textContent=item.label;
    b.addEventListener('click',async()=>{
     try{
      const place=await api('/api/location/place',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({placeId:item.placeId})});
      areaInput.value=place.label||item.label;areaInput.dataset.latitude=place.latitude;areaInput.dataset.longitude=place.longitude;
      areaList.replaceChildren();areaList.hidden=true;areaInput.setAttribute('aria-expanded','false');
     }catch(e){
      areaList.replaceChildren();const msg=document.createElement('small');msg.className='location-error';msg.textContent=e.message||'Could not select this location. Try another suggestion.';areaList.appendChild(msg);areaList.hidden=false;areaInput.setAttribute('aria-expanded','true');
     }
    });
    areaList.appendChild(b);
   });
   if(matches.length){const attribution=document.createElement('small');attribution.className='location-attribution';attribution.textContent='Google Maps';attribution.setAttribute('translate','no');areaList.appendChild(attribution)}
   else{const msg=document.createElement('small');msg.className='location-empty';msg.textContent='No matching city or neighborhood found. Try a nearby borough or city name.';areaList.appendChild(msg)}
   areaList.hidden=false;areaInput.setAttribute('aria-expanded','true');
  }catch(e){
   if(request!==areaRequestId)return;
   areaList.replaceChildren();const msg=document.createElement('small');msg.className='location-error';msg.textContent=e.message||'Location suggestions are temporarily unavailable.';areaList.appendChild(msg);areaList.hidden=false;areaInput.setAttribute('aria-expanded','true');
  }
 },250);
});
areaInput.addEventListener('focus',()=>{if(areaList.children.length){areaList.hidden=false;areaInput.setAttribute('aria-expanded','true')}});
areaInput.addEventListener('blur',()=>setTimeout(()=>{areaList.hidden=true;areaInput.setAttribute('aria-expanded','false')},250));
const streetTimers=new Map();
document.querySelectorAll('.street-autocomplete').forEach(input=>{const list=document.querySelector('.street-suggestions[data-for="'+input.id+'"]');input.addEventListener('input',()=>{clearTimeout(streetTimers.get(input.id));list.innerHTML='';list.hidden=true;if(selectedLocation){selectedLocation=null;$('#public-location').value='';$('#public-location-status').textContent='Street selection changed. Find and select the public map location again.';$('#public-location-status').classList.remove('location-selected');timezoneResolved=false;$('#circle-form').querySelector('[name=timezone]').value='';$('#timezone-status').textContent='Select a public map location to detect the time zone.';}const typed=input.value.trim();if(typed.length<2)return;streetTimers.set(input.id,setTimeout(async()=>{try{const area=areaInput.value.trim(),lat=Number(areaInput.dataset.latitude),lon=Number(areaInput.dataset.longitude),d=await locationSuggestions([typed,area].filter(Boolean).join(', '),'street',{latitude:lat,longitude:lon});(d.suggestions||[]).forEach(item=>{const b=document.createElement('button');b.type='button';b.className='location-option';b.textContent=item.mainText+(item.secondaryText?' · '+item.secondaryText:'');b.addEventListener('click',()=>{input.value=item.mainText||item.label;list.hidden=true;list.innerHTML='';input.dispatchEvent(new Event('change',{bubbles:true}))});list.appendChild(b)});if(list.children.length){const attribution=document.createElement('small');attribution.textContent='Google Maps';attribution.setAttribute('translate','no');list.appendChild(attribution)}list.hidden=!list.children.length}catch(e){list.innerHTML='';const msg=document.createElement('small');msg.className='location-error';msg.textContent=e.message||'Google location suggestions are unavailable.';list.appendChild(msg);list.hidden=false}},300))});input.addEventListener('blur',()=>setTimeout(()=>list.hidden=true,180))});
async function neighborhoodCenter(){const area=areaInput.value.trim();if(!area)throw Error('Enter the city or neighborhood first.');const lat=Number(areaInput.dataset.latitude),lon=Number(areaInput.dataset.longitude);if(Number.isFinite(lat)&&Number.isFinite(lon))return{lat,lon};throw Error('Choose the city or neighborhood from the Google suggestions first.')}async function findIntersections(a,b,center){const d=await api('/api/location/intersections',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({streetA:a,streetB:b,neighborhood:areaInput.value.trim(),latitude:center.lat,longitude:center.lon})});return d.points||[]}
$('#circle-form').querySelectorAll('[name=location_mode]').forEach(r=>r.addEventListener('change',()=>{$('#intersection-fields').hidden=r.value!=='intersection';$('#block-fields').hidden=r.value!=='block';selectedLocation=null;$('#public-location').value='';closeLocationSuggestions()}));
$('#find-public-location').onclick=async()=>{const mode=$('#circle-form').querySelector('[name=location_mode]:checked').value,get=id=>$('#'+id).value.trim(),a=mode==='intersection'?get('street-one'):get('main-street'),b=mode==='intersection'?get('street-two'):get('cross-one'),c=mode==='block'?get('cross-two'):'';if(!a||!b||(mode==='block'&&!c)){$('#circle-status').textContent='Choose the street names from the suggestions first.';return}const btn=$('#find-public-location');btn.disabled=true;btn.textContent='Finding location…';try{const center=await neighborhoodCenter();if(mode==='intersection'){const points=await findIntersections(a,b,center);showLocationMatches(points.map((p,i)=>({lat:p.lat,lon:p.lon,label:a+' & '+b+' · match '+(i+1)})))}else{const [x,y]=await Promise.all([findIntersections(a,b,center),findIntersections(a,c,center)]),pairs=[];for(const p of x)for(const q of y){const dist=Math.hypot((p.lat-q.lat)*111,(p.lon-q.lon)*111*Math.cos(center.lat*Math.PI/180));if(dist>0.015&&dist<0.5)pairs.push({p,q,dist})}pairs.sort((u,v)=>u.dist-v.dist);showLocationMatches(pairs.slice(0,8).map((v,i)=>({lat:(v.p.lat+v.q.lat)/2,lon:(v.p.lon+v.q.lon)/2,label:a+', between '+b+' and '+c+' · possible block '+(i+1)})))}}catch(e){suggestions.innerHTML='<div class="location-empty">'+esc(e.message)+'</div>';suggestions.hidden=false}finally{btn.disabled=false;btn.textContent='Find map location'}};
function updateHebrewPreview(){if(!selectedLocation)return;const f=$('#circle-form'),tz=f.querySelector('[name=timezone]').value||'America/New_York',date=f.querySelector('[name=first_date]').value||new Intl.DateTimeFormat('en-CA').format(new Date());fetch('/api/calendar?lat='+encodeURIComponent(selectedLocation.latitude)+'&lon='+encodeURIComponent(selectedLocation.longitude)+'&tz='+encodeURIComponent(tz)+'&date='+encodeURIComponent(date)+'&time='+encodeURIComponent(f.querySelector('[name=time]').value||'12:00')).then(r=>r.json()).then(c=>$('#hebrew-date-preview').textContent=c.hebrew?'Hebrew date: '+c.hebrew+' · Parsha: '+(c.parsha||'not applicable')+' · '+(c.observances||[]).concat(c.chassidicDates||[]).join(', '):c.error||'Calendar preview unavailable.').catch(()=>$('#hebrew-date-preview').textContent='Calendar preview unavailable.')}
const form=$('#circle-form');
if($('#print-card'))$('#print-card').addEventListener('click',()=>window.print());
const eventType=form.querySelector('[name=event_type]'),endDate=form.querySelector('[name=end_date]'),cadenceWrap=$('#cadence-wrap'),seriesEndWrap=$('#series-end-wrap');
function syncOneOffDay(){if(eventType.value==='one_off'){const date=form.querySelector('[name=first_date]').value;if(date){const dow=new Date(date+'T12:00:00Z').getUTCDay(),days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Motzaei Shabbos'];form.querySelector('[name=day]').value=days[dow]||'Sunday'}}}
function updateEventFields(){const series=eventType.value==='series';endDate.required=false;endDate.disabled=!series;cadenceWrap.hidden=!series;seriesEndWrap.hidden=!series;if(!series){endDate.value='';syncOneOffDay()}}
eventType.addEventListener('change',updateEventFields);
form.querySelector('[name=first_date]').addEventListener('change',()=>{syncOneOffDay();updateHebrewPreview()});
updateEventFields();
['first_date','timezone','time'].forEach(n=>form.querySelector('[name='+n+']').addEventListener('change',updateHebrewPreview));
function dateMatchesMeetingDay(date,day){if(!date||!day)return false;const weekday=new Date(date+'T12:00:00Z').getUTCDay(),expected={Sunday:0,Monday:1,Tuesday:2,Wednesday:3,Thursday:4,'Motzaei Shabbos':6}[day];return expected!==undefined&&weekday===expected}
form.onsubmit=async e=>{
 e.preventDefault();
 const startDate=form.querySelector('[name=first_date]').value,meetingDay=form.querySelector('[name=day]').value;
 if(!dateMatchesMeetingDay(startDate,meetingDay)){window.showFormFeedback(form,'The first date must fall on the selected meeting day. Please correct the date or weekday.','first_date');return}
 const data=Object.fromEntries(new FormData(form));delete data.confirm;data.audience='Men';delete data.separate_gender;data.first_date=startDate;
 if(!selectedLocation||$('#public-location').value!==selectedLocation.label){window.showFormFeedback(form,'Please choose a confirmed public map location before submitting.','street-one');return}
 if(!timezoneResolved){window.showFormFeedback(form,'Please wait for the time zone to be detected from the selected map location.','neighborhood-input');return}
 data.timezone=form.querySelector('[name=timezone]').value;data.latitude=selectedLocation.latitude;data.longitude=selectedLocation.longitude;
 const submitButton=form.querySelector('button[type="submit"],button:not([type])');
 if(submitButton){submitButton.disabled=true;submitButton.textContent='Submitting…'}
 $('#circle-status').textContent='Checking the Hebrew calendar and submitting…';
 try{
  const result=await api('/api/circles',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  window.clearFormFeedback(form);
  $('#circle-status').innerHTML='Submitted for admin review. Thank you. '+(result.manage_url?'<a href="'+esc(result.manage_url)+'">Save your private creator management link</a>.':'');
  form.reset();selectedLocation=null;timezoneResolved=false;$('#timezone-status').textContent='Select a public map location to detect the time zone.';closeLocationSuggestions();updateEventFields();
 }catch(err){
  $('#circle-status').textContent=err.message;const msg=err.message||'Submission failed.';
  const field=/date|weekday|meeting day/i.test(msg)?'first_date':/time zone/i.test(msg)?'neighborhood-input':/location|map/i.test(msg)?'street-one':/email/i.test(msg)?'email':null;
  window.showFormFeedback(form,msg,field);
 }finally{if(submitButton){submitButton.disabled=false;submitButton.textContent='Submit circle'}}
};
