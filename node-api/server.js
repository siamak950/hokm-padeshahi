import dotenv from "dotenv";
dotenv.config({ path: "/etc/hokm-padeshahi.env" });
import http from "node:http";
import {isIP} from "node:net";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readFile} from "node:fs/promises";
import {createHash,randomBytes,pbkdf2Sync,timingSafeEqual,createHmac} from "node:crypto";
import {WebSocketServer,WebSocket} from "ws";
import {createPostgresStore} from "./postgres-store.js";
import {makeEngine} from "../backend/game-room.js";
import {createMessageScheduler} from "./message-scheduler.js";
const PORT=Number(process.env.PORT||3000);
const messageScheduler=createMessageScheduler();
const DATABASE_URL=process.env.DATABASE_URL;
if(!DATABASE_URL) throw Error("DATABASE_URL is required for the local PostgreSQL database");
const db=createPostgresStore({connectionString:DATABASE_URL});
let INTERNAL=process.env.HOKM_INTERNAL_KEY||"";
const origins=(process.env.ALLOWED_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean);
const trustedProxies=new Set((process.env.TRUSTED_PROXY_IPS||"").split(",").map(x=>x.trim().replace(/^::ffff:/,"")).filter(Boolean));
const clientIp=req=>{const remote=String(req.socket.remoteAddress||"unknown").replace(/^::ffff:/,"");if(!trustedProxies.has(remote))return remote;const real=String(req.headers["x-real-ip"]||"").trim().replace(/^::ffff:/,"");return isIP(real)?real:remote};
const hash=s=>createHash("sha256").update(s).digest("hex"),rand=(n=32)=>randomBytes(n).toString("hex");
const clean=(v,n=120)=>String(v??"").replace(/[<>\u0000-\u001f]/g,"").trim().slice(0,n);
const cors={"access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"authorization,content-type,apikey,x-game-signature","cache-control":"no-store","x-content-type-options":"nosniff"};

function send(res,status,data,origin="*"){res.writeHead(status,{...cors,"access-control-allow-origin":origin,"vary":"Origin","content-type":"application/json; charset=utf-8"});res.end(JSON.stringify(data))}
async function read(req){let a=[],n=0;for await(const c of req){n+=c.length;if(n>1048576)throw Object.assign(Error("payload_too_large"),{status:413});a.push(c)}try{return a.length?JSON.parse(Buffer.concat(a).toString()):{}}catch{throw Object.assign(Error("invalid_json"),{status:400})}}
async function limited(req,path,username=""){const action=path.endsWith("login")?"login":"register",ip=clientIp(req);for(const [scope,value,limit] of [[action+"_ip",ip,20],[action+"_user",username,8]]){const {data,error}=await db.rpc("hokm_check_auth_rate_limit",{p_scope:scope,p_bucket_hash:hash(scope+":"+value),p_limit:limit,p_window_seconds:900});if(error)throw error;const row=Array.isArray(data)?data[0]:data;if(!row?.allowed)return true}return false}
const passHash=p=>{const s=randomBytes(16);return s.toString("hex")+":"+pbkdf2Sync(p,s,150000,32,"sha256").toString("hex")};
function passOK(p,v){const [s,h]=String(v||"").split(":");if(!/^[a-f0-9]{32}$/.test(s||"")||!/^[a-f0-9]{64}$/.test(h||""))return false;return timingSafeEqual(pbkdf2Sync(p,Buffer.from(s,"hex"),150000,32,"sha256"),Buffer.from(h,"hex"))}
async function authToken(token){if(!/^[a-f0-9]{64}$/.test(String(token||"")))return null;
const {data:s,error:se}=await db.from("hokm_sessions").select("user_id,expires_at").eq("token_hash",hash(token)).maybeSingle();if(se||!s||Number(s.expires_at)<=Date.now())return null;
const {data:u,error:ue}=await db.from("hokm_users").select("id,username,display_name,role,level,banned").eq("id",s.user_id).maybeSingle();if(ue||!u||u.banned)return null;
const {data:w,error:we}=await db.from("hokm_wallets").select("balance").eq("user_id",u.id).maybeSingle();if(we)return null;return {...u,balance:Number(w?.balance||0),token}}
async function auth(req){return authToken((req.headers.authorization||"").replace(/^Bearer\s+/i,""))}
let activeThemeCache={at:0,version:0,css:""};
async function getActiveThemeForVps(){if(Date.now()-activeThemeCache.at<15000)return activeThemeCache;try{const {data,error}=await db.from("hokm_theme_releases").select("version,css").eq("status","published").in("target",["vps","both"]).order("version",{ascending:false}).limit(1).maybeSingle();if(!error){const css=String(data?.css||"");activeThemeCache={at:Date.now(),version:Number(data?.version)||0,css:css.length<=40000&&!/<\/style|@import|expression\s*\(|javascript\s*:|url\s*\(/i.test(css)?css:""};}}catch(e){console.warn("active_theme_cache_refresh_failed",String(e))}return activeThemeCache}
async function main(req,res){
 if(!runtimeLeaseHealthy||Date.now()>=runtimeLeaseExpiresAt){send(res,503,{error:"runtime_unavailable"});return}const requestOrigin=req.headers.origin||"",origin=requestOrigin||"*",ok=!requestOrigin||origins.includes("*")||origins.includes(requestOrigin);
if(req.method==="OPTIONS"){res.writeHead(204,{...cors,"access-control-allow-origin":ok?origin:"null"});return res.end()}
if(!ok)return send(res,403,{error:"origin_not_allowed"},"null");
const path=new URL(req.url,"http://localhost").pathname.replace(/\/+$/,"")||"/";
if(req.method==="GET"&&path==="/health")return send(res,200,{ok:true,service:"hokm-padeshahi-node-api",runtime:process.version,realtime:!!engine},origin);
if(req.method==="GET"&&path==="/ws")return send(res,426,{error:"websocket_upgrade_required"},origin);
if(req.method==="GET"&&(path==="/"||path==="/index.html")){const file=await readFile(pathnameIndex);let html=file.toString("utf8");const roomUi=await readFile(new URL("../backend/room-reference.html",import.meta.url),"utf8");const leagueUi=await readFile(new URL("../backend/league-ui.html",import.meta.url),"utf8");const socialUi=await readFile(new URL("../backend/social-ui.html",import.meta.url),"utf8");const legacyGiftHandler="if(d.gift){const n=+prompt('چند سکه هدیه می‌دهید؟');if(n>0)out({t:'giftroom',code:d.gift,amount:n});return}",stableGiftHandler="if(d.gift){const n=+prompt('چند سکه هدیه می‌دهید؟');if(n>0)out({t:'giftroom',code:d.gift,amount:n,actionId:crypto.randomUUID().replace(/-/g,'')});return}";if(html.includes(legacyGiftHandler))html=html.replace(legacyGiftHandler,stableGiftHandler);else if(!html.includes(stableGiftHandler))return send(res,500,{error:"room_gift_idempotency_patch_failed"},origin);const a=html.indexOf('<script>window.hkSrv=(()=>{'),b=a>=0?html.indexOf("</script>",a):-1;if(a>=0&&b>a)html=html.slice(0,a)+html.slice(b+9);const c=html.indexOf("// اتصال ساختگی به‌جای WebSocket"),d=c>=0?html.indexOf("</script>",c):-1;if(c>=0&&d>c)html=html.slice(0,c)+html.slice(d+9);html=html.replace("const SERVER_URL = '';","const SERVER_URL = 'node';let reconnectDelay=1000,reconnectTimer=null;");html=html.replace("const ws = new WebSocket(SERVER_URL + encodeURIComponent(ticketData.ticket));","const ws = new WebSocket((window.HOKM_WS_BASE||((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws?ticket='))+encodeURIComponent(ticketData.ticket));");html=html.replace("ws.onopen = () => send({t:'hello',name});","ws.onopen = () => {reconnectDelay=1000;if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null}send({t:'hello',name})};");html=html.replace("ws.onclose = () => modal('اتصال قطع شد',[['اتصال دوباره',connect]],'',false);","ws.onclose = e=>{if(e.code===4001){modal('نشست شما منقضی یا لغو شده است؛ دوباره وارد حساب شوید.',[['ورود دوباره',()=>location.reload()]],'',false);return}if(!reconnectTimer){const wait=reconnectDelay;reconnectDelay=Math.min(30000,reconnectDelay*2);reconnectTimer=setTimeout(()=>{reconnectTimer=null;connect()},wait)}};");html=html.replace(/const HK_API='[^']+';const HK_API_KEY='([^']+)';window.HK_API=HK_API;window.HK_API_KEY=HK_API_KEY;/,()=>"const HK_API=window.HOKM_API_BASE||location.origin;const HK_API_KEY='';window.HK_API=HK_API;window.HK_API_KEY=HK_API_KEY;");html=html.replace(/,\s*['"]apikey['"]\s*:\s*window\.HK_API_KEY/g,"").replace(/,\s*['"]apikey['"]\s*:\s*HK_API_KEY/g,"");html=html.replaceAll(",'apikey':HK_API_KEY","").replaceAll(",'apikey':window.HK_API_KEY","");if(html.includes("supabase.co")||html.includes("sb_publishable")||html.includes("'apikey'")||html.includes('"apikey"'))return send(res,500,{error:"hosted_api_reference_detected"},origin);html=html.replace("connect=function(){","connect=async function(){");html=html.replace("const ws=new WebSocket(SERVER_URL);","const wsTicket=(await window.hkRequest('/api/ws-ticket',{method:'POST'})).ticket;const ws=new WebSocket((window.HOKM_WS_BASE||((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws?ticket='))+encodeURIComponent(wsTicket));");html=html.replace("let lb,leave=()=>{},ws,queue=[],code=","let lb,leave=()=>{},ws,queue=[],reconnectDelay=1000,reconnectTimer=null,code=");html=html.replace("ws.onopen=()=>{ws.send(JSON.stringify({t:'hello',name}));queue.splice(0).forEach(m=>ws.send(JSON.stringify(m)))};","ws.onopen=()=>{reconnectDelay=1000;if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null}ws.send(JSON.stringify({t:'hello',name}));queue.splice(0).forEach(m=>ws.send(JSON.stringify(m)))};");html=html.replace("ws.onclose=()=>watching?stopWatch():S&&modal('اتصال قطع شد',[['اتصال دوباره',()=>{close_();connect();out({t:'join',room,name,stake})}]],'',false);","ws.onclose=e=>{if(watching){stopWatch();return}if(e.code===4001){alert('نشست شما منقضی یا لغو شده است؛ دوباره وارد حساب شوید.');return}if(!queue.some(m=>m.t==='join'))out({t:'join',room,name,stake});if(!reconnectTimer){const wait=reconnectDelay;reconnectDelay=Math.min(30000,reconnectDelay*2);reconnectTimer=setTimeout(()=>{reconnectTimer=null;connect()},wait)}};");html=html.replace(/ws=new WebSocket\('wss:\/\/[^']+\/ws\?token='\+encodeURIComponent\(token\(\)\)\)/,"const ticketData=await window.hkRequest('/api/ws-ticket',{method:'POST'}).catch(e=>{if(String(e.message).includes('ورود'))alert('ابتدا دوباره وارد حساب شوید.');else setTimeout(()=>connect(),1500);return null});if(!ticketData)return;const wsTicket=ticketData.ticket;ws=new WebSocket((window.HOKM_WS_BASE||((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws?ticket='))+encodeURIComponent(wsTicket))");html=html.replace("const open0=open;open=t=>{open0(t);dr.querySelectorAll('details').forEach(d=>{d.open=opened.has(d.querySelector('summary').textContent)})};","const loadLeaderboard=async()=>{const box=dr.querySelector('#hkLeaderboard');if(!box)return;const token=localStorage.hkSessionToken||'';if(!token){box.textContent='برای مشاهده رتبه‌بندی وارد حساب شوید.';return}box.textContent='در حال دریافت رتبه‌بندی…';try{const r=await fetch(HK_API+'/api/leaderboard',{headers:{Authorization:'Bearer '+token}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'دریافت رتبه‌بندی ناموفق بود');const rows=Array.isArray(d.entries)?d.entries:[];box.textContent='';if(!rows.length){box.textContent='هنوز مسابقه ثبت‌شده‌ای وجود ندارد.';return}rows.forEach((u,i)=>{const row=document.createElement('div');row.className='row';const who=document.createElement('b');who.textContent=(i+1)+'ـ '+(u.display_name||u.username||'بازیکن');const stat=document.createElement('span');stat.textContent='برد '+Number(u.wins||0)+' | باخت '+Number(u.losses||0)+' | امتیاز '+Number(u.total_score||0);row.append(who,stat);box.append(row)})}catch(e){box.textContent=e.message||'خطا در دریافت رتبه‌بندی'}};\nconst open0=open;open=t=>{open0(t);dr.querySelectorAll('details').forEach(d=>{d.open=opened.has(d.querySelector('summary').textContent)})};if(t==='a'){const section=dr.querySelector('.win-app section');if(section&&!section.querySelector('#hkLeaderboardPanel')){const panel=document.createElement('div');panel.id='hkLeaderboardPanel';panel.className='pane';panel.style.marginTop='24px';const title=document.createElement('h3');title.textContent='🏆 رتبه‌بندی سراسری';const body=document.createElement('div');body.id='hkLeaderboard';body.setAttribute('aria-live','polite');body.textContent='در حال دریافت رتبه‌بندی…';panel.append(title,body);section.append(panel)}loadLeaderboard()}");html=html.replace("if(m.t==='lobby'){show(m);mountLobby(!m.spectate&&m.rules?.chat);return}","if(m.t==='lobby'){show(m);mountLobby(!m.spectate&&m.rules?.chat);if(window.hkRoom){window.hkRoom.show(m,out);return}return}");html=html.replace("names=(m.seats||m.players||[]).map(x=>x?.name)","names=(m.seats||m.players||[]).map(x=>typeof x==='string'?x:x?.name)");html=html.replace("if(m.t==='state'&&lb)lb.hidden=true;","if(m.t==='state'&&lb)lb.hidden=true;if(m.t==='state')window.hkRoom?.game();");const updateUi=`<script>(function(){const key='hkInstalledThemeVersion';let promptBox=null;function applySavedTheme(){try{const saved=JSON.parse(localStorage.getItem('hkPublishedTheme')||'null');if(!saved||typeof saved.css!=='string'||saved.css.length>40000)return;let st=document.getElementById('hk-published-theme');if(!st){st=document.createElement('style');st.id='hk-published-theme';document.head.append(st)}st.textContent=saved.css}catch(e){console.warn('saved_theme_restore_failed',e)}}applySavedTheme();async function check(){if(!window.hkRequest||!localStorage.hkSessionToken)return;try{const d=await window.hkRequest('/api/updates/latest');const r=d.release;const saved=JSON.parse(localStorage.getItem('hkPublishedTheme')||'null');if(!r||(Number(r.version)===Number(localStorage.getItem(key)||0)&&typeof saved?.css==='string')||promptBox)return;promptBox=document.createElement('div');promptBox.style.cssText='position:fixed;z-index:999999;inset:0;background:#000b;display:grid;place-items:center;padding:18px;direction:rtl;font-family:Tahoma';const card=document.createElement('div');card.style.cssText='max-width:440px;width:100%;background:#17213a;color:white;border:1px solid #7183b5;border-radius:18px;padding:22px';const h=document.createElement('h3');h.textContent='نسخه جدید آماده دانلود است: '+r.title+' (نسخه '+r.version+')';const p=document.createElement('p');p.textContent=r.notes||'به‌روزرسانی آماده است.';const yes=document.createElement('button');yes.textContent='دانلود و اعمال تغییرات';yes.style.cssText='padding:12px;border:0;border-radius:10px;background:#29b56c;color:white;font-weight:bold;margin:5px';const later=document.createElement('button');later.textContent='بعداً';later.style.cssText='padding:12px;border:0;border-radius:10px;background:#555;color:white;margin:5px';yes.onclick=async()=>{yes.disabled=true;yes.textContent='در حال دانلود…';try{const downloaded=await window.hkRequest('/api/updates/'+r.version+'/package');const pkg=downloaded.package||{},css=String(pkg.css||'');const bytes=new TextEncoder().encode(css+'\\n'+JSON.stringify(pkg.ui||{}));const digest=await crypto.subtle.digest('SHA-256',bytes);const checksum=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');if(checksum!==downloaded.checksum)throw Error('بررسی صحت بسته ناموفق بود');if(css.length>40000||/<\\/style|@import|expression\\s*\\(|javascript\\s*:|url\\s*\\(/i.test(css))throw Error('بسته به‌روزرسانی معتبر نیست');let st=document.getElementById('hk-published-theme');if(!st){st=document.createElement('style');st.id='hk-published-theme';document.head.append(st)}st.textContent=css;localStorage.setItem('hkPublishedTheme',JSON.stringify({version:r.version,css,ui:pkg.ui||{},checksum}));await window.hkRequest('/api/updates/install',{method:'POST',body:JSON.stringify({version:r.version})});localStorage.setItem(key,String(r.version));promptBox.remove();promptBox=null;alert('نسخه جدید با موفقیت اعمال شد.')}catch(e){yes.disabled=false;yes.textContent='تلاش دوباره';alert(e.message||'دریافت نسخه ناموفق بود')}};later.onclick=()=>{promptBox.remove();promptBox=null};card.append(h,p,yes,later);promptBox.append(card);document.body.append(promptBox)}catch(e){console.warn('update_check_failed',e)}}async function adminPanel(){if(window.hkProfile?.role!=='admin'||!window.hkRequest)return;const sec=document.querySelector('.win-app section');if(!sec||!sec.innerText.includes('آخرین تراکنش‌ها')||sec.querySelector('#hkThemeReleasePanel'))return;const box=document.createElement('div');box.id='hkThemeReleasePanel';box.className='pane';box.style.cssText='margin-top:20px;padding:14px';const h=document.createElement('h3');h.textContent='🎨 انتشار تم و نسخه برنامه';const ver=document.createElement('input');ver.id='hkThemeVersion';ver.type='number';ver.min='1';ver.placeholder='شماره نسخه جدید';const title=document.createElement('input');title.id='hkThemeTitle';title.placeholder='عنوان نسخه';const notes=document.createElement('textarea');notes.id='hkThemeNotes';notes.placeholder='توضیحات تغییرات برای بازیکنان';const target=document.createElement('select');target.id='hkThemeTarget';[['both','بازیکنان + نسخه VPS'],['players','فقط بازیکنان'],['vps','فقط نسخه VPS']].forEach(([v,l])=>{const o=document.createElement('option');o.value=v;o.textContent=l;target.append(o)});target.style.cssText='display:block;width:100%;padding:10px;margin:8px 0';const colorField=(label,value)=>{const wrap=document.createElement('label');wrap.style.cssText='display:inline-flex;align-items:center;gap:8px;margin:6px;padding:8px;background:#ffffff12;border-radius:8px';const text=document.createElement('span');text.textContent=label;const input=document.createElement('input');input.type='color';input.value=value;wrap.append(text,input);return input};const palette={bg:colorField('پس‌زمینه','#101827'),surface:colorField('پنل‌ها و کارت‌ها','#1c2940'),text:colorField('رنگ نوشته','#f5f7fb'),accent:colorField('رنگ اصلی و دکمه‌ها','#2ca86b'),muted:colorField('متن فرعی','#aebbd0')};const sectionNames=[['auth','ورود، ثبت‌نام و بازیابی رمز'],['home','صفحه اصلی و داشبورد'],['lobby','منو، لابی و ناوبری'],['rooms','فهرست اتاق‌ها و ساخت اتاق'],['waiting','اتاق انتظار و آماده‌سازی'],['table','میز بازی و صفحه حکم'],['cards','کارت‌ها، خال‌ها و دست بازیکن'],['score','امتیاز، نتیجه و جدول رتبه‌بندی'],['spectator','تماشاگر و پخش بازی'],['chat','چت، پیام‌ها و اعلان‌ها'],['league','لیگ، جام و مسابقات'],['profile','پروفایل و اطلاعات بازیکن'],['wallet','کیف پول، خرید و تراکنش‌ها'],['settings','تنظیمات و راهنما'],['admin','پنل مدیریت داخل برنامه'],['vps','پنل و وضعیت VPS که از همین نسخه برنامه ارائه می‌شود'],['other','سایر اجزا و صفحات']];const sectionCss={};sectionNames.forEach(([key,label])=>{const area=document.createElement('textarea');area.rows=3;area.placeholder=label+' — CSS اختصاصی این بخش؛ برای نمونه: .your-class{background:#222;color:#fff}';area.style.cssText='display:block;width:100%;box-sizing:border-box;margin:7px 0;padding:10px;border-radius:8px;min-height:70px';sectionCss[key]=area});const css=document.createElement('textarea');css.id='hkThemeCss';css.placeholder='CSS پیشرفته برای هر جزء برنامه؛ حداکثر ۴۰ هزار نویسه';css.rows=4;const buildCss=()=>{const p=Object.fromEntries(Object.entries(palette).map(([k,v])=>[k,v.value]));const base=':root{--hk-theme-bg:'+p.bg+';--hk-theme-surface:'+p.surface+';--hk-theme-text:'+p.text+';--hk-theme-accent:'+p.accent+';--hk-theme-muted:'+p.muted+'}html,body,#app,.win-app{background:'+p.bg+'!important;color:'+p.text+'!important}.pane,.card,[class*="panel"],[class*="Panel"],[class*="modal"],[class*="Modal"],[class*="menu"],[class*="Menu"]{background-color:'+p.surface+'!important;color:'+p.text+'!important;border-color:'+p.muted+'66!important}button,[role="button"],input[type="submit"]{background-color:'+p.accent+'!important;color:#fff!important}input,textarea,select{background-color:'+p.surface+'!important;color:'+p.text+'!important;border-color:'+p.muted+'!important}small,.muted,[class*="muted"]{color:'+p.muted+'!important}';return base+'\\n'+sectionNames.map(([k])=>sectionCss[k].value).join('\\n')+'\\n'+css.value};const send=document.createElement('button');send.textContent='ساخت و انتشار نسخه';const list=document.createElement('div');list.id='hkThemeReleaseList';[ver,title,notes,css].forEach(x=>{x.style.cssText='display:block;width:100%;box-sizing:border-box;margin:8px 0;padding:10px;border-radius:8px'});send.style.cssText='padding:10px;border:0;border-radius:8px;background:#248b55;color:white';send.onclick=async()=>{const v=Number(ver.value),t=title.value.trim(),n=notes.value,c=buildCss(),ui={palette:Object.fromEntries(Object.entries(palette).map(([k,x])=>[k,x.value])),sections:Object.fromEntries(Object.entries(sectionCss).map(([k,x])=>[k,x.value])),advancedCss:css.value};if(!Number.isSafeInteger(v)||v<1||!t||!c||c.length>40000||JSON.stringify(ui).length>24000){alert('شماره نسخه، عنوان و تنظیمات معتبر لازم است؛ حجم CSS حداکثر ۴۰ هزار نویسه و تنظیمات ۲۴ هزار نویسه است');return}if(!confirm('نسخه '+v+' برای تمام بازیکنان منتشر شود؟'))return;send.disabled=true;try{const made=await window.hkRequest('/api/admin/theme-releases',{method:'POST',body:JSON.stringify({version:v,title:t,notes:n,css:c,ui,target:target.value})});await window.hkRequest('/api/admin/theme-releases/'+made.release.id+'/publish',{method:'POST',body:'{}'});alert('نسخه منتشر شد. بازیکنان هنگام ورود پیام دانلود می‌بینند.');ver.value='';title.value='';notes.value='';css.value='';await load()}catch(e){alert(e.message||'انتشار ناموفق بود')}finally{send.disabled=false;await load()}};async function load(){try{const d=await window.hkRequest('/api/admin/theme-releases');list.textContent='';const active=document.createElement('div');active.style.cssText='padding:10px;margin:8px 0;background:#ffffff12;border-radius:8px;font-weight:bold';active.textContent='نسخه ظاهر VPS: '+(d.serverVersion||0)+' | نسخه تم بازیکنان: '+(d.playerThemeVersion||0)+' | تنظیمات از PostgreSQL محلی دریافت می‌شود';list.append(active);const serverCode=document.createElement('div');serverCode.style.cssText='padding:10px;margin:8px 0;background:#ffffff0b;border-radius:8px';serverCode.textContent='انتشار «ظاهر نسخه VPS» روی پاسخ‌های جدید VPS اعمال می‌شود و به نصب مجدد بازی یا بازنویسی منطق حکم نیاز ندارد. این بخش فقط رابط کاربری را تغییر می‌دهد؛ نسخه کد اجرایی VPS مستقل از تم است. تغییرات کد اجرایی Node.js و قوانین بازی جداگانه، فقط از شاخه استقرار GitHub پس از تست، پشتیبان‌گیری و تأیید Deploy اعمال می‌شوند.';list.append(serverCode);(d.releases||[]).forEach(r=>{const p=document.createElement('div');p.style.cssText='padding:8px;border-top:1px solid #ffffff33';const label=document.createElement('span');label.textContent='نسخه '+r.version+' — '+r.title+' — '+({players:'بازیکنان',vps:'VPS',both:'بازیکنان + VPS'}[r.target||'both'])+' — '+r.status+' — نصب: '+r.installCount;p.append(label);const edit=document.createElement('button');edit.textContent='کپی و ویرایش';edit.style.cssText='display:block;margin-top:8px;padding:8px';edit.onclick=async()=>{try{const d=await window.hkRequest('/api/admin/theme-releases/'+r.id);const x=d.release,ui=x.ui||{};ver.value=String(Number(x.version)+1);title.value=x.title+' (ویرایش‌شده)';notes.value=x.notes||'';target.value=x.target||'both';Object.entries(ui.palette||{}).forEach(([k,v])=>{if(palette[k])palette[k].value=v});Object.entries(ui.sections||{}).forEach(([k,v])=>{if(sectionCss[k])sectionCss[k].value=v});css.value=ui.advancedCss||'';box.scrollIntoView({behavior:'smooth',block:'start'});alert('نسخه برای ویرایش بارگذاری شد؛ شماره نسخه جدید به‌صورت خودکار تنظیم شد.')}catch(e){alert(e.message||'بارگذاری نسخه ناموفق بود')}};p.append(edit);if(r.status!=='published'){const rollback=document.createElement('button');rollback.textContent='بازگردانی این نسخه';rollback.style.cssText='display:block;margin-top:8px;padding:8px';rollback.onclick=async()=>{if(!confirm('این نسخه دوباره برای بازیکنان منتشر شود؟'))return;try{await window.hkRequest('/api/admin/theme-releases/'+r.id+'/publish',{method:'POST',body:'{}'});alert('نسخه قبلی دوباره منتشر شد');await load()}catch(e){alert(e.message||'بازگردانی ناموفق بود')}};p.append(rollback)}else{const pause=document.createElement('button');pause.textContent='توقف انتشار';pause.style.cssText='display:block;margin-top:8px;padding:8px';pause.onclick=async()=>{if(!confirm('اعلان این نسخه متوقف شود؟'))return;try{await window.hkRequest('/api/admin/theme-releases/'+r.id+'/pause',{method:'POST',body:'{}'});await load()}catch(e){alert(e.message||'توقف انتشار ناموفق بود')}};p.append(pause)}list.append(p)})}catch(e){list.textContent=e.message}}const paletteTitle=document.createElement('h4');paletteTitle.textContent='رنگ‌بندی عمومی تمام صفحات';const sectionTitle=document.createElement('h4');sectionTitle.textContent='ویرایش اختصاصی هر قسمت برنامه';const advancedTitle=document.createElement('h4');advancedTitle.textContent='ویرایش پیشرفته CSS';box.append(h,ver,title,notes,target,paletteTitle,...Object.values(palette),sectionTitle,...sectionNames.flatMap(([k,label])=>{const heading=document.createElement('b');heading.textContent=label;return [heading,sectionCss[k]]}),advancedTitle,css,send,list);sec.append(box);load()}window.addEventListener('load',()=>{try{const saved=JSON.parse(localStorage.getItem('hkPublishedTheme')||'null');if(saved&&typeof saved.css==='string'&&saved.css.length<=40000){const st=document.createElement('style');st.id='hk-published-theme';st.textContent=saved.css;document.head.append(st)}}catch{}setTimeout(check,1800)});setInterval(check,300000);setInterval(adminPanel,2500)})();</script>`;html=html.replace("</body>",roomUi+leagueUi+socialUi+updateUi+"</body>");const adminRefreshOld="async function refreshAdmin(){if(window.hkProfile?.role!=='admin')throw Error('دسترسی مدیر لازم است');const [u,l]=await Promise.all([window.hkRequest('/api/admin/users'),window.hkRequest('/api/admin/ledger')]);window.hkAdminCache={users:u.users||[],entries:l.entries||[]};admin=true;open('p')}";
const coinSubmitOld="if(a==='send'){if(!slip)note='اول عکس فیش را انتخاب کنید';else if(addReq({type:'buy',slip})){slip='';mode='';tell(`فیش خرید ${amt} سکه ارسال شد، منتظر تأیید مدیر`)}else note='حافظه پر است، عکس ذخیره نشد'}";
const coinSubmitNew="if(a==='send'){if(!slip){note='اول عکس فیش را انتخاب کنید';open(tab);return}const receiptData=slip;const requestedAmount=amt;note='در حال ارسال درخواست خرید سکه...';open(tab);window.hkRequest('/api/coins/requests',{method:'POST',body:JSON.stringify({requestType:'purchase',amount:requestedAmount,receiptData})}).then(()=>{slip='';mode='';tell(`درخواست خرید ${requestedAmount} سکه ثبت شد؛ منتظر بررسی مدیر باشید`);open(tab)}).catch(e=>{note=e.message||'ثبت درخواست ناموفق بود';open(tab)});return}";
const adminRefreshNew="async function refreshAdmin(){if(window.hkProfile?.role!=='admin')throw Error('دسترسی مدیر لازم است');const [u,l,r]=await Promise.all([window.hkRequest('/api/admin/users'),window.hkRequest('/api/admin/ledger'),window.hkRequest('/api/admin/coin-requests')]);window.hkAdminCache={users:u.users||[],entries:l.entries||[],requests:r.requests||[]};admin=true;open('p')}\nasync function showAdminReceipt(id){const popup=window.open('about:blank','_blank');if(!popup)throw Error('نمایش پنجره رسید مسدود شد');try{const data=await window.hkRequest('/api/admin/coin-requests/'+id+'/receipt');if(typeof data.receiptData!=='string'||!data.receiptData.startsWith('data:image/'))throw Error('فایل رسید معتبر نیست');popup.document.title='رسید پرداخت';const img=popup.document.createElement('img');img.src=data.receiptData;img.alt='رسید پرداخت';img.style.cssText='display:block;max-width:100%;height:auto;margin:20px auto';popup.document.body.style.cssText='margin:0;background:#111';popup.document.body.append(img)}catch(e){popup.close();throw e}}";
const cacheOld="const cache=window.hkAdminCache||{users:[],entries:[]};",cacheNew="const cache=window.hkAdminCache||{users:[],entries:[],requests:[]};";
const renderOld="`<h3>آخرین تراکنش‌ها</h3>`+cache.entries.map(x=>`<div class=\"pane\">${esc(x.username)} | ${+x.amount} | مانده ${+x.balance_after}<br>${esc(x.kind)} — ${esc(x.reason||'')}</div>`).join('');",renderNew="`<h3>آخرین تراکنش‌ها</h3>`+cache.entries.map(x=>`<div class=\"pane\">${esc(x.username)} | ${+x.amount} | مانده ${+x.balance_after}<br>${esc(x.kind)} — ${esc(x.reason||'')}</div>`).join('')+`<h3>درخواست‌های سکه</h3>`+(cache.requests||[]).map(r=>`<div class=\"pane\"><b>${esc(r.user?.username||r.user_id)}</b> — ${r.request_type==='purchase'?'خرید':'رایگان'} — ${+r.amount} سکه<br><small>وضعیت: ${esc(r.status)} | ${esc(r.created_at||'')}</small><br>${r.hasReceipt?btn('adminreceipt:'+r.id,'مشاهده رسید','gr'):''}${r.status==='pending'?btn('adminreqapprove:'+r.id,'تأیید و واریز','gr')+btn('adminreqreject:'+r.id,'رد درخواست','pk'):''}</div>`).join('');";
const handlerOld="if(a==='admincoin'){const amount=Number(prompt('مقدار تغییر سکه؛ مثبت برای افزایش و منفی برای کاهش'));",handlerNew="if(a==='adminreceipt'){showAdminReceipt(i).catch(e=>alert(e.message));return}\n if(a==='adminreqapprove'||a==='adminreqreject'){const approve=a==='adminreqapprove';if(!confirm(approve?'درخواست تأیید و سکه‌ها به کیف پول واریز شوند؟':'این درخواست رد شود؟'))return;const reason=prompt('توضیح مدیر (اختیاری)')||'';window.hkRequest('/api/admin/coin-requests/'+i,{method:'POST',body:JSON.stringify({approve,reason})}).then(()=>refreshAdmin()).catch(e=>alert(e.message));return}\n if(a==='admincoin'){const amount=Number(prompt('مقدار تغییر سکه؛ مثبت برای افزایش و منفی برای کاهش'));";
if(!html.includes(coinSubmitOld)||!html.includes(adminRefreshOld)||!html.includes(cacheOld)||!html.includes(renderOld)||!html.includes(handlerOld))return send(res,500,{error:"manager_ui_patch_target_missing"},origin);
html=html.replace(coinSubmitOld,coinSubmitNew).replace(adminRefreshOld,adminRefreshNew).replace(cacheOld,cacheNew).replace(renderOld,renderNew).replace(handlerOld,handlerNew);html=html.replace("<title>حکم آنلاین - نسخه آزمایشی</title>","<title>حکم پادشاهی | بازی آنلاین حکم</title>");html=html.replace(/<meta name="claude:search" content="[^"]*">/i,'<meta name="description" content="حکم پادشاهی؛ بازی آنلاین حکم فارسی با اتاق‌های چندنفره، لیگ، گفت‌وگو و تماشای مسابقات.">');const activeTheme=await getActiveThemeForVps();if(activeTheme.css)html=html.replace("</head>",`<style id="hk-vps-active-theme" data-theme-version="${activeTheme.version}">${activeTheme.css}</style></head>`);if(/workers[.]dev/.test(html)||html.includes("window.hkSrv=(()=>{")||html.includes("اتصال ساختگی به‌جای WebSocket"))return send(res,500,{error:"legacy_runtime_patch_failed"},origin);res.writeHead(200,{...cors,"access-control-allow-origin":origin,"vary":"Origin","content-type":"text/html; charset=utf-8","cache-control":"no-store"});return res.end(html)}
if(req.method==="GET"&&path==="/ping")return send(res,200,{ok:true,service:"hokm-padeshahi-node-api"},origin);
if(!["GET","POST"].includes(req.method))return send(res,405,{error:"method_not_allowed"},origin);
let input={},raw="";if(req.method==="POST"){const chunks=[];let n=0;for await(const c of req){n+=c.length;if(n>1048576)return send(res,413,{error:"payload_too_large"},origin);chunks.push(c)}raw=Buffer.concat(chunks).toString();try{input=raw?JSON.parse(raw):{}}catch{return send(res,400,{error:"invalid_json"},origin)}}
const out=(s,d)=>send(res,s,d,origin);
try{
if(path==="/api/register"&&req.method==="POST"){const username=clean(input.username,24).toLowerCase(),password=String(input.password||"");if(await limited(req,path,username))return out(429,{error:"too_many_requests"});if(!/^[a-z0-9_]{3,24}$/.test(username)||password.length<10||password.length>128)return out(400,{error:"نام کاربری باید ۳ تا ۲۴ نویسه و رمز حداقل ۱۰ نویسه باشد"});const {error}=await db.rpc("hokm_register_user",{p_id:rand(16),p_username:username,p_display_name:clean(input.displayName||username,32),p_password_hash:passHash(password)});return error?out(error.code==="23505"?409:400,{error:error.code==="23505"?"این نام کاربری قبلاً ثبت شده است":"ثبت‌نام انجام نشد"}):out(201,{ok:true,initialCoins:1000})}
if(path==="/api/login"&&req.method==="POST"){const username=clean(input.username,24).toLowerCase();if(await limited(req,path,username))return out(429,{error:"too_many_requests"});const {data:u}=await db.from("hokm_users").select("id,password_hash,banned").eq("username",username).maybeSingle();if(!u||u.banned||!passOK(String(input.password||""),u.password_hash))return out(401,{error:"نام کاربری یا رمز عبور نادرست است"});const token=rand(),expiresAt=Date.now()+2592000000;const {error}=await db.from("hokm_sessions").insert({token_hash:hash(token),user_id:u.id,expires_at:expiresAt});return error?out(500,{error:"ساخت نشست ناموفق بود"}):out(200,{ok:true,token,expiresAt})}
if(["/internal/reserve-fees","/internal/transfer","/internal/refund","/internal/payout","/internal/room-chest","/internal/room-chest-deposit","/internal/bot-ledger"].includes(path)&&req.method==="POST"){
const sig=req.headers["x-game-signature"]||"",expected=INTERNAL?createHmac("sha256",INTERNAL).update(raw).digest("hex"):"";
if(!INTERNAL||!/^[a-f0-9]{64}$/i.test(sig)||!timingSafeEqual(Buffer.from(sig.toLowerCase()),Buffer.from(expected.toLowerCase())))return out(403,{error:"unauthorized_game_server"});
if(!Number.isFinite(input.ts)||Math.abs(Date.now()-input.ts)>60000)return out(401,{error:"expired_event"});
if(path==="/internal/bot-ledger"){if(!Array.isArray(input.events)||input.events.length<1||input.events.length>4)return out(400,{error:"invalid_bot_ledger_batch"});const {data,error}=await db.rpc("hokm_apply_bot_ledger_batch",{p_events:input.events});return error?out(400,{error:"bot_ledger_rejected"}):out(200,data)}
if(path==="/internal/room-chest"){if(typeof input.roomCode!=="string"||input.roomCode.length<3||input.roomCode.length>16)return out(400,{error:"invalid_room_code"});const {data,error}=await db.from("hokm_room_chests").select("balance,owner_id").eq("room_code",input.roomCode).maybeSingle();return error?out(400,{error:"room_chest_read_failed"}):out(200,{ok:true,balance:Number(data?.balance||0),ownerId:data?.owner_id||null})}
if(path==="/internal/room-chest-deposit"){if(typeof input.eventId!=="string"||typeof input.roomCode!=="string"||typeof input.actorId!=="string"||typeof input.ownerId!=="string"||!Number.isSafeInteger(input.amount)||input.amount<1||input.amount>100000000)return out(400,{error:"invalid_room_chest_deposit"});const {data,error}=await db.rpc("hokm_deposit_room_chest",{p_event_id:input.eventId,p_room_code:input.roomCode,p_actor_id:input.actorId,p_owner_id:input.ownerId,p_amount:input.amount});return error?out(400,{error:String(error.message||"").includes("insufficient_balance")?"insufficient_balance":String(error.message||"").includes("owner_mismatch")?"room_chest_owner_mismatch":"room_chest_deposit_rejected"}):out(200,data)}
let rpc,args;
if(path==="/internal/reserve-fees"){if(!Array.isArray(input.events)||input.events.length<1||input.events.length>4)return out(400,{error:"invalid_fee_batch"});rpc="hokm_reserve_game_fees";args={p_events:input.events}}
if(path==="/internal/refund"){if(!Array.isArray(input.events)||input.events.length<1||input.events.length>4)return out(400,{error:"invalid_refund_batch"});rpc="hokm_apply_refund_batch";args={p_events:input.events}}
if(path==="/internal/payout"){if(!Array.isArray(input.events)||input.events.length>4)return out(400,{error:"invalid_payout_batch"});if(!input.events.length)return out(200,{ok:true,duplicate:false,balances:{}});rpc="hokm_apply_payout_batch";args={p_events:input.events}}
if(path==="/internal/transfer"){if(typeof input.transferId!=="string"||typeof input.senderId!=="string"||typeof input.recipientId!=="string"||!Number.isSafeInteger(input.amount)||input.amount<1||input.amount>100000000)return out(400,{error:"invalid_coin_transfer"});rpc="hokm_transfer_coins";args={p_transfer_id:input.transferId,p_sender_id:input.senderId,p_recipient_id:input.recipientId,p_amount:input.amount}}
const {data,error}=await db.rpc(rpc,args);return error?out(400,{error:"internal_transaction_rejected"}):out(200,data)}
if((path==="/internal/game-event"||path==="/internal/match-record")&&req.method==="POST"){const sig=req.headers["x-game-signature"]||"",expected=INTERNAL?createHmac("sha256",INTERNAL).update(raw).digest("hex"):"";if(!INTERNAL||!/^[a-f0-9]{64}$/.test(sig)||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))return out(403,{error:"unauthorized_game_server"});if(!Number.isFinite(input.ts)||Math.abs(Date.now()-input.ts)>60000)return out(401,{error:"expired_event"});
if(path.endsWith("game-event")){const {data,error}=await db.rpc("hokm_apply_game_event",{p_event_id:input.eventId,p_user_id:input.userId,p_amount:input.amount||0,p_kind:input.kind||"game_event",p_reason:input.reason||"رویداد بازی",p_level_delta:input.levelDelta||0});return error?out(400,{error:"game_event_rejected"}):out(200,data)}
if(typeof input.matchId!=="string"||!Array.isArray(input.players)||input.players.length!==4||![0,1].includes(input.winnerTeam))return out(400,{error:"invalid_match_event"});const seats=new Set(input.players.map(p=>p.seat));if(seats.size!==4||![0,1,2,3].every(x=>seats.has(x))||input.players.some(p=>![0,1].includes(p.team)||p.team!==p.seat%2||typeof p.is_bot!=="boolean"))return out(400,{error:"invalid_match_players"});const {data,error}=await db.rpc("hokm_record_match",{p_match_id:input.matchId,p_room_code:clean(input.roomCode,16).toUpperCase(),p_winner_team:input.winnerTeam,p_result:input.result||{},p_players:input.players.map(p=>({user_id:p.is_bot?null:clean(p.user_id,80),seat:p.seat,team:p.team,score:Number(p.score)||0,is_bot:p.is_bot}))});if(error)return out(400,{error:"match_record_rejected"});const scores=Array.isArray(input.result?.score)?input.result.score.map(x=>Math.max(0,Math.trunc(Number(x)||0))):[];let leagueResult=null;if(scores.length===2){const league=await db.rpc("hokm_league_record_result",{p_match_id:input.matchId,p_room_code:clean(input.roomCode,16).toUpperCase(),p_winner_team:input.winnerTeam,p_score0:scores[0],p_score1:scores[1],p_players:input.players.map(p=>({user_id:p.is_bot?null:clean(p.user_id,80),seat:p.seat,team:p.team,score:Number(p.score)||0,is_bot:p.is_bot}))});if(league.error)return out(409,{error:"league_result_rejected"});leagueResult=league.data;if(leagueResult?.duplicate&&(!Number.isFinite(Number(leagueResult.handsRequired))||typeof leagueResult.finished!=="boolean")){const {data:fixture,error:fixtureError}=await db.from("hokm_league_fixtures").select("hands_played,hands_required,status,team0_hands_won,team1_hands_won").eq("room_code",clean(input.roomCode,16).toUpperCase()).maybeSingle();if(fixtureError||!fixture)return out(409,{error:"league_duplicate_result_recovery_failed"});leagueResult={...leagueResult,handsPlayed:Number(fixture.hands_played),handsRequired:Number(fixture.hands_required),finished:fixture.status==="finished",winnerTeam:fixture.status==="finished"?(Number(fixture.team0_hands_won)>Number(fixture.team1_hands_won)?0:1):null}}}return out(200,{...data,leagueResult})}
const u=await auth(req);
if(path==="/api/updates/latest"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data,error}=await db.from("hokm_theme_releases").select("id,version,title,notes,published_at").eq("status","published").in("target",["players","both"]).order("version",{ascending:false}).limit(1).maybeSingle();
 return error?out(500,{error:"بررسی نسخه جدید ناموفق بود"}):out(200,{release:data||null});
}
if(path.startsWith("/api/updates/")&&path.endsWith("/package")&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const version=Number(path.slice("/api/updates/".length,-"/package".length));
 if(!Number.isSafeInteger(version)||version<1)return out(400,{error:"شماره نسخه نامعتبر است"});
 const {data,error}=await db.from("hokm_theme_releases").select("version,css,ui").eq("status","published").in("target",["players","both"]).eq("version",version).maybeSingle();
 if(error)return out(500,{error:"دریافت بسته نسخه ناموفق بود"});
 if(!data)return out(404,{error:"بسته نسخه منتشرشده پیدا نشد"});
 const payload={version:data.version,css:data.css||"",ui:data.ui||{}};
 return out(200,{package:payload,checksum:hash(payload.css+"\n"+JSON.stringify(payload.ui))});
}
if(path==="/api/updates/install"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const version=Number(input.version);
 if(!Number.isSafeInteger(version)||version<1)return out(400,{error:"شماره نسخه نامعتبر است"});
 const {data:release,error:re}=await db.from("hokm_theme_releases").select("version").eq("status","published").in("target",["players","both"]).eq("version",version).maybeSingle();
 if(re)return out(500,{error:"اعتبارسنجی نسخه ناموفق بود"});
 if(!release)return out(409,{error:"این نسخه دیگر نسخه فعال نیست؛ نسخه جدید را دریافت کنید"});
 const {error}=await db.from("hokm_theme_installs").upsert({user_id:u.id,version,installed_at:new Date().toISOString()},{onConflict:"user_id,version",ignoreDuplicates:true});
 return error?out(500,{error:"ثبت نصب نسخه ناموفق بود"}):out(200,{ok:true,version});
}
if(path==="/api/ws-ticket"&&req.method==="POST"){if(!u)return out(401,{error:"ورود لازم است"});for(const [k,v] of wsTickets)if(v.expiresAt<=Date.now())wsTickets.delete(k);const ticket=rand();wsTickets.set(hash(ticket),{token:u.token,userId:u.id,expiresAt:Date.now()+30000});return out(201,{ticket,expiresAt:Date.now()+30000})}
if(["/api/me","/api/verify","/api/wallet"].includes(path))return u?out(200,{id:u.id,username:u.username,displayName:u.display_name,role:u.role,level:u.level,balance:u.balance}):out(401,{error:"ورود لازم است"});
if(path==="/api/profile"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const target=clean(new URL(req.url,"http://localhost").searchParams.get("userId"),64)||u.id;
 const {data:profile,error}=await db.from("hokm_users").select("id,username,display_name,avatar_url,level,created_at").eq("id",target).maybeSingle();
 if(error||!profile)return out(404,{error:"پروفایل بازیکن پیدا نشد"});
 const [{count:followers,error:fe},{count:following,error:fo},{data:stats,error:st},{data:relation,error:re}]=await Promise.all([
  db.from("hokm_user_follows").select("follower_id",{count:"exact",head:true}).eq("following_id",target),
  db.from("hokm_user_follows").select("following_id",{count:"exact",head:true}).eq("follower_id",target),
  db.from("hokm_player_stats").select("matches_played,wins,losses,total_score,kot_wins").eq("user_id",target).maybeSingle(),
  db.from("hokm_user_follows").select("follower_id").eq("follower_id",u.id).eq("following_id",target).maybeSingle()
 ]);
 if(fe||fo||st||re)return out(500,{error:"دریافت اطلاعات پروفایل ناموفق بود"});
 return out(200,{profile,stats:stats||{matches_played:0,wins:0,losses:0,total_score:0,kot_wins:0},followers:followers||0,following:following||0,isFollowing:!!relation,isSelf:target===u.id});
}
if(path==="/api/followers"&&req.method==="GET"||path==="/api/following"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const followers=path==="/api/followers";
 const {data:links,error}=await db.from("hokm_user_follows").select(followers?"follower_id":"following_id").eq(followers?"following_id":"follower_id",u.id).order("created_at",{ascending:false}).limit(300);
 if(error)return out(500,{error:"دریافت فهرست دنبال‌کنندگان ناموفق بود"});
 const ids=(links||[]).map(x=>followers?x.follower_id:x.following_id);
 const {data:users,error:e}=await db.from("hokm_users").select("id,username,display_name,avatar_url,level").in("id",ids.length?ids:[""]);
 return e?out(500,{error:"دریافت کاربران ناموفق بود"}):out(200,{users:users||[]});
}
if(path==="/api/follow"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const target=clean(input.userId,64);if(!target||target===u.id)return out(400,{error:"نمی‌توانید خودتان را دنبال کنید"});
 const {data:person,error:pe}=await db.from("hokm_users").select("id").eq("id",target).maybeSingle();
 if(pe||!person)return out(404,{error:"بازیکن پیدا نشد"});
 const {data:existing,error:ee}=await db.from("hokm_user_follows").select("follower_id").eq("follower_id",u.id).eq("following_id",target).maybeSingle();
 if(ee)return out(500,{error:"بررسی دنبال‌کردن ناموفق بود"});
 if(input.action==="unfollow"||input.action==="toggle"&&existing){
  const {error}=await db.from("hokm_user_follows").delete().eq("follower_id",u.id).eq("following_id",target);
  return error?out(500,{error:"لغو دنبال‌کردن ناموفق بود"}):out(200,{ok:true,following:false,userId:target});
 }
 if(!existing){const {error}=await db.from("hokm_user_follows").insert({follower_id:u.id,following_id:target});if(error)return out(409,{error:"دنبال‌کردن ثبت نشد"});}
 return out(200,{ok:true,following:true,userId:target});
}
if(path==="/api/invite"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const recipient=clean(input.userId,64),roomCode=clean(input.roomCode,16).toUpperCase();
 if(!recipient||recipient===u.id||!roomCode)return out(400,{error:"بازیکن و کد اتاق معتبر لازم است"});
 const {data:relation,error:re}=await db.from("hokm_user_follows").select("follower_id").eq("follower_id",recipient).eq("following_id",u.id).maybeSingle();
 if(re)return out(500,{error:"بررسی دنبال‌کننده ناموفق بود"});
 if(!relation)return out(403,{error:"فقط می‌توانید به دنبال‌کنندگان خود دعوت بفرستید"});
 const {data:room,error:ro}=await db.from("hokm_rooms").select("code,owner_id,is_open").eq("code",roomCode).maybeSingle();
 if(ro||!room||!room.is_open)return out(404,{error:"اتاق باز و فعالی پیدا نشد"});
 const {data:member,error:me}=await db.from("hokm_room_members").select("user_id").eq("room_code",roomCode).eq("user_id",u.id).maybeSingle();
 if(me||(!member&&room.owner_id!==u.id))return out(403,{error:"برای دعوت باید عضو اتاق باشید"});
 const {data:invite,error}=await db.from("hokm_player_invites").insert({sender_id:u.id,recipient_id:recipient,room_code:roomCode}).select("id,recipient_id,room_code,status,created_at,expires_at").single();
 return error?out(409,{error:"دعوت قبلی هنوز در انتظار پاسخ است"}):out(201,{ok:true,invite});
}
if(path==="/api/invites"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data:invites,error}=await db.from("hokm_player_invites").select("id,sender_id,room_code,status,created_at,expires_at").eq("recipient_id",u.id).eq("status","pending").gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}).limit(50);
 if(error)return out(500,{error:"دریافت دعوت‌ها ناموفق بود"});
 const ids=[...new Set((invites||[]).map(x=>x.sender_id))];
 const {data:users}=await db.from("hokm_users").select("id,username,display_name,avatar_url").in("id",ids.length?ids:[""]);
 const byId=new Map((users||[]).map(x=>[x.id,x]));
 return out(200,{invites:(invites||[]).map(x=>({...x,sender:byId.get(x.sender_id)||null}))});
}
if(path==="/api/invites/respond"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const id=clean(input.inviteId,64),accept=input.accept===true;
 const {data:invite,error}=await db.from("hokm_player_invites").select("id,room_code,expires_at").eq("id",id).eq("recipient_id",u.id).eq("status","pending").maybeSingle();
 if(error||!invite)return out(404,{error:"دعوت پیدا نشد یا قبلاً پاسخ داده شده است"});
 if(Date.parse(invite.expires_at)<=Date.now()){await db.from("hokm_player_invites").update({status:"expired",responded_at:new Date().toISOString()}).eq("id",id);return out(410,{error:"مهلت دعوت تمام شده است"});}
 const {error:ue}=await db.from("hokm_player_invites").update({status:accept?"accepted":"declined",responded_at:new Date().toISOString()}).eq("id",id).eq("status","pending");
 return ue?out(500,{error:"ثبت پاسخ دعوت ناموفق بود"}):out(200,{ok:true,accepted:accept,roomCode:accept?invite.room_code:null});
}
if(path==="/api/logout"&&req.method==="POST"){if(u)await db.from("hokm_sessions").delete().eq("token_hash",hash(u.token));return out(200,{ok:true})}
if(path==="/api/coins/requests"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const type=input.requestType,amount=Number(input.amount),receipt=typeof input.receiptData==="string"?input.receiptData:"";
 if(!["free","purchase"].includes(type)||!Number.isSafeInteger(amount)||amount<1||amount>100000000)return out(400,{error:"درخواست نامعتبر است"});
 if(type==="purchase"&&(!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(receipt)||receipt.length>900000))return out(400,{error:"رسید تصویر معتبر و کمتر از 650 کیلوبایت لازم است"});
 if(type==="free"&&receipt)return out(400,{error:"درخواست رایگان نباید رسید داشته باشد"});
 const {data,error}=await db.from("hokm_coin_requests").insert({user_id:u.id,request_type:type,amount,receipt_data:type==="purchase"?receipt:null}).select("id,request_type,amount,status,created_at").single();
 return error?out(400,{error:"ثبت درخواست سکه ناموفق بود"}):out(201,{ok:true,request:data});
}
if(path.startsWith("/api/admin/")){if(!u||u.role!=="admin")return out(403,{error:"دسترسی مدیر لازم است"});
if(path==="/api/admin/theme-releases"&&req.method==="GET"){
 const {data,error}=await db.from("hokm_theme_releases").select("id,version,title,notes,target,status,created_at,published_at").order("version",{ascending:false}).limit(50);
 if(error)return out(500,{error:"دریافت نسخه‌ها ناموفق بود"});
 const {data:installs}=await db.from("hokm_theme_installs").select("version");
 const {data:playerActive}=await db.from("hokm_theme_releases").select("version").eq("status","published").in("target",["players","both"]).order("version",{ascending:false}).limit(1).maybeSingle();
 const {data:vpsActive}=await db.from("hokm_theme_releases").select("version").eq("status","published").in("target",["vps","both"]).order("version",{ascending:false}).limit(1).maybeSingle();
 const counts=new Map();for(const x of installs||[])counts.set(String(x.version),(counts.get(String(x.version))||0)+1);
 const activeThemeVersion=Number(vpsActive?.version)||0,playerThemeVersion=Number(playerActive?.version)||0;return out(200,{activeThemeVersion,serverVersion:activeThemeVersion,playerThemeVersion,releases:(data||[]).map(x=>({...x,installCount:counts.get(String(x.version))||0}))});
}
if(path.startsWith("/api/admin/theme-releases/")&&req.method==="GET"&&!path.endsWith("/publish")&&!path.endsWith("/pause")){
 const id=path.slice("/api/admin/theme-releases/".length);if(!/^[0-9a-f-]{36}$/i.test(id))return out(400,{error:"شناسه نسخه نامعتبر است"});
 const {data,error}=await db.from("hokm_theme_releases").select("id,version,title,notes,css,ui,target,status").eq("id",id).maybeSingle();
 return error?out(500,{error:"دریافت جزئیات نسخه ناموفق بود"}):!data?out(404,{error:"نسخه پیدا نشد"}):out(200,{release:data});
}
if(path==="/api/admin/theme-releases"&&req.method==="POST"){
 const version=Number(input.version),title=clean(input.title,100),notes=String(input.notes||"").slice(0,2000),css=String(input.css||""),target=["players","vps","both"].includes(input.target)?input.target:"both";
 const ui=input.ui&&typeof input.ui==="object"&&!Array.isArray(input.ui)?input.ui:{};
 if(!Number.isSafeInteger(version)||version<1||!title||css.length>40000||notes.length>2000||JSON.stringify(ui).length>24000)return out(400,{error:"اطلاعات نسخه نامعتبر یا بیش از حد مجاز است"});
 if(/<\/style|@import|expression\s*\(|javascript\s*:|url\s*\(/i.test(css))return out(400,{error:"CSS شامل دستور یا منبع خارجی غیرمجاز است"});
 const {data:latest}=await db.from("hokm_theme_releases").select("version").order("version",{ascending:false}).limit(1).maybeSingle();
 if(latest&&version<=Number(latest.version))return out(409,{error:"شماره نسخه باید از همه نسخه‌های قبلی بزرگ‌تر باشد"});
 const {data,error}=await db.from("hokm_theme_releases").insert({version,title,notes,css,ui,target,created_by:u.id,status:"draft"}).select("id,version,title,status").single();
 return error?out(400,{error:"ساخت نسخه ناموفق بود"}):out(201,{ok:true,release:data});
}
if(path.startsWith("/api/admin/theme-releases/")&&path.endsWith("/publish")&&req.method==="POST"){
 const id=path.slice("/api/admin/theme-releases/".length,-"/publish".length);
 if(!/^[0-9a-f-]{36}$/i.test(id))return out(400,{error:"شناسه نسخه نامعتبر است"});
 const {data,error}=await db.rpc("hokm_publish_theme_release",{p_release_id:id,p_admin_id:u.id});
 return error?out(400,{error:"انتشار نسخه انجام نشد"}):out(200,data);
}
if(path.startsWith("/api/admin/theme-releases/")&&path.endsWith("/pause")&&req.method==="POST"){
 const id=path.slice("/api/admin/theme-releases/".length,-"/pause".length);
 if(!/^[0-9a-f-]{36}$/i.test(id))return out(400,{error:"شناسه نسخه نامعتبر است"});
 const {data,error}=await db.from("hokm_theme_releases").update({status:"paused"}).eq("id",id).eq("status","published").select("id,version").maybeSingle();
 return error?out(400,{error:"توقف انتشار ناموفق بود"}):!data?out(404,{error:"نسخه منتشرشده پیدا نشد"}):out(200,{ok:true,release:data});
}
if(path==="/api/admin/coin-requests"&&req.method==="GET"){
 const {data,error}=await db.from("hokm_coin_requests").select("id,user_id,request_type,amount,status,admin_user_id,admin_reason,created_at,resolved_at").order("created_at",{ascending:false}).limit(200);
 if(error)return out(500,{error:"دریافت درخواست‌های سکه ناموفق بود"});
 const ids=[...new Set((data||[]).map(x=>x.user_id))],{data:users}=await db.from("hokm_users").select("id,username,display_name").in("id",ids.length?ids:[""]);
 const names=new Map((users||[]).map(x=>[x.id,x]));
 return out(200,{requests:(data||[]).map(x=>({...x,hasReceipt:x.request_type==="purchase",user:names.get(x.user_id)||null}))});
}
if(path.startsWith("/api/admin/coin-requests/")&&req.method==="GET"){
 const suffix="/receipt";
 if(!path.endsWith(suffix))return out(404,{error:"رسید پیدا نشد"});
 const id=path.slice("/api/admin/coin-requests/".length,-suffix.length);
 if(!/^[0-9a-f-]{36}$/i.test(id))return out(404,{error:"رسید پیدا نشد"});
 const {data,error}=await db.from("hokm_coin_requests").select("id,request_type,receipt_data").eq("id",id).maybeSingle();
 if(error)return out(500,{error:"دریافت رسید ناموفق بود"});
 if(!data||data.request_type!=="purchase"||typeof data.receipt_data!=="string"||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data.receipt_data))return out(404,{error:"رسید تصویر پیدا نشد"});
 return out(200,{id:data.id,receiptData:data.receipt_data});
}
if(path.startsWith("/api/admin/coin-requests/")&&req.method==="POST"){
 const id=path.split("/").pop();
 if(!/^[0-9a-f-]{36}$/i.test(id)||typeof input.approve!=="boolean")return out(400,{error:"درخواست نامعتبر است"});
 const {data,error}=await db.rpc("hokm_resolve_coin_request",{p_request_id:id,p_admin_id:u.id,p_approve:input.approve,p_reason:clean(input.reason||"",300)});
 return error?out(400,{error:"تعیین تکلیف درخواست سکه انجام نشد"}):out(200,data);
}
if(path==="/api/admin/users"&&req.method==="GET"){const {data,error}=await db.from("hokm_users").select("id,username,display_name,level,banned,role,created_at").order("created_at",{ascending:false}).limit(200);if(error)return out(500,{error:"دریافت کاربران ناموفق بود"});const ids=(data||[]).map(x=>x.id),{data:w}=await db.from("hokm_wallets").select("user_id,balance").in("user_id",ids.length?ids:[""]);return out(200,{users:(data||[]).map(x=>({...x,balance:Number(w?.find(y=>y.user_id===x.id)?.balance||0)}))})}
if(path==="/api/admin/ledger"&&req.method==="GET"){const {data,error}=await db.from("hokm_coin_ledger").select("id,user_id,amount,balance_after,kind,reason,created_at").order("created_at",{ascending:false}).limit(100);return error?out(500,{error:"دریافت دفتر تراکنش ناموفق بود"}):out(200,{entries:data||[]})}
if(path==="/api/admin/coins"&&req.method==="POST"){const id=clean(input.userId,64),amount=Math.trunc(Number(input.amount));if(!id||!Number.isSafeInteger(amount)||!amount||Math.abs(amount)>1e8)return out(400,{error:"مقادیر نامعتبر است"});const {data,error}=await db.rpc("hokm_apply_coin_delta",{p_user_id:id,p_amount:amount,p_kind:amount>0?"admin_credit":"admin_debit",p_reason:clean(input.reason||"تغییر توسط مدیر"),p_actor_id:u.id});return error?out(400,{error:"کاربر پیدا نشد یا موجودی کافی نیست"}):out(200,{ok:true,balance:data})}
if(path==="/api/admin/user-status"&&req.method==="POST"){const id=clean(input.userId,64),banned=!!input.banned;if(!id)return out(400,{error:"شناسه کاربر لازم است"});const {error}=await db.from("hokm_users").update({banned}).eq("id",id);if(error)return out(400,{error:"تغییر وضعیت ناموفق بود"});if(banned)await db.from("hokm_sessions").delete().eq("user_id",id);return out(200,{ok:true,banned})}}

if(path==="/api/league"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data:season,error:se}=await db.from("hokm_league_seasons").select("id,name,status,min_teams,max_teams,hands_per_match,registration_deadline,duration_hours,match_interval_minutes,entry_fee_per_team,prize_pool,auto_start,format,champion_team_id,payout_completed_at,created_at,started_at,ends_at,completed_at").in("status",["registration","active","completed"]).order("created_at",{ascending:false}).limit(1).maybeSingle();
 if(se)return out(500,{error:"دریافت لیگ ناموفق بود"});
 if(!season)return out(200,{season:null,teams:[],fixtures:[],isAdmin:u.role==="admin"});
 const [{data:teams,error:te},{data:fixtures,error:fe}]=await Promise.all([
  db.from("hokm_league_teams").select("id,captain_id,partner_id,team_name,logo_url,ready,entry_paid,played,wins,draws,losses,goals_for,goals_against,points,created_at").eq("season_id",season.id).order("points",{ascending:false}).order("goals_for",{ascending:false}),
  db.from("hokm_league_fixtures").select("id,round_no,leg,home_team,away_team,team0_id,team1_id,status,room_code,home_score,away_score,hands_required,hands_played,team0_hands_won,team1_hands_won,scheduled_at,started_at,finished_at").eq("season_id",season.id).order("round_no").limit(5000)
 ]);
 if(te||fe)return out(500,{error:"دریافت جدول لیگ ناموفق بود"});
 const ids=[...new Set((teams||[]).flatMap(t=>[t.captain_id,t.partner_id]))];
 const {data:players}=await db.from("hokm_users").select("id,username,display_name,avatar_url").in("id",ids.length?ids:[""]);
 const myTeam=(teams||[]).find(t=>t.captain_id===u.id||t.partner_id===u.id)||null;return out(200,{season,teams:(teams||[]).map(t=>({...t,players:(players||[]).filter(p=>p.id===t.captain_id||p.id===t.partner_id)})),fixtures:fixtures||[],myTeam,canEditTeam:!!myTeam&&myTeam.captain_id===u.id,isAdmin:u.role==="admin"});
}
if(path==="/api/league/admin/history"&&req.method==="GET"){
 if(!u||u.role!=="admin")return out(403,{error:"مشاهده سوابق لیگ فقط برای مدیر مجاز است"});
 const [{data:actions,error:ae},{data:payouts,error:pe}]=await Promise.all([
  db.from("hokm_league_fixture_admin_actions").select("id,fixture_id,season_id,admin_user_id,action,forfeiting_team_id,old_scheduled_at,new_scheduled_at,reason,created_at").order("created_at",{ascending:false}).limit(100),
  db.from("hokm_league_prize_payouts").select("season_id,user_id,amount,created_at").order("created_at",{ascending:false}).limit(100)
 ]);
 if(ae||pe)return out(500,{error:"دریافت سوابق مدیر یا پرداخت جوایز ناموفق بود"});
 const ids=[...new Set([...(actions||[]).map(x=>x.admin_user_id),...(payouts||[]).map(x=>x.user_id)])];
 const fixtureIds=[...new Set((actions||[]).map(x=>x.fixture_id))];
 const [{data:users},{data:fixtures}]=await Promise.all([
  db.from("hokm_users").select("id,username,display_name").in("id",ids.length?ids:[""]),
  db.from("hokm_league_fixtures").select("id,team0_id,team1_id").in("id",fixtureIds.length?fixtureIds:[""])
 ]);
 const teamIds=[...new Set([...(actions||[]).map(x=>x.forfeiting_team_id),...(fixtures||[]).flatMap(x=>[x.team0_id,x.team1_id])].filter(Boolean))];
 const {data:teams}=await db.from("hokm_league_teams").select("id,team_name").in("id",teamIds.length?teamIds:[""]);
 const names=Object.fromEntries((users||[]).map(x=>[x.id,x.display_name||x.username||x.id]));
 const teamNames=Object.fromEntries((teams||[]).map(x=>[x.id,x.team_name]));
 const fixtureNames=Object.fromEntries((fixtures||[]).map(x=>[x.id,[teamNames[x.team0_id]||"تیم",teamNames[x.team1_id]||"تیم"].join(" مقابل ")]));
 return out(200,{actions:(actions||[]).map(x=>({...x,admin_name:names[x.admin_user_id]||x.admin_user_id,fixture_name:fixtureNames[x.fixture_id]||x.fixture_id,forfeiting_team_name:teamNames[x.forfeiting_team_id]||null})),payouts:(payouts||[]).map(x=>({...x,player_name:names[x.user_id]||x.user_id}))});
}
if(path==="/api/league/admin/resolve-fixture"&&req.method==="POST"){
 if(!u||u.role!=="admin")return out(403,{error:"تعیین تکلیف مسابقه فقط برای مدیر برنامه مجاز است"});
 const fixtureId=clean(input.fixtureId,64),action=input.action;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fixtureId))return out(400,{error:"شناسه مسابقه معتبر نیست"});
 if(!["reschedule","forfeit"].includes(action))return out(400,{error:"نوع تعیین تکلیف معتبر نیست"});
 const scheduledAt=action==="reschedule"?new Date(input.scheduledAt):null;
 if(action==="reschedule"&&(!input.scheduledAt||!Number.isFinite(scheduledAt.getTime())||scheduledAt.getTime()<=Date.now()))return out(400,{error:"زمان جدید باید در آینده باشد"});
 const forfeitTeamId=action==="forfeit"?clean(input.forfeitTeamId,64):null;
 if(action==="forfeit"&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(forfeitTeamId||""))return out(400,{error:"تیم بازنده فنی را مشخص کنید"});
 const {data,error}=await db.rpc("hokm_league_admin_resolve_fixture",{p_fixture:fixtureId,p_action:action,p_rescheduled_at:scheduledAt?.toISOString()||null,p_forfeit_team:forfeitTeamId,p_admin_id:u.id,p_reason:clean(input.reason,300)});
 if(error){const m=String(error.message||"");const message=m.includes("FIXTURE_NOT_POSTPONED")?"این مسابقه دیگر در وضعیت عقب‌افتاده نیست":m.includes("INVALID_RESCHEDULE_TIME")?"زمان جدید معتبر نیست":m.includes("INVALID_FORFEIT_TEAM")?"تیم انتخاب‌شده متعلق به این مسابقه نیست":m.includes("LEAGUE_NOT_ACTIVE")?"فصل لیگ فعال نیست":"تعیین تکلیف مسابقه انجام نشد";return out(409,{error:message})}
 return out(200,{ok:true,...data});
}
if(path==="/api/league/admin/config"&&req.method==="POST"){
 if(!u||u.role!=="admin")return out(403,{error:"تنظیمات لیگ فقط برای مدیر برنامه مجاز است"});
 const seasonId=clean(input.seasonId,64);
 const {data:season,error:se}=await db.from("hokm_league_seasons").select("id").eq("status","registration").order("created_at",{ascending:false}).limit(1).maybeSingle();
 if(se)return out(500,{error:"دریافت فصل لیگ ناموفق بود"});
 const target=seasonId||season?.id;if(!target)return out(404,{error:"فصل قابل تنظیم پیدا نشد"});
 const deadline=input.registrationDeadline?new Date(input.registrationDeadline):null;
 if(deadline&&!Number.isFinite(deadline.getTime()))return out(400,{error:"زمان پایان ثبت‌نام معتبر نیست"});
 const {data,error}=await db.rpc("hokm_league_admin_config",{p_season:target,p_name:clean(input.name,60)||null,p_min_teams:Number(input.minTeams),p_max_teams:Number(input.maxTeams),p_hands:Number(input.handsPerMatch),p_deadline:deadline?deadline.toISOString():null,p_duration_hours:Number(input.durationHours),p_match_interval:Number(input.matchIntervalMinutes),p_entry_fee:Number(input.entryFeePerTeam),p_format:input.format==="single_round_robin"?"single_round_robin":"double_round_robin",p_auto_start:input.autoStart!==false});
 return error?out(400,{error:error.message.includes("LEAGUE_NOT_CONFIGURABLE")?"تنظیمات فقط پیش از شروع لیگ قابل تغییر است":"مقادیر تنظیمات لیگ معتبر نیست"}):out(200,{ok:true,season:data});
}
if(path==="/api/league/admin/new"&&req.method==="POST"){
 if(!u||u.role!=="admin")return out(403,{error:"ساخت فصل لیگ فقط برای مدیر برنامه مجاز است"});
 const name=clean(input.name||"لیگ حکم",60);
 const minTeams=Math.max(2,Math.min(64,Number(input.minTeams)||2));
 const maxTeams=Math.max(minTeams,Math.min(64,Number(input.maxTeams)||20));
 const {data,error}=await db.from("hokm_league_seasons").insert({name,min_teams:minTeams,max_teams:maxTeams,hands_per_match:3,entry_fee_per_team:0,auto_start:true,format:"double_round_robin"}).select("id,name,status,min_teams,max_teams,hands_per_match,entry_fee_per_team,prize_pool,auto_start,format").single();
 return error?out(409,{error:"فصل جدید ساخته نشد؛ ممکن است فصل دیگری در حال ثبت‌نام یا اجرا باشد"}):out(201,{ok:true,season:data});
}
if(path==="/api/league/chat"&&["GET","POST"].includes(req.method)){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data:season,error:se}=await db.from("hokm_league_seasons").select("id").in("status",["registration","active"]).order("created_at",{ascending:false}).limit(1).maybeSingle();
 if(se)return out(500,{error:"دریافت فصل لیگ ناموفق بود"});
 if(!season)return out(404,{error:"لیگ فعالی وجود ندارد"});
 const {data:membership,error:me}=await db.from("hokm_league_teams").select("id").eq("season_id",season.id).or("captain_id.eq."+u.id+",partner_id.eq."+u.id).maybeSingle();
 if(me)return out(500,{error:"بررسی عضویت لیگ ناموفق بود"});
 if(!membership)return out(403,{error:"برای استفاده از گفت‌وگوی لیگ باید عضو یکی از تیم‌ها باشید"});
 if(req.method==="POST"){
  const message=clean(input.message,500);if(!message)return out(400,{error:"پیام خالی است"});
  const {data,error}=await db.from("hokm_league_chat_messages").insert({season_id:season.id,user_id:u.id,message}).select("id,user_id,message,created_at").single();
  return error?out(400,{error:"ارسال پیام لیگ ناموفق بود"}):out(201,{ok:true,message:{...data,display_name:u.display_name||u.username}});
 }
 const {data:messages,error}=await db.from("hokm_league_chat_messages").select("id,user_id,message,created_at").eq("season_id",season.id).order("id",{ascending:false}).limit(100);
 if(error)return out(500,{error:"دریافت گفت‌وگوی لیگ ناموفق بود"});
 const ids=[...new Set((messages||[]).map(x=>x.user_id))];
 const {data:users}=await db.from("hokm_users").select("id,username,display_name,avatar_url").in("id",ids.length?ids:[""]);
 const byId=new Map((users||[]).map(x=>[x.id,x]));
 return out(200,{messages:(messages||[]).reverse().map(x=>({...x,display_name:byId.get(x.user_id)?.display_name||byId.get(x.user_id)?.username||"بازیکن"}))});
}
if(path==="/api/league/followers"&&req.method==="GET"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data:f,error}=await db.from("hokm_user_follows").select("follower_id").eq("following_id",u.id).limit(200);
 if(error)return out(500,{error:"دریافت دنبال‌کنندگان ناموفق بود"});
 const ids=(f||[]).map(x=>x.follower_id);
 const {data:users,error:e}=await db.from("hokm_users").select("id,username,display_name,avatar_url,level").in("id",ids.length?ids:[""]).order("display_name");
 return e?out(500,{error:"دریافت فهرست هم‌تیمی‌ها ناموفق بود"}):out(200,{followers:users||[]});
}
if(path==="/api/league/register"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data,error}=await db.rpc("hokm_league_register_team",{p_captain:u.id,p_partner:clean(input.partnerId,64),p_name:clean(input.teamName,32),p_logo:input.logoUrl?String(input.logoUrl).slice(0,200000):null});
 if(error){const m=String(error.message||"");const messages={LEAGUE_CLOSED:"ثبت‌نام لیگ بسته است",INVALID_TEAM:"ترکیب تیم نامعتبر است",PARTNER_MUST_FOLLOW_CAPTAIN:"هم‌تیمی باید شما را دنبال کرده باشد",INVALID_TEAM_NAME:"نام تیم باید ۲ تا ۳۲ نویسه باشد",INVALID_TEAM_LOGO:"تصویر تیم معتبر نیست",PLAYER_ALREADY_REGISTERED:"شما یا هم‌تیمی‌تان قبلاً در لیگ ثبت‌نام کرده‌اید",LEAGUE_FULL:"ظرفیت لیگ تکمیل شده است"};const code=Object.keys(messages).find(k=>m.includes(k));return out(400,{error:messages[code]||"ثبت تیم انجام نشد"})}
 return out(201,{ok:true,...data});
}
if(path==="/api/league/team"&&req.method==="PATCH"){
 if(!u)return out(401,{error:"ورود لازم است"});
 const {data,error}=await db.rpc("hokm_league_update_team",{p_user:u.id,p_team:clean(input.teamId,64),p_name:clean(input.teamName,32)||null,p_logo:input.logoUrl===undefined?null:String(input.logoUrl).slice(0,200000)});
 return error?out(400,{error:"ویرایش تیم فقط توسط سرپرست و پیش از شروع لیگ ممکن است"}):out(200,{ok:true,...data});
}

if(path==="/api/league/fixture/start"&&req.method==="POST"){
 if(!u)return out(401,{error:"ورود لازم است"});
 if(!engine?.createLeagueRoom)return out(503,{error:"موتور بازی برای ساخت اتاق لیگ آماده نیست"});
 const id=clean(input.fixtureId,64);
 const {data:f,error:fe}=await db.from("hokm_league_fixtures").select("id,status,room_code,team0_id,team1_id,home_team,away_team,scheduled_at").eq("id",id).maybeSingle();
 if(fe||!f)return out(404,{error:"مسابقه پیدا نشد"});
 if(!f.team0_id||!f.team1_id||f.team0_id===f.team1_id)return out(409,{error:"ترکیب تیم‌های مسابقه معتبر نیست"});
 if(!["scheduled","playing"].includes(f.status))return out(409,{error:"این مسابقه در وضعیت قابل ورود نیست"});
 if(f.status==="scheduled"&&f.scheduled_at&&Date.parse(f.scheduled_at)>Date.now())return out(409,{error:"زمان شروع این مسابقه هنوز نرسیده است",scheduledAt:f.scheduled_at});
 const {data:teams,error:te}=await db.from("hokm_league_teams").select("id,captain_id,partner_id,team_name").in("id",[f.team0_id,f.team1_id]);
 if(te)return out(500,{error:"بررسی اعضای تیم‌های مسابقه ناموفق بود"});
 if(!Array.isArray(teams)||teams.length!==2||!teams.some(t=>t.id===f.team0_id)||!teams.some(t=>t.id===f.team1_id))return out(409,{error:"اطلاعات یکی از تیم‌های مسابقه ناقص است"});
 const playerIds=(teams||[]).flatMap(t=>[t.captain_id,t.partner_id]);
 if(playerIds.length!==4||playerIds.some(x=>!x)||new Set(playerIds).size!==4)return out(409,{error:"فهرست چهار بازیکن مسابقه معتبر نیست"});
 const mine=(teams||[]).find(t=>t.captain_id===u.id||t.partner_id===u.id);
 if(!mine)return out(403,{error:"فقط اعضای دو تیم این مسابقه می‌توانند وارد اتاق شوند"});
 const title="لیگ حکم · "+(teams||[]).map(t=>t.team_name).join(" مقابل ");
 const ensureFixtureStarted=async(roomCode)=>{const {data:members,error:me}=await db.from("hokm_room_members").select("user_id").eq("room_code",roomCode).eq("member_type","player");if(me)throw Error("league_roster_read_failed");if((members||[]).length===4){const {error:startError}=await db.rpc("hokm_league_fixture_mark_started",{p_room_code:roomCode});if(startError)throw Error("league_fixture_start_failed")}};
 if(f.room_code&&["scheduled","playing"].includes(f.status)){
  const {data:room}=await db.from("hokm_rooms").select("owner_id,title").eq("code",f.room_code).maybeSingle();
  if(!room&&f.status==="playing")return out(503,{error:"اطلاعات اتاق مسابقه ناقص است؛ برای جلوگیری از شروع مجدد بازی، اتاق بازسازی خودکار نشد"});
  const ownerId=room?.owner_id||u.id,roomTitle=room?.title||title;
  let roomInserted=false;
  if(!room){const {error:re}=await db.from("hokm_rooms").insert({code:f.room_code,owner_id:ownerId,title:roomTitle,rules:{leagueFixtureId:f.id,league:true,private:true,fee:0,chat:true},is_open:true,is_private:true,state:{phase:"waiting",version:1}});if(re)return out(500,{error:"بازیابی اطلاعات اتاق لیگ ناموفق بود"});roomInserted=true}
  try{await engine.ensureLeagueRoom(f.room_code,ownerId,roomTitle,playerIds,f.id,f.status==="scheduled")}
  catch(err){if(roomInserted)await db.from("hokm_rooms").delete().eq("code",f.room_code);return out(503,{error:f.status==="playing"?"بازی در حال اجراست اما وضعیت موتور قابل بازیابی نیست؛ برای جلوگیری از از دست رفتن نتیجه، اتاق از نو ساخته نشد":"بازیابی اتاق لیگ ناموفق بود"})}
  const {error:joinError}=await db.rpc("hokm_league_room_join",{p_room_code:f.room_code,p_user_id:u.id});
  if(joinError)return out(403,{error:"تخصیص صندلی تیم لیگ ناموفق بود"});
  try{await ensureFixtureStarted(f.room_code)}catch(err){return out(503,{error:"چهار صندلی ثبت شد اما ثبت شروع مسابقه ناموفق بود؛ دوباره تلاش کنید"})}
  return out(200,{ok:true,roomCode:f.room_code,recovered:true});
 }
 if(f.status!=="scheduled")return out(409,{error:"این مسابقه قابل شروع نیست"});
 const code=rand(8).slice(0,8).toUpperCase();
 const {error:ce}=await db.from("hokm_rooms").insert({code,owner_id:u.id,title,rules:{leagueFixtureId:f.id,league:true,private:true,fee:0,chat:true},is_open:true,is_private:true,state:{phase:"waiting",version:1}});
 if(ce)return out(500,{error:"ساخت اتاق مسابقه ناموفق بود"});
 const {data:updated,error:ue}=await db.from("hokm_league_fixtures").update({room_code:code,status:"scheduled",started_at:null}).eq("id",f.id).eq("status","scheduled").is("room_code",null).select("id").maybeSingle();
 if(ue||!updated){await db.from("hokm_rooms").delete().eq("code",code);return out(409,{error:"مسابقه هم‌زمان توسط کاربر دیگری آماده شده است"});}
 try{await engine.createLeagueRoom(code,u.id,title,playerIds,f.id)}
 catch(err){await db.from("hokm_league_fixtures").update({room_code:null,status:"scheduled"}).eq("id",f.id).eq("room_code",code);await db.from("hokm_rooms").delete().eq("code",code);return out(500,{error:"راه‌اندازی موتور اتاق لیگ ناموفق بود"})}
 const {error:je}=await db.rpc("hokm_league_room_join",{p_room_code:code,p_user_id:u.id});
 if(je){await engine.closeLeagueRoom(code).catch(()=>{});await db.from("hokm_league_fixtures").update({room_code:null,status:"scheduled"}).eq("id",f.id).eq("room_code",code);await db.from("hokm_rooms").delete().eq("code",code);return out(500,{error:"تخصیص صندلی تیم لیگ ناموفق بود"})}
 try{await ensureFixtureStarted(code)}catch(err){return out(503,{error:"چهار صندلی ثبت شد اما ثبت شروع مسابقه ناموفق بود؛ دوباره تلاش کنید"})}
 return out(201,{ok:true,roomCode:code});
}
if(path==="/api/league/start"&&req.method==="POST"){
 if(!u||u.role!=="admin")return out(403,{error:"شروع لیگ فقط با دسترسی مدیر ممکن است"});
 const {data:season}=await db.from("hokm_league_seasons").select("id").eq("status","registration").maybeSingle();
 if(!season)return out(400,{error:"فصل آماده شروع نیست"});
 const {data,error}=await db.rpc("hokm_league_start",{p_season:season.id});
 return error?out(400,{error:error.message.includes("LEAGUE_NEEDS_MORE_TEAMS")?"تعداد تیم‌های آماده برای شروع لیگ کافی نیست":error.message.includes("LEAGUE_EXCEEDS_MAX_TEAMS")?"تعداد تیم‌ها از ظرفیت تعیین‌شده بیشتر است":"شروع لیگ ناموفق بود"}):out(200,{ok:true,...data});
}
if(path==="/api/leaderboard"&&req.method==="GET"){if(!u)return out(401,{error:"ورود لازم است"});const {data,error}=await db.rpc("hokm_get_leaderboard",{p_limit:50});return error?out(500,{error:"دریافت جدول رتبه‌بندی ناموفق بود"}):out(200,{entries:data||[]})}
if(path==="/api/rooms"&&req.method==="GET"){if(!u)return out(401,{error:"ورود لازم است"});const {data:r,error}=await db.from("hokm_rooms").select("code,title,rules,is_open,is_private,state,updated_at,owner_id").eq("is_open",true).eq("is_private",false).order("updated_at",{ascending:false}).limit(50);if(error)return out(500,{error:"دریافت اتاق‌ها ناموفق بود"});const codes=(r||[]).map(x=>x.code),{data:m}=await db.from("hokm_room_members").select("room_code,member_type,seat").in("room_code",codes.length?codes:[""]);return out(200,{rooms:(r||[]).map(x=>({...x,players:(m||[]).filter(y=>y.room_code===x.code&&y.member_type==="player").length,spectators:(m||[]).filter(y=>y.room_code===x.code&&y.member_type==="spectator").length}))})}
if(path==="/api/rooms/create"&&req.method==="POST"){if(!u)return out(401,{error:"ورود لازم است"});const title=clean(input.title||"اتاق حکم",40),code=rand(4).slice(0,6).toUpperCase();const {error}=await db.from("hokm_rooms").insert({code,owner_id:u.id,title,rules:input.rules&&typeof input.rules==="object"?input.rules:{},is_open:true,is_private:!!input.isPrivate,state:{phase:"waiting",version:1}});if(error)return out(400,{error:"ساخت اتاق ناموفق بود"});const {data,error:e}=await db.rpc("hokm_room_join",{p_room_code:code,p_user_id:u.id,p_member_type:"player"});if(e){await db.from("hokm_rooms").delete().eq("code",code);return out(500,{error:"ورود به اتاق ناموفق بود"})}return out(201,{ok:true,room:{code,title,...data}})}
if(path==="/api/rooms/join"&&req.method==="POST"){if(!u)return out(401,{error:"ورود لازم است"});const code=clean(input.roomCode,16).toUpperCase();if(!code)return out(400,{error:"کد اتاق لازم است"});const {data:f}=await db.from("hokm_league_fixtures").select("status").eq("room_code",code).maybeSingle();if(f&&!input.spectator){const {data,error}=await db.rpc("hokm_league_room_join",{p_room_code:code,p_user_id:u.id});return error?out(403,{error:"این اتاق فقط برای بازیکنان ثبت‌شده همین مسابقه است"}):out(200,{ok:true,roomCode:code,...data})}if(f&&input.spectator){const {data,error}=await db.rpc("hokm_room_join",{p_room_code:code,p_user_id:u.id,p_member_type:"spectator"});return error?out(400,{error:"ورود تماشاگر ناموفق بود"}):out(200,{ok:true,roomCode:code,...data})}const {data,error}=await db.rpc("hokm_room_join",{p_room_code:code,p_user_id:u.id,p_member_type:input.spectator?"spectator":"player"});return error?out(400,{error:error.message==="ROOM_FULL"?"اتاق ظرفیت ندارد":"اتاق در دسترس نیست"}):out(200,{ok:true,roomCode:code,...data})}
if(path==="/api/rooms/leave"&&req.method==="POST"){if(!u)return out(401,{error:"ورود لازم است"});const {data,error}=await db.rpc("hokm_room_leave",{p_room_code:clean(input.roomCode,16).toUpperCase(),p_user_id:u.id});return error?out(400,{error:"خروج از اتاق ناموفق بود"}):out(200,data)}
if(path==="/api/chat-record"&&req.method==="POST"){if(!u)return out(401,{error:"ورود لازم است"});const message=clean(input.message,300);if(!message)return out(400,{error:"پیام خالی است"});const {error}=await db.from("hokm_chat_messages").insert({room_code:clean(input.roomCode,16)||null,user_id:u.id,message});return error?out(400,{error:"ثبت پیام ناموفق بود"}):out(200,{ok:true})}
return out(404,{error:"not_found"});
}catch(e){console.error("request_failed",path,String(e));return out(e.status||500,{error:e.status?e.message:"خطای داخلی سرویس"})}}
async function bootstrap(){if(!INTERNAL){const {data,error}=await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").single();if(error||!/^[a-f0-9]{64}$/i.test(data?.value?.key||""))throw Error("Set HOKM_INTERNAL_KEY or configure internal_game_key in local PostgreSQL");INTERNAL=data.value.key}if(!/^[a-f0-9]{64}$/i.test(INTERNAL))throw Error("HOKM_INTERNAL_KEY must be 64 hexadecimal characters")}
const pathnameIndex=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","index.html");

const server=http.createServer((req,res)=>main(req,res).catch(e=>{console.error("request_failed",String(e));if(!res.headersSent)send(res,500,{error:"internal_error"});else res.destroy()}));
const wss=new WebSocketServer({noServer:true,maxPayload:300000,perMessageDeflate:false});
const wsPeers=new Map();
const wsTickets=new Map();
function wsAdmission(ip){const now=Date.now(),x=wsPeers.get(ip)||{started:now,attempts:0,active:0};if(now-x.started>=60000){x.started=now;x.attempts=0}x.attempts++;if(x.attempts>60||x.active>=20){wsPeers.set(ip,x);return false}x.active++;wsPeers.set(ip,x);return true}
function wsRelease(ip){const x=wsPeers.get(ip);if(x){x.active=Math.max(0,x.active-1);if(!x.active&&Date.now()-x.started>60000)wsPeers.delete(ip)}}
setInterval(()=>{const now=Date.now();for(const [ip,x] of wsPeers)if(!x.active&&now-x.started>120000)wsPeers.delete(ip)},60000).unref();
let engine,runtimeOwner="",runtimeLeaseTimer=null,runtimeLeaseHealthy=false,runtimeLeaseExpiresAt=0,leagueTimer=null;
async function initRealtime(){
 runtimeOwner=rand(32);
 let lease=null,leaseError=null;
 const leaseDeadline=Date.now()+90000;
 do{
  const result=await db.rpc("hokm_runtime_claim",{p_owner_token:runtimeOwner,p_lease_seconds:30});
  lease=result.data;leaseError=result.error;
  if(leaseError)throw Error("Runtime lease claim failed: "+leaseError.message);
  if(lease?.claimed)break;
  await new Promise(resolve=>setTimeout(resolve,1500));
 }while(Date.now()<leaseDeadline);
 if(!lease?.claimed)throw Error("Runtime lease remained owned after 90 seconds");
 const state=lease.runtimeData||{};
 runtimeLeaseHealthy=true;runtimeLeaseExpiresAt=Date.now()+30000;
 let runtimeRenewing=false;
 runtimeLeaseTimer=setInterval(async()=>{
  if(runtimeRenewing)return;
  runtimeRenewing=true;
  try{
   const {data,error}=await db.rpc("hokm_runtime_renew",{p_owner_token:runtimeOwner,p_lease_seconds:30});
   if(error){
    if(Date.now()<runtimeLeaseExpiresAt){console.error("runtime_lease_renew_retry",String(error.message||error));return}
    throw Error(error.message||"runtime_lease_expired");
   }
   if(data!==true)throw Error("runtime_lease_not_renewed");
   runtimeLeaseExpiresAt=Date.now()+30000;
  }catch(e){
   runtimeLeaseHealthy=false;
   console.error("runtime_lease_lost; stopping Node runtime",String(e));
   for(const ws of wss.clients)try{ws.terminate()}catch{}
   server.close(()=>process.exit(1));
   setTimeout(()=>process.exit(1),1000);
  }finally{runtimeRenewing=false}
 },8000);
 runtimeLeaseTimer.unref();
 let writeQueue=Promise.resolve();
 const storage={
  async get(k){return state[k]},
  async put(k,v){
   const task=writeQueue.catch(()=>{}).then(async()=>{
    const {data,error}=await db.rpc("hokm_runtime_store_put",{p_owner_token:runtimeOwner,p_key:k,p_value:v});
    if(error)throw Error("durable_runtime_write_failed: "+error.message);
    if(!data?.saved)throw Error("durable_runtime_lease_lost");
    state[k]=v;return data;
   });
   writeQueue=task;return task;
  },
  async ensureRoom(code,ownerId,title,rules,isOpen,isPrivate){
   const {error}=await db.from("hokm_rooms").upsert({
    code,owner_id:ownerId,title,rules,is_open:isOpen,is_private:isPrivate,
    state:{phase:"waiting",version:1}
   },{onConflict:"code",ignoreDuplicates:true});
   if(error)throw Error("room_registry_write_failed: "+error.message);
   const {error:updateError}=await db.from("hokm_rooms").update({title,rules,is_open:isOpen,is_private:isPrivate}).eq("code",code);
   if(updateError)throw Error("room_registry_update_failed: "+updateError.message);
  },
  async roomJoin(code,userId,memberType,preferredSeat=null){
   const {data,error}=await db.rpc("hokm_room_join",{p_room_code:code,p_user_id:userId,p_member_type:memberType,p_preferred_seat:preferredSeat});
   if(error||!data?.ok)throw Error("room_membership_join_failed: "+(error?.message||"membership_rejected"));
   return data;
  },
  async markLeagueFixtureStarted(code){
   const {data,error}=await db.rpc("hokm_league_fixture_mark_started",{p_room_code:code});
   if(error||!data?.ok)throw Error("league_fixture_start_failed: "+(error?.message||"start_rejected"));
   return data;
  },
  async roomLeave(code,userId){
   const {error}=await db.rpc("hokm_room_leave",{p_room_code:code,p_user_id:userId});
   if(error)throw Error("room_membership_leave_failed: "+error.message);
  },
  async setRoomOpen(code,isOpen){
   const {error}=await db.from("hokm_rooms").update({is_open:isOpen}).eq("code",code);
   if(error)throw Error("room_open_state_update_failed: "+error.message);
  },
  async submitRoomAction(code,userId,actionId,actionType,payload){
   const {data,error}=await db.rpc("hokm_submit_room_action",{
    p_room_code:code,p_user_id:userId,p_action_id:actionId,p_action_type:actionType,p_payload:payload
   });
   if(error)throw Error("room_action_ingest_failed: "+error.message);
   if(data?.duplicate&&data?.conflict)throw Error("room_action_id_conflict");
   return data;
  },
  async listPendingRoomActions(limit=1000){
   const {data,error}=await db.from("hokm_room_actions").select("id,room_code,user_id,action_id,action_type,payload")
    .is("processed_at",null).order("id",{ascending:true}).limit(Math.min(1000,Math.max(1,limit)));
   if(error)throw Error("pending_room_actions_read_failed: "+error.message);
   return data||[];
  },
  async claimRoomEngine(code){
   const {data,error}=await db.rpc("hokm_claim_room_engine",{p_room_code:code,p_worker_id:runtimeOwner,p_lease_seconds:60});
   if(error)throw Error("room_engine_lease_failed: "+error.message);
   return data;
  },
  async rejectOrphanRoomAction(code,sequence,reason){
   const {data,error}=await db.rpc("hokm_reject_orphan_room_action",{p_owner_token:runtimeOwner,p_room_code:code,p_action_row_id:sequence,p_reason:reason});
   if(error||!data?.rejected)throw Error("orphan_room_action_rejection_failed: "+(error?.message||data?.reason||"not_rejected"));
   return data;
  },
  async commitRoomAction(code,sequence,runtimeSnapshot,roomState,result={}){
   const lease=await this.claimRoomEngine(code);
   if(!lease?.claimed)throw Error("room_engine_lease_not_owned");
   const {data,error}=await db.rpc("hokm_runtime_commit_room_action",{
    p_owner_token:runtimeOwner,p_room_code:code,p_action_row_id:sequence,
    p_runtime_snapshot:runtimeSnapshot,p_room_state:roomState,p_result:result
   });
   if(error||!data?.committed)throw Error("atomic_room_action_commit_failed: "+(error?.message||data?.reason||"not_committed"));
   state.hub_snapshot=runtimeSnapshot;return data;
  }
 };
 const runtimeEnv={...process.env,HOKM_INTERNAL_KEY:INTERNAL,HOKM_NODE_API_URL:process.env.HOKM_NODE_API_URL||"http://127.0.0.1:"+PORT};
 engine=makeEngine(runtimeEnv,storage,state.hub_snapshot||{});
 let recoveryRunning=false;const recover=async()=>{if(!runtimeLeaseHealthy||recoveryRunning)return;recoveryRunning=true;try{await messageScheduler.runExclusive(()=>engine.recoverPending(1000))}catch(e){runtimeLeaseHealthy=false;console.error("pending_room_recovery_failed; stopping runtime to prevent divergent state",String(e));for(const peer of wss.clients)try{peer.terminate()}catch{}server.close(()=>process.exit(1));setTimeout(()=>process.exit(1),1000)}finally{recoveryRunning=false}};
 let recovery=await messageScheduler.runExclusive(()=>engine.recoverPending(1000));
 for(let attempt=0;recovery.remaining>0&&attempt<12;attempt++){await new Promise(resolve=>setTimeout(resolve,5000));recovery=await engine.recoverPending(1000)}
 if(recovery.remaining>0)throw Error("pending_room_actions_remain_unrecovered");
 engine.resume();
 try{
  await db.listen("hokm_room_action",payload=>{
   try{JSON.parse(payload);void recover()}catch(e){console.warn("invalid_room_action_notification",String(e));void recover()}
  },()=>{void recover()});
 }catch(e){console.error("local_room_action_listener_unavailable; durable polling remains active",String(e))}
 let leagueSchedulerRunning=false;const runLeagueScheduler=async()=>{if(leagueSchedulerRunning)return;leagueSchedulerRunning=true;try{const {error}=await db.rpc("hokm_league_start_due");if(error){console.error("league_scheduler_failed",String(error.message||error));return}const {data:expiredRooms}=await db.from("hokm_league_fixtures").select("room_code").eq("status","postponed").not("room_code","is",null).limit(100);for(const row of expiredRooms||[])await engine?.closeLeagueRoom?.(row.room_code)}catch(e){console.error("league_scheduler_failed",String(e))}finally{leagueSchedulerRunning=false}};
 await runLeagueScheduler();leagueTimer=setInterval(runLeagueScheduler,30000);leagueTimer.unref?.();
 const recoveryTimer=setInterval(recover,5000);recoveryTimer.unref();

}
server.on("upgrade",(req,socket,head)=>{if(!runtimeLeaseHealthy||Date.now()>=runtimeLeaseExpiresAt){socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");socket.destroy();return}const peerIp=clientIp(req);if(!wsAdmission(peerIp)){socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");socket.destroy();return}(async()=>{const u=new URL(req.url,"http://localhost");if(u.pathname!=="/ws"){wsRelease(peerIp);socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");socket.destroy();return}
const wsOrigin=req.headers.origin||"";if(wsOrigin&&!origins.includes("*")&&!origins.includes(wsOrigin)){wsRelease(peerIp);socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");socket.destroy();return}
const ticket=u.searchParams.get("ticket")||"",ticketData=wsTickets.get(hash(ticket));if(ticketData)wsTickets.delete(hash(ticket));const token=ticketData?.token||"",user=ticketData&&ticketData.expiresAt>Date.now()?await authToken(token):null;if(!user||user.id!==ticketData.userId){wsRelease(peerIp);socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");socket.destroy();return}
wss.handleUpgrade(req,socket,head,ws=>{const c={id:null,user,token,authCheckedAt:Date.now(),ping:0,sock:{destroyed:false,destroy(){if(this.destroyed)return;this.destroyed=true;try{ws.close(4001,"session replaced")}catch{ws.terminate()}}},deliver(data){if(ws.readyState===WebSocket.OPEN)ws.send(data)}};
let pingAt=0,lastPongAt=Date.now(),messageWindow=Date.now(),messageCount=0;
const heartbeat=setInterval(()=>{if(ws.readyState!==WebSocket.OPEN)return;if(Date.now()-lastPongAt>60000){ws.terminate();return}pingAt=Date.now();ws.ping()},20000);
const sessionGuard=setInterval(async()=>{if(ws.readyState!==WebSocket.OPEN)return;try{const fresh=await authToken(token);if(!fresh||fresh.id!==user.id){ws.close(4001,"session expired or revoked");return}c.user=fresh;c.authCheckedAt=Date.now()}catch{ws.close(1011,"session validation unavailable")}},60000);
ws.on("pong",()=>{lastPongAt=Date.now();if(pingAt)c.ping=lastPongAt-pingAt});
ws.on("message",data=>{try{if(!runtimeLeaseHealthy||Date.now()>=runtimeLeaseExpiresAt){ws.close(1012,"runtime lease expired");process.exit(1);return}const now=Date.now();if(now-messageWindow>=10000){messageWindow=now;messageCount=0}if(++messageCount>120){ws.close(1008,"message rate exceeded");return}const m=JSON.parse(data.toString());if(!m||typeof m!=="object"||Array.isArray(m))throw Error("invalid_message");messageScheduler.runMessage(c,async()=>{const leaseOk=await engine.claimRoomForClient(c.id);if(!leaseOk){c.deliver(JSON.stringify({t:"error",msg:"اتاق در حال بازیابی است؛ دوباره تلاش کنید"}));return}await engine.processMessage(c,m)}).catch(e=>{runtimeLeaseHealthy=false;console.error("game_message_commit_failed; stopping runtime to prevent divergent state",String(e));for(const peer of wss.clients)try{peer.terminate()}catch{}server.close(()=>process.exit(1));setTimeout(()=>process.exit(1),1000)});}catch{c.sock.destroy()}});
ws.on("close",()=>{clearInterval(heartbeat);clearInterval(sessionGuard);wsRelease(peerIp);c.sock.destroyed=true;engine.close(c)});ws.on("error",()=>{clearInterval(heartbeat);clearInterval(sessionGuard);wsRelease(peerIp);c.sock.destroyed=true;engine.close(c)});});})().catch(e=>{wsRelease(peerIp);console.error("websocket_upgrade_failed",String(e));try{socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n")}catch{}socket.destroy()})});
bootstrap().then(initRealtime).then(()=>server.listen(PORT,"0.0.0.0",()=>console.log("Hokm Padeshahi Node API and WebSocket listening on "+PORT))).catch(e=>{console.error("startup_failed",String(e));process.exit(1)});

async function shutdown(){clearInterval(runtimeLeaseTimer);clearInterval(leagueTimer);try{await engine?.flush()}catch(e){console.error("snapshot_flush_failed",String(e))}for(const ws of wss.clients)try{ws.close(1001,"server shutdown")}catch{}try{if(runtimeOwner)await db.rpc("hokm_runtime_release",{p_owner_token:runtimeOwner})}catch(e){console.error("runtime_lease_release_failed",String(e))}try{await db.close()}catch(e){console.error("database_pool_close_failed",String(e))}server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),5000).unref()}
process.once("SIGTERM",shutdown);process.once("SIGINT",shutdown);
