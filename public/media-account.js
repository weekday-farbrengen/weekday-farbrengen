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
