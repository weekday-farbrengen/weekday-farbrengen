const statusNode=document.getElementById("watch-status");
const playerContainer=document.getElementById("watch-player");
const params=new URLSearchParams(location.search);
const privateToken=params.get("private");
const publicId=params.get("id");
if(privateToken)history.replaceState(null,"",location.pathname);
function showError(message){statusNode.textContent=message;statusNode.classList.add("watch-error")}
async function getPlayback(){
 if(privateToken&&publicId)throw new Error("This watch link is not valid.");
 if(privateToken){
  if(!/^[a-f0-9]{64}$/i.test(privateToken))throw new Error("This private livestream link is invalid.");
  const response=await fetch("/api/livestream/private",{headers:{authorization:"Bearer "+privateToken},cache:"no-store",referrerPolicy:"no-referrer"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"This private livestream is unavailable.");
  return {...data,token:data.playbackToken};
 }
 if(publicId){
  const response=await fetch("/api/livestream/public/"+encodeURIComponent(publicId),{cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"This public livestream is unavailable.");
  return data;
 }
 throw new Error("Open a livestream from the public livestream page or use the private link shared by its host.");
}
async function mountPlayer(playback){
 await Promise.all([customElements.whenDefined("video-player"),customElements.whenDefined("video-skin"),customElements.whenDefined("mux-video")]);
 const player=document.createElement("video-player");
 const skin=document.createElement("video-skin");
 skin.style.cssText="display:block;width:100%;height:100%;";
 const video=document.createElement("mux-video");
 video.source=playback.token
  ? {playbackId:playback.playbackId,playback:{token:playback.token}}
  : {playbackId:playback.playbackId};
 video.setAttribute("playsinline","");
 video.setAttribute("crossorigin","anonymous");
 video.setAttribute("stream-type","live");
 skin.append(video);player.append(skin);playerContainer.append(player);
 playerContainer.classList.remove("hidden");
}
async function init(){
 try{
  const playback=await getPlayback();
  const circleName=playback.circle?.name||"Private Farbrengen";
  document.getElementById("watch-title").textContent=circleName;
  document.getElementById("watch-circle").textContent=playback.circle?.neighborhood||"A live weekday farbrengen";
  await mountPlayer(playback);
  statusNode.textContent="You are watching live.";
 }catch(error){showError(error.message||"Could not load this livestream.")}
}
init();
