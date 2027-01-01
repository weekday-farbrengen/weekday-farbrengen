(()=>{
  const params=new URLSearchParams(location.search);
  const requested=params.get("section")||"recordings";
  const page=["overview","access","recordings","billing","issues"].includes(requested)?(requested==="overview"?"recordings":requested):"recordings";
  const config={
    overview:["Media library","Access and manage recordings stored in your media library."],
    access:["Sign in & access","Manage access to your hosted media account."],
    recordings:["Media library","Upload, play, download, rename, and manage the privacy of recordings stored in your media library."],
    billing:["Storage & billing","Review storage usage, capacity requests, and hosted-storage billing."],
    issues:["Help & support","Get help with your account, media library, storage, or livestreams and track your requests."]
  };
  const hero=document.querySelector(".media-account-content > .record-hero");
  if(hero){hero.querySelector("h1").textContent=config[page][0];hero.querySelector(".lead").textContent=config[page][1]}
  const hub=document.getElementById("media-category-hub");
  if(hub)hub.hidden=true;
  const request=document.getElementById("media-request-panel");
  const library=document.getElementById("media-library-panel");
  const billing=document.getElementById("media-billing-panel");
  const issues=document.getElementById("media-issue-panel");
  const session=document.getElementById("media-session-panel");
  const livestream=session?.querySelector(":scope > .record-result");
  const support=document.querySelector(".media-account-content .record-support");
  const showAccountSummary=page==="overview"||page==="access";
  const accountSummary=[session?.querySelector(":scope > h2"),session?.querySelector(":scope > p:nth-of-type(1)"),session?.querySelector(":scope > p:nth-of-type(2)"),document.getElementById("media-account-intro")];
  for(const element of accountSummary)if(element)element.hidden=!showAccountSummary;
  if(request)request.hidden=page!=="access";
  if(library)library.hidden=page!=="recordings";
  if(billing)billing.hidden=page!=="billing";
  if(issues)issues.hidden=page!=="issues";
  if(livestream)livestream.hidden=true;
  if(support)support.hidden=page!=="access";
  document.body.dataset.mediaPage=page;
  document.querySelectorAll("[data-media-page]").forEach(link=>{const active=link.dataset.mediaPage===page||(page==="access"&&link.dataset.mediaPage==="recordings");link.classList.toggle("active",active);if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current")});
  const heading=document.querySelector(".account-heading h1");if(heading)heading.textContent=config[page][0];
  fetch("/api/media/session",{credentials:"same-origin",cache:"no-store"}).then(r=>r.ok?r.json():null).then(session=>{if(!session?.authenticated&&page!=="access")location.replace("/media-account.html?section=access")}).catch(()=>{if(page!=="access")location.replace("/media-account.html?section=access")});
})();
