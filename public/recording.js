(() => {
  const warning=document.getElementById('record-warning');
  const mode=document.getElementById('record-mode');
  const facing=document.getElementById('camera-facing');
  const facingWrap=document.getElementById('camera-facing-wrap');
  const startButton=document.getElementById('record-start');
  const stopButton=document.getElementById('record-stop');
  const status=document.getElementById('record-status');
  const previewWrap=document.getElementById('preview-wrap');
  const preview=document.getElementById('record-preview');
  const result=document.getElementById('record-result');
  const resultDetail=document.getElementById('record-result-detail');
  const download=document.getElementById('record-download');
  const clearRecoveryButton=document.getElementById('record-clear-recovery');
  const menu=document.getElementById('record-menu');
  const nav=document.getElementById('record-nav');
  let stream=null,recorder=null,chunks=[],startedAt=0,ticker=null,objectUrl=null,recording=false,starting=false,interrupted=false,backgrounded=false,recoverySessionId=null,checkpointIndex=0,checkpointQueue=Promise.resolve();

  if(menu&&nav)menu.addEventListener('click',()=>nav.classList.toggle('open'));

  const RECOVERY_DB='weekday-farbrengen-local-recordings-v1';
  const openRecoveryDb=()=>new Promise((resolve,reject)=>{
    if(!('indexedDB' in window)){reject(new Error('Local recovery storage is unavailable.'));return}
    const request=indexedDB.open(RECOVERY_DB,1);
    request.onupgradeneeded=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains('sessions'))db.createObjectStore('sessions',{keyPath:'id'});
      if(!db.objectStoreNames.contains('chunks')){const store=db.createObjectStore('chunks',{keyPath:'key'});store.createIndex('sessionId','sessionId',{unique:false})}
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Could not open local recovery storage.'));
  });
  const recoveryWrite=(storeName,value)=>openRecoveryDb().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(storeName,'readwrite');tx.objectStore(storeName).put(value);
    tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)};
  }));
  const recoveryDelete=async id=>{
    const db=await openRecoveryDb();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(['sessions','chunks'],'readwrite');
      tx.objectStore('sessions').delete(id);
      const index=tx.objectStore('chunks').index('sessionId');
      const request=index.openKeyCursor(IDBKeyRange.only(id));
      request.onsuccess=()=>{const cursor=request.result;if(cursor){tx.objectStore('chunks').delete(cursor.primaryKey);cursor.continue()}};
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });db.close();
  };
  const readRecoverableSession=async()=>{
    const db=await openRecoveryDb();
    const sessions=await new Promise((resolve,reject)=>{
      const tx=db.transaction('sessions','readonly'),request=tx.objectStore('sessions').getAll();
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    const session=sessions.filter(item=>item.state==='recording'||item.state==='completed').sort((a,b)=>b.updatedAt-a.updatedAt)[0]||null;
    if(!session){db.close();return null}
    const chunks=await new Promise((resolve,reject)=>{
      const tx=db.transaction('chunks','readonly'),request=tx.objectStore('chunks').index('sessionId').getAll(session.id);
      request.onsuccess=()=>resolve(request.result.sort((a,b)=>a.index-b.index));request.onerror=()=>reject(request.error);
    });
    db.close();return {...session,chunks:chunks.map(item=>item.blob)};
  };

  const recoverPanel=document.getElementById('record-recovery');
  const recoverButton=document.getElementById('record-recover');
  const discardRecoveryButton=document.getElementById('record-discard-recovery');
  let pendingRecovery=null;
  let recoveryCheckpointFailed=false;
  let recoveryInspectionFailed=false;
  const supported=!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia&&window.MediaRecorder);
  const setStatus=message=>{status.textContent=message};
  const markInterrupted=message=>{
    interrupted=true;
    if(recorder&&recorder.state==='recording'){
      try{recorder.pause()}catch(error){console.warn('Could not pause interrupted recording',error)}
    }
    setStatus('Recording Interrupted — '+message+' Your captured data will be prepared when you stop recording.');
  };
  const bindTrackMonitoring=()=>{
    if(!stream)return;
    for(const track of stream.getTracks()){
      track.addEventListener('mute',()=>markInterrupted(track.kind==='audio'?'Microphone input was interrupted.':'Camera input was interrupted.'));
      track.addEventListener('unmute',()=>{
        if(!recording)return;
        const tracks=stream?stream.getTracks():[];
        if(tracks.some(item=>item.readyState==='ended'||item.muted))return;
        interrupted=false;
        if(recorder&&recorder.state==='paused'){
          try{recorder.resume()}catch(error){console.warn('Could not resume recording',error)}
        }
        setStatus('Recording resumed · '+elapsed()+' · Keep this page open.');
      });
      track.addEventListener('ended',()=>{
        if(!recording)return;
        markInterrupted(track.kind==='audio'?'Microphone access ended.':'Camera access ended.');
        setStatus('Recording Interrupted — '+(track.kind==='audio'?'Microphone access ended.':'Camera access ended.')+' Stop and save any captured data; restart capture to continue.');
        if(recorder&&recorder.state!=='inactive'){
          try{recorder.stop()}catch(error){console.error('Could not finalize interrupted recording',error)}
        }
      });
    }
  };
  const setModeUi=()=>{facingWrap.hidden=mode.value!=='video'};
  const setControls=()=>{
    startButton.disabled=!supported||!('indexedDB' in window)||recoveryInspectionFailed||!warning.checked||recording||starting||!!pendingRecovery||!!recoverySessionId;
    stopButton.disabled=!recording;
    mode.disabled=recording;
    facing.disabled=recording;
  };
  const stopTracks=()=>{
    if(stream){for(const track of stream.getTracks())track.stop();stream=null}
    preview.srcObject=null;
    previewWrap.hidden=true;
  };
  const elapsed=()=>{
    const seconds=Math.max(0,Math.floor((Date.now()-startedAt)/1000));
    const h=String(Math.floor(seconds/3600)).padStart(2,'0');
    const m=String(Math.floor(seconds%3600/60)).padStart(2,'0');
    const s=String(seconds%60).padStart(2,'0');
    return h+':'+m+':'+s;
  };
  const chooseMime=video=>{
    const candidates=video
      ?['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4']
      :['audio/webm;codecs=opus','audio/webm','audio/mp4'];
    return candidates.find(type=>MediaRecorder.isTypeSupported&&MediaRecorder.isTypeSupported(type))||'';
  };
  const extension=mime=>mime.includes('mp4')?'mp4':mime.includes('ogg')?'ogg':'webm';
  const saveBlob=()=>{
    if(!chunks.length){setStatus('No recording data was produced. Please try again.');return}
    const mime=recorder&&recorder.mimeType||chunks[0].type||'application/octet-stream';
    const blob=new Blob(chunks,{type:mime});
    if(!blob.size){setStatus('The recording file is empty. Please try again.');return}
    if(objectUrl)URL.revokeObjectURL(objectUrl);
    objectUrl=URL.createObjectURL(blob);
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const filename='weekday-farbrengen-'+stamp+'.'+extension(mime);
    download.href=objectUrl;
    download.download=filename;
    resultDetail.textContent='File: '+filename+' · '+(blob.size/1024/1024).toFixed(1)+' MB · '+elapsed()+(interrupted?' · recording interrupted':'');
    result.hidden=false;
    // Browsers may block a programmatic download; the visible link remains as a manual fallback.
    try{
      const anchor=document.createElement('a');
      anchor.href=objectUrl;anchor.download=filename;anchor.hidden=true;
      document.body.appendChild(anchor);anchor.click();anchor.remove();
      setStatus(interrupted?'Recording was interrupted. The captured portion was saved; use the Save recording link below if it did not download automatically.':'Recording stopped. A download was requested. Use the Save recording link below if it did not download automatically.');
    }catch(error){
      setStatus(interrupted?'Recording was interrupted. The captured portion was prepared; use the Save recording link below.':'Recording stopped. Automatic download was unavailable; use the Save recording link below.');
    }
    chunks=[];
  };
  download.addEventListener('click',()=>{if(recoverySessionId)checkpointQueue=checkpointQueue.then(()=>{if(recoveryCheckpointFailed)return;return recoveryWrite('sessions',{id:recoverySessionId,createdAt:startedAt,updatedAt:Date.now(),startedAt,mime:recorder&&recorder.mimeType||'application/octet-stream',mode:mode.value,state:'completed'})}).catch(()=>{})});
  if(clearRecoveryButton){
    clearRecoveryButton.addEventListener('click',async()=>{
      if(!recoverySessionId){setStatus('There is no local recovery copy to clear.');return}
      clearRecoveryButton.disabled=true;
      try{
        await checkpointQueue;
        await recoveryDelete(recoverySessionId);
        recoverySessionId=null;
        clearRecoveryButton.hidden=true;
        setStatus('The downloaded file was confirmed by you. The browser recovery copy has been cleared from this device. You can start another recording now.');
        setControls();
      }catch(error){
        clearRecoveryButton.disabled=false;
        setStatus('The browser recovery copy could not be cleared. Your saved file is unchanged; you can try again.');
        console.warn('Could not clear local recording recovery copy',error);
      }
    });
  }
  warning.addEventListener('change',setControls);
  if(recoverButton&&discardRecoveryButton&&recoverPanel){
    recoverButton.addEventListener('click',async()=>{
      if(!pendingRecovery)return;
      try{
        const blob=new Blob(pendingRecovery.chunks,{type:pendingRecovery.mime||'application/octet-stream'});
        if(!blob.size)throw new Error('No saved recording data was found.');
        if(objectUrl)URL.revokeObjectURL(objectUrl);
        objectUrl=URL.createObjectURL(blob);
        const filename='weekday-farbrengen-recovered-'+new Date(pendingRecovery.startedAt||Date.now()).toISOString().replace(/[:.]/g,'-')+'.'+extension(blob.type);
        download.href=objectUrl;download.download=filename;
        resultDetail.textContent='Recovered file: '+filename+' · '+(blob.size/1024/1024).toFixed(1)+' MB · saved portion only';
        result.hidden=false;recoverySessionId=pendingRecovery.id;if(clearRecoveryButton)clearRecoveryButton.hidden=false;pendingRecovery=null;recoverPanel.hidden=true;setControls();setStatus('Recovered the locally checkpointed portion. Download and verify it. You can then continue as a new recording segment.');
      }catch(error){setStatus(error.message||'The saved portion could not be recovered.')}
    });
    discardRecoveryButton.addEventListener('click',async()=>{
      if(!pendingRecovery)return;
      if(!window.confirm('Permanently discard the locally saved unfinished recording?'))return;
      try{await recoveryDelete(pendingRecovery.id);pendingRecovery=null;recoverPanel.hidden=true;setStatus('The unfinished local recovery was discarded.');setControls()}
      catch{setStatus('Could not remove the local recovery data.')}
    });
    readRecoverableSession().then(session=>{
      if(session&&session.chunks.length){pendingRecovery=session;recoverPanel.hidden=false;setStatus(session.state==='completed'?'A saved recording recovery copy remains on this device. Recover it to download again, or discard it after verifying your saved file.':'An unfinished recording was found on this device. Recover the saved portion before continuing.');setControls()}
    }).catch(error=>{
      recoveryInspectionFailed=true;
      console.warn('Could not inspect local recovery data',error);
      setStatus('Could not check for an earlier saved recording on this device. Reload this page before starting a new recording so existing recovery data is not overlooked.');
      setControls();
    });
  }
  mode.addEventListener('change',setModeUi);
  startButton.addEventListener('click',async()=>{
    if(recoverySessionId){setStatus('Verify and save the previous recording, then clear its browser recovery copy before starting another recording.');return}
    if(!warning.checked){setStatus('Please acknowledge the technical warning before recording.');return}
    if(!supported){setStatus('This browser does not support local recording. Try a current browser on HTTPS.');return}
    if(!('indexedDB' in window)){setStatus('This browser does not provide local recovery storage, which is required to protect recording progress. Try a current browser with site storage enabled.');return}
    if(recoveryInspectionFailed){setStatus('Reload this page before starting a new recording so earlier recovery data can be checked.');return}
    result.hidden=true;
    if(clearRecoveryButton)clearRecoveryButton.hidden=false;
    if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null}
    starting=true;setControls();
    try{
      stream=await navigator.mediaDevices.getUserMedia({
        audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},
        video:mode.value==='video'?{facingMode:{ideal:facing.value},width:{ideal:1280},height:{ideal:720}}:false
      });
      if(mode.value==='video'){preview.srcObject=stream;previewWrap.hidden=false;await preview.play().catch(()=>{})}
      const mime=chooseMime(mode.value==='video');
      recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
      chunks=[];
      recoverySessionId=crypto.randomUUID();checkpointIndex=0;checkpointQueue=Promise.resolve();recoveryCheckpointFailed=false;
      await recoveryWrite('sessions',{id:recoverySessionId,createdAt:Date.now(),updatedAt:Date.now(),startedAt:Date.now(),mime:recorder.mimeType||mime||'application/octet-stream',mode:mode.value,state:'recording'});
      recorder.addEventListener('dataavailable',event=>{
        if(event.data&&event.data.size){
          const index=checkpointIndex++;chunks.push(event.data);
          const sessionId=recoverySessionId,blob=event.data;
          checkpointQueue=checkpointQueue.then(()=>recoveryWrite('chunks',{key:sessionId+':'+index,sessionId,index,blob}))
            .then(()=>recoveryWrite('sessions',{id:sessionId,createdAt:Date.now(),updatedAt:Date.now(),startedAt,mime:recorder&&recorder.mimeType||mime||'application/octet-stream',mode:mode.value,state:'recording'}))
            .catch(error=>{recoveryCheckpointFailed=true;console.warn('Local recording checkpoint failed',error);setStatus('Recording continues, but a local recovery checkpoint could not be saved. Stop and download a copy as soon as possible.')});
        }
      });
      recorder.addEventListener('error',event=>{
        setStatus('The browser reported a recording error. Stop the recording and save any data that was captured.');
        console.error('Local recording error',event.error||event);
      });
      recorder.addEventListener('stop',()=>{
        const completedSessionId=recoverySessionId;
        const completedStartedAt=startedAt;
        const completedMime=recorder&&recorder.mimeType||chunks[0]&&chunks[0].type||'application/octet-stream';
        const completedMode=mode.value;
        recording=false;
        if(ticker){clearInterval(ticker);ticker=null}
        stopTracks();
        setControls();
        saveBlob();
        if(completedSessionId){
          checkpointQueue=checkpointQueue.then(()=>{
            if(recoveryCheckpointFailed)return;
            return recoveryWrite('sessions',{id:completedSessionId,createdAt:completedStartedAt,updatedAt:Date.now(),startedAt:completedStartedAt,mime:completedMime,mode:completedMode,state:'completed'});
          }).catch(error=>{console.warn('Could not mark local recording recovery as completed',error);setStatus('Your recording file was prepared, but its browser recovery status could not be finalized. Keep the saved file and recovery copy.');});
        }
      },{once:true});
      bindTrackMonitoring();
      recorder.start(1000);
      startedAt=Date.now();
      recording=true;starting=false;
      ticker=setInterval(()=>{if(!interrupted&&!backgrounded&&recorder&&recorder.state==='recording')setStatus('Recording locally · '+elapsed()+' · Keep this page open.');},1000);
      interrupted=false;backgrounded=false;
      setStatus('Recording locally · '+elapsed()+' · Nothing is being uploaded.');
      setControls();
    }catch(error){
      stopTracks();recording=false;starting=false;
      if(recoverySessionId){
        const failedSessionId=recoverySessionId;
        try{
          await recoveryDelete(failedSessionId);
          recoverySessionId=null;checkpointIndex=0;checkpointQueue=Promise.resolve();
        }catch(cleanupError){
          console.warn('Could not clear a failed local recording setup entry',cleanupError);
        }
      }
      setControls();
      const name=error&&error.name;
      const message=name==='NotAllowedError'?'Permission was denied. Allow microphone'+(mode.value==='video'?' and camera':'')+' access in your browser settings, then try again.':name==='NotFoundError'?'No compatible '+(mode.value==='video'?'camera or microphone':'microphone')+' was found.':'Could not start recording. Check browser permissions and make sure no other app is using the device.';
      setStatus(recoverySessionId?'Could not start recording. A local recovery entry could not be cleared; reload this page before trying again.':message);
    }
  });
  stopButton.addEventListener('click',()=>{
    if(recorder&&recording){
      setStatus(interrupted?'Stopping and saving the recoverable recording data…':'Stopping and preparing your local file…');
      try{recorder.stop()}catch(error){recording=false;stopTracks();setControls();setStatus('The recording could not be finalized. Any captured data may not be recoverable.')}
    }
  });
  window.addEventListener('beforeunload',event=>{
    if(recording){event.preventDefault();event.returnValue='Your recording has not been saved yet.'}
  });
  window.addEventListener('pagehide',()=>{
    if(recording&&recorder&&recorder.state!=='inactive'){
      // Best-effort only: browser shutdown may prevent the final dataavailable event or download.
      try{recorder.stop()}catch{}
    }
    stopTracks();
  });
  document.addEventListener('visibilitychange',()=>{
    if(recording&&document.visibilityState==='hidden'){
      backgrounded=true;
      setStatus('Page is in the background. Your device or browser may pause microphone/camera capture. Keep this page open and check the recording status when you return.');
    }else if(recording&&document.visibilityState==='visible'){
      backgrounded=false;
      const tracks=stream?stream.getTracks():[];
      if(interrupted||tracks.some(track=>track.readyState==='ended'||track.muted)){
        setStatus('Recording Interrupted — check microphone and camera access. Stop and save captured data, then restart if needed.');
      }else{
        setStatus('You are back in the recording page. Check the microphone and camera indicators before continuing.');
      }
    }
  });
  if(!supported)setStatus('Recording is not supported in this browser. Use an up-to-date browser on the secure Weekday Farbrengen website.');
  setModeUi();setControls();
})();