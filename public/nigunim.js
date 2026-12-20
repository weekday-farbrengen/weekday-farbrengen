const menu=document.getElementById('nigun-menu'),nav=document.getElementById('nigun-nav');
menu?.addEventListener('click',()=>nav.classList.toggle('open'));
const nigunSearch=document.getElementById('nigun-search');
if(nigunSearch){
 const cards=[...document.querySelectorAll('.nigun-search-item')],status=document.getElementById('nigun-search-status'),empty=document.getElementById('nigun-search-empty');
 const results=document.createElement('div');results.id='nigun-search-results';results.className='nigun-search-results';results.setAttribute('role','listbox');results.hidden=true;
 nigunSearch.insertAdjacentElement('afterend',results);
 const normalize=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[’'"]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const tracks=[
  ["1. Niggun L’Shabbos V’Yom Tov (Yearning)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913811/jewish/1-Niggun-LShabbos-VYom-Tov-Yearning.htm","shabbos farbrengen yearning"],
  ["2. Niggun Hisvaadus (Evoking)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913812/jewish/2-Niggun-Hisvaadus-Evoking.htm","hisvaadus hisvadus evoking farbrengen"],
  ["3. Niggun Simcha (Refreshing)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913813/jewish/3-Niggun-Simcha-Refreshing.htm","simcha refreshing reb moshe zhebin"],
  ["4. Niggun Hisvaadus II (Repenting)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913814/jewish/4-Niggun-Hisvaadus-II-Repenting.htm","hisvaadus ii repenting"],
  ["5. Simcha Medley (Energizing)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913815/jewish/5-Simcha-Medley-Energizing.htm","simcha medley energizing purim hakofos"],
  ["6. Niggun L’Shabbos V’Yom Tov II (Meditating)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913817/jewish/6-Niggun-LShabbos-VYom-Tov-II-Meditating.htm","shabbos yom tov meditating aharon charitonow"],
  ["7. Niggun Hisvaadus III (Soul-Stirring)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913818/jewish/7-Niggun-Hisvaadus-III-Soul-Stirring.htm","hisvaadus iii shlomo chaim kesselman soul stirring"],
  ["8. Niggun Hisvaadus IV (Restoring)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913820/jewish/8-Niggun-Hisvaadus-IV-Restoring.htm","hisvaadus iv restoring"],
  ["9. Niggun Hisvaadus V (Reflecting)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913821/jewish/9-Niggun-Hisvaadus-V-Reflecting.htm","hisvaadus v reflecting baumgarten"],
  ["10. Rikud Medley (Delighting)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913822/jewish/10-Rikud-Medley-Delighting.htm","rikud medley delighting melaveh malkah"],
  ["11. Reb Michel Z’Lotchover’s Niggun (Striving)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913823/jewish/11-Reb-Michel-ZLotchovers-Niggun-Striving.htm","michel zlotchov striving hisorerus rachamim rabim"],
  ["12. D’Veykus Medley (Motivating)","Chabad.org · Shabbos Farbrengen","https://www.chabad.org/multimedia/music_cdo/aid/3913824/jewish/12-DVeykus-Medley-Motivating.htm","dveikus medley dudaleh utzu eitzah"],
  ["1. Reb Hillel: Nigun HaGadol","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062352/jewish/1-Reb-Hillel-Nigun-HaGadol.htm","hillel paritcher hagadol גדול"],
  ["2. Reb Hillel: Nigun Lamed Vav","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062361/jewish/2-Reb-Hillel-Nigun-Lamed-Vav.htm","hillel paritcher lamed vav לו"],
  ["3. Reb Hillel: Nigun Levavi","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062388/jewish/3-Reb-Hillel-Nigun-Levavi.htm","hillel paritcher levavi לבבי"],
  ["4. Reb Hillel: Nigun HaHeichalos","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062394/jewish/4-Reb-Hillel-Nigun-HaHeichalos.htm","hillel paritcher heichalos"],
  ["5. Reb Hillel: Nigun Lamed Tes","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062419/jewish/5-Reb-Hillel-Nigun-Lamed-Tes.htm","hillel paritcher lamed tes לט"],
  ["6. Reb Hillel: Nigun Der Oved","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062423/jewish/6-Reb-Hillel-Nigun-Der-Oved.htm","hillel paritcher der oved עובד"],
  ["7. Reb Hillel: Nigun Pey Ches","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062431/jewish/7-Reb-Hillel-Nigun-Pey-Ches.htm","hillel paritcher pey ches פח"],
  ["8. Reb Hillel: Nigun Hisvaadus","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062435/jewish/8-Reb-Hillel-Nigun-Hisvaadus.htm","hillel paritcher hisvaadus hisvadus"],
  ["9. Reb Hillel: Nigun HaAruch","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062450/jewish/9-Reb-Hillel-Nigun-HaAruch.htm","hillel paritcher haaruch הארוך"],
  ["10. Reb Hillel: Nigun Zhebiner Kup","Chabad.org · Reb Hillel Paritcher","https://www.chabad.org/multimedia/music_cdo/aid/6062451/jewish/10-Reb-Hillel-Nigun-Zhebiner-Kup.htm","hillel paritcher zhebiner kup zhebin"]
 ];

 const nichoachVolumes=[
  [1,140671,["Nigun Rikud","Darkecho Elokeinu","Nigun Simcho","Yemin Hashem","Uforatzto","Rachamono","Nye Zhuritze Chloptzi","Ki Onu Amecho","Tzomo Lecho Nafshi","Mimitzraim Gealtonu","Ovinu Malkeinu","Vaharikoosi Lochem Brochoh","Keili Atoh","Nigun Rikud","Ach Leilokim","Ki Vesimcho"]],
  [2,140688,["Atoh Bechartonu","Rabbi Shmuel's Melody: L’chatchila Ariber","Eimosai Ko'osi Mar","Nigun Rostov","Nigun Simcho","Podoh V'sholom","Kol Dodi","Mitteler Rebbes Kapelle","Nigun Simchoh","Reb Micheles Nigun","Al Hasela Hoch","Essen Est Zich","Napoleons March"]],
  [3,140702,["Anim Zmiros","Nigun Simcho","Keayol Taarog","Yaale","Nigun Simcho","Reb Oshers Nigun","Nigun Hakofos","Tal Yaasis","Adir Hu","Nigun Rikud","Kol Bayaar","Vechol Karney","Nigun Mesorosi","Hoshioh Es Amecho"]],
  [4,140717,["Ashreinu","Nigun Dveikus","Nigun Simcho","Eilu Voeilu Omrim","Nigun Hisvaadus","Haneiros Halolu","Nigun Rikud","Shamil","Nigun Hisvaadus","Tosheiv Enosh","Nigun Hakofos","Stav Ya Pitu","Nigun Simcho"]],
  [5,140731,["Hu Elokeinu","Ribono Shel Olom","Nigun Rikud","Higole No","Nigun Hisvaadus","Nigun Gaaguim","Nigun Simcho","Ashreinu","Ashrey Ish","Nigun Simcho","Nigun LeShabbos VeYomTov","Ochein Atoh","Ki Onu Amecho","Tzomo Lecho Nafshi (Russian)","Nigun Simchoh"]],
  [6,140746,["Vesomachto","Nigun Gaaguim","Dokshitzer Nigun","Nigun Leshabbos Veyom Tov","Nigun Chassidei Maharash","Ki Hinei Kachomer","Hoaderes Vehoemunoh","Nigun Hisvaadus","Nye Bayus Ya","VeNislach","Hopp Cossack"]],
  [7,140758,["Prozos","Nigun Gaaguim","Nigun Simchoh","Zhebiner Hartz","Haneshomoh Yoredes","Nigun Rikud","Al Achas","Poltava Ravs Nigun","Ach Du","Nigun Gaaguim","Nigun LeShabbos VeYom Tov","March"]],
  [8,140771,["Yifrach Beyomov","Becho Botchu","Nigun Rikud","Halelu","Nigun Hisvaadus","VeElokim Malki","Vechol Karnei","Vehi Sheomdo","Om Ani Chomah","Nigun Nikolayev","Nigun Reb Michoel Dvorkin","Nigun Leshabbos VeYom Tov","Utzu Eitzoh"]],
  [11,140785,["Tzomo Lecho Nafshi","Nigun Sholosh Tenuos","Becho Hashem Chossisi","Ozreini Kel Chai","Ovo Bigvuros","Atem Sholom","Kemofeis Hoyisi Lerabim","Teraneino Sefosai","Adon Haselichos","Nyet Nyet Nikavo","Nigun Simcho","Nigun Hakofos","Shamil","Uforatzto"]],
  [12,140800,["Tzomo Lecho Nafshi","Veatoh Omarto","Nigun Simchoh","Nodo BeYehudoh","Nigun Rikud","Nigun Simchoh","Nigun Rikud","Nigun Leshabbos Veyom Tov","Nigun Simchoh","Nigun Hisvaadus","Nigun Simchoh","Zivchu"]],
  [13,140813,["Asader Leseudoso","Beinoni","Nigun Hisvaadus","Nigun Leshabbos Ve Yom Tov","Nigun Leshabbos Ve Yom Tov","March Nigun","Nigun Leshabbos Ve Yom Tov","Nigun Hisvaadus","Nigun Yud Beys Tammuz","Ashreichem Isroel"]],
  [14,140824,["Ato Ho-Keil","Torah Tzivo Lonu","Nigun Simchoh","Nigun Leshabbos VeYom Tov","Nigun Simchoh","Azamer Bishvochin","Nigun Simchoh","Tal Yaasis","Nigun Simchoh","Nigun of Reb Michl Dvorkin","Nigun of Reb Michl Dvorkin"]],
  [15,140836,["Nigun Leshabos Veyom Tov","Nigun Leshabos Veyom Tov","Harninu Goyim","Kaddish By Reb Levi Yitzchok of Berditchev","Nigun Rikud","Nigun Rikud","Nigun Hisvaadus","Hiney Mah Tov","Nigun Simchoh","Hamavdil"]],
  [16,140847,["March","Fonke","Vayivchar Bedovid","Vayancheim Lovetach","Seu Sheorim","Nigun Leshabbos Veyom Tov","Nigun Hisvaadus Someach","Ashreynu"]]
 ];
 const nichoachSlug=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[’'"]/g,'').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'');
 let nichoachCount=0;
 nichoachVolumes.forEach(([volume,firstAid,titles])=>titles.forEach((title,index)=>{
  const aid=(volume===5&&index===14)?163817:firstAid+index;
  const path=(volume===1&&index===0)?'library/article_cdo':'multimedia/music_cdo';
  const url='https://www.chabad.org/'+path+'/aid/'+aid+'/jewish/'+nichoachSlug(title)+'.htm';
  tracks.push([title,'Nichoach · Volume '+volume,url,'nichoach niggun nigun chabad volume '+volume+' '+title]);
  nichoachCount++;
 }));
 const nichoachIndex=document.getElementById('nichoach-track-index-list');
 if(nichoachIndex){
  nichoachVolumes.forEach(([volume,firstAid,titles])=>{
   const group=document.createElement('section');group.className='nichoach-volume-list';
   const heading=document.createElement('h4');heading.textContent='Volume '+volume;group.append(heading);
   const list=document.createElement('ol');
   titles.forEach((title,index)=>{
    const aid=(volume===5&&index===14)?163817:firstAid+index;
    const path=(volume===1&&index===0)?'library/article_cdo':'multimedia/music_cdo';
    const url='https://www.chabad.org/'+path+'/aid/'+aid+'/jewish/'+nichoachSlug(title)+'.htm';
    const li=document.createElement('li'),a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=title;li.append(a);list.append(li);
   });
   group.append(list);nichoachIndex.append(group);
  });
 }

 const collectionResults=()=>cards.filter(card=>card.querySelector('.nigunim-links a')).map(card=>({title:card.querySelector('h3')?.textContent.trim()||'Collection',source:card.querySelector('.blog-meta')?.textContent.trim()||'Collection',url:card.querySelector('.nigunim-links a').href,terms:normalize(card.innerText+' '+card.dataset.search),kind:'collection'}));
 const render=()=>{
  const q=normalize(nigunSearch.value),terms=q.split(/\s+/).filter(Boolean);
  let shown=0;
  cards.forEach(card=>{const hay=normalize(card.innerText+' '+card.dataset.search),match=terms.every(term=>hay.includes(term));card.hidden=!match;if(match)shown++});
  if(!q){empty.hidden=true;status.textContent='Showing all collections and recordings.';results.hidden=true;results.replaceChildren();return}
  const rankedTracks=tracks.map(t=>({title:t[0],source:t[1],url:t[2],terms:normalize(t[0]+' '+t[1]+' '+t[3]),kind:'track'})).map(t=>({...t,score:terms.reduce((n,term)=>n+(normalize(t.title).includes(term)?4:t.terms.includes(term)?1:0),0)})).filter(t=>t.score===terms.length*4||terms.every(term=>t.terms.includes(term))).sort((a,b)=>b.score-a.score);
  const rankedCollections=collectionResults().map(t=>({...t,score:terms.reduce((n,term)=>n+(normalize(t.title).includes(term)?4:t.terms.includes(term)?1:0),0)})).filter(t=>terms.every(term=>t.terms.includes(term))).sort((a,b)=>b.score-a.score);
  const matches=[...rankedTracks,...rankedCollections.filter(c=>!rankedTracks.some(t=>t.source.includes(c.title)))].slice(0,20);
  empty.hidden=shown!==0||matches.length!==0;
  status.textContent=rankedTracks.length+' matching individual track'+(rankedTracks.length===1?'':'s')+' · '+shown+' matching collection'+(shown===1?'':'s')+'. Click a track to open its recording page; press Enter to open the top result.';
  results.replaceChildren();
  if(!matches.length){results.hidden=true;return}
  matches.forEach((item,index)=>{const a=document.createElement('a');a.className='nigun-search-result'+(item.kind==='collection'?' is-collection':'');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('role','option');const name=document.createElement('strong');name.textContent=item.title;const meta=document.createElement('small');meta.textContent=(item.kind==='track'?'Track · ':'Collection · ')+item.source;a.append(name,meta);results.append(a)});
  results.hidden=false;
 };
 nigunSearch.addEventListener('input',render);
 nigunSearch.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();const first=results.querySelector('a');if(first)window.open(first.href,'_blank','noopener');}});
 document.addEventListener('click',event=>{if(!results.contains(event.target)&&event.target!==nigunSearch)results.hidden=true});
 nigunSearch.addEventListener('focus',()=>{if(nigunSearch.value.trim())render()});
}
