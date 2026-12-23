const statusNode=document.getElementById("live-status");
const list=document.getElementById("live-list");
function addText(parent,tag,text,className){const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;parent.append(node);return node}
function dateLabel(value){const date=new Date(value);return Number.isNaN(date.getTime())?"":date.toLocaleString(undefined,{weekday:"long",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}
async function loadLive(){
 try{
  const response=await fetch("/api/livestream/public",{headers:{accept:"application/json"},cache:"no-store"});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Could not load public livestreams.");
  list.replaceChildren();
  const items=data.broadcasts||[],upcoming=data.upcoming||[];
  if(!items.length&&!upcoming.length){statusNode.textContent="No public farbrengens are live or scheduled right now. Check back when a circle announces its next broadcast.";return}
  statusNode.textContent=items.length+" live · "+upcoming.length+" upcoming public farbrengen"+(upcoming.length===1?"":"s")+".";
  for(const item of items){
   const card=document.createElement("article");card.className="all-card";
   addText(card,"p","LIVE NOW","eyebrow");
   addText(card,"h3",item.circle?.name||"Weekday Farbrengen");
   if(item.circle?.neighborhood)addText(card,"p",item.circle.neighborhood,"map-note");
   if(item.startedAt)addText(card,"p","Started "+dateLabel(item.startedAt),"map-note");
   const link=document.createElement("a");link.className="all-join btn";link.href="/livestream-watch.html?id="+encodeURIComponent(item.id);link.textContent="Watch livestream";card.append(link);
   list.append(card);
  }
  for(const item of upcoming){
   const card=document.createElement("article");card.className="all-card";
   addText(card,"p","UPCOMING","eyebrow");
   addText(card,"h3",item.circle?.name||"Weekday Farbrengen");
   if(item.circle?.neighborhood)addText(card,"p",item.circle.neighborhood,"map-note");
   if(item.scheduledStartAt)addText(card,"p","Scheduled "+dateLabel(item.scheduledStartAt),"map-note");
   addText(card,"p","The host will start the broadcast manually at the scheduled time.","map-note");
   list.append(card);
  }
 }catch(error){statusNode.textContent=error.message||"Could not load livestreams. Please try again later."}
}
loadLive();

const recordingsStatus=document.getElementById("recordings-status");
const recordingsList=document.getElementById("recordings-list");
async function loadPublicRecordings(){
 if(!recordingsStatus||!recordingsList)return;
 try{
  const response=await fetch("/api/livestream/public-recordings",{headers:{accept:"application/json"},cache:"no-store"});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Could not load public recordings.");
  recordingsList.replaceChildren();
  const items=data.recordings||[];
  if(!items.length){recordingsStatus.textContent="No public recordings have been shared yet.";return}
  recordingsStatus.textContent=items.length+" public recording"+(items.length===1?"":"s")+" available.";
  for(const item of items){
   const card=document.createElement("article");card.className="all-card";
   addText(card,"h3",item.displayName||item.circle?.name||"Weekday Farbrengen recording");
   if(item.circle?.name)addText(card,"p",item.circle.name,"map-note");
   if(item.circle?.neighborhood)addText(card,"p",item.circle.neighborhood,"map-note");
   if(item.endedAt||item.startedAt)addText(card,"p","Recorded "+dateLabel(item.endedAt||item.startedAt),"map-note");
   const link=document.createElement("a");
   link.className="all-join btn";
   link.href="/api/media/public/"+encodeURIComponent(item.mediaItemId)+"/content";
   link.textContent="Watch recording";
   card.append(link);
   recordingsList.append(card);
  }
 }catch(error){recordingsStatus.textContent=error.message||"Could not load public recordings. Please try again later."}
}
loadPublicRecordings();
