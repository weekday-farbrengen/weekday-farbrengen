const statusEl=document.getElementById("studio-status");
const meetingEl=document.getElementById("host-meeting");
const studioActions=document.getElementById("studio-actions");
const broadcastState=document.getElementById("broadcast-state");
const endBroadcastButton=document.getElementById("end-broadcast");
const reconnectHostButton=document.getElementById("reconnect-host");
const countdownEl=document.getElementById("broadcast-countdown");
const privateShare=document.getElementById("private-share");
const generatePrivateLinkButton=document.getElementById("generate-private-link");
const privateLinkResult=document.getElementById("private-link-result");
const privateLinkUrl=document.getElementById("private-link-url");
const copyPrivateLinkButton=document.getElementById("copy-private-link");
let countdownTimer=null,statusPollTimer=null,currentBroadcastId=null,meetingClient=null,endingBroadcast=false,activeDeadline=null,shouldWarnBeforeUnload=false;
const broadcastId=new URLSearchParams(location.search).get("broadcast");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let started=false;
function showError(message){if(countdownTimer)clearInterval(countdownTimer);countdownTimer=null;countdownEl.classList.add("hidden");statusEl.classList.add("error");statusEl.textContent=message;meetingEl.classList.add("hidden")}
async function generatePrivateLink(){
 if(!currentBroadcastId)return;
 generatePrivateLinkButton.disabled=true;
 try{
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(currentBroadcastId)+"/private-link",{
   method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:"{}"
  });
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Could not create the private viewer link.");
  privateLinkUrl.value=data.privateUrl;
  privateLinkResult.classList.remove("hidden");
  generatePrivateLinkButton.textContent="Replace private link";
  statusEl.textContent=data.message;
 }catch(error){statusEl.textContent=error.message||"Could not create the private viewer link.";statusEl.classList.add("error")}
 finally{generatePrivateLinkButton.disabled=false}
}
async function copyPrivateLink(){
 if(!privateLinkUrl.value)return;
 try{
  await navigator.clipboard.writeText(privateLinkUrl.value);
  copyPrivateLinkButton.textContent="Copied";
 }catch{
  privateLinkUrl.focus();privateLinkUrl.select();
  copyPrivateLinkButton.textContent="Select the link and copy";
 }
}
function updateCountdown(deadline){
 const remaining=new Date(deadline).getTime()-Date.now();
 if(!Number.isFinite(remaining)){countdownEl.textContent="Broadcast deadline unavailable.";return}
 if(remaining<=0){countdownEl.textContent="The approved maximum duration has been reached. The server is ending the broadcast.";return}
 const seconds=Math.ceil(remaining/1000),hours=Math.floor(seconds/3600),minutes=Math.floor((seconds%3600)/60),secs=seconds%60;
 countdownEl.textContent="Time remaining: "+String(hours).padStart(2,"0")+":"+String(minutes).padStart(2,"0")+":"+String(secs).padStart(2,"0")+". The server enforces this deadline even if this page closes.";
}
async function leaveHostMeeting(){
 const client=meetingClient;
 meetingClient=null;
 if(client&&typeof client.leave==="function"){
  try{await client.leave()}catch{}
 }
 meetingEl.classList.add("hidden");
 studioActions.classList.add("hidden");
}
async function pollBroadcastStatus(){
 if(!currentBroadcastId)return;
 try{
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(currentBroadcastId)+"/status",{credentials:"same-origin",cache:"no-store"});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Could not refresh broadcast status.");
  broadcastState.classList.remove("hidden");
  if(data.status==="ready"){
    shouldWarnBeforeUnload=true;
   broadcastState.textContent="Ready to broadcast. Join the camera and microphone setup above; the countdown begins when the live input is active.";
   endBroadcastButton.classList.add("hidden");
   countdownEl.classList.add("hidden");
   if(countdownTimer)clearInterval(countdownTimer);countdownTimer=null;activeDeadline=null;
  }else if(data.status==="live"){
    shouldWarnBeforeUnload=true;
   broadcastState.textContent="LIVE — your broadcast is running. You can end it here at any time.";
   endBroadcastButton.classList.remove("hidden");
   endBroadcastButton.disabled=false;
   if(data.hardDeadlineAt&&activeDeadline!==data.hardDeadlineAt){
    activeDeadline=data.hardDeadlineAt;
    if(countdownTimer)clearInterval(countdownTimer);
    countdownEl.classList.remove("hidden");
    updateCountdown(activeDeadline);
    countdownTimer=setInterval(()=>updateCountdown(activeDeadline),1000);
   }
  }else if(data.status==="ending"){
    shouldWarnBeforeUnload=false;
   await leaveHostMeeting();
   broadcastState.textContent="Your broadcast is ending. The server is stopping the live providers and processing the selected recording.";
   endBroadcastButton.classList.add("hidden");
   if(countdownTimer)clearInterval(countdownTimer);countdownTimer=null;activeDeadline=null;
  }else if(data.status==="ended"){
    shouldWarnBeforeUnload=false;
   await leaveHostMeeting();
   broadcastState.textContent=data.recordingChoice==="none"
    ?"Broadcast ended. No recording was requested."
    :"Broadcast ended. Recording status: "+(data.recordingImportStatus||"processing")+".";
   endBroadcastButton.classList.add("hidden");
   if(countdownTimer)clearInterval(countdownTimer);countdownTimer=null;
   if(statusPollTimer)clearInterval(statusPollTimer);statusPollTimer=null;
  }else if(data.status==="failed"||data.status==="cancelled"||data.status==="expired"){
    shouldWarnBeforeUnload=false;
   await leaveHostMeeting();
   broadcastState.textContent="Broadcast status: "+data.status+".";
   endBroadcastButton.classList.add("hidden");
   if(countdownTimer)clearInterval(countdownTimer);countdownTimer=null;
   if(statusPollTimer)clearInterval(statusPollTimer);statusPollTimer=null;
  }else{
   broadcastState.textContent="Broadcast status: "+data.status+".";
   endBroadcastButton.classList.add("hidden");
  }
 }catch(error){
  broadcastState.classList.remove("hidden");
  broadcastState.textContent=error.message||"Broadcast status is temporarily unavailable.";
 }
}
async function endBroadcast(){
 if(!currentBroadcastId||endingBroadcast)return;
 if(!window.confirm("End this livestream now? The selected recording will be saved after the R2 archive is verified."))return;
 endingBroadcast=true;
 endBroadcastButton.disabled=true;
 statusEl.classList.remove("error");
 statusEl.textContent="Requesting broadcast shutdown…";
 try{
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(currentBroadcastId)+"/end",{
   method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:"{}"
  });
  const data=await response.json();
  if(!response.ok&&response.status!==202)throw new Error(data.error||"The broadcast could not be ended yet.");
  if(countdownTimer)clearInterval(countdownTimer);
  countdownTimer=null;
  statusEl.classList.remove("error");
  statusEl.classList.add("success");
  statusEl.textContent=data.message||"The broadcast is ending. The server will finish shutdown and archive processing.";
  await leaveHostMeeting();
  await pollBroadcastStatus();
 }catch(error){
  endingBroadcast=false;
  endBroadcastButton.disabled=false;
  statusEl.classList.add("error");
  statusEl.textContent=error.message||"The broadcast could not be ended.";
 }
}
async function startStudio(){
 if(started)return;started=true;
 try{
  if(!uuid.test(broadcastId||""))throw new Error("The livestream reference is invalid. Open the studio from your livestream account page.");
  if(!window.RealtimeKitClient||typeof window.RealtimeKitClient.init!=="function")throw new Error("The in-browser broadcasting tools could not load. Refresh this page or try another browser.");
  const session=await fetch("/api/media/session",{credentials:"same-origin",cache:"no-store"});
  const account=await session.json();
  if(!session.ok||!account.authenticated)throw new Error("Sign in to your Weekday Farbrengen account before opening the studio.");
  currentBroadcastId=broadcastId;
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/host-token",{
   method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:"{}"
  });
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"The host session could not be authorized.");
  if(data.visibility==="private")privateShare.classList.remove("hidden");
  const meeting=await window.RealtimeKitClient.init({
   authToken:data.authToken,
   defaults:{
    audio:true,
    video:true,
    mediaConfiguration:{
     video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24}},
     audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}
    }
   }
  });
  meetingClient=meeting;
  meetingEl.meeting=meeting;
  meetingEl.classList.remove("hidden");
  if(reconnectHostButton)reconnectHostButton.classList.add("hidden");
  studioActions.classList.remove("hidden");
  await pollBroadcastStatus();
  statusPollTimer=setInterval(pollBroadcastStatus,5000);
  statusEl.classList.remove("error");
  statusEl.classList.add("success");
  statusEl.textContent="Your secure host session is ready. Check your camera and microphone, then use the controls below to join and broadcast. The stream will automatically end at its approved maximum duration.";
 }catch(error){showError(error.message||"The livestream studio could not be opened.");started=false}
}
generatePrivateLinkButton.addEventListener("click",generatePrivateLink);
if(reconnectHostButton)reconnectHostButton.addEventListener("click",async()=>{
 reconnectHostButton.disabled=true;
 broadcastState.classList.remove("hidden","error");
 broadcastState.textContent="Reconnecting to the existing broadcast…";
 await leaveHostMeeting();
 started=false;
 await startStudio();
 reconnectHostButton.disabled=false;
});
endBroadcastButton.addEventListener("click",endBroadcast);
copyPrivateLinkButton.addEventListener("click",copyPrivateLink);
if(customElements.get("rtk-meeting"))startStudio();
else window.addEventListener("realtimekit-ui-ready",startStudio,{once:true});

// Warn before accidental navigation while a prepared/live host studio is open.
// Browsers control the wording and may suppress this prompt in some situations.
window.addEventListener("beforeunload",event=>{
 if(!shouldWarnBeforeUnload)return;
 event.preventDefault();
 event.returnValue="";
});

// Browsers may suspend media capture when the host leaves the page or locks the device.
let studioWasBackgrounded=false;
document.addEventListener("visibilitychange",()=>{
 if(document.visibilityState==="hidden"){
  studioWasBackgrounded=true;
  if(broadcastState&&!broadcastState.classList.contains("hidden")){
   broadcastState.classList.add("error");
   broadcastState.textContent="Studio moved to the background. Your device may interrupt microphone or camera capture. Return promptly and check your devices; viewers may hear silence or see frozen video.";
  }
 }else if(studioWasBackgrounded){
  studioWasBackgrounded=false;
  if(broadcastState&&!broadcastState.classList.contains("hidden")){
   broadcastState.classList.remove("error");
   broadcastState.textContent="You returned to the studio. Check your microphone and camera controls and confirm that viewers can hear and see you.";
  }
  pollBroadcastStatus();
  if(reconnectHostButton&&currentBroadcastId)reconnectHostButton.classList.remove("hidden");
 }
});
