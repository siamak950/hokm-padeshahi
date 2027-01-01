import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("manager API is role-gated and coin changes use the audited wallet RPC",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const adminStart=source.indexOf('if(path.startsWith("/api/admin/"))');
  const adminEnd=source.indexOf('if(path==="/api/league"');
  const admin=source.slice(adminStart,adminEnd);
  assert.ok(adminStart>=0&&adminStart<adminEnd,"admin routes must have a bounded section");
  assert.match(admin,/if\(!u\|\|u\.role!=="admin"\)return out\(403/);
  assert.ok(admin.includes('/api/admin/users'));
  assert.ok(admin.includes('/api/admin/ledger'));
  assert.ok(admin.includes('/api/admin/coins'));
  assert.ok(admin.includes('db.rpc("hokm_apply_coin_delta"'));
  assert.ok(admin.includes('p_actor_id:u.id'));
  assert.ok(admin.includes('p_kind:amount>0?"admin_credit":"admin_debit"'));
});

test("coin request list omits receipt bytes and receipt retrieval stays admin-only",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const start=source.indexOf('if(path.startsWith("/api/admin/"))');
  const end=source.indexOf('if(path==="/api/league"');
  const admin=source.slice(start,end);
  const listStart=admin.indexOf('if(path==="/api/admin/coin-requests"&&req.method==="GET")');
  const receiptStart=admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="GET")');
  const postStart=admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="POST")');
  const list=admin.slice(listStart,receiptStart);
  const receipt=admin.slice(receiptStart,postStart);
  assert.ok(start>=0&&start<end&&listStart>=0&&receiptStart>listStart&&postStart>receiptStart);
  assert.ok(list.includes('hasReceipt:x.request_type==="purchase"'));
  assert.doesNotMatch(list,/receipt_data|receiptData/);
  assert.ok(receipt.includes('.select("id,request_type,receipt_data")'));
  assert.ok(receipt.includes('data:image\\/(?:png|jpeg|webp);base64'));
  assert.ok(source.includes('if(path.startsWith("/api/admin/")){if(!u||u.role!=="admin")'));
});

test("manager UI exposes receipt viewing and explicit approve/reject actions",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  assert.ok(source.includes("adminreqapprove"));
  assert.ok(source.includes("adminreqreject"));
  assert.ok(source.includes("adminreceipt"));
  assert.ok(source.includes("showAdminReceipt"));
  assert.ok(source.includes("window.hkRequest('/api/admin/coin-requests/'+id+'/receipt')"));
  assert.ok(source.includes("hokm_resolve_coin_request"));
});

test("runtime manager UI injection anchors still match the served HTML",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const page=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const refresh="async function refreshAdmin(){if(window.hkProfile?.role!=='admin')throw Error('دسترسی مدیر لازم است');const [u,l]=await Promise.all([window.hkRequest('/api/admin/users'),window.hkRequest('/api/admin/ledger')]);window.hkAdminCache={users:u.users||[],entries:l.entries||[]};admin=true;open('p')}";
 const cache="const cache=window.hkAdminCache||{users:[],entries:[]};";
 const render="`<h3>آخرین تراکنش‌ها</h3>`+cache.entries.map(x=>`<div class=\"pane\">${esc(x.username)} | ${+x.amount} | مانده ${+x.balance_after}<br>${esc(x.kind)} — ${esc(x.reason||'')}</div>`).join('');";
 const handler="if(a==='admincoin'){const amount=Number(prompt('مقدار تغییر سکه؛ مثبت برای افزایش و منفی برای کاهش'));";
 assert.ok(page.includes(refresh),"admin refresh replacement anchor must exist");
 assert.ok(page.includes(cache),"admin cache replacement anchor must exist");
 assert.ok(page.includes(render),"admin render replacement anchor must exist");
 assert.ok(page.includes(handler),"admin action replacement anchor must exist");
 assert.ok(source.includes("adminRefreshNew=")&&source.includes("cacheNew=")&&source.includes("renderNew=")&&source.includes("handlerNew="),"server must define all manager UI replacements");
});


test("player coin purchase submits the receipt to the authenticated server API",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  assert.ok(source.includes("coinSubmitOld="),"server must target the legacy local receipt handler");
  assert.ok(source.includes("coinSubmitNew="),"server must inject the secure purchase request handler");
  assert.ok(source.includes("requestType:'purchase',amount:requestedAmount,receiptData"),"purchase payload must include type, amount and image receipt");
  assert.ok(source.includes("html=html.replace(coinSubmitOld,coinSubmitNew)"),"served HTML must apply the purchase handler replacement");
  assert.ok(source.includes("if(!html.includes(coinSubmitOld)"),"server must fail closed if the legacy UI anchor changes");
  assert.ok(source.includes('if(path==="/api/coins/requests"&&req.method==="POST")'),"authenticated purchase API route must exist");
});


test("manager UI refresh, receipt view and resolution handlers are fully injected",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 assert.ok(source.includes("window.hkRequest('/api/admin/coin-requests')"),"admin refresh must fetch coin requests");
 assert.ok(source.includes("requests:r.requests||[]"),"admin request list must be cached");
 assert.ok(source.includes("r.hasReceipt?btn('adminreceipt:'+r.id"),"purchase requests must expose a receipt action");
 assert.ok(source.includes("r.status==='pending'?btn('adminreqapprove:'+r.id"),"pending requests must expose approve and reject actions");
 assert.ok(source.includes("window.hkRequest('/api/admin/coin-requests/'+i,{method:'POST',body:JSON.stringify({approve,reason})})"),"manager decisions must use the authenticated server route");
 assert.ok(source.includes("html=html.replace(coinSubmitOld,coinSubmitNew).replace(adminRefreshOld,adminRefreshNew).replace(cacheOld,cacheNew).replace(renderOld,renderNew).replace(handlerOld,handlerNew)"),"all manager UI changes must be applied to the served page");
 assert.ok(source.includes("if(!html.includes(coinSubmitOld)||!html.includes(adminRefreshOld)||!html.includes(cacheOld)||!html.includes(renderOld)||!html.includes(handlerOld))"),"server must fail closed if any UI injection anchor changes");
});

test("coin request API rejects unauthenticated players and limits receipt retrieval to admins",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const purchase=source.slice(source.indexOf('if(path==="/api/coins/requests"'),source.indexOf('if(path.startsWith("/api/admin/"))'));
 const admin=source.slice(source.indexOf('if(path.startsWith("/api/admin/"))'),source.indexOf('if(path==="/api/league"'));
 assert.ok(purchase.includes('if(!u)return out(401'),"coin purchase must require a signed-in user");
 assert.ok(admin.startsWith('if(path.startsWith("/api/admin/")){if(!u||u.role!=="admin")return out(403'),"all receipt and resolution endpoints must require admin role");
 assert.ok(admin.includes('db.rpc("hokm_resolve_coin_request"'),"approval must resolve through the audited database RPC");
});


test("coin request migration locks decisions, checks admin role, and delegates wallet credits to the audited ledger",async()=>{
 const migration=await readFile(new URL("../supabase/migrations/20261230150000_add_idempotent_coin_requests.sql",import.meta.url),"utf8");
 for(const token of [
  "create table if not exists public.hokm_coin_requests",
  "request_type in ('free','purchase')",
  "status in ('pending','approved','rejected')",
  "receipt_data is not null",
  "enable row level security",
  "revoke all on public.hokm_coin_requests from public,anon,authenticated",
  "security definer set search_path=''",
  "select role into v_role",
  "if v_role is distinct from 'admin' then raise exception 'admin_required'",
  "for update",
  "if r.status<>'pending' then",
  "hokm_apply_coin_delta",
  "ledger_balance_after=v_balance",
  "revoke all on function public.hokm_resolve_coin_request",
  "to service_role"
 ]) assert.ok(migration.toLowerCase().includes(token.toLowerCase()),"coin request migration missing safeguard: "+token);
 assert.match(migration,/p_kind:=case when r\.request_type='free' then 'admin_credit' else 'purchase_credit' end/);
 assert.match(migration,/if r\.status<>'pending' then[\s\S]*?duplicate',true/);
});


test("versioned theme releases are admin-only, authenticated, and recorded per player",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const player=source.slice(source.indexOf('if(path==="/api/updates/latest"'),source.indexOf('if(path==="/api/ws-ticket"'));
 const admin=source.slice(source.indexOf('if(path.startsWith("/api/admin/"))'),source.indexOf('if(path==="/api/league"'));
 assert.ok(player.includes('if(!u)return out(401'),"theme update checks require an authenticated player");
 assert.ok(player.includes('hokm_theme_releases'),"players must receive the published release");
 assert.ok(player.includes('hokm_theme_installs'),"player installations must be recorded");
 assert.ok(player.includes('eq("status","published")'),"players must never receive drafts or paused releases");
 assert.ok(admin.includes('if(path.startsWith("/api/admin/")){if(!u||u.role!=="admin")'),"theme publishing routes must be manager-only");
 assert.ok(admin.includes('hokm_publish_theme_release'),"publishing must use the admin-checked atomic RPC");
 assert.ok(admin.includes('css.length>40000'),"theme package size must be bounded");
 assert.ok(admin.includes('url\\s*\\('),"external CSS URLs must be rejected");
 assert.ok(source.includes('hkThemeReleasePanel'),"manager page must expose the theme release controls");
 assert.ok(source.includes('دانلود و اعمال تغییرات'),"players must be prompted to download the update");
 assert.ok(source.includes("hkPublishedTheme"),"downloaded theme CSS must persist across reloads");
});

test("theme release migration restricts direct access and serializes publishing",async()=>{
 const migration=await readFile(new URL("../supabase/migrations/20261230180000_add_versioned_theme_releases.sql",import.meta.url),"utf8");
 for(const token of [
  "create table if not exists public.hokm_theme_releases",
  "version bigint not null unique",
  "status in ('draft','published','paused','archived')",
  "create table if not exists public.hokm_theme_installs",
  "enable row level security",
  "revoke all on public.hokm_theme_releases from public,anon,authenticated",
  "revoke all on public.hokm_theme_installs from public,anon,authenticated",
  "security definer set search_path=''",
  "if v_role is distinct from 'admin' then raise exception 'admin_required'",
  "for update",
  "grant execute on function public.hokm_publish_theme_release"
 ])assert.ok(migration.toLowerCase().includes(token.toLowerCase()),"theme release migration missing safeguard: "+token);
});


test("published player themes are authenticated, admin-published, and restored after reload",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const admin=source.slice(source.indexOf('if(path.startsWith("/api/admin/"))'),source.indexOf('if(path==="/api/league"'));
 const player=source.slice(source.indexOf('if(path==="/api/updates/latest"'),source.indexOf('if(path==="/api/ws-ticket"'));
 assert.ok(admin.includes('if(!u||u.role!=="admin")return out(403'),"theme management must be admin-only");
 assert.ok(admin.includes('db.from("hokm_theme_releases").insert'),"manager must create a draft release");
 assert.ok(admin.includes('db.rpc("hokm_publish_theme_release"'),"publishing must use the admin-checked database RPC");
 assert.ok(player.includes('if(!u)return out(401'),"players must be authenticated to fetch or install updates");
 assert.ok(player.includes('db.from("hokm_theme_releases").select("id,version,title,notes,published_at")'),"players receive release metadata before downloading the payload");
 assert.ok(source.includes('db.from("hokm_theme_releases").select("version,css,ui")'),"published CSS is fetched only through the package endpoint");
 assert.ok(source.includes('checksum:hash(payload.css'),"downloaded package includes a SHA-256 checksum");
 assert.ok(player.includes('db.from("hokm_theme_installs").upsert'),"successful installs must be recorded");
 const ui=source.slice(source.indexOf("const updateUi="),source.indexOf('html=html.replace("</body>"'));
 assert.ok(ui.includes("const saved=JSON.parse(localStorage.getItem('hkPublishedTheme')||'null')"),"saved theme CSS must be restored on app startup");
 assert.ok(ui.includes("localStorage.getItem('hkPublishedTheme')"),"downloaded theme must be persisted locally");
 assert.ok(ui.includes("id='hk-published-theme'"),"downloaded CSS must be applied through a dedicated style element");
 assert.ok(ui.includes("window.hkRequest('/api/updates/'+r.version+'/package')"),"download starts only after the player accepts the update");
 assert.ok(ui.includes("crypto.subtle.digest('SHA-256'"),"downloaded theme integrity is verified before applying");
});

test("theme metadata is separated from explicit package download and checksum is verified",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const latest=source.slice(source.indexOf('if(path==="/api/updates/latest"'),source.indexOf('if(path.startsWith("/api/updates/")'));
 assert.ok(latest.includes('select("id,version,title,notes,published_at")'));
 assert.doesNotMatch(latest,/select\([^)]*css/);
 const pack=source.slice(source.indexOf('if(path.startsWith("/api/updates/")'),source.indexOf('if(path==="/api/updates/install"'));
 assert.ok(pack.includes('if(!u)return out(401'));
 assert.ok(pack.includes('eq("status","published")'));
 assert.ok(pack.includes('hash(payload.css'));
 assert.ok(source.includes("crypto.subtle.digest('SHA-256'"));
 assert.ok(source.includes("checksum!==downloaded.checksum"));
 assert.ok(source.includes("نسخه قبلی دوباره منتشر شد"));
 assert.ok(source.includes("بازگردانی این نسخه"));
});


test("manager can edit all theme sections and publish a version served by the VPS",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const start=source.indexOf('if(path.startsWith("/api/admin/"))');
 const end=source.indexOf('if(path==="/api/league"');
 const admin=source.slice(start,end);
 const ui=source.slice(source.indexOf("const updateUi="),source.indexOf('html=html.replace("</body>"'));
 assert.ok(admin.includes('if(!u||u.role!=="admin")return out(403'),"all theme management routes must be admin-only");
 assert.ok(admin.includes('path.startsWith("/api/admin/theme-releases/")&&req.method==="GET"'),"manager must be able to load an existing theme for editing");
 assert.ok(admin.includes("activeThemeVersion"),"manager API must report the active version served by the VPS");
 assert.ok(admin.includes("JSON.stringify(ui).length>24000"),"version packages must accept multi-section manager settings");
 assert.ok(ui.includes("نسخه ظاهر VPS:")&&ui.includes("نسخه تم بازیکنان:"),"manager must display the active VPS and player appearance versions separately");
 assert.ok(ui.includes("انتشار «ظاهر نسخه VPS»")&&ui.includes("تغییرات کد اجرایی Node.js"),"manager must explain that VPS theme publishing is separate from executable server deployment");
 assert.ok(ui.includes("پنل و وضعیت VPS که از همین نسخه برنامه ارائه می‌شود"),"VPS appearance must be exposed as an editable theme section");
 assert.ok(admin.includes('db.rpc("hokm_publish_theme_release"'),"theme publication must use the admin-checked RPC");
 assert.ok(ui.includes("colorField('پس‌زمینه'"),"manager must have global palette controls");
 for(const label of ["ورود، ثبت‌نام و بازیابی رمز","صفحه اصلی و داشبورد","منو، لابی و ناوبری","فهرست اتاق‌ها و ساخت اتاق","اتاق انتظار و آماده‌سازی","میز بازی و صفحه حکم","کارت‌ها، خال‌ها و دست بازیکن","امتیاز، نتیجه و جدول رتبه‌بندی","تماشاگر و پخش بازی","چت، پیام‌ها و اعلان‌ها","لیگ، جام و مسابقات","پروفایل و اطلاعات بازیکن","کیف پول، خرید و تراکنش‌ها","تنظیمات و راهنما","پنل مدیریت داخل برنامه","پنل و وضعیت VPS که از همین نسخه برنامه ارائه می‌شود","سایر اجزا و صفحات"])
  assert.ok(ui.includes(label),"missing editable theme section: "+label);
 assert.ok(ui.includes("کپی و ویرایش"),"manager must be able to duplicate and edit a published theme");
 assert.ok(ui.includes("نسخه ظاهر VPS:"),"manager must see the active VPS appearance version");
 assert.ok(ui.includes("advancedCss:css.value"),"advanced per-element CSS must be preserved when a theme is edited");
 assert.ok(ui.includes("localStorage.setItem('hkPublishedTheme'"),"players must persist downloaded themes locally");
 assert.ok(ui.includes("applySavedTheme()"),"players must restore downloaded themes after reopening the app");
 assert.ok(ui.includes("Number(r.version)===Number(localStorage.getItem(key)||0)"),"rollback to an older published version must trigger player download");
});


test("server and browser hash the theme package with the same newline separator",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 assert.ok(source.includes('hash(payload.css+"\\n"+JSON.stringify(payload.ui))'));
});


test("manager theme editor covers all major player areas and keeps VPS code deploy separate",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const ui=source.slice(source.indexOf("const updateUi="),source.indexOf('html=html.replace("</body>"'));
 for(const key of ["auth","home","lobby","rooms","waiting","table","cards","score","spectator","chat","league","profile","wallet","settings","admin","vps","other"]){
  assert.ok(ui.includes("['"+key+"',"),"theme editor must expose "+key+" area");
 }
 assert.ok(ui.includes("const sectionCss={}"),"each area must have its own CSS editor");
 assert.ok(ui.includes("sections:Object.fromEntries"),"section CSS must be included in the published theme package");
 assert.ok(ui.includes("applySavedTheme()"),"published theme must be restored on app startup");
 assert.ok(ui.includes("localStorage.setItem('hkPublishedTheme'"),"downloaded theme must persist on the player device");
 assert.ok(ui.includes("انتشار «ظاهر نسخه VPS»")&&ui.includes("تغییرات کد اجرایی Node.js"),"theme publication must not be confused with server-code deployment");
 const workflow=await readFile(new URL("../.github/workflows/deploy-vps.yml",import.meta.url),"utf8");
 assert.ok(workflow.includes("selfhost/vps-postgres-migration-20261230"),"VPS deployment must remain pinned to the verified self-host branch");
 assert.ok(workflow.includes("needs: test"),"VPS deployment must wait for tests");
 assert.ok(workflow.includes("cancel-in-progress: false"),"an active production deployment must not be cancelled by a newer run");
 assert.ok(workflow.includes("PRODUCTION_PREFLIGHT_BLOCKED"),"production deploy must stop when the local database or VPS client is not ready");
 assert.ok(workflow.includes("hokm-padeshahi.service"),"preflight must inspect the exact production systemd unit");
 assert.ok(workflow.includes("Verify live PostgreSQL-backed API and VPS-only client before restart"),"production preflight must verify the live PostgreSQL-backed API before deployment");
 assert.ok(workflow.includes('systemctl is-active --quiet hokm-padeshahi.service')&&workflow.includes('http://127.0.0.1:3000/health'),"preflight must verify the production service and local health endpoint");
 assert.ok(workflow.includes("const HK_API=window.HOKM_API_BASE||location.origin"),"preflight must verify the served client uses the VPS API");
 assert.ok(workflow.includes("supabase")&&workflow.includes("sb_publishable")&&workflow.includes("PRODUCTION_PREFLIGHT_BLOCKED"),"preflight must reject hosted Supabase API references");
});


test("VPS serves the active published theme without changing the game runtime",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 assert.ok(source.includes("async function getActiveThemeForVps()"),"VPS must load the active published theme");
 assert.ok(source.includes('eq("status","published").in("target",["vps","both"])'),"VPS must only load a published VPS-targeted theme");
 assert.ok(source.includes("Date.now()-activeThemeCache.at<15000"),"theme lookup must be cached to avoid one database query per page request");
 assert.ok(source.includes('id="hk-vps-active-theme" data-theme-version='),"served HTML must expose the active theme version");
 assert.ok(source.includes('html=html.replace("</head>"'),"VPS must inject the published theme into its served app");
 assert.ok(source.includes("css.length<=40000"),"VPS must enforce the theme CSS size limit");
});


test("theme publishing supports independent player and VPS targets",async()=>{
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const adminStart=source.indexOf('if(path.startsWith("/api/admin/"))');
 const adminEnd=source.indexOf('if(path==="/api/league"');
 const admin=source.slice(adminStart,adminEnd);
 const ui=source.slice(source.indexOf("const updateUi="),source.indexOf('html=html.replace("</body>"'));
 assert.ok(source.includes('target=["players","vps","both"].includes(input.target)?input.target:"both"'),"server must validate the release target");
 assert.ok(source.includes('insert({version,title,notes,css,ui,target,created_by:u.id,status:"draft"})'),"release target must be persisted");
 assert.ok(admin.includes('select("id,version,title,notes,target,status,created_at,published_at")'),"manager release list must include target");
 assert.ok(source.includes('in("target",["players","both"])'),"player update endpoints must only expose player-targeted releases");
 assert.ok(admin.includes('in("target",["vps","both"])'),"VPS release metadata must only expose VPS-targeted releases");
 assert.ok(ui.includes("hkThemeTarget"),"manager must be able to select player, VPS or combined release");
 assert.ok(ui.includes("target:target.value"),"manager selection must be sent to the server");
 assert.ok(ui.includes("نسخه ظاهر VPS:"),"manager must display the active VPS theme version separately");
 assert.ok(source.includes('select("version,css").eq("status","published").in("target",["vps","both"])'),"VPS must apply only its published theme channel");
});


test("theme release targets keep player and VPS appearance versions independent",async()=>{
 const migration=await readFile(new URL("../supabase/migrations/20261230190000_add_theme_release_targets.sql",import.meta.url),"utf8");
 for(const token of ["add column if not exists target text not null default 'both'","target in ('players','vps','both')","drop index if exists public.hokm_one_published_theme_release","on public.hokm_theme_releases(target) where status='published'","pg_advisory_xact_lock","r.target='both' or target='both' or target=r.target","'target',r.target"])
  assert.ok(migration.toLowerCase().includes(token.toLowerCase()),"theme target migration missing: "+token);
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 const admin=source.slice(source.indexOf('if(path.startsWith("/api/admin/"))'),source.indexOf('if(path==="/api/league"'));
 const ui=source.slice(source.indexOf("const updateUi="),source.indexOf('html=html.replace("</body>"'));
 assert.ok(admin.includes('["players","vps","both"].includes(input.target)'),"server must validate the release target");
 assert.ok(source.includes('in("target",["vps","both"])'),"VPS theme fetch must filter VPS-targeted releases");
 assert.ok(source.includes('in("target",["players","both"])'),"player update checks must filter player-targeted releases");
 assert.ok(ui.includes("target:target.value"),"manager must send the selected target");
 assert.ok(ui.includes("target.value=x.target||'both'"),"editing a release must preserve its target");
 assert.ok(ui.includes("نسخه ظاهر VPS:"),"manager must display the active VPS and player versions separately");
});


test("production preflight avoids early-closing curl pipes and syncs the guarded VPS deploy ref",async()=>{
 const workflow=await readFile(new URL("../.github/workflows/deploy-vps.yml",import.meta.url),"utf8");
 const start=workflow.indexOf("Verify live PostgreSQL-backed API and VPS-only client before restart");
 const end=workflow.indexOf("Fast-forward deploy script branch to tested commit",start);
 const preflight=workflow.slice(start,end);
 assert.ok(start>=0&&end>start,"production preflight must remain an explicit gate");
 assert.ok(preflight.includes('page_lc="${page,,}"'),"hosted API checks must use a shell variable, not a grep pipeline");
 assert.doesNotMatch(preflight,/\\|\\s*grep/,"preflight must not pipe curl output into grep");
 assert.ok(workflow.includes("contents: write"),"workflow needs narrowly scoped repository write access to advance the deploy alias");
 assert.ok(workflow.includes('branch="fix/hokm-runtime-smoke-20261227"'),"workflow must synchronize the branch expected by the installed VPS deploy script");
 assert.ok(workflow.includes('call("PATCH",base+"refs/"+path,{"sha":target,"force":False})'),"deploy alias must be fast-forward-only to the tested commit");
});
