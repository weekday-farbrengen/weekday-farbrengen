(()=>{
  const links=[...document.querySelectorAll("[data-media-page]")];
  const params=new URLSearchParams(location.search);
  const requested=params.get("section")||"overview";
  const page=["overview","access","recordings","billing","issues"].includes(requested)?requested:"overview";
  for(const link of links){
    const active=link.dataset.mediaPage===page;
    link.classList.toggle("active",active);
    if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
  }
  fetch("/api/media/session",{credentials:"same-origin",cache:"no-store"})
    .then(r=>r.ok?r.json():null)
    .then(session=>{
      const authenticated=!!session?.authenticated;
      for(const link of links){
        if(link.hasAttribute("data-media-auth-only"))link.hidden=!authenticated;
        if(link.hasAttribute("data-media-guest-only"))link.hidden=authenticated;
      }
    }).catch(()=>{
      for(const link of links)if(link.hasAttribute("data-media-auth-only"))link.hidden=true;
    });
})();