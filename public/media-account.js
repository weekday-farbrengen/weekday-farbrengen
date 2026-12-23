const form=document.getElementById("media-auth-form");
const status=document.getElementById("media-auth-status");
const requestPanel=document.getElementById("media-request-panel");
const sessionPanel=document.getElementById("media-session-panel");
const emailLabel=document.getElementById("media-session-email");
const requestButton=document.getElementById("media-request-button");
const logoutButton=document.getElementById("media-logout");
document.getElementById("media-menu").addEventListener("click",()=>document.getElementById("media-nav").classList.toggle("open"));

function showStatus(message,isError=false){
  status.textContent=message;
  status.classList.toggle("error",isError);
}
async function api(path,options={}){
  const response=await fetch(path,{...options,credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json",...(options.headers||{})}});
  let data={};
  try{data=await response.json()}catch{}
  if(!response.ok)throw new Error(data.error||"Something went wrong. Please try again.");
  return data;
}
function showSignedIn(email){
  requestPanel.hidden=true;
  sessionPanel.hidden=false;
  emailLabel.textContent="Signed in as "+email+".";
  loadLibrary();
}
async function checkSession(){
  try{
    const result=await api("/api/media/session",{method:"GET",headers:{}});
    if(result.authenticated)showSignedIn(result.account.email);
  }catch{}
}
async function completeSignIn(){
  const params=new URLSearchParams(location.hash.slice(1));
  const token=params.get("token");
  if(!token)return;
  history.replaceState(null,"",location.pathname);
  requestPanel.hidden=true;
  showStatus("Verifying your sign-in link…");
  try{
    const result=await api("/api/media/auth/complete",{method:"POST",body:JSON.stringify({token})});
    showSignedIn(result.account.email);
    showStatus("You are signed in.");
  }catch(error){
    requestPanel.hidden=false;
    showStatus(error.message,true);
  }
}
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(!form.reportValidity())return;
  requestButton.disabled=true;
  showStatus("Sending your one-time sign-in link…");
  try{
    const result=await api("/api/media/auth/request",{method:"POST",body:JSON.stringify({
      email:document.getElementById("media-email").value,
      consent:document.getElementById("media-consent").checked
    })});
    showStatus(result.message||"Check your email for a sign-in link.");
  }catch(error){showStatus(error.message,true)}
  finally{requestButton.disabled=false}
});
logoutButton.addEventListener("click",async()=>{
  logoutButton.disabled=true;
  try{
    await api("/api/media/auth/logout",{method:"POST",body:"{}"});
    sessionPanel.hidden=true;
    requestPanel.hidden=false;
    showStatus("You have been signed out.");
  }catch(error){showStatus(error.message,true)}
  finally{logoutButton.disabled=false}
});
completeSignIn().then(checkSession);

const libraryPanel=document.getElementById("media-library-panel");
const uploadForm=document.getElementById("media-upload-form");
const uploadButton=document.getElementById("media-upload-button");
const uploadCancelButton=document.getElementById("media-upload-cancel");
const uploadStatus=document.getElementById("media-upload-status");
const libraryList=document.getElementById("media-library-list");
const quotaLabel=document.getElementById("media-quota");
const storageRequestForm=document.getElementById("media-storage-request-form");
const storageRequestButton=document.getElementById("media-storage-request-button");
const storageRequestStatus=document.getElementById("media-storage-request-status");
const MAX_UPLOAD_BYTES=10*1000**3;
let youtubePublishingEnabled=false;
const formatBytes=value=>{if(value<1024*1024)return (value/1024).toFixed(0)+" KB";if(value<1024**3)return (value/(1024*1024)).toFixed(1)+" MB";return (value/(1000**3)).toFixed(2)+" GB"};
const mediaFileInput=document.getElementById("media-file");
let latestAvailableBytes=null;
let quotaCheckGeneration=0;
let selectedResumeUpload=null;
const digestHex=buffer=>Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,"0")).join("");
function mediaApi(path,options={}){return api(path,options)}
async function refreshUploadQuota(){
  const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
  const q=result.quota;
  const used=q.usedBytes||0,total=q.totalBytes||2147483648,reserved=q.reservedBytes||0;
  const available=q.availableBytes??Math.max(0,total-used-reserved);
  latestAvailableBytes=available;
  quotaLabel.textContent=formatBytes(used)+" used of "+formatBytes(total)+". "+formatBytes(reserved)+" reserved for uploads/livestreams; "+formatBytes(available)+" available.";
  return available;
}
async function checkSelectedFile(file){
  const generation=++quotaCheckGeneration;
  selectedResumeUpload=null;
  if(uploadCancelButton)uploadCancelButton.hidden=true;
  if(!file){uploadStatus.textContent="";uploadButton.disabled=false;return}
  if(file.size<1||file.size>MAX_UPLOAD_BYTES){uploadStatus.textContent="Choose a file no larger than 10 GB.";uploadButton.disabled=true;return}
  uploadButton.disabled=true;
  uploadStatus.textContent="Checking for an unfinished upload before checking available storage…";
  try{
    const active=await mediaApi("/api/media/uploads/active",{method:"GET",headers:{}});
    if(generation!==quotaCheckGeneration)return;
    const matches=(active.uploads||[]).filter(item=>item.fileName===file.name&&item.contentType===file.type.toLowerCase()&&item.sizeBytes===file.size&&(item.status==="canceling"||Date.parse(item.reservationExpiresAt)>Date.now()));
    if(matches.length){
      selectedResumeUpload=matches[0];
      if(uploadCancelButton)uploadCancelButton.hidden=false;
      if(selectedResumeUpload.status==="canceling"){
        uploadStatus.textContent="Cancellation is still being completed for this file. Retry Cancel unfinished upload; do not start another upload yet.";
        uploadButton.disabled=true;
      }else{
        const saved=selectedResumeUpload.completedParts.length;
        uploadStatus.textContent="An unfinished upload of this exact file was found ("+saved+" of "+selectedResumeUpload.partCount+" parts already received). Select Upload recording to verify the saved parts against this file and resume safely, or cancel it.";
        uploadButton.disabled=false;
      }
      return;
    }
    if(uploadCancelButton)uploadCancelButton.hidden=true;
    const available=await refreshUploadQuota();
    if(generation!==quotaCheckGeneration)return;
    if(file.size>available){
      uploadStatus.textContent="This file needs "+formatBytes(file.size)+", but only "+formatBytes(available)+" is available. No upload has started. Free storage or request another 2 GiB before trying again.";
      return;
    }
    uploadStatus.textContent="File size: "+formatBytes(file.size)+". Storage required: "+formatBytes(file.size)+". Available before upload: "+formatBytes(available)+". You have enough space to start.";
    uploadButton.disabled=false;
  }catch(error){
    if(generation!==quotaCheckGeneration)return;
    latestAvailableBytes=null;
    uploadStatus.textContent="Could not verify unfinished uploads and available storage. No upload has started. Please try selecting the file again.";
  }
}
mediaFileInput?.addEventListener("change",()=>checkSelectedFile(mediaFileInput.files[0]));
function mediaElement(item){
  const card=document.createElement("article");
  card.className="record-result";
  const heading=document.createElement("h4");heading.textContent=item.display_name;card.append(heading);
  const meta=document.createElement("p");meta.textContent=(item.visibility==="public"?"Public":"Private")+" · "+formatBytes(item.size_bytes)+" · "+item.content_type+" · "+new Date(item.created_at).toLocaleString();card.append(meta);
  const privateSource="/api/media/items/"+encodeURIComponent(item.id)+"/content";
  const publicSource="/api/media/public/"+encodeURIComponent(item.id)+"/content";
  const source=item.visibility==="public"?publicSource:privateSource;
  if(item.content_type.startsWith("audio/")){
    const player=document.createElement("audio");player.controls=true;player.preload="none";player.src=source;player.style.width="100%";card.append(player);
  }else if(item.content_type.startsWith("video/")){
    const player=document.createElement("video");player.controls=true;player.preload="none";player.src=source;player.style.width="100%";player.style.maxHeight="360px";card.append(player);
  }
  if(item.visibility==="public"){
    const publicLink=document.createElement("a");publicLink.href=publicSource;publicLink.textContent="Public link";publicLink.target="_blank";publicLink.rel="noopener noreferrer";card.append(publicLink);
  }
  const link=document.createElement("a");link.href=source+"?download=1";link.textContent="Download";link.setAttribute("download",item.display_name);card.append(link);
  if(item.visibility==="public"&&item.content_type.startsWith("video/")){
    const youtubeArea=document.createElement("div");youtubeArea.className="youtube-publication-status";card.append(youtubeArea);
    mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/youtube-publication",{method:"GET",headers:{}}).then(result=>{
      const publication=result.publication;
      if(publication){
        const status=document.createElement("p");
        const labels={pending_review:"YouTube request awaiting admin review",approved:"YouTube upload queued",uploading:"Uploading to YouTube",adding_to_playlist:"Adding to your YouTube playlist",published:"Published on YouTube",rejected:"YouTube request was not approved",failed:"YouTube upload needs administrator attention",cancelled:"YouTube upload stopped because the source recording is no longer public"};
        status.textContent=labels[publication.status]||"YouTube status: "+publication.status;youtubeArea.append(status);
        if(publication.videoUrl){const videoLink=document.createElement("a");videoLink.href=publication.videoUrl;videoLink.textContent="Watch on YouTube";videoLink.target="_blank";videoLink.rel="noopener noreferrer";youtubeArea.append(videoLink)}
        if(publication.lastErrorCode){const error=document.createElement("small");error.textContent="Last issue: "+publication.lastErrorCode;youtubeArea.append(error)}
        return;
      }
      if(!youtubePublishingEnabled)return;
      const publish=document.createElement("button");publish.type="button";publish.className="btn";publish.textContent="Request YouTube publication";
      publish.addEventListener("click",async()=>{
        if(!confirm("This sends a separate public copy of this video to the official Weekday Farbrengen YouTube channel. Confirm that you have the rights or permission to publish it publicly. The YouTube copy remains separate and may stay public even if you later make this hosted recording private or delete it. Continue?"))return;
        const playlistTitle=result.playlistTitle||prompt("Name your personal playlist (3–100 characters). Your existing playlist will be reused for future recordings:","Weekday Farbrengen recordings");
        if(playlistTitle===null)return;
        const title=prompt("YouTube video title (up to 100 characters):",item.display_name);
        if(title===null)return;
        const description=prompt("Optional YouTube description (up to 5,000 characters):","")||"";
        publish.disabled=true;
        try{
          await mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/youtube-publication",{method:"POST",body:JSON.stringify({title,description,playlistTitle,confirmPublicCopy:true,confirmRights:true})});
          publish.textContent="YouTube publication submitted for admin review";
        }catch(error){publish.disabled=false;showStatus(error.message,true)}
      });
      youtubeArea.append(publish);
    }).catch(()=>{});
  }
  return card;
}
async function loadLibrary(){
  try{
    try{const yt=await mediaApi("/api/media/youtube/status",{method:"GET",headers:{}});youtubePublishingEnabled=yt.enabled===true}catch{youtubePublishingEnabled=false}
    const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
    libraryPanel.hidden=false;
    const used=result.quota.usedBytes||0,total=result.quota.totalBytes||2147483648;
    const reserved=result.quota.reservedBytes||0,available=result.quota.availableBytes??Math.max(0,total-used-reserved);
    latestAvailableBytes=available;
    quotaLabel.textContent=formatBytes(used)+" used of "+formatBytes(total)+". "+formatBytes(reserved)+" reserved for uploads/livestreams; "+formatBytes(available)+" available.";
    await loadStorageRequest();
    libraryList.replaceChildren();
    if(!result.items.length){const empty=document.createElement("p");empty.textContent="Your library is empty. Upload a recording to get started.";libraryList.append(empty)}
    for(const item of result.items)libraryList.append(mediaElement(item));
  }catch(error){
    if(error.message.includes("not enabled")){libraryPanel.hidden=true;document.getElementById("media-account-intro").textContent="Your account is ready. Hosted uploads and the media library are not enabled on this environment yet."}
    else{uploadStatus.textContent=error.message}
  }
}
async function loadStorageRequest(){if(!storageRequestStatus)return;try{const r=await mediaApi("/api/media/storage-requests",{method:"GET",headers:{}});const q=r.request;if(q?.status==="pending"){storageRequestStatus.textContent="Your request for an additional 2 GiB is awaiting administrator review.";storageRequestButton.disabled=true}else if(q?.status==="approved"){storageRequestStatus.textContent="Your most recent 2 GiB storage request was approved.";storageRequestButton.disabled=false}else if(q?.status==="rejected"){storageRequestStatus.textContent="Your most recent storage request was not approved. You may submit a new request if your needs change.";storageRequestButton.disabled=false}else{storageRequestStatus.textContent="";storageRequestButton.disabled=false}}catch(e){storageRequestStatus.textContent=e.message}}storageRequestForm?.addEventListener("submit",async e=>{e.preventDefault();if(!storageRequestForm.reportValidity())return;storageRequestButton.disabled=true;storageRequestStatus.textContent="Sending your request...";try{const reason=document.getElementById("media-storage-reason").value;await mediaApi("/api/media/storage-requests",{method:"POST",body:JSON.stringify({reason})});storageRequestForm.reset();storageRequestStatus.textContent="Your request for an additional 2 GiB was sent for administrator review."}catch(e){storageRequestStatus.textContent=e.message||"Could not submit your request.";storageRequestButton.disabled=false}});
uploadCancelButton?.addEventListener("click",async()=>{
  if(!selectedResumeUpload?.mediaItemId)return;
  uploadCancelButton.disabled=true;
  uploadButton.disabled=true;
  uploadStatus.textContent="Canceling the unfinished upload and safely releasing its reserved storage…";
  try{
    const result=await mediaApi("/api/media/uploads/"+encodeURIComponent(selectedResumeUpload.mediaItemId)+"/cancel",{method:"POST",body:JSON.stringify({})});
    if(result.status==="canceling"){
      selectedResumeUpload.status="canceling";
      uploadStatus.textContent=result.error||"Cancellation is still being completed. Your reserved space remains protected; retry cancellation later.";
      return;
    }
    selectedResumeUpload=null;
    if(uploadCancelButton)uploadCancelButton.hidden=true;
    uploadForm.reset();
    uploadStatus.textContent="Upload canceled. Its unfinished recording was removed and its reserved storage was released.";
    await loadLibrary();
  }catch(error){
    uploadStatus.textContent=error.message||"Could not cancel the upload. Please retry.";
  }finally{
    uploadCancelButton.disabled=false;
    const selected=mediaFileInput?.files?.[0];
    uploadButton.disabled=!!selected&&(!selectedResumeUpload||selectedResumeUpload.status==="canceling");
  }
});
uploadForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=document.getElementById("media-file").files[0];
  if(!file)return;
  if(file.size<1||file.size>MAX_UPLOAD_BYTES){uploadStatus.textContent="Choose a file no larger than 10 GB.";return}
  const type=file.type.toLowerCase();
  if(!["audio/mpeg","audio/mp4","audio/webm","audio/wav","audio/x-wav","video/mp4","video/webm","video/quicktime"].includes(type)){uploadStatus.textContent="This audio or video format is not supported.";return}
  uploadButton.disabled=true;
  if(uploadCancelButton)uploadCancelButton.disabled=true;
  try{
    uploadStatus.textContent="Checking for a previous upload before starting…";
    const active=await mediaApi("/api/media/uploads/active",{method:"GET",headers:{}});
    const matchingUploads=(active.uploads||[]).filter(item=>item.fileName===file.name&&item.contentType===type&&item.sizeBytes===file.size&&Date.parse(item.reservationExpiresAt)>Date.now());
    let intent;
    const matchingUpload=matchingUploads.find(item=>item.mediaItemId===selectedResumeUpload?.mediaItemId)||matchingUploads[0];
    if(matchingUpload?.status==="canceling")throw new Error("This upload is still being canceled. Retry cancellation before starting another upload.");
    if(selectedResumeUpload&&selectedResumeUpload.fileName===file.name&&selectedResumeUpload.contentType===type&&selectedResumeUpload.sizeBytes===file.size){
      intent=matchingUploads.find(item=>item.mediaItemId===selectedResumeUpload.mediaItemId);
      if(!intent)throw new Error("That unfinished upload has expired or is no longer available. Select the file again to start a new upload.");
    }else if(matchingUpload){
      intent=matchingUpload;
    }else{
      uploadStatus.textContent="Rechecking storage for the full "+formatBytes(file.size)+" file…";
      const available=await refreshUploadQuota();
      if(file.size>available){
        uploadStatus.textContent="This file needs "+formatBytes(file.size)+", but only "+formatBytes(available)+" is available. No upload has started. Free storage or request another 2 GiB before trying again.";
        return;
      }
      uploadStatus.textContent="Reserving "+formatBytes(file.size)+" before any file data is uploaded…";
      intent=await mediaApi("/api/media/uploads/intents",{method:"POST",body:JSON.stringify({fileName:file.name,contentType:type,sizeBytes:file.size,idempotencyKey:crypto.randomUUID().replace(/-/g,"_")})});
    }
    selectedResumeUpload={...intent,fileName:file.name,contentType:type,sizeBytes:file.size};
    const completedParts=new Map((intent.completedParts||[]).map(part=>[part.partNumber,part]));
    for(let partNumber=1;partNumber<=intent.partCount;partNumber++){
      const start=(partNumber-1)*intent.partSizeBytes,end=Math.min(file.size,start+intent.partSizeBytes),chunk=file.slice(start,end);
      const savedPart=completedParts.get(partNumber);
      if(savedPart){
        uploadStatus.textContent="Verifying saved part "+partNumber+" of "+intent.partCount+" against the selected file…";
        const localDigest=digestHex(await crypto.subtle.digest("SHA-256",await chunk.arrayBuffer()));
        if(localDigest===savedPart.sha256){
          uploadStatus.textContent="Resuming upload… "+Math.round((end/file.size)*100)+"% ("+partNumber+" of "+intent.partCount+" parts verified)";
          continue;
        }
      }
      let response=null,lastError=null;
      for(let attempt=0;attempt<3;attempt++){
        try{
          uploadStatus.textContent="Uploading recording… "+Math.round((start/file.size)*100)+"% ("+partNumber+" of "+intent.partCount+" parts)";
          response=await fetch("/api/media/uploads/"+encodeURIComponent(intent.mediaItemId)+"/parts/"+partNumber,{method:"PUT",headers:{"Content-Type":"application/octet-stream"},body:chunk});
          if(response.ok)break;
          const body=await response.json().catch(()=>({}));
          lastError=new Error(body.error||"Upload part failed ("+response.status+").");
          if(response.status<500&&response.status!==429)break;
        }catch(error){lastError=error}
        if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)));
      }
      if(!response?.ok)throw lastError||new Error("Upload part failed. Please try again.");
      await response.json();
    }
    uploadStatus.textContent="Verifying and assembling your recording…";
    await mediaApi("/api/media/uploads/complete",{method:"POST",body:JSON.stringify({mediaItemId:intent.mediaItemId})});
    selectedResumeUpload=null;
    if(uploadCancelButton)uploadCancelButton.hidden=true;
    uploadForm.reset();
    uploadStatus.textContent="Upload complete. Your recording is now in your private library.";
    await loadLibrary();
  }catch(error){uploadStatus.textContent=error.message||"Upload failed. Please try again."}
  finally{if(uploadCancelButton)uploadCancelButton.disabled=false;const selected=mediaFileInput?.files?.[0];uploadButton.disabled=!!selected&&(selected.size<1||selected.size>MAX_UPLOAD_BYTES||selectedResumeUpload?.status==="canceling"||(!selectedResumeUpload&&(latestAvailableBytes===null||selected.size>latestAvailableBytes)))}
});