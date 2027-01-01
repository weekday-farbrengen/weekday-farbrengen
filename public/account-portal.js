(()=>{
const links=[...document.querySelectorAll("[data-account-target]")];
const valid=["overview","credentials","circles","media","livestreams"];
const requested=new URLSearchParams(location.search).get("section")||"overview";
const page=valid.includes(requested)?requested:"overview";
const targets={overview:"account-overview",credentials:"account-credentials",circles:"account-circles-section",media:"account-media-section",livestreams:"account-livestreams-section"};
for(const section of document.querySelectorAll("[data-account-page]"))section.hidden=section.dataset.accountPage!==page;
for(const link of links){
const active=link.getAttribute("href")===("/account.html?section="+page);
link.classList.toggle("active",active);
if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
}
const heading=document.querySelector(".account-heading h1");
if(heading&&page!=="overview")heading.textContent=({credentials:"Sign-in & security",circles:"Circles I manage",media:"Hosted Media",livestreams:"Livestream activity"})[page];
const menu=document.querySelector(".account-mobile-nav");
if(menu){const active=menu.querySelector('[href="/account.html?section='+page+'"]');if(active)active.setAttribute("aria-current","page")}
})();