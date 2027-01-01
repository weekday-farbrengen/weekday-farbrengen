(()=>{
  const allowed=["access","recordings","billing","issues"];
  const params=new URLSearchParams(location.search);
  const requested=params.get("section")||"recordings";
  const page=allowed.includes(requested)?requested:"recordings";
  const config={access:["Sign-in & access","Manage your hosted-media sign-in and connect your account."],recordings:["Media library","Upload, play, download, and manage recordings stored in your media library."],billing:["Storage & billing","Review your storage allowance, subscription, and payment settings."],issues:["Help & support","Contact the Weekday Farbrengen team and track your account support requests."]};
  const hero=document.querySelector(".media-account-content > .record-hero");
  if(hero){hero.querySelector("h1").textContent=config[page][0];hero.querySelector(".lead").textContent=config[page][1]}
  const access=document.getElementById("media-request-panel"),session=document.getElementById("media-session-panel");
  const library=document.getElementById("media-library-panel"),billing=document.getElementById("media-billing-panel"),issues=document.getElementById("media-issue-panel");
  const privacy=document.querySelector(".media-account-content .record-privacy"),support=document.querySelector(".media-account-content .record-support"),hub=document.getElementById("media-category-hub");
  if(hub)hub.hidden=true;
  if(library)library.hidden=page!=="recordings";if(billing)billing.hidden=page!=="billing";if(issues)issues.hidden=page!=="issues";
  if(privacy)privacy.hidden=page!=="recordings";if(support)support.hidden=page!=="access";
  document.body.dataset.mediaPage=page;
  document.querySelectorAll("[data-media-page]").forEach(link=>{const active=link.dataset.mediaPage===page;link.classList.toggle("active",active);if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current")});
  fetch("/api/media/session",{credentials:"same-origin",cache:"no-store"}).then(r=>r.ok?r.json():null).then(result=>{if(!result?.authenticated){if(page!=="access")location.replace("/media-account.html?section=access");return}if(access)access.hidden=true;if(session)session.hidden=false}).catch(()=>{if(page!=="access")location.replace("/media-account.html?section=access")});
})();
