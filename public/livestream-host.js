const $=id=>document.getElementById(id);
const form=$("setup-form"),status=$("account-status"),result=$("result");
const preflightButton=$("preflight-button"),saveDraftButton=$("save-draft-button");
const visibility=$("visibility"),circleField=$("circle-field"),circle=$("circle"),durationHours=$("duration-hours"),durationMinutes=$("duration-minutes");
let circlesLoaded=false,lastValidatedPayload=null,draftIdempotencyKey=null,stripeClient=null,stripeElements=null,currentPaymentBroadcastId=null,currentPaymentStage="initial",currentPaymentClientSecret=null,currentPaymentNeedsCard=false,currentPaymentExtensionId=null;
function selectedDurationMs(){const hours=Number(durationHours.value),minutes=Number(durationMinutes.value);if(!Number.isSafeInteger(hours)||hours<0||hours>12||![0,30].includes(minutes))return null;const totalMinutes=hours*60+minutes;if(totalMinutes<30||totalMinutes>720)return null;return totalMinutes*60*1000}
function formatDuration(ms){const minutes=Math.round(ms/60000),hours=Math.floor(minutes/60),remainder=minutes%60;return [hours?hours+" hour"+(hours===1?"":"s"):"",remainder?remainder+" minutes":""].filter(Boolean).join(" ")||"0 minutes"}
function chargeCents(ms){return Math.ceil(ms/(30*60*1000))*250}
function money(cents){return "$"+(cents/100).toFixed(2)}
function formatBytes(bytes){if(bytes<1000*1000)return Math.round(bytes/1000)+" KB";if(bytes<1000*1000*1000)return (bytes/(1000*1000)).toFixed(1)+" MB";return (bytes/(1000*1000*1000)).toFixed(2)+" GB"}
function updateScheduledCountdowns(){
 const now=Date.now();
 document.querySelectorAll("[data-scheduled-start-at]").forEach(node=>{
  const start=Date.parse(node.dataset.scheduledStartAt||"");
  if(!Number.isFinite(start))return;
  const remaining=start-now;
  if(node.tagName==="BUTTON"){
   node.disabled=remaining>0;
   if(remaining>0){
    const total=Math.ceil(remaining/1000),days=Math.floor(total/86400),hours=Math.floor(total%86400/3600),minutes=Math.floor(total%3600/60),seconds=total%60;
    node.textContent="Available in "+(days?days+"d ":"")+String(hours).padStart(2,"0")+":"+String(minutes).padStart(2,"0")+":"+String(seconds).padStart(2,"0");
   }else node.textContent="Prepare broadcast and open studio";
  }else if(remaining>0){
   const total=Math.ceil(remaining/1000),days=Math.floor(total/86400),hours=Math.floor(total%86400/3600),minutes=Math.floor(total%3600/60),seconds=total%60;
   node.textContent="Scheduled for "+new Date(start).toLocaleString()+" · Host can prepare in "+(days?days+"d ":"")+String(hours).padStart(2,"0")+":"+String(minutes).padStart(2,"0")+":"+String(seconds).padStart(2,"0");
  }else node.textContent="Scheduled time reached · The host can now manually prepare and start the broadcast.";
 });
}
function updateScheduleLimits(){
 const field=$("scheduled-start");if(!field)return;
 const now=Date.now();
 field.min=new Date(now+15*60*1000-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,16);
 field.max=new Date(now+30*24*60*60*1000-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function invalidatePreflight(){lastValidatedPayload=null;draftIdempotencyKey=null;saveDraftButton.classList.add("hidden")}
function updateDuration(){
 const ms=selectedDurationMs(),valid=ms!==null;
 $("ack-automatic-end").required=valid;
 $("maximum-charge").textContent=valid?"Maximum authorized charge: "+money(chargeCents(ms)):"Choose a duration from 30 minutes up to 12 hours, in 30-minute increments.";
}
function updateVisibility(){const isPublic=visibility.value==="public";circleField.classList.toggle("hidden",!isPublic);circle.required=isPublic}
async function loadCircles(){
 const response=await fetch("/api/livestream/circles",{credentials:"same-origin"});
 if(!response.ok)throw new Error("Could not load circles associated with your account.");
 const data=await response.json();
 circle.replaceChildren(new Option("Choose a circle",""));
 for(const item of data.circles||[])circle.add(new Option(item.name+" — "+(item.neighborhood||"Location not listed"),item.id));
 circlesLoaded=true;
}
function renderDrafts(items){
 const panel=$("drafts-panel"),list=$("drafts-list");
 list.replaceChildren();
 if(!items.length){panel.classList.add("hidden");return}
 panel.classList.remove("hidden");
 for(const item of items){
  const row=document.createElement("div");
  row.style.cssText="border-top:1px solid #deded5;padding:12px 0;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap";
  const details=document.createElement("div");
  const heading=document.createElement("strong");
  heading.textContent=(item.visibility==="public"?"Public":"Private")+" · "+item.status+" · initial payment: "+(item.initialPaymentStatus||"not_started")+" · final balance: "+(item.finalPaymentStatus||"not_started");
  const meta=document.createElement("div");
  meta.className="hint";
  meta.textContent="Maximum "+(item.maxDurationMs/3600000)+" hours · "+money(item.maximumChargeCents)+" maximum"+(Number(item.finalPaymentCents)>0?" · Outstanding balance: "+money(item.finalPaymentCents):"")+" · Expires "+new Date(item.expiresAt).toLocaleString();
  details.append(heading,meta);row.append(details);
  if(item.status==="live"){
   const extend=document.createElement("button");
   extend.type="button";extend.textContent="Add 30 minutes — $2.50";
   extend.addEventListener("click",()=>beginExtensionPayment(item.id,extend));
   row.append(extend);
  }
  if(["ready","live"].includes(item.status)){
   const studio=document.createElement("a");
   studio.href="/livestream-studio.html?broadcast="+encodeURIComponent(item.id);
   studio.textContent="Open studio";
   studio.style.cssText="font-weight:650;padding:10px 14px;border:1px solid #5c6447;border-radius:8px;text-decoration:none";
   row.append(studio);
  }
  if(item.status==="awaiting_payment"&&item.initialPaymentStatus==="succeeded"){
   const start=document.createElement("button");
   start.type="button";start.textContent="Prepare broadcast and open studio";
   if(item.scheduledStartAt)start.dataset.scheduledStartAt=item.scheduledStartAt;
   start.addEventListener("click",async()=>{
    start.disabled=true;start.textContent="Preparing secure live session…";
    try{
     const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(item.id)+"/start",{method:"POST",credentials:"same-origin"});
     const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not prepare the broadcast.");
     location.href=data.studioUrl||("/livestream-studio.html?broadcast="+encodeURIComponent(item.id));
    }catch(error){alert(error.message||"Could not prepare the broadcast.");await loadDrafts().catch(()=>{});start.disabled=false;start.textContent="Prepare broadcast and open studio";}
   });
   row.append(start);
  }
  if(item.initialPaymentStatus==="refunded"){
   const refundNote=document.createElement("div");refundNote.className="hint";refundNote.textContent="Refund confirmed: your initial $2.50 payment was returned. Create a new setup and pay again to retry.";row.append(refundNote);
  }else if(["failed","expired"].includes(item.status)&&["succeeded","pending"].includes(item.initialPaymentStatus)){
   const refundNote=document.createElement("div");refundNote.className="hint";refundNote.textContent=item.initialPaymentStatus==="pending"?"Your $2.50 refund is processing. Do not pay again; this page will update when Stripe confirms the refund.":"A $2.50 refund is being arranged because the broadcast did not start. The site will update this status when Stripe confirms it; if the refund request needs retrying, it will be retried automatically.";
   row.append(refundNote);
  }else if(item.initialPaymentStatus==="pending"&&item.initialPaymentRequiresAction){
   const paymentNote=document.createElement("div");paymentNote.className="hint";paymentNote.textContent="Your initial payment needs an additional bank verification step. Continue the existing payment below; do not start another charge.";
   const verify=document.createElement("button");verify.type="button";verify.textContent="Complete initial payment verification";
   verify.addEventListener("click",()=>beginPayment(item.id,verify));
   row.append(paymentNote,verify);
  }else if(item.initialPaymentStatus==="pending"){
   const paymentNote=document.createElement("div");paymentNote.className="hint";paymentNote.textContent="Your initial payment is processing. Do not submit another payment; the site will update this status when Stripe confirms it.";
   row.append(paymentNote);
  }else if(item.initialPaymentStatus==="succeeded"){
   const paymentNote=document.createElement("div");paymentNote.className="hint";paymentNote.textContent="Initial payment successful: $2.50 received and credited toward your livestream total.";
   row.append(paymentNote);
  }
  if(item.finalPaymentStatus==="pending"&&Number(item.finalPaymentCents)>0){
   const finalNote=document.createElement("div");finalNote.className="hint";finalNote.textContent="Final balance payment is processing. Your next livestream remains blocked until Stripe confirms payment. Do not pay again.";
   row.append(finalNote);
  }else if(item.finalPaymentStatus==="succeeded"&&item.status!=="draft"&&item.status!=="awaiting_payment"){
   const finalNote=document.createElement("div");finalNote.className="hint";finalNote.textContent="Final duration payment successful; your livestream balance is settled.";
   row.append(finalNote);
  }
  if(item.finalPaymentStatus==="refunded"&&Number(item.finalPaymentCents)>0){
   const refundedNote=document.createElement("div");refundedNote.className="hint";refundedNote.textContent="The previous final-balance charge was refunded. The outstanding balance of "+money(item.finalPaymentCents)+" is still due; repay it before starting another livestream.";row.append(refundedNote);
   const repay=document.createElement("button");repay.type="button";repay.textContent="Pay outstanding balance again";
   repay.addEventListener("click",async()=>{
    repay.disabled=true;repay.textContent="Preparing secure repayment…";
    try{
     const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(item.id)+"/final-payment-retry",{method:"POST",credentials:"same-origin"});
     const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not prepare the repayment.");
     await beginFinalPayment(item.id,repay);
     await loadDrafts();
    }catch(error){alert(error.message||"Could not prepare the repayment.");repay.disabled=false;repay.textContent="Pay outstanding balance again";await loadDrafts().catch(()=>{});}
   });
   row.append(repay);
  }
  if(item.finalPaymentRequiresAction){
   const recover=document.createElement("button");
   recover.type="button";recover.textContent="Complete final payment verification";
   recover.addEventListener("click",()=>beginFinalPayment(item.id,recover));
   row.append(recover);
  }
  if(["draft","awaiting_payment"].includes(item.status)&&["not_started","failed"].includes(item.initialPaymentStatus||"not_started")){
   if(item.paymentAvailable){
    const pay=document.createElement("button");
    pay.type="button";pay.textContent="Pay $2.50 and continue";
    pay.addEventListener("click",()=>beginPayment(item.id,pay));
    row.append(pay);
   }else{
    const unavailable=document.createElement("div");
    unavailable.className="hint";
    unavailable.textContent="Paid checkout is not available yet. Your draft has not been charged and no broadcast has started.";
    row.append(unavailable);
   }
  }
  if(item.status==="draft"){
   const cancel=document.createElement("button");
   cancel.type="button";cancel.textContent="Cancel draft";cancel.style.background="#6a5148";
   cancel.addEventListener("click",async()=>{
    cancel.disabled=true;
    try{
     const response=await fetch("/api/livestream/drafts/"+encodeURIComponent(item.id)+"/cancel",{method:"POST",credentials:"same-origin"});
     const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not cancel draft.");
     await loadDrafts();
    }catch(error){cancel.disabled=false;alert(error.message||"Could not cancel draft.")}
   });
   row.append(cancel);
  }
  list.append(row);
 }
 updateScheduledCountdowns();
}
async function loadDrafts(){
 const response=await fetch("/api/livestream/mine",{credentials:"same-origin"});
 if(!response.ok)throw new Error("Could not load your livestream drafts.");
 const data=await response.json();
 const broadcasts=data.broadcasts||[];
 await Promise.all(broadcasts.filter(item=>
  ["pending","failed"].includes(item.initialPaymentStatus)||item.finalPaymentStatus==="pending"||
  (item.finalPaymentStatus==="failed"&&item.finalPaymentRequiresAction)
 ).map(async item=>{
  try{
   const statusResponse=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(item.id)+"/payment-status",{
    credentials:"same-origin",cache:"no-store"
   });
   if(!statusResponse.ok)return;
   const status=await statusResponse.json();
   item.initialPaymentStatus=status.initialPaymentStatus||item.initialPaymentStatus;
   item.initialPaymentRequiresAction=!!status.initialPaymentRequiresAction;
   item.finalPaymentStatus=status.finalPaymentStatus||item.finalPaymentStatus;
   item.finalPaymentRequiresAction=!!status.finalPaymentRequiresAction;
  }catch{}
 }));
 renderDrafts(broadcasts);
}

async function beginPayment(broadcastId,button){
 const panel=$("payment-panel"),message=$("payment-message"),form=$("stripe-payment-form"),payButton=$("pay-button");
 button.disabled=true;message.classList.add("hidden");panel.classList.remove("hidden");
 $("payment-element").replaceChildren();message.textContent="Preparing secure card checkout…";
 try{
  const response=await fetch("/api/livestream/drafts/"+encodeURIComponent(broadcastId)+"/payment-intent",{
   method:"POST",credentials:"same-origin",headers:{"idempotency-key":"wf-pay-start-"+broadcastId}
  });
  const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not prepare payment.");
  if(typeof window.Stripe!=="function")throw new Error("Secure card checkout did not load. Refresh the page and try again.");
  stripeClient=window.Stripe(data.publishableKey);
  currentPaymentClientSecret=data.clientSecret;
  currentPaymentNeedsCard=data.status!=="requires_action";
  stripeElements=currentPaymentNeedsCard?stripeClient.elements({clientSecret:data.clientSecret}):null;
  if(stripeElements)stripeElements.create("payment").mount("#payment-element");
  currentPaymentBroadcastId=broadcastId;currentPaymentStage="initial";currentPaymentExtensionId=null;
  $("payment-heading").textContent="Initial $2.50 payment";
  $("payment-intro").textContent=currentPaymentNeedsCard
   ?"Your card details are entered directly into Stripe’s secure payment element. The $2.50 payment is credited toward your final duration-based total."
   :"Your bank requires an additional security check for the existing $2.50 payment. Complete that verification; do not submit another charge.";
  payButton.textContent=currentPaymentNeedsCard?"Pay $2.50":"Complete secure verification";
  payButton.disabled=false;form.classList.remove("hidden");
  message.classList.add("hidden");
  panel.scrollIntoView({behavior:"smooth",block:"start"});
 }catch(error){
  message.classList.remove("hidden","success");message.classList.add("error");
  message.textContent=error.message||"Could not prepare secure checkout.";
 }finally{button.disabled=false}
}
$("stripe-payment-form").addEventListener("submit",async event=>{
 event.preventDefault();
 const button=$("pay-button"),message=$("payment-message");
 if(!stripeClient||(!stripeElements&&currentPaymentNeedsCard)||!currentPaymentBroadcastId)return;
 button.disabled=true;message.classList.remove("hidden","error","success");message.textContent="Confirming your card payment securely…";
 try{
  const returnUrl=location.origin+"/livestream-host.html?payment_broadcast="+encodeURIComponent(currentPaymentBroadcastId)+"&payment_stage="+encodeURIComponent(currentPaymentStage)+(currentPaymentExtensionId?"&payment_extension="+encodeURIComponent(currentPaymentExtensionId):"");
  const result=!currentPaymentNeedsCard
   ?await stripeClient.handleNextAction({clientSecret:currentPaymentClientSecret})
   :await stripeClient.confirmPayment({elements:stripeElements,confirmParams:{return_url:returnUrl},redirect:"if_required"});
  if(result.error)throw new Error(result.error.message||"The card payment could not be completed.");
  if(result.paymentIntent?.status!=="succeeded")throw new Error("Stripe has not confirmed the payment yet. Please follow any bank verification prompt and try again.");
  message.textContent="Stripe accepted the payment. Waiting for the signed payment confirmation…";
  if(currentPaymentStage==="extension"){
   const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(currentPaymentBroadcastId)+"/extension-confirm",{
    method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
    body:JSON.stringify({extensionId:currentPaymentExtensionId})
   });
   const confirmation=await response.json();if(!response.ok)throw new Error(confirmation.error||"Could not apply the paid extension.");
   message.textContent="Your paid extension is confirmed. The new broadcast deadline is "+new Date(confirmation.hardDeadlineAt).toLocaleTimeString()+".";
  }else{
   await waitForPaymentConfirmation(currentPaymentBroadcastId,currentPaymentStage);
   message.textContent=currentPaymentStage==="initial"
    ?"Your $2.50 initial payment is confirmed. You can now prepare your broadcast and open the host studio."
     :"Your final duration payment is confirmed. Thank you.";
  }
  message.classList.remove("error");message.classList.add("success");
  await loadDrafts();
 }catch(error){
  message.classList.remove("success");message.classList.add("error");
  message.textContent=error.message||"Payment could not be confirmed.";
 }finally{button.disabled=false}
});

async function beginExtensionPayment(broadcastId,button){
 if(!confirm("Add 30 minutes to this live broadcast for an additional $2.50? The charge is made now and counts toward your final duration total."))return;
 const panel=$("payment-panel"),message=$("payment-message"),form=$("stripe-payment-form"),payButton=$("pay-button");
 button.disabled=true;message.classList.remove("hidden","success");message.textContent="Preparing the paid extension…";
 panel.classList.remove("hidden");$("payment-element").replaceChildren();form.classList.add("hidden");
 try{
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/extension-session",{
   method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
   body:JSON.stringify({extensionMs:30*60*1000,idempotencyKey:"wf-ext-"+crypto.randomUUID(),consent:true})
  });
  const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not prepare the extension payment.");
  if(data.status==="succeeded"){message.classList.add("success");message.textContent="The extension is already confirmed.";await loadDrafts();return}
  if(data.status==="processing"){message.classList.add("success");message.textContent=data.message||"Stripe is processing this payment. Do not pay again.";await loadDrafts();return}
  if(typeof window.Stripe!=="function")throw new Error("Secure card checkout did not load. Refresh the page and try again.");
  stripeClient=window.Stripe(data.publishableKey);
  currentPaymentClientSecret=data.clientSecret;currentPaymentBroadcastId=broadcastId;
  currentPaymentStage="extension";currentPaymentExtensionId=data.extensionId;
  currentPaymentNeedsCard=data.status!=="requires_action";
  stripeElements=currentPaymentNeedsCard?stripeClient.elements({clientSecret:data.clientSecret}):null;
  if(stripeElements)stripeElements.create("payment").mount("#payment-element");
  $("payment-heading").textContent="Pay for 30 more minutes";
  $("payment-intro").textContent="Confirm the additional $2.50 card payment securely with Stripe. Your broadcast deadline changes only after Stripe confirms payment.";
  payButton.textContent=currentPaymentNeedsCard?"Pay $2.50 extension":"Complete secure verification";
  payButton.disabled=false;form.classList.remove("hidden");message.classList.add("hidden");
  panel.scrollIntoView({behavior:"smooth",block:"start"});
 }catch(error){
  message.classList.remove("hidden","success");message.classList.add("error");
  message.textContent=error.message||"Could not prepare the paid extension.";
 }finally{button.disabled=false}
}
async function beginFinalPayment(broadcastId,button){
 const panel=$("payment-panel"),message=$("payment-message"),form=$("stripe-payment-form"),payButton=$("pay-button");
 button.disabled=true;message.classList.add("hidden");panel.classList.remove("hidden");
 $("payment-element").replaceChildren();message.textContent="Preparing secure final-payment verification…";
 try{
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/final-payment-session",{credentials:"same-origin",cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not prepare final-payment verification.");
  if(typeof window.Stripe!=="function")throw new Error("Secure card checkout did not load. Refresh the page and try again.");
  stripeClient=window.Stripe(data.publishableKey);
  currentPaymentClientSecret=data.clientSecret;
  $("payment-element").replaceChildren();
  currentPaymentBroadcastId=broadcastId;currentPaymentStage="final_balance";currentPaymentExtensionId=null;
  if(data.status==="succeeded"||data.status==="processing"){
   stripeElements=null;currentPaymentNeedsCard=false;form.classList.add("hidden");
   message.classList.remove("hidden","error","success");
   message.textContent=data.status==="succeeded"
    ?"Stripe already reports this payment as successful. Waiting for the signed confirmation to reach Weekday Farbrengen. Do not pay again."
    :"Stripe is processing this payment. Waiting for the signed confirmation to reach Weekday Farbrengen. Do not pay again.";
   await waitForPaymentConfirmation(broadcastId,"final_balance");
   message.classList.remove("error");message.classList.add("success");
   message.textContent="Your final duration payment is confirmed. Thank you.";
   await loadDrafts();
   return;
  }
  if(data.status!=="requires_payment_method"&&data.status!=="requires_action"&&data.status!=="requires_confirmation"){
   throw new Error("Stripe returned an unexpected payment state. Do not submit another payment; refresh your livestream drafts or contact support.");
  }
  currentPaymentNeedsCard=typeof data.needsCard==="boolean"?data.needsCard:data.status!=="requires_action";
  stripeElements=currentPaymentNeedsCard?stripeClient.elements({clientSecret:data.clientSecret}):null;
  if(stripeElements)stripeElements.create("payment").mount("#payment-element");
  $("payment-heading").textContent="Verify final duration payment";
  $("payment-intro").textContent=currentPaymentNeedsCard
   ?"The previous card could not complete the remaining balance of "+money(data.amountCents)+". Enter another card securely below."
   :"Your bank requires an additional security check for the remaining livestream balance of "+money(data.amountCents)+".";
  payButton.textContent=currentPaymentNeedsCard?"Pay remaining balance":"Complete secure verification";payButton.disabled=false;form.classList.remove("hidden");
  message.classList.add("hidden");panel.scrollIntoView({behavior:"smooth",block:"start"});
 }catch(error){
  message.classList.remove("hidden","success");message.classList.add("error");
  message.textContent=error.message||"Could not prepare final-payment verification.";
 }finally{button.disabled=false}
}
async function waitForPaymentConfirmation(broadcastId,stage){
 for(let attempt=0;attempt<20;attempt++){
  const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/payment-status",{credentials:"same-origin",cache:"no-store"});
  const data=await response.json();
  if(response.ok&&((stage==="initial"&&data.initialPaymentStatus==="succeeded")||(stage==="final_balance"&&data.finalPaymentStatus==="succeeded")))return data;
  if(response.ok&&((stage==="initial"&&data.initialPaymentStatus==="failed")||(stage==="final_balance"&&data.finalPaymentStatus==="failed"&&!data.finalPaymentRequiresAction)))throw new Error("The payment was not completed. Please review your card details or contact your bank.");
  await new Promise(resolve=>setTimeout(resolve,2000));
 }
 throw new Error("Stripe accepted the payment, but the server confirmation is still pending. Do not pay again; refresh your drafts in a moment.");
}


async function recoverPaymentRedirect(){
 const params=new URLSearchParams(location.search);
 const clientSecret=params.get("payment_intent_client_secret");
 const broadcastId=params.get("payment_broadcast");
 const stage=params.get("payment_stage");
 const extensionId=params.get("payment_extension");
 if(!clientSecret||!broadcastId||!["initial","final_balance","extension"].includes(stage)||(stage==="extension"&&!/^[0-9a-f-]{36}$/i.test(extensionId||"")))return;
 const panel=$("payment-panel"),message=$("payment-message");
 panel.classList.remove("hidden");message.classList.remove("hidden","error","success");
 message.textContent="Checking your bank verification result…";
 try{
  const statusResponse=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/payment-status",{credentials:"same-origin",cache:"no-store"});
  const status=await statusResponse.json();
  if(!statusResponse.ok||!status.publishableKey)throw new Error(status.error||"Could not verify your payment.");
  stripeClient=window.Stripe(status.publishableKey);
  const retrieved=await stripeClient.retrievePaymentIntent(clientSecret);
  if(retrieved.error)throw new Error(retrieved.error.message||"Could not retrieve the payment result.");
  if(retrieved.paymentIntent?.status!=="succeeded")throw new Error("Your bank verification has not completed the payment. Please use the payment recovery button in your draft list.");
  currentPaymentBroadcastId=broadcastId;currentPaymentStage=stage;currentPaymentClientSecret=clientSecret;currentPaymentExtensionId=extensionId;
  if(stage==="extension"){
   const response=await fetch("/api/livestream/broadcasts/"+encodeURIComponent(broadcastId)+"/extension-confirm",{
    method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
    body:JSON.stringify({extensionId})
   });
   const confirmation=await response.json();if(!response.ok)throw new Error(confirmation.error||"Could not apply the paid extension.");
   message.textContent="Your paid extension is confirmed. New deadline: "+new Date(confirmation.hardDeadlineAt).toLocaleTimeString()+".";
  }else{
   await waitForPaymentConfirmation(broadcastId,stage);
   message.textContent=stage==="initial"?"Your $2.50 initial payment is confirmed. Broadcast-provider setup is the next step; no broadcast has started.":"Your final duration payment is confirmed. Thank you.";
  }
  message.classList.add("success");await loadDrafts();
 }catch(error){
  message.classList.add("error");message.textContent=error.message||"Payment verification is still pending.";
 }finally{
  params.delete("payment_intent");params.delete("payment_intent_client_secret");params.delete("redirect_status");params.delete("payment_broadcast");params.delete("payment_stage");params.delete("payment_extension");
  const query=params.toString();history.replaceState({},document.title,location.pathname+(query?"?"+query:"")+location.hash);
 }
}

async function init(){
 try{
  const response=await fetch("/api/media/session",{credentials:"same-origin"});
  const data=await response.json();
  if(!data.authenticated){status.textContent="New hosts can create one Weekday Farbrengen account; existing hosts use the same login for circles, livestreams, and media. ";const link=document.createElement("a");link.href="/media-account.html";link.textContent="Create or sign in to your account";status.append(link);return}
  status.textContent="Signed in. Your livestream will use this same account.";
  form.classList.remove("hidden");
  await Promise.all([loadCircles(),loadDrafts()]);
  await recoverPaymentRedirect();
  // Keep payment and refund notices current while the host account page is open.
  window.setInterval(()=>loadDrafts().catch(()=>{}),15000);
 }catch(error){status.textContent=error.message||"Could not load your account. Please refresh and try again."}
}
visibility.addEventListener("change",()=>{updateVisibility();invalidatePreflight()});
for(const field of [durationHours,durationMinutes])field.addEventListener("change",()=>{updateDuration();invalidatePreflight()});
for(const id of ["circle","recording","ack-automatic-end","authorize-charge","scheduled-start"]){
 $(id).addEventListener("change",invalidatePreflight);
}
form.addEventListener("submit",async event=>{
 event.preventDefault();invalidatePreflight();
 result.classList.remove("hidden","error","success");result.textContent="Checking your setup…";preflightButton.disabled=true;
 try{
  if(!circlesLoaded&&visibility.value==="public")await loadCircles();
  const maxDurationMs=selectedDurationMs();
  if(maxDurationMs===null)throw new Error("Choose a duration from 30 minutes up to 12 hours, in 30-minute increments.");
  const acknowledgedEnd=$("ack-automatic-end").checked;
  const scheduledInput=$("scheduled-start").value;
  const payload={
   visibility:visibility.value,
   scheduledStartAt:scheduledInput?new Date(scheduledInput).toISOString():null,
   circleId:visibility.value==="public"?circle.value:null,
   recordingChoice:$("recording").value,
   maxDurationMs,
   acknowledgedAutomaticEnd:acknowledgedEnd,
   acknowledgedLongerDuration:maxDurationMs>6*60*60*1000&&acknowledgedEnd,
   authorizeFinalCharge:$("authorize-charge").checked,
   maximumChargeCents:chargeCents(maxDurationMs)
  };
  const response=await fetch("/api/livestream/preflight",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
  const data=await response.json();
  if(!response.ok){
   result.classList.add("error");
   result.textContent=data.error||"The setup could not be validated.";
   if(data.estimatedRecordingBytes)result.textContent+="\\nEstimated recording space needed: "+formatBytes(data.estimatedRecordingBytes)+".";
   if(data.recordingStorage)result.textContent+="\\nAvailable: "+formatBytes(data.recordingStorage.availableBytes)+".";
   if(data.shortfallBytes)result.textContent+="\\nAdditional space needed: "+formatBytes(data.shortfallBytes)+".";
   result.textContent+="\\nRequest another 2 GB from your media account: /media-account.html";
   return;
  }
  lastValidatedPayload=payload;draftIdempotencyKey=crypto.randomUUID();
  const reviewLines=["Your choices are valid.","","Your setup:"];
  reviewLines.push("Visibility: "+(payload.visibility==="private"?"Private — only people with the private link":"Public — listed on the Livestream page"));
  reviewLines.push("Schedule: "+(payload.scheduledStartAt?"Starts "+new Date(payload.scheduledStartAt).toLocaleString():"No scheduled start — you can start when ready"));
  const recordingLabels={none:"Do not record or save",private:"Save privately to your media library",public:"Save publicly"};
  reviewLines.push("Recording: "+recordingLabels[payload.recordingChoice]);
  reviewLines.push("Maximum duration: "+formatDuration(payload.maxDurationMs));
  reviewLines.push("","Estimated checkout amounts:");
  reviewLines.push("Initial payment at checkout: "+money(data.quote.initialPaymentCents));
  reviewLines.push("Maximum total charge: "+money(data.quote.maximumAuthorizedChargeCents));
  reviewLines.push("These are estimates only. No payment will be taken now.");
  if(payload.recordingChoice!=="none"){
   reviewLines.push("","Recording storage:");
   reviewLines.push("Estimated space needed: "+formatBytes(data.estimatedRecordingBytes)+".");
   if(data.recordingStorage)reviewLines.push("Available hosted media space: "+formatBytes(data.recordingStorage.availableBytes)+" of "+formatBytes(data.recordingStorage.quotaBytes)+".");
   reviewLines.push("The completed recording will be checked against your storage allowance before it is imported.");
  }
  if(data.paymentAvailable){
   reviewLines.push("",data.message);
   result.classList.add("success");
   saveDraftButton.classList.remove("hidden");
  }else{
   reviewLines.push("","Paid checkout is not ready yet.");
   reviewLines.push("You can review this "+(payload.visibility==="private"?"private":"public")+" livestream setup, but you cannot save a draft or start a broadcast until paid checkout and the required broadcast providers are verified.");
   result.classList.remove("success");
   result.classList.add("error");
   saveDraftButton.classList.add("hidden");
  }
  result.textContent=reviewLines.join("\n");
 }catch(error){result.classList.add("error");result.textContent=error.message||"Could not validate setup."}
 finally{preflightButton.disabled=false}
});
saveDraftButton.addEventListener("click",async()=>{
 if(!lastValidatedPayload||!draftIdempotencyKey)return;
 saveDraftButton.disabled=true;result.classList.remove("hidden","error","success");result.textContent="Saving your draft…";
 try{
  const response=await fetch("/api/livestream/drafts",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","idempotency-key":draftIdempotencyKey},body:JSON.stringify(lastValidatedPayload)});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not save draft.");
  result.classList.add("success");result.textContent=data.message;
  if(data.estimatedRecordingBytes)result.textContent+="\\nStorage reserved for this draft: "+formatBytes(data.estimatedRecordingBytes)+".";
  if(data.recordingStorage)result.textContent+="\\nRemaining hosted media space: "+formatBytes(data.recordingStorage.availableBytes)+".";
  result.textContent+="\\nDraft ID: "+data.draft.id;
  invalidatePreflight();await loadDrafts();
 }catch(error){result.classList.add("error");result.textContent=error.message||"Could not save draft."}
 finally{saveDraftButton.disabled=false}
});
updateVisibility();updateDuration();updateScheduleLimits();setInterval(updateScheduledCountdowns,1000);init();