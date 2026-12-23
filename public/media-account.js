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
const uploadStatus=document.getElementById("media-upload-status");
const libraryList=document.getElementById("media-library-list");
const quotaLabel=document.getElementById("media-quota");
const storageRequestForm=document.getElementById("media-storage-request-form");
const storageRequestButton=document.getElementById("media-storage-request-button");
const storageRequestStatus=document.getElementById("media-storage-request-status");
const MAX_UPLOAD_BYTES=10*1000**3;
const MULTIPART_PART_BYTES=32*1024*1024;
const formatBytes=value=>{if(value<1024*1024)return (value/1024).toFixed(0)+" KB";if(value<1024**3)return (value/(1024*1024)).toFixed(1)+" MB";return (value/(1000**3)).toFixed(2)+" GB"};
function mediaApi(path,options={}){return api(path,options)}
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
  return card;
}
async function loadLibrary(){
  try{
    const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
    libraryPanel.hidden=false;
    const used=result.quota.usedBytes||0,total=result.quota.totalBytes||2147483648;
    const reserved=result.quota.reservedBytes||0,available=result.quota.availableBytes??Math.max(0,total-used-reserved);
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
uploadForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=document.getElementById("media-file").files[0];
  if(!file)return;
  if(file.size<1||file.size>MAX_UPLOAD_BYTES){uploadStatus.textContent="Choose uploadForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=document.getElementById("media-file").files[0];
  if(!file)return;
  if(file.size<1||file.size>MAX_UPLOAD_BYTES){uploadStatus.textContent="Choose a file no larger than 10 GB.";return}
  const type=file.type.toLowerCase();
  if(!["audio/mpeg","audio/mp4","audio/webm","audio/wav","audio/x-wav","video/mp4","video/webm","video/quicktime"].includes(type)){uploadStatus.textContent="This audio or video format is not supported.";return}
  uploadButton.disabled=true;
  try{
    uploadStatus.textContent="Preparing secure upload…";
    const intent=await mediaApi("/api/media/uploads/intents",{method:"POST",body:JSON.stringify({fileName:file.name,contentType:type,sizeBytes:file.size,idempotencyKey:crypto.randomUUID().replace(/-/g,"_")})});
    const parts=[];
    for(let partNumber=1;partNumber<=intent.partCount;partNumber++){
      const start=(partNumber-1)*intent.partSizeBytes,end=Math.min(file.size,start+intent.partSizeBytes),chunk=file.slice(start,end);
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
      parts.push((await response.json()).part);
    }
    uploadStatus.textContent="Verifying and assembling your recording…";
    await mediaApi("/api/media/uploads/complete",{method:"POST",body:JSON.stringify({mediaItemId:intent.mediaItemId,parts})});
    uploadForm.reset();
    uploadStatus.textContent="Upload complete. Your recording is now in your private library.";
    await loadLibrary();
  }catch(error){uploadStatus.textContent=error.message||"Upload failed. Please try again."}
  finally{uploadButton.disabled=false}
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
const uploadStatus=document.getElementById("media-upload-status");
const libraryList=document.getElementById("media-library-list");
const quotaLabel=document.getElementById("media-quota");
const storageRequestForm=document.getElementById("media-storage-request-form");
const storageRequestButton=document.getElementById("media-storage-request-button");
const storageRequestStatus=document.getElementById("media-storage-request-status");
const MAX_UPLOAD_BYTES=10*1000**3;
const MULTIPART_PART_BYTES=32*1024*1024;
const formatBytes=value=>{if(value<1024*1024)return (value/1024).toFixed(0)+" KB";if(value<1024**3)return (value/(1024*1024)).toFixed(1)+" MB";return (value/(1000**3)).toFixed(2)+" GB"};
function mediaApi(path,options={}){return api(path,options)}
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
  return card;
}
async function loadLibrary(){
  try{
    const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
    libraryPanel.hidden=false;
    const used=result.quota.usedBytes||0,total=result.quota.totalBytes||2147483648;
    const reserved=result.quota.reservedBytes||0,available=result.quota.availableBytes??Math.max(0,total-used-reserved);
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
uploadForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=document.getElementById("media-file").files[0];
  if(!file)return;
  if(file.size<1||file.size>MAX_UPLOAD_BYTES){uploadStatus.textContent="Choose a file no larger than 100 MB.";return}
  const type=file.type.toLowerCase();
  if(!["audio/mpeg","audio/mp4","audio/webm","audio/wav","audio/x-wav","video/mp4","video/webm","video/quicktime"].includes(type)){uploadStatus.textContent="This audio or video format is not supported.";return}
  uploadButton.disabled=true;
  try{
    uploadStatus.textContent="Preparing secure upload…";
    const {bytes,sha256}=await digestFile(file);
    const intent=await mediaApi("/api/media/uploads/intents",{method:"POST",body:JSON.stringify({fileName:file.name,contentType:type,sizeBytes:file.size,sha256,idempotencyKey:crypto.randomUUID().replace(/-/g,"_")})});
    uploadStatus.textContent="Uploading recording…";
    const put=await fetch(intent.uploadUrl,{method:"PUT",headers:intent.requiredHeaders,body:bytes});
    if(!put.ok)throw new Error("The storage upload failed ("+put.status+"). Please try again.");
    uploadStatus.textContent="Verifying uploaded file…";
    await mediaApi("/api/media/uploads/complete",{method:"POST",body:JSON.stringify({mediaItemId:intent.mediaItemId})});
    uploadForm.reset();
    uploadStatus.textContent="Upload complete. Your recording is now in your private library.";
    await loadLibrary();
  }catch(error){uploadStatus.textContent=error.message||"Upload failed. Please try again."}
  finally{uploadButton.disabled=false}
});
