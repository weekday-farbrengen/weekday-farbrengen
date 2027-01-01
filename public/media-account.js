const requestedMediaPage=new URLSearchParams(location.search).get("section")||"recordings";
document.body.dataset.mediaPage=["recordings","billing","issues"].includes(requestedMediaPage)?requestedMediaPage:"recordings";
const sessionPanel=document.getElementById("media-session-panel");
const emailLabel=document.getElementById("media-session-email");
const logoutButton=document.getElementById("media-logout");
const pageStatus=document.getElementById("media-page-status");
async function api(path,options={}){const response=await fetch(path,{...options,credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json",...(options.headers||{})}});let data={};try{data=await response.json()}catch{}if(!response.ok)throw new Error(data.error||"Something went wrong. Please try again.");return data}
function showSignedIn(email){if(sessionPanel)sessionPanel.hidden=false;if(emailLabel)emailLabel.textContent="Signed in as "+email+".";const page=document.body.dataset.mediaPage||"recordings";if(page==="recordings")loadLibrary();if(page==="billing")loadBilling();if(page==="issues")loadAccountIssues()}
async function checkSession(){try{const result=await api("/api/media/session",{method:"GET",headers:{}});if(result.authenticated)showSignedIn(result.account.email);else location.replace("/account.html?section=credentials&return=media")}catch{location.replace("/account.html?section=credentials&return=media")}}
async function completeSignIn(){const params=new URLSearchParams(location.hash.slice(1));const token=params.get("token");if(!token)return;history.replaceState(null,"",location.pathname+location.search);if(pageStatus)pageStatus.textContent="Verifying your one-time hosted-media sign-in link…";try{const result=await api("/api/media/auth/complete",{method:"POST",body:JSON.stringify({token})});showSignedIn(result.account.email);if(pageStatus)pageStatus.textContent="Hosted media is connected. Your requested page is ready."}catch(error){if(pageStatus)pageStatus.textContent=error.message;location.replace("/account.html?section=credentials&return=media")}}
logoutButton?.addEventListener("click",async()=>{logoutButton.disabled=true;try{await api("/api/media/auth/logout",{method:"POST",body:"{}"});await api("/api/account/auth/logout",{method:"POST",body:"{}"});location.replace("/login.html")}catch(error){if(pageStatus)pageStatus.textContent=error.message}finally{logoutButton.disabled=false}});
completeSignIn().then(checkSession);

const libraryPanel=document.getElementById("media-library-panel");
const uploadForm=document.getElementById("media-upload-form");
const uploadButton=document.getElementById("media-upload-button");
const uploadCancelButton=document.getElementById("media-upload-cancel");
const uploadStatus=document.getElementById("media-upload-status");
const libraryList=document.getElementById("media-library-list");
let libraryNextCursor=null;
const quotaLabel=document.getElementById("media-quota");
const storageRequestForm=document.getElementById("media-storage-request-form");
const storageRequestButton=document.getElementById("media-storage-request-button");
const storageRequestStatus=document.getElementById("media-storage-request-status");
const MAX_UPLOAD_BYTES=10*1000**3;
let youtubePublishingEnabled=false;
const formatBytes=value=>{if(value<1000*1000)return (value/1000).toFixed(0)+" KB";if(value<1000**3)return (value/(1000*1000)).toFixed(1)+" MB";return (value/(1000**3)).toFixed(2)+" GB"};
const mediaFileInput=document.getElementById("media-file");
let latestAvailableBytes=null;
let quotaCheckGeneration=0;
let selectedResumeUpload=null;
let uploadAbortController=null;
let uploadCancelPending=false;
const digestHex=buffer=>Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,"0")).join("");
const uploadProgress=document.getElementById("media-upload-progress");
function setUploadProgress(bytes,total,partNumber,partCount){
  const safeTotal=Math.max(1,total||1),sent=Math.min(safeTotal,Math.max(0,bytes||0));
  const percent=Math.min(100,Math.floor(sent/safeTotal*100));
  if(uploadProgress){uploadProgress.hidden=false;uploadProgress.max=safeTotal;uploadProgress.value=sent;uploadProgress.setAttribute("aria-valuetext",percent+"% uploaded");}
  uploadStatus.textContent="Uploading recording… "+percent+"% ("+formatBytes(sent)+" of "+formatBytes(safeTotal)+" · part "+partNumber+" of "+partCount+")";
}
function uploadPartWithProgress(url,chunk,signal,onProgress){
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    let settled=false;
    const cleanup=()=>signal?.removeEventListener("abort",abort);
    const finish=(callback,value)=>{if(settled)return;settled=true;cleanup();callback(value)};
    const abort=()=>request.abort();
    request.open("PUT",url,true);
    request.setRequestHeader("Content-Type","application/octet-stream");
    request.upload.addEventListener("progress",event=>{if(event.lengthComputable)onProgress(event.loaded,event.total)});
    request.addEventListener("load",()=>{
      let body={};try{body=JSON.parse(request.responseText||"{}")}catch{}
      if(request.status>=200&&request.status<300)finish(resolve,body);
      else finish(reject,new Error(body.error||"Upload part failed ("+request.status+")."));
    });
    request.addEventListener("error",()=>finish(reject,new Error("Network error while uploading this part. Check your connection and retry.")));
    request.addEventListener("timeout",()=>finish(reject,new Error("The upload request timed out. Check your connection and retry.")));
    request.addEventListener("abort",()=>finish(reject,new DOMException("Upload request was aborted.","AbortError")));
    if(signal?.aborted){abort();return}
    signal?.addEventListener("abort",abort,{once:true});
    request.send(chunk);
  });
}
function mediaApi(path,options={}){return api(path,options)}
async function refreshUploadQuota(){
  const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
  const q=result.quota;
  const used=q.usedBytes||0,total=q.totalBytes||2000000000,reserved=q.reservedBytes||0;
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
      uploadStatus.textContent="This file needs "+formatBytes(file.size)+", but only "+formatBytes(available)+" is available. No upload has started. Free storage or request another 2 GB before trying again.";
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
  if(item.content_type.startsWith("video/")){
    const youtubeArea=document.createElement("div");youtubeArea.className="youtube-publication-status";card.append(youtubeArea);
    mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/youtube-publication",{method:"GET",headers:{}}).then(result=>{
      const publication=result.publication;
      if(publication){
        const status=document.createElement("p");
        const labels={pending_review:"YouTube request awaiting admin review",approved:"YouTube upload queued",uploading:"Uploading to YouTube",adding_to_playlist:"Adding to your YouTube playlist",published:"Published on YouTube",rejected:"YouTube request was not approved",failed:"YouTube upload needs administrator attention",cancelled:publication.lastErrorCode==="owner_deleted_on_youtube"?"YouTube copy removed after owner confirmation":"YouTube upload stopped because the source recording is no longer public"};
        status.textContent=labels[publication.status]||"YouTube status: "+publication.status;youtubeArea.append(status);
        if(publication.videoUrl){const videoLink=document.createElement("a");videoLink.href=publication.videoUrl;videoLink.textContent="Watch on YouTube";videoLink.target="_blank";videoLink.rel="noopener noreferrer";youtubeArea.append(videoLink)}
        if(publication.status==="published"&&publication.videoUrl){
          const removeYouTube=document.createElement("button");removeYouTube.type="button";removeYouTube.className="btn outline";removeYouTube.textContent="Remove YouTube copy";
          removeYouTube.addEventListener("click",async()=>{
            const warning="This permanently deletes the separate video from the official Weekday Farbrengen YouTube channel. This cannot be undone. The hosted recording will not be deleted. YouTube video: "+publication.videoUrl+"\n\nContinue only if you, the account owner, explicitly want this YouTube video deleted.";
            if(!confirm(warning))return;
            const typed=prompt('To verify your request, type DELETE. No request will be sent unless you type it exactly.');
            if(typed!=="DELETE")return;
            removeYouTube.disabled=true;removeYouTube.textContent="Requesting YouTube deletion…";
            try{
              const result=await mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/youtube-publication/remove",{method:"POST",body:JSON.stringify({confirmDelete:true,videoId:publication.videoUrl.split("v=")[1]})});
              showStatus(result.message||"YouTube deletion request accepted.");
              await loadLibrary();
            }catch(error){removeYouTube.disabled=false;removeYouTube.textContent="Retry YouTube removal";showStatus(error.message,true)}
          });
          youtubeArea.append(removeYouTube);
        }
        if(publication.lastErrorCode&&publication.lastErrorCode!=="owner_deleted_on_youtube"){const error=document.createElement("small");error.textContent="Last issue: "+publication.lastErrorCode;youtubeArea.append(error)}
        return;
      }
      if(item.visibility!=="public"||!youtubePublishingEnabled)return;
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
  const actions=document.createElement("div");
  actions.className="record-actions";
  const rename=document.createElement("button");
  rename.type="button";rename.className="btn outline";rename.textContent="Rename";
  rename.addEventListener("click",async()=>{
    const displayName=prompt("Recording name:",item.display_name);
    if(displayName===null||!displayName.trim())return;
    rename.disabled=true;
    try{
      await mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/name",{method:"POST",body:JSON.stringify({displayName})});
      await loadLibrary();
    }catch(error){showStatus(error.message,true)}
    finally{rename.disabled=false}
  });
  const visibility=document.createElement("button");
  visibility.type="button";visibility.className="btn outline";
  visibility.textContent=item.visibility==="public"?"Make private":"Make public";
  visibility.addEventListener("click",async()=>{
    const next=item.visibility==="public"?"private":"public";
    const warning=next==="public"
      ?"Anyone with the public link will be able to view this recording. Make it public?"
      :"Make this hosted recording private and revoke its public link? A YouTube copy already published or already uploading may remain separate and may need to be removed in YouTube Studio.";
    if(!confirm(warning))return;
    visibility.disabled=true;
    try{
      await mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/visibility",{method:"POST",body:JSON.stringify({visibility:next})});
      await loadLibrary();
    }catch(error){showStatus(error.message,true)}
    finally{visibility.disabled=false}
  });
  const remove=document.createElement("button");
  remove.type="button";remove.className="btn outline";remove.textContent="Delete recording";
  remove.addEventListener("click",async()=>{
    if(!confirm("Permanently delete this hosted recording and free its storage? Any copy already published to YouTube remains separate and may stay public."))return;
    remove.disabled=true;
    try{
      const result=await mediaApi("/api/media/items/"+encodeURIComponent(item.id)+"/delete",{method:"POST",body:JSON.stringify({confirm:true})});
      showStatus(result.message||"Deletion requested.");
      await loadLibrary();
    }catch(error){showStatus(error.message,true);remove.disabled=false}
  });
  actions.append(rename,visibility,remove);
  card.append(actions);
  return card;
}
async function loadLibrary({append=false}={}){
  try{
    try{const yt=await mediaApi("/api/media/youtube/status",{method:"GET",headers:{}});youtubePublishingEnabled=yt.enabled===true}catch{youtubePublishingEnabled=false}
    const cursor=append?libraryNextCursor:null;
    if(append&&!cursor)return;
    const result=await mediaApi("/api/media/items"+(cursor?"?cursor="+encodeURIComponent(cursor):""),{method:"GET",headers:{}});
    const used=result.quota.usedBytes||0,total=result.quota.totalBytes||2000000000;
    const reserved=result.quota.reservedBytes||0,available=result.quota.availableBytes??Math.max(0,total-used-reserved);
    latestAvailableBytes=available;
    quotaLabel.textContent=formatBytes(used)+" used of "+formatBytes(total)+". "+formatBytes(reserved)+" reserved for uploads/livestreams; "+formatBytes(available)+" available.";
    await loadStorageRequest();
    if(!append)libraryList.replaceChildren();
    const existingMore=libraryList.querySelector("[data-load-more]");
    if(existingMore)existingMore.remove();
    if(!append&&!result.items.length){const empty=document.createElement("p");empty.textContent="Your library is empty. Upload a recording to get started.";libraryList.append(empty)}
    for(const item of result.items)libraryList.append(mediaElement(item));
    libraryNextCursor=result.nextCursor||null;
    if(libraryNextCursor){
      const more=document.createElement("button");more.type="button";more.className="btn outline";more.dataset.loadMore="true";more.textContent="Load more recordings";
      more.addEventListener("click",async()=>{
        more.disabled=true;more.textContent="Loading…";
        await loadLibrary({append:true});
        if(more.isConnected){more.disabled=false;more.textContent="Retry loading recordings"}
      });
      libraryList.append(more);
    }
  }catch(error){
    if(error.message.includes("not enabled")){libraryPanel.hidden=true;document.getElementById("media-account-intro").textContent="Your account is ready. Hosted uploads and the media library are not enabled on this environment yet."}
    else{uploadStatus.textContent=error.message}
  }
}
async function loadStorageRequest(){if(!storageRequestStatus)return;try{const r=await mediaApi("/api/media/storage-requests",{method:"GET",headers:{}});const q=r.request;if(q?.status==="pending"){storageRequestStatus.textContent="Your request for an additional 2 GB is awaiting administrator review.";storageRequestButton.disabled=true}else if(q?.status==="approved"){storageRequestStatus.textContent="Your most recent 2 GB storage request was approved.";storageRequestButton.disabled=false}else if(q?.status==="rejected"){storageRequestStatus.textContent="Your most recent storage request was not approved. You may submit a new request if your needs change.";storageRequestButton.disabled=false}else{storageRequestStatus.textContent="";storageRequestButton.disabled=false}}catch(e){storageRequestStatus.textContent=e.message}}storageRequestForm?.addEventListener("submit",async e=>{e.preventDefault();if(!storageRequestForm.reportValidity())return;storageRequestButton.disabled=true;storageRequestStatus.textContent="Sending your request...";try{const reason=document.getElementById("media-storage-reason").value;await mediaApi("/api/media/storage-requests",{method:"POST",body:JSON.stringify({reason})});storageRequestForm.reset();storageRequestStatus.textContent="Your request for an additional 2 GB was sent for administrator review."}catch(e){storageRequestStatus.textContent=e.message||"Could not submit your request.";storageRequestButton.disabled=false}});
uploadCancelButton?.addEventListener("click",async()=>{
  if(!selectedResumeUpload?.mediaItemId||uploadCancelPending)return;
  const upload=selectedResumeUpload;
  uploadCancelPending=true;
  uploadCancelButton.disabled=true;
  uploadButton.disabled=true;
  if(uploadAbortController)uploadAbortController.abort();
  uploadStatus.textContent="Stopping the current upload part and asking storage to cancel safely…";
  try{
    const result=await mediaApi("/api/media/uploads/"+encodeURIComponent(upload.mediaItemId)+"/cancel",{method:"POST",body:JSON.stringify({})});
    if(result.status==="canceling"){
      upload.status="canceling";
      uploadStatus.textContent=result.error||"Cancellation is still being completed. Your reserved space remains protected; retry cancellation later.";
    }else{
      if(selectedResumeUpload?.mediaItemId===upload.mediaItemId)selectedResumeUpload=null;
      if(uploadCancelButton)uploadCancelButton.hidden=true;
      uploadForm.reset();
      uploadStatus.textContent="Upload canceled. Storage confirmed cleanup and released the reserved space.";
      await loadLibrary();
    }
  }catch(error){
    uploadStatus.textContent=error.message||"Could not cancel the upload. Please retry.";
  }finally{
    uploadCancelPending=false;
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
  mediaFileInput.disabled=true;
  if(uploadCancelButton)uploadCancelButton.disabled=true;
  try{
    if(uploadProgress){uploadProgress.hidden=false;uploadProgress.max=Math.max(1,file.size);uploadProgress.value=0;uploadProgress.setAttribute("aria-valuetext","0% uploaded");}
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
        uploadStatus.textContent="This file needs "+formatBytes(file.size)+", but only "+formatBytes(available)+" is available. No upload has started. Free storage or request another 2 GB before trying again.";
        return;
      }
      uploadStatus.textContent="Reserving "+formatBytes(file.size)+" before any file data is uploaded…";
      intent=await mediaApi("/api/media/uploads/intents",{method:"POST",body:JSON.stringify({fileName:file.name,contentType:type,sizeBytes:file.size,idempotencyKey:crypto.randomUUID().replace(/-/g,"_")})});
    }
    selectedResumeUpload={...intent,fileName:file.name,contentType:type,sizeBytes:file.size};
    if(uploadCancelButton){uploadCancelButton.hidden=false;uploadCancelButton.disabled=false}
    const completedParts=new Map((intent.completedParts||[]).map(part=>[part.partNumber,part]));
    for(let partNumber=1;partNumber<=intent.partCount;partNumber++){
      const start=(partNumber-1)*intent.partSizeBytes,end=Math.min(file.size,start+intent.partSizeBytes),chunk=file.slice(start,end);
      const savedPart=completedParts.get(partNumber);
      if(savedPart){
        uploadStatus.textContent="Verifying saved part "+partNumber+" of "+intent.partCount+" against the selected file…";
        const localDigest=digestHex(await crypto.subtle.digest("SHA-256",await chunk.arrayBuffer()));
        if(localDigest===savedPart.sha256){
          setUploadProgress(end,file.size,partNumber,intent.partCount);
          uploadStatus.textContent="Resuming upload… "+Math.floor((end/file.size)*100)+"% ("+partNumber+" of "+intent.partCount+" parts verified)";
          continue;
        }
      }
      let partUploaded=false,lastError=null;
      for(let attempt=0;attempt<3;attempt++){
        try{
          if(uploadCancelPending)throw new Error("Upload cancellation was requested.");
          const controller=new AbortController();
          uploadAbortController=controller;
          setUploadProgress(start,file.size,partNumber,intent.partCount);
          await uploadPartWithProgress("/api/media/uploads/"+encodeURIComponent(intent.mediaItemId)+"/parts/"+partNumber,chunk,controller.signal,(loaded)=>setUploadProgress(start+loaded,file.size,partNumber,intent.partCount));
          if(uploadAbortController===controller)uploadAbortController=null;
          setUploadProgress(end,file.size,partNumber,intent.partCount);
          partUploaded=true;
          break;
        }catch(error){
          if(uploadAbortController?.signal.aborted)uploadAbortController=null;
          if(uploadCancelPending)throw new Error("Upload cancellation was requested.");
          lastError=error;
          if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)));
        }
      }
      if(!partUploaded)throw lastError||new Error("Upload part failed. Please try again.");
    }
    uploadStatus.textContent="Verifying and assembling your recording…";
    await mediaApi("/api/media/uploads/complete",{method:"POST",body:JSON.stringify({mediaItemId:intent.mediaItemId})});
    selectedResumeUpload=null;
    if(uploadCancelButton)uploadCancelButton.hidden=true;
    uploadForm.reset();
    uploadStatus.textContent="Upload complete. Your recording is now in your private library.";
    await loadLibrary();
  }catch(error){if(!uploadCancelPending)uploadStatus.textContent=error.message||"Upload failed. Please try again."}
  finally{
    uploadAbortController=null;
    mediaFileInput.disabled=false;
    if(uploadCancelButton)uploadCancelButton.disabled=uploadCancelPending;
    const selected=mediaFileInput?.files?.[0];
    uploadButton.disabled=!!selected&&(selected.size<1||selected.size>MAX_UPLOAD_BYTES||selectedResumeUpload?.status==="canceling"||(!selectedResumeUpload&&(latestAvailableBytes===null||selected.size>latestAvailableBytes)));
  }
});
const billingCurrent=document.getElementById("media-billing-current");
const billingQuote=document.getElementById("media-billing-quote");
const billingConsentRow=document.getElementById("media-billing-consent-row");
const billingConsent=document.getElementById("media-billing-consent");
const billingConsentText=document.getElementById("media-billing-consent-text");
const billingRefresh=document.getElementById("media-billing-refresh");
const billingCheckout=document.getElementById("media-billing-checkout");
const billingUpgrade=document.getElementById("media-billing-upgrade");
const billingCancel=document.getElementById("media-billing-cancel");
const billingPortal=document.getElementById("media-billing-portal");
const billingMessage=document.getElementById("media-billing-message");
let latestBillingQuote=null;
let latestBillingSubscription=null;
let hostedStorageBillingEnabled=false;
const money=cents=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(cents||0)/100);
function updateBillingButtons(){
  const accepted=!!billingConsent?.checked;
  if(billingCheckout)billingCheckout.disabled=!hostedStorageBillingEnabled||!accepted||!latestBillingQuote;
  if(billingUpgrade)billingUpgrade.disabled=!hostedStorageBillingEnabled||!accepted||!latestBillingQuote;
}
const storageUsageStatus=document.getElementById("media-storage-usage-status");
const storageUsageRefresh=document.getElementById("media-storage-usage-refresh");
async function loadStorageUsage(){
  if(!storageUsageStatus)return;
  storageUsageStatus.textContent="Loading your storage usage…";
  if(storageUsageRefresh)storageUsageRefresh.disabled=true;
  try{
    const result=await mediaApi("/api/media/items",{method:"GET",headers:{}});
    const q=result.quota||{};
    const used=Number(q.usedBytes??0),total=Number(q.totalBytes??2000000000);
    const reserved=Number(q.reservedBytes??0);
    const available=Number(q.availableBytes??Math.max(0,total-used-reserved));
    const percent=total>0?Math.min(100,Math.round(used/total*100)):0;
    storageUsageStatus.textContent=formatBytes(used)+" used of "+formatBytes(total)+" included/approved storage ("+percent+"%). "+formatBytes(reserved)+" reserved for in-progress uploads or livestreams; "+formatBytes(available)+" available.";
  }catch(error){
    storageUsageStatus.textContent="Could not load storage usage: "+error.message+". Use Refresh storage usage to try again.";
  }finally{
    if(storageUsageRefresh)storageUsageRefresh.disabled=false;
  }
}
storageUsageRefresh?.addEventListener("click",loadStorageUsage);
async function loadBilling(){
  if(!billingCurrent)return;
  loadStorageUsage();
  billingCurrent.textContent="Checking your hosted-storage subscription…";
  billingMessage.textContent="";
  billingConsentRow.hidden=true;
  billingCheckout.hidden=true;
  billingUpgrade.hidden=true;
  billingCancel.hidden=true;
  billingPortal.hidden=true;
  latestBillingQuote=null;
  latestBillingSubscription=null;
  try{
    const statusResult=await mediaApi("/api/media/billing/status",{method:"GET",headers:{}});
    latestBillingSubscription=statusResult.subscription||null;
    hostedStorageBillingEnabled=statusResult.billingEnabled===true;
    if(latestBillingSubscription){
      const s=latestBillingSubscription;
      billingCurrent.textContent="Subscription: "+s.status.replaceAll("_"," ")+". Paid allocation: "+formatBytes(s.allocated_bytes)+
        ". Current recurring amount: "+money(Number(s.unit_amount_cents||0)*Number(s.storage_blocks||0))+"/month."+
        (s.grace_until?" Archive deadline: "+new Date(s.grace_until).toLocaleString()+".":"");
      if(["past_due","unpaid","paused"].includes(s.status)){
        billingMessage.textContent="New uploads are paused while billing is inactive. Existing recordings remain available during the grace period.";
      }
      if(s.status==="canceled"){
        billingMessage.textContent="Recurring billing has stopped. Your recordings are retained during the 90-day grace period while the archive is prepared and verified.";
      }
      if(["active","trialing","past_due","unpaid","paused"].includes(s.status))billingCancel.hidden=false;
      if(["active","trialing","past_due","unpaid","paused"].includes(s.status))billingPortal.hidden=false;
    }else{
      billingCurrent.textContent="No paid hosted-storage subscription. Your account has the included 2 GB allowance; approved additional capacity is included in the paid allocation when you subscribe.";
    }
  }catch(error){
    billingCurrent.textContent="Could not load subscription status: "+error.message;
  }
  try{
    const q=await mediaApi("/api/media/billing/quote",{method:"GET",headers:{}});
    latestBillingQuote=q;
    const existing=q.existingSubscription;
    billingQuote.hidden=false;
    billingQuote.textContent="Approved allocation: "+q.storageBlocks+" × 2 GB = "+formatBytes(q.allocatedBytes)+". Price: "+money(q.unitAmountCents)+" per 2 GB each month. One monthly payment: "+money(q.totalAmountCents)+".";
    if(!existing){
      billingConsentRow.hidden=!hostedStorageBillingEnabled;
      billingConsentText.textContent="I authorize one recurring monthly payment of "+money(q.totalAmountCents)+" for "+q.storageBlocks+" × 2 GB of hosted storage at "+money(q.unitAmountCents)+" per 2 GB block, including the first 2 GB.";
      billingCheckout.hidden=!hostedStorageBillingEnabled;
      billingUpgrade.hidden=true;
    }else if(existing.pending_storage_blocks){
      billingConsentRow.hidden=true;
      billingCheckout.hidden=true;
      billingUpgrade.hidden=true;
      billingMessage.textContent="A storage increase to "+existing.pending_storage_blocks+" × 2 GB is pending Stripe billing confirmation. The extra capacity is not available yet.";
    }else if(["active","trialing"].includes(existing.status)&&q.storageBlocks>Number(existing.storage_blocks)){
      billingConsentRow.hidden=!hostedStorageBillingEnabled;
      billingConsentText.textContent="I authorize one recurring monthly payment of "+money(q.totalAmountCents)+" for "+q.storageBlocks+" × 2 GB at "+money(q.unitAmountCents)+" per 2 GB block. The increase takes effect after the next monthly invoice is paid; no immediate prorated charge is requested.";
      billingCheckout.hidden=true;
      billingUpgrade.hidden=!hostedStorageBillingEnabled;
    }else{
      billingConsentRow.hidden=true;
      billingCheckout.hidden=true;
      billingUpgrade.hidden=true;
      if(existing.status==="cancel_pending"){
        billingMessage.textContent="Your cancellation request is being confirmed by Stripe. New uploads are paused, but existing downloads remain available. You can safely retry cancellation confirmation below.";
      }else if(["checkout_pending","incomplete"].includes(existing.status)){
        billingMessage.textContent="A previous Stripe Checkout attempt has not yet been reconciled. Do not start another subscription; contact the site administrator so the payment status can be checked safely.";
      }else if(existing.cancel_at_period_end){
        billingMessage.textContent="Your subscription is scheduled to end at the close of the current billing period. The 90-day archive grace period begins when Stripe confirms the actual end date.";
      }
    }
  }catch(error){
    billingQuote.hidden=true;
    billingCurrent.textContent+=(billingCurrent.textContent?" ":"")+"Monthly pricing is not configured in this environment yet; no hosted-storage subscription can be started.";
  }
  if(!hostedStorageBillingEnabled){
    billingConsentRow.hidden=true;
    billingCheckout.hidden=true;
    billingUpgrade.hidden=true;
    billingMessage.textContent="New hosted-storage subscriptions and capacity increases are not open yet. Existing subscriptions can still be managed or canceled. No new payment will be taken.";
  }
  if(billingConsent)billingConsent.checked=false;
  updateBillingButtons();
}
billingConsent?.addEventListener("change",updateBillingButtons);
billingRefresh?.addEventListener("click",loadBilling);
billingCheckout?.addEventListener("click",async()=>{
  if(!latestBillingQuote||!billingConsent.checked)return;
  billingCheckout.disabled=true;
  billingMessage.textContent="Opening secure Stripe Checkout…";
  try{
    const result=await mediaApi("/api/media/billing/checkout",{method:"POST",body:JSON.stringify({
      consent:true,consentVersion:latestBillingQuote.consentVersion,totalAmountCents:latestBillingQuote.totalAmountCents,
      idempotencyKey:crypto.randomUUID().replace(/-/g,"_")
    })});
    location.assign(result.checkoutUrl);
  }catch(error){billingMessage.textContent=error.message;await loadBilling()}
});
billingUpgrade?.addEventListener("click",async()=>{
  if(!latestBillingQuote||!billingConsent.checked)return;
  billingUpgrade.disabled=true;
  billingMessage.textContent="Submitting your consented storage increase…";
  try{
    const result=await mediaApi("/api/media/billing/upgrade",{method:"POST",body:JSON.stringify({
      consent:true,consentVersion:latestBillingQuote.consentVersion,totalAmountCents:latestBillingQuote.totalAmountCents,
      idempotencyKey:crypto.randomUUID().replace(/-/g,"_")
    })});
    billingMessage.textContent=result.message||"The storage increase is awaiting payment confirmation.";
    await loadBilling();
  }catch(error){billingMessage.textContent=error.message;await loadBilling()}
});
billingCancel?.addEventListener("click",async()=>{
  if(!confirm("Cancel hosted-storage billing now? Future recurring charges will stop. Your existing recordings will remain available during the 90-day grace period while the archive is copied and verified."))return;
  billingCancel.disabled=true;
  billingMessage.textContent="Requesting cancellation from Stripe…";
  try{
    const result=await mediaApi("/api/media/billing/cancel",{method:"POST",body:JSON.stringify({confirm:true})});
    billingMessage.textContent="Recurring billing has stopped. Your archive grace period ends "+new Date(result.graceUntil).toLocaleString()+".";
    await loadBilling();
  }catch(error){billingMessage.textContent=error.message}
  finally{billingCancel.disabled=false}
});

billingPortal?.addEventListener("click",async()=>{
  billingPortal.disabled=true;
  billingMessage.textContent="Opening Stripe's secure billing portal…";
  try{
    const result=await mediaApi("/api/media/billing/portal",{method:"POST",body:JSON.stringify({})});
    location.assign(result.portalUrl);
  }catch(error){billingMessage.textContent=error.message}
  finally{billingPortal.disabled=false}
});


const issueForm=document.getElementById("media-issue-form");
const issueSubmit=document.getElementById("media-issue-submit");
const issueStatus=document.getElementById("media-issue-status");
const issueHistory=document.getElementById("media-issue-history");
const issueCategoryLabels={
  account_access:"Account access or sign-in",billing_payment:"Billing or payment",refund:"Refund",
  uploads_storage:"Uploads or storage",livestream_recording:"Livestream or recording",
  playback_download:"Playback or download",privacy_security:"Privacy or security",
  technical_problem:"Technical problem",other:"Other"
};
function renderAccountIssues(issues){
  issueHistory.replaceChildren();
  if(!issues.length){const empty=document.createElement("p");empty.textContent="You have not submitted an issue request yet.";issueHistory.append(empty);return}
  for(const issue of issues){
    const card=document.createElement("article");card.className="record-result";
    const heading=document.createElement("h4");heading.textContent=issueCategoryLabels[issue.category]||issue.category;card.append(heading);
    const state=document.createElement("p");state.textContent="Status: "+issue.status.replace("_"," ")+" · Submitted: "+new Date(issue.created_at).toLocaleString();card.append(state);
    const notes=document.createElement("p");notes.textContent=issue.notes;card.append(notes);
    const ref=document.createElement("small");ref.textContent="Request ID: "+issue.id;card.append(ref);
    issueHistory.append(card);
  }
}
async function loadAccountIssues(){
  if(!issueHistory)return;
  issueHistory.textContent="Loading your issue requests…";
  try{
    const result=await mediaApi("/api/media/issues",{method:"GET",headers:{}});
    renderAccountIssues(result.issues||[]);
    issueSubmit.disabled=false;
    const hasPending=(result.issues||[]).some(issue=>["open","in_progress"].includes(issue.status));
    issueStatus.textContent=hasPending?"You have issue requests awaiting review. You can still submit another request if needed.":"";
  }catch(error){issueHistory.textContent="Could not load issue requests: "+error.message;issueSubmit.disabled=false}
}
issueForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  if(!issueForm.reportValidity())return;
  issueSubmit.disabled=true;
  issueStatus.textContent="Submitting your issue request…";
  try{
    const result=await mediaApi("/api/media/issues",{method:"POST",body:JSON.stringify({
      category:document.getElementById("media-issue-category").value,
      notes:document.getElementById("media-issue-notes").value
    })});
    issueStatus.textContent="Your issue request was received and saved. You can check its status here.";
    issueForm.reset();
    await loadAccountIssues();
  }catch(error){
    issueStatus.textContent=error.message;
    await loadAccountIssues();
  }
});
