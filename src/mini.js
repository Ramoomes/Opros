// No member data leaves the Worker without owner-authenticated Telegram initData.
async function sign(key,text){
  const enc=new TextEncoder();
  return new Uint8Array(await crypto.subtle.sign("HMAC",await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["sign"]),enc.encode(text)));
}
export async function verifyInitData(raw,token,owner){
  try{
    if(typeof raw!=="string"||!raw||raw.length>12000)return false;
    const p=new URLSearchParams(raw),entries=[...p.entries()];
    if(new Set(entries.map(([k])=>k)).size!==entries.length)return false;
    const hash=p.get("hash"),time=Number(p.get("auth_date")),now=Math.floor(Date.now()/1000);
    if(!/^[a-f0-9]{64}$/.test(hash||"")||!Number.isInteger(time)||time<now-3600||time>now+60)return false;
    const check=entries.filter(([k])=>k!=="hash").sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
    const secret=await sign(new TextEncoder().encode("WebAppData"),token);
    const actual=Array.from(await sign(secret,check),b=>b.toString(16).padStart(2,"0")).join("");
    let diff=0;for(let i=0;i<64;i++)diff|=hash.charCodeAt(i)^actual.charCodeAt(i);
    return !diff&&String(JSON.parse(p.get("user")).id)===String(owner);
  }catch{return false;}
}
export function normalizeRoster(obj,env){
  if(!obj||obj.schema!==1||!/^(-100)\d+$/.test(String(obj.chatId))||typeof obj.title!=="string"||!Array.isArray(obj.users)||obj.users.length<1||obj.users.length>250)throw new Error("Некорректный формат списка.");
  if([env.ROSTER_CHAT_ID,env.TARGET_CHAT_ID].some(id=>id&&String(obj.chatId)!==String(id)))throw new Error("Список относится к другой группе.");
  const ids=new Set(),cut=(x,n)=>Array.from(x).slice(0,n).join("");
  const users=obj.users.map(u=>{
    if(!Number.isSafeInteger(u.id)||u.id<=0||ids.has(u.id)||typeof u.name!=="string"||typeof u.username!=="string")throw new Error("Некорректный участник или дубликат.");
    ids.add(u.id);
    const name=cut(u.name.trim(),100)||"Участник "+u.id,username=/^[a-zA-Z0-9_]{1,64}$/.test(u.username)?u.username:"",photo=u.photo||null;
    if(photo!==null&&(typeof photo!=="string"||photo.length>18000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)))throw new Error("Некорректная фотография.");
    return {id:u.id,name,username,text:cut([name,username?"@"+username:""].filter(Boolean).join(" · "),100),photo};
  });
  const result={chatId:String(obj.chatId),title:cut(obj.title,100),importedAt:new Date().toISOString(),version:crypto.randomUUID(),users};
  if(new TextEncoder().encode(JSON.stringify(result)).length>1900000)throw new Error("Слишком большой список.");
  return result;
}
export const miniPage=String.raw`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Участники RUABE</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
:root{color-scheme:light dark;--bg:var(--tg-theme-bg-color,#fff);--fg:var(--tg-theme-text-color,#20242b);--hint:var(--tg-theme-hint-color,#777);--accent:var(--tg-theme-button-color,#2786d9);--secondary:var(--tg-theme-secondary-bg-color,#edf0f4)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px system-ui,-apple-system,sans-serif}header{position:sticky;top:0;z-index:2;background:var(--bg);padding:16px 16px 10px}h1{font-size:21px;margin:0 0 5px}#status{font-size:13px;color:var(--hint);margin:0 0 12px}input{width:100%;border:0;border-radius:12px;background:var(--secondary);padding:12px;color:var(--fg);font:inherit}#list{padding:0 12px 104px}.person{display:flex;align-items:center;gap:12px;width:100%;border:0;border-bottom:1px solid var(--secondary);padding:11px 4px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}.avatar{width:48px;height:48px;flex:none;border-radius:50%;object-fit:cover;background:var(--secondary);display:grid;place-items:center;font-weight:700;color:var(--hint)}.identity{flex:1;min-width:0}.name,.username{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.username{font-size:13px;color:var(--hint);margin-top:3px}.check{width:24px;height:24px;border:2px solid var(--hint);border-radius:50%;flex:none;display:grid;place-items:center;color:white}.person[aria-pressed=true] .check{background:var(--accent);border-color:var(--accent)}footer{position:fixed;bottom:0;left:0;right:0;padding:12px 16px calc(12px + env(safe-area-inset-bottom));background:var(--bg);border-top:1px solid var(--secondary)}#save{width:100%;border:0;border-radius:12px;padding:14px;background:var(--accent);color:var(--tg-theme-button-text-color,#fff);font:600 16px system-ui}#save:disabled{opacity:.45}#note{font-size:13px;color:var(--hint);padding:10px 16px;white-space:pre-wrap}
</style></head><body><header><h1 id="title">Участники RUABE</h1><p id="status">Загрузка списка…</p><input id="search" type="search" placeholder="Имя или @username" autocomplete="off" disabled></header><div id="note" role="status"></div><main id="list"></main><footer><button id="save" disabled>Подтвердить выбор</button></footer>
<script>
const tg=window.Telegram?.WebApp,el=id=>document.getElementById(id);let model=null,selected=new Set(),saving=false;
function error(message){el("note").textContent=message;}
async function api(action,extra={}){const r=await fetch("/mini/api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({initData:tg?.initData||"",action,...extra})});const j=await r.json();if(!r.ok||j.error)throw Error(j.error||"Ошибка соединения");return j;}
function counter(){el("save").textContent="Подтвердить выбор ("+(selected.size+model.external)+"/12)";el("save").disabled=saving;}
function render(){
 if(!model)return;
 const q=el("search").value.toLocaleLowerCase().trim().replace(/^@/,""),list=el("list");list.replaceChildren();
 const users=model.users.filter(u=>!q||(u.name+" "+u.username).toLocaleLowerCase().includes(q)).sort((a,b)=>a.name.localeCompare(b.name,"ru"));
 for(const u of users){
  const b=document.createElement("button");b.type="button";b.className="person";b.setAttribute("aria-pressed",String(selected.has(u.id)));
  const avatar=document.createElement(u.photo?"img":"span");avatar.className="avatar";if(u.photo){avatar.src=u.photo;avatar.alt="";avatar.loading="lazy";}else{avatar.textContent=Array.from(u.name)[0]?.toUpperCase()||"?";}
  const identity=document.createElement("span");identity.className="identity";const name=document.createElement("span");name.className="name";name.textContent=u.name;const tag=document.createElement("span");tag.className="username";tag.textContent=u.username?"@"+u.username:"Без username";identity.append(name,tag);
  const check=document.createElement("span");check.className="check";check.textContent=selected.has(u.id)?"✓":"";
  b.append(avatar,identity,check);b.onclick=()=>{if(saving)return;if(selected.has(u.id))selected.delete(u.id);else if(selected.size+model.external<12)selected.add(u.id);else{error("Максимум 12 кандидатов. Сними другой выбор.");return;}error("");b.setAttribute("aria-pressed",String(selected.has(u.id)));check.textContent=selected.has(u.id)?"✓":"";counter();};list.append(b);
 }
 if(!users.length){const p=document.createElement("p");p.textContent="Никого не найдено";list.append(p);}counter();
}
el("search").addEventListener("input",render);
el("save").onclick=async()=>{if(!model||saving)return;saving=true;counter();error("");try{await api("save",{ids:[...selected],request:model.request,version:model.version});tg.close();}catch(e){error(e.message);saving=false;counter();}};
(async()=>{try{if(!tg?.initData)throw Error("Открой приложение через кнопку в личном чате бота.");tg.ready();tg.expand();model=await api("load");selected=new Set(model.selected);el("title").textContent=model.group;el("status").textContent=model.users.length+" участников · импорт "+new Date(model.importedAt).toLocaleDateString("ru-RU")+(model.external?" · вне списка выбрано: "+model.external:"");el("search").disabled=false;render();}catch(e){el("status").textContent="Список недоступен";error(e.message);}})();
</script></body></html>`;
