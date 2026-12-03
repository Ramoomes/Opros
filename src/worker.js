// Opros: owner-only native Telegram polls. No group update handlers.
import {miniPage,verifyInitData,normalizeRoster} from "./mini.js";
const APP_BUTTON="👥 Участники RUABE";
const APP_URL="https://opros.ordo-bot.workers.dev/mini";
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const rawPhoto=v=>typeof v==="string"&&v.startsWith("data:image/jpeg;base64,");
const B={start:"➕ Новый опрос",add:"👥 Выбрать кандидатов",preview:"👁 Предпросмотр",publish:"🚀 Опубликовать",private:"📥 Создать в ЛС",cancel:"❌ Отменить",clear:"🗑 Очистить кандидатов",skip:"Без описания",topic:"📍 Подчат",back:"Назад",anon:"Анонимность",multi:"Несколько ответов",shuffle:"Перемешивание",hide:"Скрыть результаты",duration:"⏱ Срок голосования",cover:"🖼 Добавить картинку",replaceCover:"🔄 Заменить картинку",removeCover:"🗑 Удалить картинку"};
const fresh=()=>({stage:"idle",question:"",description:"",cover:null,users:[],anonymous:true,multiple:false,shuffle:false,hide:false,seconds:0,thread:null,request:0});
const count=s=>Array.from(s).length;
const cut=(s,n)=>Array.from(s).slice(0,n).join("");
const row=(...items)=>items.map(text=>({text}));
const kb=(rows)=>({keyboard:rows,resize_keyboard:true,is_persistent:true});
const remove={remove_keyboard:true};
const randomId=()=>crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
const safeId=s=>/^-100\d+$/.test(String(s||""))||/^-\d+$/.test(String(s||""));
function candidate(u){
  const name=[u.first_name,u.last_name].filter(Boolean).join(" ").trim();
  const tag=u.username?"@"+u.username:"";
  const text=cut([name,tag].filter(Boolean).join(" · ")||"Участник "+u.user_id,100);
  const photos=u.photo||[];
  const photo=[...photos].sort((a,b)=>b.width*b.height-a.width*a.height)[0]?.file_id;
  return {id:u.user_id,text,photo:photo||null};
}
function pollPayload(d,chat,closed=false,thread=null){
  return {chat_id:chat,question:d.question,description:d.description,...(d.cover?{media:{type:"photo",media:d.cover}}:{}),options:d.users.map(u=>({text:u.text,...(u.photo?{media:{type:"photo",media:u.photo}}:{})})),type:"regular",is_anonymous:d.anonymous,allows_multiple_answers:d.multiple,shuffle_options:d.shuffle,hide_results_until_closes:d.hide,...(closed?{is_closed:true}:d.seconds?{open_period:d.seconds}:{}),...(thread?{message_thread_id:thread}:{}),disable_notification:true};
}
class TgError extends Error{constructor(code,description){super(description);this.code=code;}}
async function telegram(env,method,data){
  const multipart=data instanceof FormData;
  const r=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/"+method,{method:"POST",...(multipart?{}:{headers:{"Content-Type":"application/json"}}),body:multipart?data:JSON.stringify(data),signal:AbortSignal.timeout(25000)});
  const j=await r.json();
  if(!j.ok)throw new TgError(j.error_code||r.status,j.description||"Ошибка Telegram");
  return j.result;
}
// First try reusable Telegram file IDs. If a definite media rejection occurs,
// download only the already shared files and re-upload as multipart; never retry ambiguous sends.
async function sendPoll(env,payload){
  const all=[payload.media,...payload.options.map(o=>o.media)].filter(Boolean);
  const multipart=async(force)=>{
    const form=new FormData();
    const attach=async(media,key)=>{
      if(!rawPhoto(media.media)&&!force)return media;
      let blob;
      if(rawPhoto(media.media)){
        const bytes=Uint8Array.from(atob(media.media.slice("data:image/jpeg;base64,".length)),c=>c.charCodeAt(0));
        blob=new Blob([bytes],{type:"image/jpeg"});
      }else{
        const f=await telegram(env,"getFile",{file_id:media.media});
        if(!f.file_path)throw new Error("Telegram не предоставил файл фотографии");
        const r=await fetch("https://api.telegram.org/file/bot"+env.BOT_TOKEN+"/"+f.file_path,{signal:AbortSignal.timeout(15000)});
        if(!r.ok)throw new Error("Не удалось загрузить фотографию");
        blob=await r.blob();
      }
      form.append(key,blob,key+".jpg");
      return {type:"photo",media:"attach://"+key};
    };
    const options=[];
    for(const [i,o] of payload.options.entries())options.push(o.media?{...o,media:await attach(o.media,"avatar"+i)}:o);
    const media=payload.media?{media:await attach(payload.media,"cover")}:{};
    for(const [key,val] of Object.entries({...payload,options,...media}))form.append(key,typeof val==="object"?JSON.stringify(val):String(val));
    return telegram(env,"sendPoll",form);
  };
  try{return await (all.some(o=>rawPhoto(o.media))?multipart(false):telegram(env,"sendPoll",payload));}
  catch(e){
    if(!(e instanceof TgError)||e.code!==400||!/file|photo|media|image/i.test(e.message)||!all.some(o=>!rawPhoto(o.media)))throw e;
    return multipart(true);
  }
}
function editor(d,env){
  const rows=[];
  if(d.users.length<12)rows.push([{text:B.add,request_users:{request_id:d.request,user_is_bot:false,max_quantity:Math.min(10,12-d.users.length),request_name:true,request_username:true,request_photo:true}}]);
  rows.push(row(APP_BUTTON));
  if(d.users.length)rows.push(row(B.clear));
  rows.push(d.cover?row(B.replaceCover,B.removeCover):row(B.cover));
  rows.push(row(B.anon,B.multi),row(B.shuffle,B.hide),row(B.duration,B.topic),row(B.preview),row(B.private));
  if(safeId(env.TARGET_CHAT_ID))rows.push(row(B.publish));
  rows.push(row(B.cancel));
  return kb(rows);
}
function summary(d,env){
  const on=x=>x?"да":"нет";
  const photos=d.users.filter(u=>u.photo).length;
  const target=safeId(env.TARGET_CHAT_ID)?String(env.TARGET_CHAT_ID):"не настроена; доступно создание в ЛС";
  return ["🏆 "+d.question,d.description,"Общая картинка: "+(d.cover?"добавлена":"нет"),"Кандидаты: "+d.users.length+"/12 · фото: "+photos+"/"+d.users.length,
    ...d.users.map((u,i)=>(i+1)+". "+u.text+(u.photo?"":" (без фото)")),
    "Анонимность: "+on(d.anonymous)+" | Несколько ответов: "+on(d.multiple),
    "Перемешивание: "+on(d.shuffle)+" | Скрытие: "+on(d.hide),
    "Срок: "+(d.seconds?d.seconds/3600+" ч":"без ограничения"),
    "Группа: "+target+" · подчат: "+(d.thread||"общий")].filter(Boolean).join("\n");
}
function validDraft(d){return count(d.question)>=1&&count(d.question)<=300&&count(d.description)<=1024&&d.users.length>=2&&d.users.length<=12;}
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==="/mini"&&request.method==="GET")return new Response(miniPage,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src https://telegram.org 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"}});
    if(url.pathname==="/mini/api"&&request.method==="POST"){
      if(!env.BOT_TOKEN||!env.OWNER_ID)return json({error:"Бот не настроен"},503);
      let data;try{const body=await request.text();if(body.length>16000)return json({error:"Слишком большой запрос"},413);data=JSON.parse(body);}catch{return json({error:"Некорректный запрос"},400);}
      if(!await verifyInitData(data?.initData,env.BOT_TOKEN,env.OWNER_ID))return json({error:"Открой приложение из личного чата бота"},403);
      return env.SESSION.get(env.SESSION.idFromName(String(env.OWNER_ID))).fetch("https://session/mini",{method:"POST",body:JSON.stringify({action:data.action,ids:data.ids,request:data.request,version:data.version})});
    }
    if(url.pathname!=="/webhook"||request.method!=="POST")return new Response("Not found",{status:404});
    if(!env.BOT_TOKEN||!env.WEBHOOK_SECRET||!/^\d+$/.test(String(env.OWNER_ID||"")))return new Response("Not configured",{status:503});
    if(request.headers.get("X-Telegram-Bot-Api-Secret-Token")!==env.WEBHOOK_SECRET)return new Response("Forbidden",{status:403});
    let u;try{u=await request.json();}catch{return new Response("Bad request",{status:400});}
    const m=u.message;
    // Drop all groups, mentions, commands in groups, channel posts, other users and all vote updates.
    if(!m||m.chat?.type!=="private"||String(m.from?.id)!==String(env.OWNER_ID)||String(m.chat.id)!==String(env.OWNER_ID))return new Response("OK");
    return env.SESSION.get(env.SESSION.idFromName(String(env.OWNER_ID))).fetch("https://session/update",{method:"POST",body:JSON.stringify(u)});
  }
};
export class PollSession{
  constructor(ctx,env){this.ctx=ctx;this.env=env;this.tail=Promise.resolve();}
  fetch(req){
    const job=this.tail.then(()=>new URL(req.url).pathname==="/mini"?this.handleMini(req):this.handle(req));
    this.tail=job.catch(()=>{});
    return job;
  }
  async handleMini(req){
    const body=await req.json(),store=this.ctx.storage,env=this.env;
    const d=await store.get("draft")||fresh(),roster=await store.get("roster");
    if(d.stage!=="edit")return json({error:"Сначала создай опрос и дойди до выбора кандидатов."},409);
    if(!roster)return json({error:"Список RUABE ещё не импортирован. Загрузи opros-roster.json в личный чат бота."},409);
    const map=new Map(roster.users.map(u=>[u.id,u]));
    const external=d.users.filter(u=>!map.has(u.id));
    if(body.action==="load")return json({users:roster.users,version:roster.version,request:d.request,selected:d.users.filter(u=>map.has(u.id)).map(u=>u.id),external:external.length,group:roster.title,importedAt:roster.importedAt});
    if(body.action!=="save"||body.version!==roster.version||body.request!==d.request)return json({error:"Черновик или список изменился. Открой приложение заново."},409);
    if(!Array.isArray(body.ids)||body.ids.length>12||body.ids.some(id=>!Number.isSafeInteger(id)||!map.has(id))||new Set(body.ids).size!==body.ids.length||body.ids.length+external.length>12)return json({error:"Некорректный выбор кандидатов."},400);
    const old=new Map(d.users.map(u=>[u.id,u]));
    d.users=[...external,...body.ids.map(id=>{const u=map.get(id);return {id,text:u.text,photo:u.photo||old.get(id)?.photo||null};})];
    d.request=randomId();await store.put("draft",d);
    try{await telegram(env,"sendMessage",{chat_id:Number(env.OWNER_ID),text:summary(d,env),reply_markup:editor(d,env)});}catch{}
    return json({ok:true,count:d.users.length});
  }
  async handle(req){
    const u=await req.json(),m=u.message,env=this.env,store=this.ctx.storage;
    if(!m||m.chat?.type!=="private"||String(m.chat.id)!==String(env.OWNER_ID)||String(m.from?.id)!==String(env.OWNER_ID))return new Response("OK");
    const seen=await store.get("seen")||[];
    if(seen.includes(u.update_id))return new Response("OK");
    await store.put("seen",[...seen.slice(-99),u.update_id]);
    let d=await store.get("draft")||fresh();
    const t=(m.text||"").trim();
    const say=(text,reply_markup)=>telegram(env,"sendMessage",{chat_id:m.chat.id,text,...(reply_markup?{reply_markup}:{})});
    const save=()=>store.put("draft",d);
    const edit=async()=>{d.stage="edit";d.request=randomId();delete d.confirm;await save();await say(summary(d,env),editor(d,env));};
    const idle=async(text)=>{d=fresh();await store.delete("draft");await say(text,kb([row(B.start)]));};
    try{
      if(m.document?.file_name==="opros-roster.json"&&d.stage!=="publishing"){
        try{
          if(!m.document.file_size||m.document.file_size>1750000)throw new Error("Размер файла должен быть до 1,75 МБ.");
          const f=await telegram(env,"getFile",{file_id:m.document.file_id});
          if(!f.file_path)throw new Error("Файл недоступен.");
          const r=await fetch("https://api.telegram.org/file/bot"+env.BOT_TOKEN+"/"+f.file_path,{signal:AbortSignal.timeout(15000)});
          if(!r.ok)throw new Error("Не удалось получить файл.");
          const raw=await r.text();if(raw.length>1750000)throw new Error("Слишком большой файл.");
          const roster=normalizeRoster(JSON.parse(raw),env);
          await store.put("roster",roster);
          await say("✅ Импортирован список: "+roster.title+"\nУчастников: "+roster.users.length+" · с фото: "+roster.users.filter(x=>x.photo).length+".",d.stage==="edit"?editor(d,env):undefined);
        }catch(e){await say("⚠️ Импорт не выполнен. "+(e instanceof TgError?"Ошибка Telegram.":cut(String(e.message||"Некорректный файл"),180)));}
      }else if(t==="Удалить список RUABE"&&d.stage==="idle"){
        await store.delete("roster");await say("Список и его фотографии удалены.",kb([row(B.start)]));
      }else if(t===B.start||t==="/start"){
        if(d.stage==="publishing"){await say("Предыдущая отправка могла состояться. Проверь её вручную. Чтобы начать заново, нажми «Отменить».",kb([row(B.cancel)]));return new Response("OK");}
        if(t==="/start"&&d.stage!=="idle"){if(d.stage==="edit"||d.stage==="confirm")await edit();else await say("Есть незавершённый черновик. Продолжи ввод или нажми «Отменить».",kb([row(B.cancel)]));return new Response("OK");}
        d=fresh();d.stage="title";d.thread=Number(env.TARGET_THREAD_ID)||null;await save();await say("Введи название опроса (до 300 символов).",kb([row(B.cancel)]));
      }else if(t===B.cancel){await idle("Черновик удалён. Никаких сообщений в группу не отправлено этим действием.");}
      else if(d.stage==="idle"){await say("Конструктор опросов Opros",kb([row(B.start)]));}
      else if(d.stage==="publishing"){await say("Статус предыдущей отправки неизвестен. Проверь Telegram вручную; повторной автоматической отправки не будет.",kb([row(B.cancel)]));}
      else if(d.stage==="title"){
        if(!t||count(t)>300){await say("Нужно название от 1 до 300 символов.");}
        else{d.question=t;d.stage="description";await save();await say("Введи описание (до 1024 символов) или пропусти.",kb([row(B.skip),row(B.cancel)]));}
      }else if(d.stage==="description"){
        if(t!==B.skip&&(!t||count(t)>1024)){await say("Введи текст до 1024 символов или пропусти.");}
        else{d.description=t===B.skip?"":t;await edit();}
      }else if(d.stage==="cover"){
        if(t===B.back)await edit();
        else if(m.photo?.length){
          d.cover=[...m.photo].sort((a,b)=>b.width*b.height-a.width*a.height)[0].file_id;
          await edit();
        }else await say("Отправь изображение как обычную фотографию Telegram, не как файл. Или нажми «Назад».",kb([row(B.back,B.cancel)]));
      }else if(d.stage==="duration"){
        if(t===B.back)await edit();
        else if(/^\d+$/.test(t)&&Number(t)<=720){d.seconds=Number(t)*3600;await edit();}
        else await say("Введи целое число часов от 0 до 720 (0 — без ограничения).");
      }else if(d.stage==="topic"){
        if(t===B.back)await edit();
        else if(t==="0"||/^[1-9]\d{0,9}$/.test(t)){d.thread=Number(t)||null;await edit();}
        else await say("Нужен числовой ID темы или 0 для общего подчата.");
      }else if(d.stage==="confirm"){
        if(t===B.back){await edit();}
        else if(t==="✅ Подтвердить"&&d.confirm&&validDraft(d)){
          const target=d.confirm==="group"?Number(env.TARGET_CHAT_ID):m.chat.id;
          if(d.confirm==="group"&&!safeId(env.TARGET_CHAT_ID)){await edit();}
          else{
            const thread=d.confirm==="group"?d.thread:null;
            d.stage="publishing";await save();
            try{
              const sent=await sendPoll(env,pollPayload(d,target,false,thread));
              await store.delete("draft");d=fresh();
              await say("✅ Опрос создан. ID сообщения: "+sent.message_id+(target===m.chat.id?"\nМожешь вручную переслать его в нужный подчат.":""),kb([row(B.start)]));
            }catch(e){
              if(e instanceof TgError&&e.code>=400&&e.code<500){d.stage="edit";await save();await say("Telegram отклонил отправку: "+cut(e.message,300));await edit();}
              else{await say("Не удалось подтвердить результат отправки. Проверь чат перед повторной попыткой.",kb([row(B.cancel)]));}
            }
          }
        }else await say("Подтверди отправку или вернись назад.",kb([row("✅ Подтвердить",B.back),row(B.cancel)]));
      }else if(d.stage==="edit"){
        if(m.users_shared){
          if(m.users_shared.request_id!==d.request){await say("Этот выбор устарел. Используй текущую кнопку.");}
          else{
            const byId=new Set(d.users.map(x=>x.id));
            for(const shared of m.users_shared.users||[]){
              if(d.users.length>=12||byId.has(shared.user_id))continue;
              const c=candidate(shared);
              if(!c.photo){
                try{const p=await telegram(env,"getUserProfilePhotos",{user_id:c.id,limit:1});const sizes=p.photos?.[0]||[];c.photo=[...sizes].sort((a,b)=>b.width*b.height-a.width*a.height)[0]?.file_id||null;}catch{}
              }
              byId.add(c.id);d.users.push(c);
            }
            await edit();
          }
        }else if(t===APP_BUTTON){
          await say("Выбери участников по фотографиям и именам. Список обновляется отдельным импортом.",{inline_keyboard:[[{text:"Открыть список RUABE",web_app:{url:APP_URL}}]]});
        }else if(t===B.clear){d.users=[];await edit();}
        else if(t===B.cover||t===B.replaceCover){d.stage="cover";await save();await say("Отправь фотографию для общей картинки опроса.",kb([row(B.back,B.cancel)]));}
        else if(t===B.removeCover){d.cover=null;await edit();}
        else if(t===B.anon){d.anonymous=!d.anonymous;await edit();}
        else if(t===B.multi){d.multiple=!d.multiple;await edit();}
        else if(t===B.shuffle){d.shuffle=!d.shuffle;await edit();}
        else if(t===B.hide){d.hide=!d.hide;await edit();}
        else if(t===B.duration){d.stage="duration";await save();await say("Сколько часов будет открыт опрос? 0 — без ограничения; максимум 720.",kb([row("0","24","72","168"),row(B.back,B.cancel)]));}
        else if(t===B.topic){d.stage="topic";await save();await say("Введи ID нужного подчата (темы) в настроенной группе, или 0 — общий. Для создания в ЛС этот параметр не используется.",kb([row("0",B.back),row(B.cancel)]));}
        else if(t===B.preview||t===B.publish||t===B.private){
          if(!validDraft(d)){await say("Для опроса нужно от 2 до 12 разных кандидатов.");}
          else if(t===B.preview){await sendPoll(env,pollPayload(d,m.chat.id,true));await say("Это закрытый предпросмотр. Рабочий опрос создаётся отдельным действием.",editor(d,env));}
          else if(t===B.publish&&!safeId(env.TARGET_CHAT_ID)){await say("Группа не настроена. Используй создание в ЛС.");}
          else{d.stage="confirm";d.confirm=t===B.publish?"group":"private";await save();await say((d.confirm==="group"?"Опубликовать в группе "+env.TARGET_CHAT_ID+" / подчат "+(d.thread||"общий")+"?":"Создать действующий опрос в личном чате?")+"\n\n"+d.question+"\nКандидатов: "+d.users.length+"; без фото: "+d.users.filter(x=>!x.photo).length+"\nОбщая картинка: "+(d.cover?"да":"нет"),kb([row("✅ Подтвердить",B.back),row(B.cancel)]));}
        }else await say("Используй кнопки конструктора.",editor(d,env));
      }
    }catch(e){
      // Never include token, stack trace, or group content in messages/logs.
      const message=e instanceof TgError?cut(e.message,300):"Не удалось выполнить действие. Проверь соединение.";
      try{await say("⚠️ "+message);}catch{}
    }
    return new Response("OK");
  }
}
