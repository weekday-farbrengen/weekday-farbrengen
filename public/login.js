const $=s=>document.querySelector(s);
async function api(path,options={}){const r=await fetch(path,{...options,credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json",...(options.headers||{})}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||"Request failed");return d}
const form=$("#login-form"),status=$("#login-status");
async function check(){const s=await api("/api/account/session");if(s.authenticated){location.replace("/account.html");return true}return false}
async function complete(){const token=new URLSearchParams(location.hash.slice(1)).get("token");if(!token)return false;history.replaceState(null,"",location.pathname);$("#login-request").hidden=true;$("#login-complete").hidden=false;try{await api("/api/account/auth/complete",{method:"POST",body:JSON.stringify({token})});$("#login-complete-status").textContent="Signed in. Opening your account…";location.replace("/account.html");return true}catch(e){$("#login-request").hidden=false;$("#login-complete").hidden=true;status.textContent=e.message;return true}}
const createForm=$("#create-account-form"),createStatus=$("#create-account-status");
createForm?.addEventListener("submit",async e=>{
 e.preventDefault();if(!createForm.reportValidity())return;
 const button=$("#create-account-submit");button.disabled=true;createStatus.textContent="Creating your account and sending a verification link…";
 try{const d=await api("/api/account/auth/request",{method:"POST",body:JSON.stringify({email:$("#create-account-email").value})});createStatus.textContent=d.message||"If this address can receive a sign-in link, an email will arrive shortly. Open it to verify your address and finish creating your account."}
 catch(error){createStatus.textContent=error.message}
 finally{button.disabled=false}
});
form.addEventListener("submit",async e=>{e.preventDefault();if(!form.reportValidity())return;const b=$("#login-submit");b.disabled=true;status.textContent="Sending your sign-in link…";try{const d=await api("/api/account/auth/request",{method:"POST",body:JSON.stringify({email:$("#login-email").value})});status.textContent=d.message||"Check your email."}catch(e){status.textContent=e.message}finally{b.disabled=false}});
complete().then(done=>{if(!done)check().catch(()=>{})});
const passwordRegisterForm=$("#password-register-form"),passwordRegisterStatus=$("#password-register-status");
passwordRegisterForm?.addEventListener("submit",async e=>{e.preventDefault();if(!passwordRegisterForm.reportValidity())return;const button=$("#password-register-submit");button.disabled=true;passwordRegisterStatus.textContent="Creating your account…";try{await api("/api/account/auth/register-password",{method:"POST",body:JSON.stringify({username:$("#register-username").value,password:$("#register-password").value})});passwordRegisterStatus.textContent="Account created. Opening your account…";location.replace("/account.html")}catch(error){passwordRegisterStatus.textContent=error.message}finally{button.disabled=false}});
