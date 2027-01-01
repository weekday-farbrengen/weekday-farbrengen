const statusEl=document.getElementById("test-status");
const muxStatusEl=document.getElementById("mux-status");
const startButton=document.getElementById("start-test");
const stopButton=document.getElementById("stop-test");
const meetingEl=document.getElementById("test-meeting");
const SESSION_KEY="wf_provider_test_session";
let session=null,meetingClient=null,pollTimer=null,stopping=false;
const endpoint="/api/admin/livestream-provider-test";
function say(message,kind=""){
 statusEl.textContent=message;statusEl.classList.remove("error","success");
 if(kind)statusEl.classList.add(kind);
}
function saveSession(value){
 session=value?{broadcastId:value.broadcastId,meetingId:value.meetingId,liveStreamId:value.liveStreamId}:null;
 if(value)localStorage.setItem(SESSION_KEY,JSON.stringify({
  broadcastId:value.broadcastId,meetingId:value.meetingId,liveStreamId:value.liveStreamId
 }));
 else localStorage.removeItem(SESSION_KEY);
 startButton.classList.toggle("hidden",!!value);
 stopButton.classList.toggle("hidden",!value);
}
function readSavedSession(){
 try{
  const value=JSON.parse(localStorage.getItem(SESSION_KEY)||"null");
  if(value&&/^[0-9a-f-]{36}$/i.test(value.broadcastId||"")&&/^[0-9a-f-]{36}$/i.test(value.meetingId||"")&&/^[A-Za-z0-9_-]{8,128}$/.test(value.liveStreamId||""))return value;
 }catch{}
 localStorage.removeItem(SESSION_KEY);return null;
}
async function call(action){
 const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",
  headers:{"content-type":"application/json"},body:JSON.stringify({action,...session})});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error||"The provider test request failed.");
 return data;
}
async function poll(){
 if(!session)return;
 try{
  const data=await call("status");
  muxStatusEl.classList.remove("hidden");
  muxStatusEl.textContent="Mux ingest status: "+data.muxStatus+
   (data.ingestActive?" — RealtimeKit is reaching Mux.":" — waiting for the host to join and send media.");
  muxStatusEl.classList.toggle("success",data.ingestActive);
 }catch(error){
  muxStatusEl.classList.remove("hidden");muxStatusEl.classList.add("error");
  muxStatusEl.textContent=error.message;
 }
}
async function start(){
 startButton.disabled=true;say("Creating the temporary Mux input and RealtimeKit meeting…");
 try{
  const response=await fetch(endpoint,{method:"POST",credentials:"same-origin",cache:"no-store",
   headers:{"content-type":"application/json"},body:JSON.stringify({action:"start"})});
  const data=await response.json();
  if(!response.ok)throw new Error((data.error||"Could not create the test session.")+
   (data.cleanupConfirmed===false?" Cleanup was not confirmed; contact the administrator before retrying.":""));
  saveSession(data);
  if(!window.RealtimeKitClient||typeof window.RealtimeKitClient.init!=="function")
   throw new Error("The RealtimeKit browser tools did not load. Stop the test resources below.");
  meetingClient=await window.RealtimeKitClient.init({authToken:data.authToken,defaults:{
   audio:true,video:true,mediaConfiguration:{video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24}},
   audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}}
  }});
  meetingEl.meeting=meetingClient;meetingEl.classList.remove("hidden");
  say("Temporary session is ready. Join the meeting below and allow microphone/camera access. Mux status will update automatically.","success");
  await poll();pollTimer=setInterval(poll,5000);
 }catch(error){say(error.message||"The provider test could not start.","error");}
 finally{startButton.disabled=false;}
}
async function stop(){
 if(!session||stopping)return;
 stopping=true;stopButton.disabled=true;say("Stopping RealtimeKit and deleting the temporary Mux input…");
 try{
  const data=await call("stop");
  if(!data.ok)throw new Error(data.message||"Provider cleanup was not confirmed.");
  if(pollTimer)clearInterval(pollTimer);pollTimer=null;
  if(meetingClient&&typeof meetingClient.leave==="function"){try{await meetingClient.leave()}catch{}}
  meetingClient=null;meetingEl.classList.add("hidden");muxStatusEl.classList.add("hidden");
  saveSession(null);say(data.message,"success");
 }catch(error){say(error.message||"Cleanup failed. Keep this page open and retry.","error");}
 finally{stopping=false;stopButton.disabled=false;}
}
startButton.addEventListener("click",start);
stopButton.addEventListener("click",stop);
session=readSavedSession();
if(session){
 saveSession(session);say("A previous test session is saved in this browser. Stop and delete it before starting another test.");
 poll();
}else{
 saveSession(null);say("Sign in with an administrator account to create the temporary test session.");
}
window.addEventListener("realtimekit-ui-ready",()=>{});
window.addEventListener("pagehide",()=>{
 if(!session)return;
 // Best-effort shutdown on navigation; the visible cleanup button remains the reliable path.
 fetch(endpoint,{method:"POST",credentials:"same-origin",keepalive:true,headers:{"content-type":"application/json"},
  body:JSON.stringify({action:"stop",...session})}).catch(()=>{});
});
