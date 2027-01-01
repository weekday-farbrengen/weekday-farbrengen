(()=>{
const list=document.getElementById("public-media-list");
const status=document.getElementById("public-media-status");
const more=document.getElementById("public-media-more");
let cursor=null,loading=false;
const bytes=value=>{if(value<1e6)return Math.round(value/1e3)+" KB";if(value<1e9)return (value/1e6).toFixed(1)+" MB";return (value/1e9).toFixed(2)+" GB"};
function card(item){
 const article=document.createElement("article");article.className="public-media-card";
 const title=document.createElement("h2");title.textContent=item.display_name;article.append(title);
 const meta=document.createElement("p");meta.className="public-media-meta";meta.textContent=bytes(item.size_bytes)+" · "+new Date(item.created_at).toLocaleDateString();article.append(meta);
 if(item.content_type.startsWith("video/")){const player=document.createElement("video");player.controls=true;player.preload="metadata";player.playsInline=true;player.src=item.content_url;article.append(player)}
 else if(item.content_type.startsWith("audio/")){const player=document.createElement("audio");player.controls=true;player.preload="none";player.src=item.content_url;article.append(player)}
 const link=document.createElement("a");link.href=item.content_url+"?download=1";link.textContent="Download recording";link.className="public-media-download";article.append(link);
 return article;
}
async function load(append=false){
 if(loading)return;loading=true;more.disabled=true;
 if(!append){status.textContent="Loading public recordings…";list.replaceChildren()}
 try{
  const url="/api/media/public"+(append&&cursor?"?cursor="+encodeURIComponent(cursor):"");
  const response=await fetch(url,{credentials:"same-origin",cache:"no-store"});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"Public recordings could not be loaded.");
  for(const item of data.items||[])list.append(card(item));
  cursor=data.nextCursor||null;more.hidden=!cursor;
  status.textContent=list.children.length?list.children.length+" public recording"+(list.children.length===1?"":"s")+" shown.":"No public recordings have been shared yet.";
 }catch(error){status.textContent=error.message}
 finally{loading=false;more.disabled=false}
}
more.addEventListener("click",()=>load(true));
load();
})();