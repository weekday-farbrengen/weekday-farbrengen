const $=s=>document.querySelector(s);
const formats=[
{name:'The Giving Farbrengen',short:'Giving',path:'Chessed, love like water',who:'Warm, outgoing, giving people.',plan:'Open with a story of ahavas Yisroel. Discussion: "Who needs a call or a visit this week?"',resolution:'One specific act of chessed.',source:'Likkutei Torah, Behaaloscha; the Rebbe, Toras Menachem 5716, Yud Shvat: when one\'s path is chassadim, the purpose is seen immediately, "Ve\'ahavta lerei\'acha kamocha."',expect:'A warm gathering focused on caring for someone and choosing one concrete act of kindness.'},
{name:'The Fire Farbrengen',short:'Fire',path:'Gevurah, love like flames',who:'Passionate, intense people.',plan:'Open with a stirring niggun and a story that burns. Discussion: tefillah and what moves the heart.',resolution:'Turn the passion into one fixed daily act.',guard:'The sting is aimed at oneself first (Likkutei Dibburim vol. 4, ch. 31 §6).',expect:'A spirited gathering that turns inspiration into one daily action.'},
{name:'The Learning Farbrengen',short:'Learning',path:'Tiferes, Torah the middle line',who:'Learners and thinkers.',plan:'One person reviews a maamar or sicha he has learned, and the group tries to explain it to each other. The younger ones ask and the older ones answer.',resolution:'A fixed time to learn Chassidus.',source:'Sefer HaSichos 5701 (Shevi\'i shel Pesach); Likkutei Dibburim vol. 1, ch. 3 §1; Hayom Yom, 24 Tishrei.',expect:'A shared learning session with questions, explanation, and a commitment to learn Chassidus.'},
{name:'The Accountability Farbrengen',short:'Accountability',path:'Netzach, victory',who:'Disciplined, goal-oriented people.',plan:'Honest and sharp. Each names one habit to turn from and one good deed to take on. At the next session the group checks.',resolution:'Name one habit to turn from and one good deed to take on, then review next time.',source:'The Frierdiker Rebbe on the l\'chaim softening a person so he can resolve to "turn from evil and do good" (Likkutei Dibburim vol. 5, ch. 40b §4).',expect:'A candid, practical check-in with one habit and one positive deed.'},
{name:'The Gratitude Farbrengen',short:'Gratitude',path:'Hod, acknowledgment',who:'Simple, sincere people, including those who find the intellectual side hard.',plan:'Stories of hashgachah pratis, Tehillim, and simple niggunim.',resolution:'A daily moment of thanks.',source:'Tzemach Tzedek, Ohr HaTorah, Behaaloscha: Hod is acknowledgment even without comprehension.',expect:'A simple, sincere gathering with stories, Tehillim, song, and gratitude.'},
{name:'The Mission Farbrengen',short:'Mission',path:'Hisnasus, dignity',who:'Leaders, professionals, people of standing.',plan:'Start from "kol Yisroel bnei melachim." Discussion: what each person\'s position is for.',resolution:'Each takes responsibility for one other person or one initiative.',expect:'A gathering about responsibility and using one\'s position to help others.'},
{name:'The Gentle Farbrengen',short:'Gentle',path:'Shiflus, humility',who:'The hurting, beginners, those who feel distant.',plan:'No pressure and no demands. Stories, niggunim, an open ear.',resolution:'A gentle, personal step chosen freely.',source:'The Frierdiker Rebbe\'s instruction not to push a young man away but to draw him close and speak to his heart (Igros Kodesh vol. 4, letter 968); Likkutei Torah, Behaaloscha: the oil comes from crushed olives.',expect:'A low-pressure space to listen, share stories, and feel welcome.'}
];
const why=[
['Small and many.','Instead of holding a single large farbrengen, it is preferable to hold farbrengens in many different places.','the Rebbe, Shabbos Parshas Vayishlach 5752, Sichos In English vol. 50.'],
['Steady, and spreading outward.','The Rebbe asked that each person take part in many farbrengens, preferably at least three, because three establishes a chazakah (strength and continuity). These begin with oneself, spread to one\'s family, and extend to friends and acquaintances, so that each person is both mashpia and mekabel.','ibid.'],
['The "manmade fire."','In the Beis HaMikdash there was Divine fire on the altar, yet it was a mitzvah to bring manmade fire as well. Every Jew has fire from Above within him, and it is still a mitzvah to bring the manmade fire. That is the function of a chassidisher farbrengen.','the Frierdiker Rebbe, Likkutei Dibburim vol. 5, ch. 40b §6, quoting the Rebbe Rashab.'],
['What happens at a farbrengen.','People agree to set aside time for regular group study. They discuss refining a character trait and plan how to help someone who needs it. They speak candidly from the heart and awaken themselves and each other.','ibid., paragraph 3.'],
['A doorway to ahavas Yisroel.','The farbrengen is "one of the foundations of the ways of chassidim and of Chassidus, and an opening and entranceway to the foundational mitzvah of ahavas Yisroel." Gatherings of Anash also bring a spirit of life into those present and stir them to strengthen Yiddishkeit, improve their middos, and set fixed times for Torah study.','Hayom Yom, 24 Tishrei. Gatherings: Frierdiker Rebbe, Igros Kodesh vol. 4, letter 968.'],
['It works on a weekday too.','The Alter Rebbe taught that a chassidic farbrengen can accomplish more than the angel Michael. The Rebbe said this holds for every farbrengen at any time, including weekdays. On a weekday a Jew is engaged in mundane work, and the farbrengen brings blessing to the day\'s activities.','Toras Menachem 5745, vol. 5, Shabbos Parshas Pinchas. On weekdays: Sichos In English vol. 21, 12 Tammuz 5744.'],
['No special occasion needed.','"Tov lev mishteh tamid": a good-hearted person has a feast always. A farbrengen needs no special reason.','the Rebbe, Sefer HaSichos 5749, vol. 1, Shabbos Vayeitzei.'],
['It must lead to action, with the sting aimed inward.','The Frierdiker Rebbe asked why today\'s farbrengens produce talk and not action. In earlier generations the mashpia was privately contrite over his own state, and that humbled the listener too. The words should still be brief and sharp, but "with the sting aimed at oneself." Rebuke at a farbrengen is only about matters involving no embarrassment, and is given with love and great affection.','Likkutei Dibburim vol. 4, ch. 31 §6. Hayom Yom, 24 Tishrei.']
];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
$('#why-cards').innerHTML=why.map((x,i)=>'<details><summary>'+(i+1)+'. '+esc(x[0])+'</summary><p>'+esc(x[1])+'</p><small>Source: '+esc(x[2])+'</small></details>').join('');
$('#format-list').innerHTML=formats.map((f,i)=>'<article class="format-card" id="format-'+i+'"><span class="eyebrow">PATH '+(i+1)+'</span><h3>'+esc(f.name)+'</h3><b>'+esc(f.path)+'</b><p><b>Who:</b> '+esc(f.who)+'</p><p><b>Plan:</b> '+esc(f.plan)+'</p><p><b>Resolution:</b> '+esc(f.resolution)+'</p>'+(f.guard?'<p><b>Guardrail:</b> '+esc(f.guard)+'</p>':'')+(f.source?'<small>Source: '+esc(f.source)+'</small>':'')+'</article>').join('');
const qs=[['What do you most want from the gathering?',['To help or be helped by someone.','To be moved and fired up.','To learn something together.','To get serious about a change.','To feel grateful and connected.','To feel a sense of mission.','A gentle, no-pressure space.']],['What would make you come back every week?',['Warmth and caring.','Real passion.','A good idea to chew on.','Accountability from friends.','Stories and simple joy.','The chance to take responsibility.','Feeling safe and accepted.']],['Who will be in your circle?',['Warm, outgoing people.','Intense, emotional people.','Learners and thinkers.','Disciplined, goal-driven people.','Simple, sincere people.','Leaders and professionals.','People who are hurting, beginners, or feel distant.']]];
$('#quiz-questions').innerHTML=qs.map((q,i)=>'<div class="question"><h4>'+(i+1)+'. '+q[0]+'</h4>'+q[1].map((v,j)=>'<label><input type="radio" name="q'+i+'" value="'+j+'" '+(j===0?'':'')+'>'+esc(v)+'</label>').join('')+'</div>').join('');
let quizTop=0;$('#quiz-submit').onclick=()=>{const answers=qs.map((_,i)=>document.querySelector('input[name="q'+i+'"]:checked'));if(answers.some(x=>!x)){$('#quiz-result').textContent='Please answer all three questions.';return}const scores=Array(7).fill(0);answers.forEach(x=>scores[+x.value]++);const ranked=scores.map((s,i)=>({s,i})).sort((a,b)=>b.s-a.s||a.i-b.i);quizTop=ranked[0].i;$('#quiz-result').innerHTML='<h3>Your top path: '+esc(formats[quizTop].name)+'</h3><p>'+esc(formats[quizTop].path)+'</p><p>Also try: '+esc(formats[ranked[1].i].name)+'</p><a href="#format-'+quizTop+'">Read your format</a> · <a href="#format-list">Browse all seven</a>';if($('#p-format')){$('#p-format').value=formats[quizTop].short;buildPacket();}};
const packetFields=['format','audience','level','minutes','language','material','topic','extra','questions','niggun'];function buildPacket(){const material=$('#p-material').value,topic=$('#p-topic').value;const fixed='Please prepare a weekly content packet for a small farbrengen circle.\n\nCircle details:\n- Format: '+$('#p-format').value+'\n- Audience: '+$('#p-audience').value+'\n- Level of the participants: '+$('#p-level').value+'\n- Length of the content section: '+$('#p-minutes').value+' minutes\n- Language: '+$('#p-language').value+'\n- Material from: '+material+': '+topic+'\n- This week\'s context: [Hebrew date and parsha — fill in or verify]\n- Anything else: '+$('#p-extra').value+'\n\nAny teaching from the library may be used, including material connected to Shabbos, festivals, or Chassidic dates, as long as it suits the format and can be taught on an ordinary weeknight.\n\nBuild the packet from the library\'s sources only, with a citation for every teaching, story, or quote. If the library does not have what fits, tell me and do not fill the gap.\n\nPlease include:\n1. One central idea, in two or three plain sentences.\n2. A short teaching of about '+$('#p-minutes').value+' minutes of speaking time, in your own words, with the source cited.\n3. One short story from the library, only if it truly fits. If none fits, leave it out.\n4. '+$('#p-questions').value+' discussion questions that suit this format.\n5. A personal-accounting prompt that the host answers first, aimed at himself and not at the group.\n6. Three small resolution options, each one concrete and doable within a week.\n7. '+($('#p-niggun').checked?'Suggest one niggun, with its background if the library has it.':'Skip the niggun.')+'\n8. A line at the end for the host to refer any halachic or personal question to a rav or mashpia.';$('#packet-preview').value=fixed}
if ($('#packet-preview')) {
['p-format','p-audience','p-level','p-minutes','p-language','p-material','p-topic','p-extra','p-questions','p-niggun'].forEach(id=>$('#'+id).addEventListener('input',()=>{const m=$('#p-material').value;$('#topic-wrap').hidden=!['A topic I choose','This week\'s parsha','This Hebrew month','Daily Tanya'].includes(m);buildPacket()}));$('#p-material').onchange=()=>{const m=$('#p-material').value;$('#topic-wrap').hidden=!['A topic I choose','This week\'s parsha','This Hebrew month','Daily Tanya'].includes(m);buildPacket()};buildPacket();
$('#copy-packet').onclick=async()=>{try{await navigator.clipboard.writeText($('#packet-preview').value);$('#packet-status').textContent='Copied. Paste this into a new chat at chabad.ai.'}catch{$('#packet-status').textContent='Select and copy the preview text.'}};
$('#save-params').onclick=()=>{const p={};['format','audience','level','minutes','language','material','topic','questions','niggun'].forEach(k=>p[k]=$('#p-'+k).type==='checkbox'?$('#p-'+k).checked:$('#p-'+k).value);localStorage.setItem('wf-packet-params',JSON.stringify(p));$('#save-status').textContent='Your parameter preferences are saved on this device. Generated content is not stored.'};
}
const api=async(path,opts={})=>{const r=await fetch(path,opts);const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d};let circles=[];
async function loadCircles(){try{const d=await api('/api/circles');circles=d.circles||[]}catch{circles=[]}renderCircles()}
function englishSessionDate(d){return d?new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}):'No upcoming session scheduled'}
function renderCircles(){const loc=$('#filter-location').value.toLowerCase(),day=$('#filter-day').value,cad=$('#filter-cadence').value,fmt=$('#filter-format').value,place=$('#filter-place').value;const found=circles.filter(c=>(!loc||c.neighborhood.toLowerCase().includes(loc))&&(!day||c.day===day)&&(!cad||c.cadence===cad)&&(!fmt||c.format===fmt)&&(!place||c.place_type===place));$('#directory').innerHTML=found.length?found.map(c=>'<article class="admin-row"><h3>'+esc(c.name)+'</h3><p>'+esc(c.neighborhood)+' · '+esc(c.day)+' · '+esc(c.time)+(c.end_time?'–'+esc(c.end_time):'')+' · '+(c.event_type==='one_off'?'One-off '+esc(c.first_date):esc(c.cadence)+(c.end_date?' through '+esc(c.end_date):''))+'</p><p class="all-next-session"><strong>Next session:</strong> '+esc(englishSessionDate(c.next_session_date))+(c.next_session_hebrew?' <span dir="rtl">· '+esc(c.next_session_hebrew)+'</span>':'')+'</p><p>'+esc(c.format)+' · Men · '+esc(c.place_type)+'</p><p>'+esc(c.description||'A regular circle for connection and growth.')+'</p><p>'+esc(c.address||'Address shared after host approval')+'</p><button class="btn dark" data-join="'+esc(c.id)+'">Request to join</button></article>').join(''):'<p class="muted">No approved circles match these filters yet.</p>';document.querySelectorAll('[data-join]').forEach(b=>b.onclick=()=>joinRequest(b.dataset.join))}
$('#filter-go').onclick=renderCircles;loadCircles();
async function joinRequest(id){const name=prompt('Your name for the host:');if(!name)return;const email=prompt('Your email address (required for the decision notification):');if(!email)return;const message=prompt('A short message to the host:')||'';try{await api('/api/join-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({circle_id:id,name,email,message})});alert('Your request has been sent. We will email you when the host decides.')}catch(e){alert(e.message)}}
if ($('#circle-form')) {
const suggestions=$('#location-suggestions');
let selectedLocation=null;
const normStreet=s=>String(s||'').trim();
function streetNamePattern(value){
 const clean=normStreet(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
 const suffixes=[[/\bStreet$/i,'(?:Street|St)'],[/\bAvenue$/i,'(?:Avenue|Ave)'],[/\bBoulevard$/i,'(?:Boulevard|Blvd)'],[/\bRoad$/i,'(?:Road|Rd)'],[/\bDrive$/i,'(?:Drive|Dr)'],[/\bPlace$/i,'(?:Place|Pl)'],[/\bLane$/i,'(?:Lane|Ln)']];
 for(const [re,alt] of suffixes)if(re.test(clean))return '^'+clean.replace(re,alt)+'$';
 return '^'+clean+'$';
}
const osmName=s=>streetNamePattern(s);
function updateHebrewPreview(){if(!selectedLocation)return;const tz=$('#circle-form').querySelector('[name=timezone]').value||'America/New_York';const date=$('#circle-form').querySelector('[name=first_date]').value||new Intl.DateTimeFormat('en-CA').format(new Date());fetch('/api/calendar?lat='+encodeURIComponent(selectedLocation.latitude)+'&lon='+encodeURIComponent(selectedLocation.longitude)+'&tz='+encodeURIComponent(tz)+'&date='+encodeURIComponent(date)+'&time='+encodeURIComponent($('#circle-form').querySelector('[name=time]').value||'12:00')).then(r=>r.json()).then(c=>{$('#hebrew-date-preview').textContent=c.hebrew?'Hebrew date: '+c.hebrew+' · Parsha: '+(c.parsha||'not applicable')+' · '+(c.observances||[]).concat(c.chassidicDates||[]).join(', '):c.error||'Calendar preview unavailable.'}).catch(()=>$('#hebrew-date-preview').textContent='Calendar preview unavailable.')} 
$('#circle-form').querySelector('[name=first_date]').addEventListener('change',updateHebrewPreview);
$('#circle-form').querySelector('[name=timezone]').addEventListener('change',updateHebrewPreview);$('#circle-form').querySelector('[name=time]').addEventListener('change',updateHebrewPreview);
function choosePublicLocation(label,lat,lon){
 selectedLocation={label,latitude:lat,longitude:lon};$('#public-location').value=label;updateHebrewPreview();
 $('#circle-form').querySelector('[name=latitude]').value=lat;$('#circle-form').querySelector('[name=longitude]').value=lon;
 closeLocationSuggestions();$('#circle-status').textContent='Public map location selected.';
}
function showLocationMatches(matches){
 suggestions.innerHTML='';
 if(!matches.length){suggestions.innerHTML='<div class="location-empty">We could not confirm that crossing in the map data. Check the selected street names and neighborhood, or try a nearby cross street.</div>';suggestions.hidden=false;return}
 matches.forEach(match=>{const b=document.createElement('button');b.type='button';b.className='location-option';b.setAttribute('role','option');b.textContent=match.label;b.addEventListener('click',()=>choosePublicLocation(match.label,match.lat,match.lon));suggestions.appendChild(b)});
 suggestions.hidden=false;
}
// Worldwide city, neighborhood, and country autocomplete.
let areaTimer=null;
const areaInput=$('#neighborhood-input'),areaList=$('#area-suggestions');
areaInput.addEventListener('input',()=>{
 delete areaInput.dataset.latitude;delete areaInput.dataset.longitude;
 clearTimeout(areaTimer);areaList.innerHTML='';areaList.hidden=true;
 const q=areaInput.value.trim();if(q.length<2)return;
 areaTimer=setTimeout(async()=>{
  try{
   const r=await fetch('https://photon.komoot.io/api/?limit=8&lang=en&q='+encodeURIComponent(q));
   if(!r.ok)return;const d=await r.json();
   (d.features||[]).forEach(f=>{
    const p=f.properties||{},coords=f.geometry?.coordinates;if(!coords)return;
    const label=[p.name,p.city||p.district,p.state,p.country].filter(Boolean).filter((v,i,a)=>a.indexOf(v)===i).join(', ');
    if(!label)return;
    const b=document.createElement('button');b.type='button';b.className='location-option';b.setAttribute('role','option');b.textContent=label;
    b.addEventListener('click',()=>{areaInput.value=label;areaList.hidden=true;areaList.innerHTML='';areaInput.dataset.latitude=coords[1];areaInput.dataset.longitude=coords[0]});
    areaList.appendChild(b);
   });
   areaList.hidden=!areaList.children.length;
  }catch{}
 },300);
});
areaInput.addEventListener('blur',()=>setTimeout(()=>areaList.hidden=true,180));
// Street-by-street autocomplete: users choose real street names rather than guessing spellings.
const streetTimers=new Map();
document.querySelectorAll('.street-autocomplete').forEach(input=>{
 const list=document.querySelector('.street-suggestions[data-for="'+input.id+'"]');
 input.addEventListener('input',()=>{
  clearTimeout(streetTimers.get(input.id));
  list.innerHTML='';list.hidden=true;
  const typed=input.value.trim();if(typed.length<2)return;
  streetTimers.set(input.id,setTimeout(async()=>{
   try{
    const area=$('#circle-form').querySelector('[name=neighborhood]').value.trim();
    const q=typed+(area?', '+area:'');
    const r=await fetch('https://photon.komoot.io/api/?limit=12&lang=en&q='+encodeURIComponent(q));
    if(!r.ok)return;
    const d=await r.json(), seen=new Set(), choices=[];
    for(const f of (d.features||[])){
     const p=f.properties||{}, name=p.name;
     if(!name|| (p.osm_key&&p.osm_key!=='highway'))continue;
     const key=name.toLowerCase();if(seen.has(key))continue;seen.add(key);
     const context=[p.district,p.city,p.state,p.country].filter(Boolean).join(', ');
     choices.push({name,detail:context});
    }
    list.innerHTML='';
    choices.slice(0,7).forEach(choice=>{
     const b=document.createElement('button');b.type='button';b.className='location-option';b.setAttribute('role','option');
     b.textContent=choice.detail?choice.name+' · '+choice.detail:choice.name;
     b.addEventListener('click',()=>{input.value=choice.name;list.hidden=true;list.innerHTML='';input.dispatchEvent(new Event('change',{bubbles:true}))});
     list.appendChild(b);
    });
    if(choices.length)list.hidden=false;
   }catch{}
  },300));
 });
 input.addEventListener('blur',()=>setTimeout(()=>{list.hidden=true},180));
});
async function findOsmIntersections(streetA,streetB,center){
 const result=await api('/api/location/intersections',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({streetA,streetB,neighborhood:$('#circle-form').querySelector('[name=neighborhood]').value.trim(),latitude:center.lat,longitude:center.lon})});
 return result.points||[];
}
async function neighborhoodCenter(){
 const area=$('#circle-form').querySelector('[name=neighborhood]').value.trim();
 if(!area)throw new Error('Enter the city or neighborhood first.');
 const lat=Number(areaInput.dataset.latitude),lon=Number(areaInput.dataset.longitude);
 if(Number.isFinite(lat)&&Number.isFinite(lon))return {lat,lon};
 const r=await fetch('https://photon.komoot.io/api/?limit=1&lang=en&q='+encodeURIComponent(area));
 if(!r.ok)throw new Error('Could not locate the neighborhood. Please check the city or neighborhood.');
 const d=await r.json(),coords=d.features?.[0]?.geometry?.coordinates;
 if(!coords)throw new Error('Could not locate the neighborhood. Please include the city or neighborhood.');
 return {lon:coords[0],lat:coords[1]};
}
$('#circle-form').querySelectorAll('[name=location_mode]').forEach(r=>r.addEventListener('change',()=>{
 $('#intersection-fields').hidden=r.value!=='intersection';$('#block-fields').hidden=r.value!=='block';
 selectedLocation=null;$('#public-location').value='';closeLocationSuggestions();
}));
$('#find-public-location').onclick=async()=>{
 const mode=$('#circle-form').querySelector('[name=location_mode]:checked').value,get=id=>$('#'+id).value.trim();
 const a=mode==='intersection'?get('street-one'):get('main-street'),b=mode==='intersection'?get('street-two'):get('cross-one'),c=mode==='block'?get('cross-two'):'';
 if(!a||!b||(mode==='block'&&!c)){$('#circle-status').textContent=mode==='intersection'?'Choose both streets from their suggestions.':'Choose the main street and both cross streets from their suggestions.';return}
 const button=$('#find-public-location');button.disabled=true;button.textContent='Finding exact street location…';
 try{
  const center=await neighborhoodCenter();
  if(mode==='intersection'){
   const points=await findOsmIntersections(a,b,center);
   showLocationMatches(points.map((p,i)=>({lat:p.lat,lon:p.lon,label:a+' & '+b+' · match '+(i+1)})));
  }else{
   const [endsA,endsB]=await Promise.all([findOsmIntersections(a,b,center),findOsmIntersections(a,c,center)]),pairs=[];
   for(const p of endsA)for(const q of endsB){const distance=Math.hypot((p.lat-q.lat)*111,(p.lon-q.lon)*111*Math.cos(center.lat*Math.PI/180));if(distance>15&&distance<500)pairs.push({p,q,distance})}
   pairs.sort((x,y)=>x.distance-y.distance);
   showLocationMatches(pairs.slice(0,8).map((pair,i)=>({lat:(pair.p.lat+pair.q.lat)/2,lon:(pair.p.lon+pair.q.lon)/2,label:a+', between '+b+' and '+c})));
  }
 }catch(error){suggestions.innerHTML='<div class="location-empty">'+esc(error.message)+'</div>';suggestions.hidden=false}
 finally{button.disabled=false;button.textContent='Find map location'}
};
$('#circle-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));delete data.confirm;data.audience='Men';delete data.separate_gender;data.first_date=form.querySelector('[name=first_date]').value;data.timezone=form.querySelector('[name=timezone]').value||'America/New_York';if(!selectedLocation||$('#public-location').value!==selectedLocation.label){$('#circle-status').textContent='Please choose a location from the suggestions before submitting.';$('#public-location').focus();return}data.latitude=selectedLocation.latitude;data.longitude=selectedLocation.longitude;$('#circle-status').textContent='Checking the Hebrew calendar and submitting…';try{await api('/api/circles',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});$('#circle-status').textContent='Submitted for admin review. Thank you.';form.reset();selectedLocation=null;closeLocationSuggestions()}catch(err){$('#circle-status').textContent=err.message}};
}
$('#notify-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('[type=submit],button:not([type])');if(button){button.disabled=true;button.textContent='Submitting…'}try{await api('/api/notifications',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});$('#notify-status').textContent='Your request has been saved.';window.clearFormFeedback(form);form.reset()}catch(err){$('#notify-status').textContent=err.message;window.showFormFeedback(form,err.message,/email/i.test(err.message)?'email':'location')}finally{if(button){button.disabled=false;button.textContent='Notify me'}}};
if($('#print-card'))$('#print-card').onclick=()=>window.print();$('#export-calendar').onclick=()=>{const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Weekday Farbrengen//EN',...circles.map(c=>['BEGIN:VEVENT','SUMMARY:'+c.name,'DESCRIPTION:'+c.format+' farbrengen','END:VEVENT'].join('\r\n')),'END:VCALENDAR'].join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([ics],{type:'text/calendar'}));a.download='farbrengen.ics';a.click();URL.revokeObjectURL(a.href)};
$('#menu').onclick=()=>$('#nav').classList.toggle('open');$('#nav').querySelectorAll('a').forEach(a=>a.onclick=()=>$('#nav').classList.remove('open'));
async function loadAdminPanel(){
 const token=$('#admin-token').value.trim(),panel=$('#admin-panel');
 if(!token){panel.textContent='Enter your admin token.';return}
 const headers={authorization:'Bearer '+token,'content-type':'application/json'};
 panel.textContent='Loading admin dashboard…';
 try{
  const d=await api('/api/admin/overview',{headers});
  panel.innerHTML='<p id="admin-status" role="status" aria-live="polite"></p><h3>Admin overview</h3><p>Active circles: '+Number(d.metrics.active_circles||0)+' · New circles (30 days): '+Number(d.metrics.new_circles||0)+' · Pending join requests: '+Number(d.metrics.pending_joins||0)+' · Unread alerts: '+Number(d.metrics.unread_notifications||0)+'</p><h3>Admin notifications</h3>'+(d.notifications.length?d.notifications.map(n=>'<div class="admin-row"><b>'+esc(n.title)+'</b><p>'+esc(n.details)+'</p><small>'+esc(n.type)+' · '+esc(n.created_at)+'</small>'+(n.read_at?'<p>Read</p>':' <button type="button" data-read="'+esc(n.id)+'">Mark read</button>')+' <button type="button" data-delete-notification="'+esc(n.id)+'">Remove</button></div>').join(''):'<p>No notifications yet.</p>')+'<h3>Blog articles awaiting review</h3>'+(d.pending_blog_posts?.length?d.pending_blog_posts.map(p=>'<div class="admin-row"><b>'+esc(p.title)+'</b><p>By '+esc(p.author_name)+' · '+esc(p.author_email)+' · '+esc(p.created_at)+'</p><p class="blog-review-body">'+esc(p.body)+'</p><button type="button" data-blog-publish="'+esc(p.id)+'">Approve & publish</button> <button type="button" data-blog-reject="'+esc(p.id)+'">Reject</button></div>').join(''):'<p>No blog articles awaiting review.</p>')+'<h3>Farbrengen change requests</h3>'+(d.pending_circle_changes?.length?d.pending_circle_changes.map(r=>{let changes={};try{changes=JSON.parse(r.changes_json)}catch{}return '<div class="admin-row"><b>'+esc(r.circle_name)+'</b><p>Creator: '+esc(r.host_name)+' · '+esc(r.host_email)+' · '+esc(r.created_at)+'</p><pre>'+esc(JSON.stringify(changes,null,2))+'</pre><button type="button" data-change-approve="'+esc(r.id)+'">Approve changes</button> <button type="button" data-change-reject="'+esc(r.id)+'">Reject changes</button></div>'}).join(''):'<p>No creator change requests.</p>')+'<h3>Pending circle submissions</h3>'+(d.pending.length?d.pending.map(c=>'<div class="admin-row"><b>'+esc(c.name)+'</b><p>'+esc(c.host_name)+' · '+esc(c.host_email)+'</p><p>'+esc(c.neighborhood)+' · '+esc(c.day)+' '+esc(c.time)+(c.end_time?'–'+esc(c.end_time):'')+' · '+(c.event_type==='one_off'?'One-off '+esc(c.first_date):esc(c.cadence)+(c.end_date?' through '+esc(c.end_date):''))+'</p><p>'+esc(c.public_location||'')+'</p><button type="button" data-approve="'+esc(c.id)+'">Approve</button> <button type="button" data-reject="'+esc(c.id)+'">Reject</button></div>').join(''):'<p>No pending circles.</p>')+'<h3>Manage approved circles</h3>'+(d.managed_circles.length?d.managed_circles.map(c=>'<div class="admin-row"><b>'+esc(c.name)+'</b><p>'+esc(c.host_name)+' · '+esc(c.host_email)+'</p><p>'+esc(c.neighborhood)+' · '+esc(c.day)+' '+esc(c.time)+(c.end_time?'–'+esc(c.end_time):'')+' · '+(c.event_type==='one_off'?'One-off '+esc(c.first_date):esc(c.cadence)+(c.end_date?' through '+esc(c.end_date):''))+'</p><p>Status: '+(c.status==='full'?'Suspended':'Public / approved')+'</p>'+(c.status==='full'?'<button type="button" data-restore="'+esc(c.id)+'">Restore circle</button>':'<button type="button" data-suspend="'+esc(c.id)+'">Suspend circle</button>')+' <button type="button" data-manage-link="'+esc(c.id)+'">Send creator management link</button> <button type="button" data-delete-circle="'+esc(c.id)+'">Permanently delete</button></div>').join(''):'<p>No approved or suspended circles.</p>')+'<h3>Pending join requests</h3>'+(d.joins.length?d.joins.map(j=>'<div class="admin-row"><b>'+esc(j.name)+'</b> · '+esc(j.circle_name)+'<p>'+esc(j.message||'No message')+'</p><small>Host: '+esc(j.host_name)+' · '+esc(j.host_email)+' · '+esc(j.created_at)+'</small><p><button type="button" data-join-approve="'+esc(j.id)+'">Approve</button> <button type="button" data-join-reject="'+esc(j.id)+'">Reject</button></p></div>').join(''):'<p>No pending join requests.</p>')+'<h3>Calendar restrictions</h3><label>Excluded dates (YYYY-MM-DD), one per line<textarea id="excluded-dates" rows="4">'+esc((d.excluded_dates||[]).join('\n'))+'</textarea></label><label class="check"><input id="allow-motzaei" type="checkbox" '+(d.allow_motzaei?'checked':'')+'> Allow Motzaei Shabbos (after calculated nightfall)</label><button id="save-admin" type="button" class="btn dark">Save settings</button><p class="muted">Email notifications: '+(d.email_configured?'Admin and user email sending is configured.':'Not fully configured. Add RESEND_API_KEY and ADMIN_EMAIL; set NOTIFICATION_FROM to a verified sender address in Resend. The admin inbox still works without email.')+'</p>';
  const status=message=>{const el=$('#admin-status');if(el)el.textContent=message};
  const action=async(button,work,success)=>{
   button.disabled=true;status('Working…');
   try{await work();status(success);await loadAdminPanel()}
   catch(error){status('Action failed: '+error.message);button.disabled=false}
  };
  panel.querySelectorAll('[data-approve],[data-reject]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/circles/'+(b.dataset.approve||b.dataset.reject),{method:'POST',headers,body:JSON.stringify({status:b.dataset.approve?'approved':'rejected'})}),'Circle decision saved.'));
  panel.querySelectorAll('[data-suspend],[data-restore]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/circles/'+(b.dataset.suspend||b.dataset.restore),{method:'POST',headers,body:JSON.stringify({status:b.dataset.suspend?'full':'open'})}),b.dataset.suspend?'Circle suspended.':'Circle restored.'));
  panel.querySelectorAll('[data-manage-link]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/circles/'+b.dataset.manageLink+'/manage-link',{method:'POST',headers}),'Creator management link sent if email delivery is configured.'));
  panel.querySelectorAll('[data-delete-circle]').forEach(b=>b.onclick=()=>{if(!confirm('Permanently delete this circle? Its join requests will also be deleted. This cannot be undone.'))return;action(b,()=>api('/api/admin/circles/'+b.dataset.deleteCircle,{method:'DELETE',headers}),'Circle permanently deleted.')});
  panel.querySelectorAll('[data-change-approve],[data-change-reject]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/circle-changes/'+(b.dataset.changeApprove||b.dataset.changeReject),{method:'POST',headers,body:JSON.stringify({status:b.dataset.changeApprove?'approved':'rejected'})}),b.dataset.changeApprove?'Creator changes approved.':'Creator changes rejected.'));
  panel.querySelectorAll('[data-blog-publish],[data-blog-reject]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/blog-posts/'+(b.dataset.blogPublish||b.dataset.blogReject),{method:'POST',headers,body:JSON.stringify({status:b.dataset.blogPublish?'published':'rejected'})}),b.dataset.blogPublish?'Blog article published.':'Blog article rejected.'));
   panel.querySelectorAll('[data-join-approve],[data-join-reject]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/join-requests/'+(b.dataset.joinApprove||b.dataset.joinReject),{method:'POST',headers,body:JSON.stringify({status:b.dataset.joinApprove?'approved':'rejected'})}),'Join request decision saved.'));
  panel.querySelectorAll('[data-read]').forEach(b=>b.onclick=()=>action(b,()=>api('/api/admin/notifications/'+b.dataset.read,{method:'POST',headers}),'Notification marked read.'));
  panel.querySelectorAll('[data-delete-notification]').forEach(b=>b.onclick=()=>{if(!confirm('Permanently remove this notification from the admin inbox?'))return;action(b,()=>api('/api/admin/notifications/'+b.dataset.deleteNotification,{method:'DELETE',headers}),'Notification removed from inbox.')});
  $('#save-admin').onclick=()=>action($('#save-admin'),async()=>{
   const dates=[...new Set($('#excluded-dates').value.split('\n').map(x=>x.trim()).filter(Boolean))];
   const valid=dates.every(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x);
   if(!valid)throw Error('Use real calendar dates in YYYY-MM-DD format, one per line.');
   await api('/api/admin/settings',{method:'POST',headers,body:JSON.stringify({excluded_dates:dates,allow_motzaei:$('#allow-motzaei').checked})});
  },'Settings saved.');
 }catch(e){
  try{const check=await api('/api/admin-diagnostic',{headers:{authorization:'Bearer '+token}});panel.textContent=e.message+' Diagnostic: '+JSON.stringify(check)}
  catch(checkError){panel.textContent=e.message+' Diagnostic request also failed: '+checkError.message}
 }
}
$('#admin-load').onclick=loadAdminPanel;
