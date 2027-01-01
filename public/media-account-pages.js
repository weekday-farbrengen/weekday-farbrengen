(()=>{
  const params=new URLSearchParams(location.search);
  const requested=params.get("section")||"overview";
  const page=["overview","access","recordings","billing","issues"].includes(requested)?requested:"overview";
  const config={
    overview:["Your media account","Your hosted media account, recordings, and livestream setup at a glance."],
    access:["Sign in & access","Manage access to your hosted media account."],
    recordings:["Your recordings","Upload, play, download, rename, and manage the privacy of your hosted recordings."],
    billing:["Storage & billing","Review storage usage, capacity requests, and hosted-storage billing."],
    issues:["Report an issue","Send a request to the Weekday Farbrengen administrators and track its status."]
  };
  const hero=document.querySelector(".media-account-content > .record-hero");
  if(hero){hero.querySelector("h1").textContent=config[page][0];hero.querySelector(".lead").textContent=config[page][1]}
  const hub=document.getElementById("media-category-hub");
  if(hub)hub.hidden=page!=="overview";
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
  if(livestream)livestream.hidden=page!=="overview";
  if(support)support.hidden=page!=="access";
  document.body.dataset.mediaPage=page;
  fetch("/api/media/session",{credentials:"same-origin",cache:"no-store"}).then(r=>r.ok?r.json():null).then(session=>{if(!session?.authenticated&&page!=="access")location.replace("/media-account.html?section=access")}).catch(()=>{if(page!=="access")location.replace("/media-account.html?section=access")});
})();
