import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHmac, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import WebSocket from "ws";

test("VPS deployment templates match the Supabase-backed runtime", async () => {
  const [guide,service,nginx]=await Promise.all([
    readFile(new URL("../deploy/README.md",import.meta.url),"utf8"),
    readFile(new URL("../deploy/systemd/hokm-padeshahi.service",import.meta.url),"utf8"),
    readFile(new URL("../deploy/nginx/hokm-padeshahi.conf.example",import.meta.url),"utf8")
  ]);
  assert.match(guide,/Snapshot موتور و صف رویدادهای پایدار را در Supabase نگه می‌دارد/);
  assert.doesNotMatch(guide,/HOKM_STATE_FILE=|snapshot اتاق‌ها را روی دیسک پایدار/);
  assert.match(guide,/HOKM_NODE_API_URL=http:\/\/127\.0\.0\.1:3000/);
  assert.match(service,/After=network-online\.target/);
  assert.match(service,/EnvironmentFile=\/etc\/hokm-padeshahi\.env/);
  assert.match(service,/ExecStart=\/usr\/bin\/node server\.js/);
  assert.doesNotMatch(service,/StateDirectory=|ReadWritePaths=/);
  assert.match(nginx,/proxy_set_header X-Real-IP \$remote_addr;/);
  assert.match(nginx,/proxy_set_header Upgrade \$http_upgrade;/);
  assert.match(nginx,/proxy_set_header Connection "upgrade";/);
});

test("Node API boots with server-side Supabase credentials and enforces CORS", async () => {
  const rpcCalls=[];
  const fixtureReads=[];
  const payoutCalls=[];
  const runtimeData={};
  const roomActionRows=new Map();
  const qaAuthUsers=new Map(),qaAuthSessions=new Map();
  let runtimeOwner="",runtimeLeaseUntil=Date.now()+500,runtimeRevision=0;
  let holdNextPayout=false,releasePayout;
  const payoutHeld=new Promise(resolve=>{releasePayout=resolve});
  const db = createServer((req, res) => {
    let body="";
    req.on("data",chunk=>body+=chunk);
    req.on("end",()=>{
      const call={url:req.url,body:body?JSON.parse(body):{}};
      if(req.url?.includes("/rpc/"))rpcCalls.push(call);
      if(req.url?.endsWith("/rpc/hokm_check_auth_rate_limit")){res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify({allowed:true}));}
      if(req.url?.endsWith("/rpc/hokm_register_user")){const p=call.body;if(qaAuthUsers.has(p.p_username)){res.writeHead(409,{"content-type":"application/json"});return res.end(JSON.stringify({code:"23505"}));}qaAuthUsers.set(p.p_username,{id:p.p_id,username:p.p_username,display_name:p.p_display_name,password_hash:p.p_password_hash,role:"player",level:1,banned:false});res.writeHead(200,{"content-type":"application/json"});return res.end("null");}
      if(req.url?.startsWith("/rest/v1/hokm_sessions?")&&req.method==="GET"){
        const tokenHash=new URL(req.url,"http://127.0.0.1").searchParams.get("token_hash")?.replace(/^eq\./,"")||"";
        const session=qaAuthSessions.get(tokenHash);
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(session?{user_id:session.userId,expires_at:session.expiresAt}:{user_id:"qa-ws-"+tokenHash.slice(-12),expires_at:Date.now()+3600000}));
      }
      if(req.url?.startsWith("/rest/v1/hokm_sessions")&&req.method==="POST"){const p=call.body;qaAuthSessions.set(p.token_hash,{userId:p.user_id,expiresAt:p.expires_at});res.writeHead(201,{"content-type":"application/json"});return res.end(JSON.stringify(p));}
      if(req.url?.startsWith("/rest/v1/hokm_users?")){
        const params=new URL(req.url,"http://127.0.0.1").searchParams,username=params.get("username")?.replace(/^eq\./,""),id=params.get("id")?.replace(/^eq\./,"")||"";
        const user=username?qaAuthUsers.get(username):[...qaAuthUsers.values()].find(x=>x.id===id);
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(user||{id,username:id,display_name:id,role:"player",level:1,banned:false}));
      }
      if(req.url?.startsWith("/rest/v1/hokm_wallets?")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({balance:5000}));
      }
      if(req.url?.startsWith("/rest/v1/hokm_league_fixtures")&&req.method==="GET"){
        fixtureReads.push(req.url);
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(req.url.includes("status=eq.postponed")?[]:{hands_played:3,hands_required:3,status:"finished",team0_hands_won:1,team1_hands_won:2}));
      }
      if(req.url?.startsWith("/rest/v1/hokm_room_actions")&&req.method==="GET"){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify([]));
      }
      if(req.url?.endsWith("/rpc/hokm_claim_room_engine")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({claimed:true,version:0}));
      }
      if(req.url?.endsWith("/rpc/hokm_runtime_commit_room_action")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({committed:true,duplicate:false,version:1,revision:1}));
      }
      if(req.url?.endsWith("/rpc/hokm_submit_room_action")){
        const p=call.body,key=[p.p_room_code,p.p_user_id,p.p_action_id].join(":");
        const old=roomActionRows.get(key);
        if(old&&(old.p_action_type!==p.p_action_type||JSON.stringify(old.p_payload)!==JSON.stringify(p.p_payload))){
          res.writeHead(400,{"content-type":"application/json"});
          return res.end(JSON.stringify({message:"ROOM_ACTION_ID_CONFLICT"}));
        }
        const sequence=old?.sequence||roomActionRows.size+1;
        roomActionRows.set(key,{...p,sequence});
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,actionId:p.p_action_id,sequence,duplicate:!!old}));
      }
      if(req.url?.endsWith("/rpc/hokm_room_join")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,seat:0,memberType:call.body.p_member_type}));
      }
      if(req.url?.endsWith("/rpc/hokm_room_leave")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true}));
      }
      if(req.url?.endsWith("/rpc/hokm_room_join")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,seat:0,memberType:call.body.p_member_type}));
      }
      if(req.url?.endsWith("/rpc/hokm_room_leave")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true}));
      }
      if(req.url?.endsWith("/rpc/hokm_runtime_claim")){
        const p=call.body;
        if(runtimeLeaseUntil>Date.now()&&runtimeOwner!==p.p_owner_token){
          res.writeHead(200,{"content-type":"application/json"});
          return res.end(JSON.stringify({claimed:false,revision:runtimeRevision}));
        }
        runtimeOwner=p.p_owner_token;runtimeLeaseUntil=Date.now()+(p.p_lease_seconds||30)*1000;
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({claimed:true,runtimeData,revision:runtimeRevision}));
      }
      if(req.url?.endsWith("/rpc/hokm_runtime_renew")){
        const ok=runtimeOwner===call.body.p_owner_token&&runtimeLeaseUntil>Date.now();
        if(ok)runtimeLeaseUntil=Date.now()+(call.body.p_lease_seconds||30)*1000;
        res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify(ok));
      }
      if(req.url?.endsWith("/rpc/hokm_runtime_store_put")){
        const p=call.body,ok=runtimeOwner===p.p_owner_token&&runtimeLeaseUntil>Date.now();
        if(ok){runtimeData[p.p_key]=p.p_value;runtimeRevision++}
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({saved:ok,revision:runtimeRevision}));
      }
      if(req.url?.endsWith("/rpc/hokm_runtime_release")){
        const ok=runtimeOwner===call.body.p_owner_token;
        if(ok){runtimeOwner="";runtimeLeaseUntil=0}
        res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify(ok));
      }
      if(req.url?.endsWith("/rpc/hokm_apply_bot_ledger_batch")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,duplicate:false,balances:Object.fromEntries((call.body.p_events||[]).map(e=>[e.botId,Number(e.initialBalance||1000)+Number(e.amount||0)]))}));
      }
      if(req.url?.endsWith("/rpc/hokm_apply_payout_batch")){
        payoutCalls.push(call);
        if(holdNextPayout){holdNextPayout=false;releasePayout();return}
        const balances=Object.fromEntries((call.body.p_events||[]).map(e=>[e.userId,500]));
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,duplicate:payoutCalls.length>1,balances}));
      }
      res.writeHead(200, {"content-type":"application/json"});
      res.end(JSON.stringify(req.url?.endsWith("/rpc/hokm_record_match")?{ok:true,duplicate:false}:req.url?.endsWith("/rpc/hokm_league_record_result")?{ok:true,duplicate:true,fixtureId:"fixture-1",handsPlayed:2}:{value:{key:"a".repeat(64)},key:"internal_game_key"}));
    });
  });
  await new Promise(resolve => db.listen(0,"127.0.0.1",resolve));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const startApi=()=>spawn(process.execPath,["server.js"],{
    cwd:new URL(".",import.meta.url),
    env:{...process.env,PORT:String(port),SUPABASE_URL:`http://127.0.0.1:${db.address().port}`,SUPABASE_SECRET_KEY:"test-only-not-a-real-secret",HOKM_INTERNAL_KEY:"a".repeat(64),HOKM_NODE_API_URL:"http://127.0.0.1:"+port,ALLOWED_ORIGINS:"https://game.example",TRUSTED_PROXY_IPS:"127.0.0.1"},
    stdio:["ignore","pipe","pipe"]
  });
  let child=startApi();
  let childError="";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data",chunk=>childError+=chunk);
  try {
    let response;
    for(let i=0;i<60;i++){
      if(child.exitCode!==null) throw new Error("API process exited before health check: "+childError);
      try { response=await fetch(`http://127.0.0.1:${port}/health`); break; }
      catch { await new Promise(resolve=>setTimeout(resolve,150)); }
    }
    assert.ok(response,"API did not become ready");
    assert.equal(response.status,200);
    const body=await response.json();
    assert.equal(body.ok,true);
    assert.equal(body.service,"hokm-padeshahi-node-api");
    assert.match(body.runtime,/^v\d+\./);
    assert.equal(body.realtime,true);
    assert.ok(rpcCalls.filter(x=>x.url?.endsWith("/rpc/hokm_runtime_claim")).length>=2,"startup must wait and retry while the previous runtime lease is still active");
    const authCount=1000,authUsers=Array.from({length:authCount},(_,i)=>({username:"qa_player_"+String(i).padStart(4,"0"),password:"QA-Only-Password-"+String(i).padStart(4,"0")+"-Safe"}));
    const authResults=[];
    for(let base=0;base<authCount;base+=25){
      const batch=await Promise.all(authUsers.slice(base,base+25).map(async(user,offset)=>{
        const i=base+offset,headers={"content-type":"application/json","x-real-ip":"198.51.100."+String(1+(i%50))};
        const registered=await fetch(`http://127.0.0.1:${port}/api/register`,{method:"POST",headers,body:JSON.stringify({username:user.username,password:user.password,displayName:"QA Player "+i})});
        const registeredBody=await registered.text();
        assert.equal(registered.status,201,"synthetic registration must succeed for player "+i+"; HTTP "+registered.status+"; response "+registeredBody+"; server stderr: "+childError.slice(-5000));
        const login=await fetch(`http://127.0.0.1:${port}/api/login`,{method:"POST",headers,body:JSON.stringify({username:user.username,password:user.password})});
        assert.equal(login.status,200,"synthetic login must succeed for player "+i);
        const session=await login.json();assert.ok(session.token&&session.expiresAt>Date.now());
        const me=await fetch(`http://127.0.0.1:${port}/api/me`,{headers:{authorization:"Bearer "+session.token}});
        assert.equal(me.status,200,"authenticated profile must resolve for player "+i);
        const profile=await me.json();assert.equal(profile.username,user.username);assert.equal(profile.balance,5000);
        return {username:user.username,token:session.token};
      }));
      authResults.push(...batch);
    }
    assert.equal(authResults.length,authCount);assert.equal(qaAuthUsers.size,authCount);assert.equal(qaAuthSessions.size,authCount);
    assert.equal(new Set(authResults.map(x=>x.token)).size,authCount,"all synthetic sessions must have unique tokens");
    const page=await fetch(`http://127.0.0.1:${port}/`);
    const html=await page.text();
    const serverSource=await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8");
    assert.equal(page.status,200,`Node page returned HTTP ${page.status}: ${html}; server stderr: ${childError}`);
    assert.match(html,/<html/i);
    assert.match(html,/t:'giftroom',code:d\.gift,amount:n,actionId:crypto\.randomUUID\(\)\.replace/,"room gifts must receive a client-generated idempotency key before reaching the server");
    assert.match(html,/id="hkR"/,"reference room panel must be included in the Node-hosted page");
    assert.match(html,/window\.hkRoom=/,"reference room controller must load");
    assert.match(html,/window\.hkRoom\.show\(m,out\)/,"lobby messages must be routed to the copied room UI");
    assert.match(html,/hkLeaderboardPanel/);
    assert.match(html,/id="hkLeagueButton"/,"the league entry point must be present in the Node-hosted page");
    assert.match(html,/id="hkLeaguePanel"/,"the dedicated league panel must be injected");
    assert.match(html,/new URLSearchParams\(location\.search\)\.get\('code'\)/,"league room redirect code must be read by the game page");
    assert.match(html,/m=\{\.\.\.m,code,create,name/,"the WebSocket join message must carry the league room code");
    assert.match(html,/api\/ws-ticket/,"league room page must use the authenticated one-time WebSocket ticket flow");
    assert.doesNotMatch(html,/hokm-padeshahi-api\.afshino950\.workers\.dev\/ws\?token=/,"the league room page must not connect to the retired worker WebSocket endpoint");
    const leagueUi=await (await import("node:fs/promises")).readFile(new URL("../backend/league-ui.html",import.meta.url),"utf8");
    assert.match(leagueUi,/\/api\/league\/fixture\/start/,"fixture start action must request a server-allocated league room");
    assert.ok(leagueUi.includes("location.href='/?code='+encodeURIComponent(d.roomCode)"),"the returned room code must be passed into the game page");
    assert.match(serverSource,/if\(!f\.team0_id\|\|!f\.team1_id\|\|f\.team0_id===f\.team1_id\)/,"league room access must reject malformed fixture team IDs");
    assert.match(serverSource,/Array\.isArray\(teams\)\|\|teams\.length!==2/,"league room access must require both fixture teams to exist");
    assert.match(serverSource,/new Set\(playerIds\)\.size!==4/,"league room access must reject duplicate or incomplete four-player rosters");
    assert.match(serverSource,/hokm_league_room_join/,"league room entry must assign seats through the server-side membership RPC");
    assert.match(serverSource,/ensureFixtureStarted=async\(roomCode\)/,"league fixture activation must use the allocated room code");
    assert.match(serverSource,/\(members\|\|\[\]\)\.length===4/,"league fixture must activate only after all four player seats are occupied");
    assert.match(serverSource,/hokm_league_fixture_mark_started/,"the final league seat must atomically transition the fixture to playing");
    assert.match(serverSource,/scheduled_at/,"fixture entry must load the scheduled start time");
    assert.match(serverSource,/f\.status==="scheduled"&&f\.scheduled_at&&Date\.parse\(f\.scheduled_at\)>Date\.now\(\)/,"scheduled fixtures must reject early starts while already-playing fixtures remain joinable");
    const leagueAdminMigration=await (await import("node:fs/promises")).readFile(new URL("../supabase/migrations/20261228143000_admin_resolve_postponed_league_fixtures.sql",import.meta.url),"utf8");
    assert.match(serverSource,/\/api\/league\/admin\/resolve-fixture/,"postponed fixture resolution must use a dedicated Node API route");
    assert.match(serverSource,/u\.role!=="admin"/,"only authenticated administrators may resolve postponed fixtures");
    assert.match(serverSource,/hokm_league_admin_resolve_fixture/,"admin resolution must be committed through the audited database RPC");
    assert.match(serverSource,/\/api\/league\/admin\/history/,"league audit and payout history must have a dedicated admin API");
    assert.match(serverSource,/مشاهده سوابق لیگ فقط برای مدیر مجاز است/,"league audit history must be administrator-only");
    assert.match(serverSource,/hokm_league_fixture_admin_actions/,"history API must read admin audit records");
    assert.match(serverSource,/hokm_league_prize_payouts/,"history API must read prize payout records");
    assert.match(serverSource,/forfeiting_team_name/,"admin audit history must resolve technical-forfeit team names");
    assert.match(html,/fixture_name/,"admin audit history must show readable fixture names");

    assert.match(html,/سوابق اقدامات مدیر و پرداخت جوایز/,"manager UI must display audit and payout history");
    assert.match(html,/data\.adminHistory/,"manager UI must load history from the admin API");

    assert.match(leagueAdminMigration,/hokm_league_fixture_admin_actions/,"every admin resolution must have an audit record");
    assert.match(leagueAdminMigration,/f\.status<>'postponed'/,"admin actions must only target postponed fixtures");
    assert.match(leagueAdminMigration,/points=points\+case when id=winner_id then 3 else 0 end/,"a technical win must award exactly three league points");
    const forfeitGuardMigration=await (await import("node:fs/promises")).readFile(new URL("../supabase/migrations/20261228160000_require_valid_forfeit_team.sql",import.meta.url),"utf8");
    assert.match(forfeitGuardMigration,/p_forfeit_team is null or f\.team0_id is null or f\.team1_id is null/,"a technical forfeit must reject a missing or unbound losing team");

    assert.match(leagueAdminMigration,/hokm_league_payout_champion/,"the champion payout must be triggered only after all fixtures are resolved");
    assert.match(html,/data-action="reschedule-fixture"/,"the admin UI must expose fixture rescheduling");
    assert.match(html,/startsAt>Date\.now\(\).*شروع:/,"scheduled fixtures must show their local start time and block early entry");
    assert.match(html,/data-action="forfeit-home"/,"the admin UI must expose a home-team technical forfeit action");
    assert.match(html,/data-action="forfeit-away"/,"the admin UI must expose an away-team technical forfeit action");


    const leagueSafetyMigration=await (await import("node:fs/promises")).readFile(new URL("../supabase/migrations/20261228130000_prevent_premature_league_champion_payout.sql",import.meta.url),"utf8");
    assert.match(leagueSafetyMigration,/status<>'finished'/,"postponed fixtures must block season completion and champion payout");
    assert.match(leagueSafetyMigration,/hands_per_match%2=1/,"league match length must be odd to prevent tied hand counts");
    assert.match(leagueSafetyMigration,/hands_required%2=1/,"persisted fixtures must reject even hand counts");
    assert.match(leagueSafetyMigration,/p_hands%2=0/,"manager configuration must reject even hand counts");
    assert.match(serverSource,/if\(leagueSchedulerRunning\)return;leagueSchedulerRunning=true/,"the automatic league scheduler must never overlap its own interval runs");
    assert.match(serverSource,/finally\{leagueSchedulerRunning=false\}/,"the scheduler overlap guard must release after both success and failure");
    assert.match(serverSource,/if\(error\)\{\s*if\(Date\.now\(\)<runtimeLeaseExpiresAt\)\{console\.error\("runtime_lease_renew_retry"/,"a transient Supabase renewal error must retry while the last confirmed runtime lease is still valid");
    assert.match(serverSource,/if\(data!==true\)throw Error\("runtime_lease_not_renewed"\)/,"an explicit lost runtime lease must still stop the process immediately");
    const engine=await (await import("node:fs/promises")).readFile(new URL("../backend/game-room.js",import.meta.url),"utf8");
    const wsHandler=serverSource.slice(serverSource.indexOf('ws.on("message",data=>'),serverSource.indexOf('ws.on("close",()=>',serverSource.indexOf('ws.on("message",data=>')));
    assert.ok(engine.includes("storage.submitRoomAction(T.code,c.id,actionId,m.t,m)"),"durable room actions must be inserted into the persistent queue before state mutation");
    assert.ok(engine.includes("sequence:Number(queued.sequence)")&&engine.includes("duplicate:!!queued.duplicate"),"the engine must retain the database sequence and suppress duplicate action IDs");
    assert.ok(wsHandler.includes("await engine.processMessage(c,m)")&&!wsHandler.includes("engine.submitAction(c,m)"),"WebSocket must not enqueue before the room handler because the handler already persists the action");
    assert.ok(engine.includes("storage.submitRoomAction?.(T.code,c.id,actionId,m.t,payload)")&&engine.includes("if(accepted?.duplicate)"),"the room handler must persist actions once and reject duplicate action IDs before mutation");

    assert.match(engine,/if\(T\.league&&i>=0\)\{T\.seats\[i\]\.away=true;push\(T\)\}/,"disconnected league players must be marked away without releasing their reserved seats");
    const closeLeagueStart=engine.indexOf("function close(c){"),resumeLeagueStart=engine.indexOf("function resume(){",closeLeagueStart);
    const closeLeagueSource=engine.slice(closeLeagueStart,resumeLeagueStart);
    assert.match(closeLeagueSource,/if\(T\.league&&i>=0\)\{T\.seats\[i\]\.away=true;push\(T\)\}scheduleReconnectExpiry\(c\.id,T,60000\)\s*;?persist\(\)/,"league disconnect must persist the occupied seat for reconnect");
    assert.match(engine,/const resumed=where\.get\(c\.id\);if\(resumed\)\{const seat=resumed\.seats\.findIndex\(x=>x\?\.id===c\.id\);if\(seat>=0\)resumed\.seats\[seat\]\.away=false/,"reconnected league players must reclaim their exact original seat");
    assert.match(engine,/const existingSeat=T\?T\.seats\.findIndex\(s=>s\?\.id===c\.id\):-1;if\(existingSeat>=0\)\{where\.set\(c\.id,T\);T\.seats\[existingSeat\]\.away=false/,"joining again after socket replacement must restore the existing seat instead of allocating a new one");
    assert.match(engine,/if\(seat>=0\)resumed\.seats\[seat\]\.away=false/,"reconnected league players must regain online presence");
    assert.match(engine,/if\(seat&&!seat\.bot&&seat\.id&&!online\.has\(seat\.id\)\)\{seat\.away=true;scheduleReconnectExpiry\(seat\.id,T,60000\)\}/,"engine recovery must mark every disconnected human seat offline before resuming timers");
    const dealRecovery=engine.slice(engine.indexOf("async function deal(T,hakem)"),engine.indexOf("async function deal(T,hakem)")+5000);
    assert.ok(dealRecovery.includes("G.feeBatch ||= ")&&dealRecovery.indexOf("await storage.put('hub_snapshot'")<dealRecovery.indexOf("const settled=await reserveFees(G.feeBatch)"),"fee event IDs must be persisted before the server-side deduction request so restart retries reuse the same IDs");
    assert.ok(dealRecovery.includes("G.botFeeBatch ||=")&&dealRecovery.indexOf("await storage.put('hub_snapshot'")<dealRecovery.indexOf("await applyBotLedger(G.botFeeBatch)"),"bot fee batch IDs must be persisted before applying bot ledger deductions");
    const settlementRecovery=engine.slice(engine.indexOf("async function settleHand(T,team,kot)"),engine.indexOf("async function settleHand(T,team,kot)")+7000);
    assert.ok(settlementRecovery.includes("G.settlementId='hokm_prize_'+hexBytes(16)")&&settlementRecovery.indexOf("await storage.put('hub_snapshot'")<settlementRecovery.indexOf("const paid=await applyPayouts(G.payoutBatch||[])"),"human prize event IDs and payout batch must be persisted before payout execution");
    assert.ok(settlementRecovery.includes("G.botPayoutBatch=")&&settlementRecovery.indexOf("await storage.put('hub_snapshot'")<settlementRecovery.indexOf("await applyBotLedger(G.botPayoutBatch||[])"),"bot prize event IDs must be persisted before bot payout execution");
    const refundRecovery=engine.slice(engine.indexOf("async function destroy(T)"),engine.indexOf("async function destroy(T)")+5000);
    assert.ok(refundRecovery.includes("G.refundInfo={")&&refundRecovery.indexOf("await storage.put('hub_snapshot'")<refundRecovery.indexOf("const paid=await applyRefunds(G.refundInfo.events)"),"refund event IDs must be persisted before refund execution");
    assert.ok(engine.includes("const roomQueues=new WeakMap();const runRoomSerial="),"each room must have a shared serial execution queue");
    const startGuard=engine.slice(engine.indexOf("function newGame(T){"),engine.indexOf("async function deal(T,hakem){"));
    assert.ok(startGuard.includes("if(T.starting)return")&&startGuard.includes("T.starting=true")&&startGuard.includes(".finally(()=>{T.starting=false})"),"concurrent ready/join/fill callbacks must share one start lock and release it after deal settles");
    const finishGuard=engine.slice(engine.indexOf("async function settleHand(T,team,kot)"),engine.indexOf("function vote(T,i,kind,ok){"));
    assert.ok(finishGuard.includes("if(!G||T.settlementRunning)return")&&finishGuard.includes("T.settlementRunning=true")&&finishGuard.includes("finally{T.settlementRunning=false}"),"concurrent finish callbacks must share one settlement lock and release it after payout/retry scheduling");
    assert.ok(finishGuard.includes("G.phase='settling'")&&finishGuard.includes("G.settlementDone=true")&&finishGuard.includes("if(!G||G.phase==='settling'||G.settlementDone)return"),"finish must become non-reentrant before its first awaited persistence and reject repeated completion");
    const putGuard=engine.slice(engine.indexOf("function put(T,i,card,hot){"),engine.indexOf("function endTrick(T){"));
    assert.ok(putGuard.includes("G.phase!=='play'")&&putGuard.includes("!Number.isInteger(i)")&&putGuard.includes("i<0||i>3")&&putGuard.includes("!Array.isArray(G.hands?.[i])")&&putGuard.includes("G.trick.length>=4")&&putGuard.includes("at<0||!legal(")&&putGuard.includes("G.hands[i].splice(at,1)"),"card mutation must reject invalid phase, seat, duplicate/missing cards and overfull tricks before changing hands");
    const trumpGuard=engine.slice(engine.indexOf("function setTrump(T,x){"),engine.indexOf("function partner(T){"));
    assert.ok(trumpGuard.includes("!['trump','vasat'].includes(G.phase)")&&trumpGuard.includes("!['S','H','D','C'].includes(x)")&&trumpGuard.includes("G.hands.length!==4")&&trumpGuard.includes("G.hands.some(h=>!Array.isArray(h))")&&trumpGuard.includes("!Array.isArray(G.deck)"),"trump selection must reject malformed or stale game state before dealing remaining cards");
    const trickGuard=engine.slice(engine.indexOf("function endTrick(T){"),engine.indexOf("function completeCupMatch("));
    assert.ok(trickGuard.includes("G.phase!=='play'")&&trickGuard.includes("G.trick.length!==4")&&trickGuard.includes("G.turn!==-1")&&trickGuard.includes("G.tricks.length!==2"),"trick settlement must reject incomplete or stale trick callbacks");
    assert.ok(engine.includes("runRoomSerial(T,()=>{if(T.timerVersion!==version)return;T.timer=null;return fn()}).catch(e=>{"),"timer callbacks must execute through the same room queue as player actions");
    assert.ok(engine.includes("const cancelLater=T=>{T.timerVersion=(T.timerVersion||0)+1;clearTimeout(T.timer);T.timer=null}"),"cancelling or replacing a room timer must advance its generation");
    assert.ok(engine.includes("const version=T.timerVersion;T.timer=setTimeout(()=>{runRoomSerial(T,()=>{if(T.timerVersion!==version)return;T.timer=null;return fn()})"),"a timer already queued behind a player action must be discarded when its generation is stale");
    assert.ok((engine.match(/cancelLater\(T\)/g)||[]).length>=5,"card play, settlement and room cleanup must invalidate pending timer callbacks");
    const autoGuard=engine.slice(engine.indexOf("function auto(T,i){"),engine.indexOf("function put(T,i,card,hot){"));
    assert.ok(autoGuard.includes("G.hakem!==i")&&autoGuard.includes("G.turn!==i"),"an expired automatic turn must not play for a seat that no longer owns the turn");
    assert.ok(engine.includes("later(T,10000,()=>{G.feeRetryScheduled=false;if(T.G===G&&G.phase===" + "'fee_pending'" + ")deal(T,hakem)})"),"fee retries must re-enter the serialized room queue");
    assert.ok(engine.includes("later(T,0,()=>{T.G.feeRetryScheduled=false;if(T.G&&!T.G.pot&&Array.isArray(T.G.feeBatch))deal(T,Number.isInteger(T.G.pendingHakem)?T.G.pendingHakem:0)})"),"startup fee recovery must use the room queue rather than a detached timer");
    assert.ok(engine.includes("return T?runRoomSerial(T,()=>processMessageUnlocked(c,m)):processMessageUnlocked(c,m)"),"player actions must serialize with timer callbacks for the same room");
    const resumeRecovery=engine.slice(engine.indexOf("function resume(){"),engine.indexOf("const makeSnapshot="));
    assert.ok(resumeRecovery.includes("T.G.refundRunning=false;destroy(T)"),"a refund interrupted by a process crash must restart from its persisted idempotent refund batch");
    assert.ok(resumeRecovery.includes("T.settlementRunning=false;settleHand(T,T.G.finishInfo.team,T.G.finishInfo.kot)"),"a settlement interrupted by a process crash must resume using its persisted finish info");
    assert.ok(resumeRecovery.includes("later(T,30000,()=>{if(T.G===G&&G.phase==='over')recordMatch(T,G,G.winner,!!G.result?.kot)"),"league match-record retries must use the serialized room timer");
    assert.ok(resumeRecovery.includes("later(T,30000,()=>{if(T.G?.phase==='over'&&!T.G.matchRecorded)recordMatch(T,T.G,T.G.winner,!!T.G.result?.kot)"),"ordinary match-record retries must use the serialized room timer");
    const settlement=engine.slice(engine.indexOf("async function settleHand("),engine.indexOf("function finish(T,team,kot){"));
    assert.ok(settlement.includes("later(T,10000,()=>settleHand(T,G.finishInfo?.team??team,G.finishInfo?.kot??kot))"),"failed payouts must retry through the serialized room timer");
    assert.ok((engine.match(/T\.fill=setTimeout\(\(\)=>runRoomSerial\(T,\(\)=>\{T\.fill=null;if\(tables\.get\(T\.code\)===T\)fillBots\(T\)\}/g)||[]).length>=2,"new and restored bot-fill timers must serialize with room actions and ignore rooms already removed");
    assert.ok(resumeRecovery.includes("T.G.feeRetryScheduled=false")&&resumeRecovery.includes("deal(T,Number.isInteger(T.G.pendingHakem)?T.G.pendingHakem:0)"),"fee reservation recovery must clear the in-flight retry marker and retry the same saved batch");
    assert.ok(resumeRecovery.includes("T.G?.phase==='play'&&T.G.trick?.length===4&&T.G.turn===-1")&&resumeRecovery.includes("endTrick(T)"),"a fully played trick must resolve once after restart instead of scheduling another card turn");
    const matchRecovery=engine.slice(engine.indexOf("const recordMatch=async(T,G,team,kot)=>"),engine.indexOf("const finishLeagueFixtureHand="));
    assert.ok(matchRecovery.includes("if(G.matchRecorded&&G.matchRecordResult)return G.matchRecordResult"),"a completed match record must be returned without submitting a second result");
    assert.ok(matchRecovery.includes("G.matchEvent ||=")&&matchRecovery.indexOf("await storage.put('hub_snapshot'")<matchRecovery.indexOf("INTERNAL_API + '/internal/match-record'"),"the stable match ID and full result payload must be persisted before submitting a result");
    assert.ok(matchRecovery.includes("JSON.stringify({...G.matchEvent,ts:Date.now()})"),"match retries must preserve the same event payload and only refresh the signed request timestamp");
    assert.ok(serverSource.includes('db.rpc("hokm_record_match",{p_match_id:input.matchId')&&serverSource.includes('db.rpc("hokm_league_record_result",{p_match_id:input.matchId'),"match and league results must be committed through database RPCs using the same match ID");
    assert.ok(serverSource.includes('if(league.error)return out(409,{error:"league_result_rejected"})'),"a failed league result transaction must remain retryable instead of being marked complete");
    assert.match(html,/s\.champion_team_id/,"completed league must identify its champion in the standings");
    assert.match(html,/payout_completed_at/,"completed league must show the persisted prize payout status");
    assert.match(html,/goals_against/,"league standings must apply the official goal-difference tie-break");
    assert.match(html,/id="hkSocialButton"/,"global player profile and follow controls must be injected");
    assert.match(html,/hkRoomChat:/,"room chat history must be stored under a room-specific key");
    assert.match(html,/btn\('seat','🪑 ورود به صندلی'\)/,"room chat members must be able to claim an empty lobby seat");
    assert.match(html,/گفت‌وگوی اختصاصی لیگ/,"league chat must be visibly separated from room chat");

    assert.match(html,/api\/leaderboard/);
    assert.match(html,/Authorization:\x27Bearer \x27\+token/);
    assert.doesNotMatch(html,/workers\.dev|window\.hkSrv=\(\)=>\{/);
    assert.match(html,/\/ws\?ticket=/);
    assert.doesNotMatch(html,/\/ws\?token=/);
    assert.ok(html.includes("window.HOKM_API_BASE||location.origin"));
    assert.ok(html.includes("window.HOKM_WS_BASE"));
    assert.ok(html.includes("reconnectDelay=1000"),"client must use bounded automatic reconnect backoff");
    assert.ok(html.includes("ws.onclose=e=>"),"client must automatically reconnect after transient socket loss");
    assert.ok(html.includes("e.code===4001"),"client must stop retrying when the session is revoked");
    const roomReference=await (await import('node:fs/promises')).readFile(new URL('../backend/room-reference.html',import.meta.url),'utf8');
    assert.ok(engine.includes("room_timer_failed")&&engine.includes("runRoomSerial(T,()=>{if(T.timerVersion!==version)return;T.timer=null;return fn()}).catch(e=>{")&&engine.includes("room_timer_recovery_failed"),"room timers must catch async failures and safely recover the affected room");
    assert.ok(engine.includes("G.hands[i].includes(m.card)")&&engine.includes("legal(G.hands[i],G.trick).includes(m.card)")&&engine.includes("G?.phase==='play'"),"card actions must be in the active play phase and the card must belong to the authenticated player's hand");
    assert.ok(engine.includes("Number.isInteger(i)&&i>=0&&i<4&&T.seats[i]?.id===c.id"),"card actions must be rejected when the authenticated player has no valid seat");
    assert.ok(engine.includes("const resumed=where.get(c.id)")&&engine.includes("online.set(c.id,c)")&&engine.includes("clearReconnect(c.id)"),"reconnect must restore the existing seat without creating a second membership");
    assert.ok(engine.includes("online.get(c.id)!==c"),"a stale socket close must not evict a newer reconnect session");
    assert.ok(engine.includes("snapshot_persist_failed; retrying")&&engine.includes("persistFailures")&&engine.includes("persistWrite"),"transient snapshot storage failures must be logged and retried instead of silently discarded");
    assert.ok(engine.includes("spectator:true")&&engine.includes("seat:-1,name:c.name,text")&&engine.includes("length+watchers(W).size>=20"),"room chat must isolate spectators and enforce a twenty-member capacity");
    assert.ok(serverSource.includes("p_preferred_seat")&&engine.includes("membership?.seat"),"room joins must honor database-assigned team seats");
    assert.ok(engine.includes("ensureLeagueRoom")&&serverSource.includes("engine.ensureLeagueRoom"),"league room requests must recover persisted rooms idempotently after a Node restart");
    assert.ok(engine.includes("league_room_snapshot_missing")&&serverSource.includes('f.status==="playing"'),"a playing fixture must never be silently reset when its durable room snapshot is missing");
    assert.ok(serverSource.includes("let roomInserted=false")&&serverSource.includes("if(roomInserted)await db.from(\"hokm_rooms\").delete()"),"failed scheduled-room recovery must roll back only the room row created by that request");
    assert.ok(engine.includes("createLeagueRoom")&&engine.includes("T.league")&&engine.includes("markLeagueFixtureStarted"),"league rooms must be registered in the live engine and start only after all players are ready");
    assert.match(engine,/function newGame\(T\)\{if\(T\.starting\)return;if\(T\.league&&\(T\.seats\.length!==4\|\|T\.seats\.some\(s=>!s\|\|s\.bot\|\|!s\.id\|\|!s\.ready\)\|\|new Set\(T\.seats\.map\(s=>s\.id\)\)\.size!==4\)\)\{lobby\(T\);return\}/,"league start must independently require four unique, ready human seats even if another code path calls newGame");
    
    assert.ok(serverSource.includes("/internal/room-chest-deposit")&&serverSource.includes("hokm_deposit_room_chest"),"Node must expose the signed internal chest deposit route");
    assert.ok(serverSource.includes("/internal/bot-ledger")&&serverSource.includes("hokm_apply_bot_ledger_batch")&&engine.includes("applyBotLedger=async")&&engine.includes("internalPost('/internal/bot-ledger'"),"bot ledger writes must be restricted to the signed Node server path");
    assert.ok(engine.includes("botIdFor")&&engine.includes("bot_ledger_transport_unavailable")&&engine.includes("return{seat,eventId,botId:s.botId"),"bot identities and seat references must remain stable across snapshots and ledger failures must fail closed");
    assert.ok(serverSource.includes("hokm_room_chests")&&serverSource.includes("hokm_deposit_room_chest"),"room chest read and deposit must use Supabase storage and RPC");
    assert.doesNotMatch(engine,/supabase\.co\/functions|workers\.dev/);
    assert.ok(engine.includes("m.t==='rq'")&&engine.includes("m.t==='ra'"),"room fee requests must be handled server-side");
    assert.ok(engine.includes("m.t==='rs'"),"manager seat assignment must be handled server-side");
    assert.ok(engine.includes("m.t==='rinv'"),"room invitations must be handled server-side");
    assert.ok(engine.includes("m.t==='rcup'")&&engine.includes("m.t==='rcm'"),"room tournament creation and match start must be handled server-side");
    assert.ok(engine.includes("completeCupMatch"),"tournament winners must advance server-side");
    assert.ok(engine.includes("m.t==='rstop'"),"manager stop must use the server-side refund path");
    assert.ok(engine.includes("G.botFeeBatch ||=")&&engine.includes("botEvents:(G.botFeeBatch||[])")&&engine.includes("G.botRefundApplied")&&engine.includes("applyBotLedger(G.refundInfo.botEvents||[])"),"bot fees and refunds must use durable idempotent ledger events");
    assert.ok(engine.includes("refundId+'_bot_seat_'+item.seat")&&engine.includes("G.botPayoutBatch")&&engine.includes("if(!G.botPayoutApplied&&!Array.isArray(G.botPayoutBatch))")&&engine.includes("applyBotLedger(G.botPayoutBatch||[])"),"bot refund and prize IDs must remain stable across process restarts, including legacy snapshots");
    assert.ok(engine.includes("m.t==='rd'")&&engine.includes("depositRoomChest"),"manager chest deposits must use the secure Node path");
    assert.ok(engine.includes("syncRoomChest(T)"),"room chest balance must be restored from Supabase on lobby load");
    assert.ok(serverSource.includes('select("id,room_code,user_id,action_id,action_type,payload")'),"pending action replay must load the stable action id");
    assert.ok(serverSource.includes("hokm_runtime_commit_room_action")&&serverSource.includes("hokm_claim_room_engine"),"durable action commits must require an owned room lease");
    assert.ok(serverSource.includes("/api/league/admin/config")&&serverSource.includes("/api/league/chat"),"league settings and isolated chat must use authenticated Node API routes");
    assert.ok(serverSource.includes("/api/profile")&&serverSource.includes("/api/follow")&&serverSource.includes("/api/invite"),"profiles, follows and room invitations must use authenticated Node API routes");
    assert.ok(serverSource.includes("hokm_league_start_due")&&serverSource.includes("league_scheduler_failed"),"the Node runtime must poll the automatic league scheduler");
    assert.ok(serverSource.includes("engine.createLeagueRoom")&&serverSource.includes("leagueResult"),"league fixtures must create live rooms and return per-game progress to the engine");
    assert.ok(engine.includes("G.matchRecordResult=d")&&engine.includes("finishLeagueFixtureHand")&&engine.includes("resume_league_match_record_failed"),"league match completion must resume the post-result transition after a Node restart");
    assert.ok(serverSource.includes("entry_fee_per_team")&&!serverSource.includes("entry_fee_per_player"),"league entry fee must be charged once per team");

    assert.ok(engine.includes("processMessage=async")&&engine.includes("beginDurableAction()"),"live game actions must use the durable processing guard");
    assert.ok(engine.includes("c.durableActionRejected?{status:'rejected',reason:'handler_returned_error'}:{status:'applied'}"),"handler errors must be durably recorded as rejected actions");
    assert.ok(engine.includes("skipped_transient_replay"),"transient chat and notifications must not be broadcast twice after restart");
    assert.ok(engine.includes("replay_handler_returned_error"),"replayed invalid actions must retain rejected status");
    assert.ok(engine.includes("reports.some(r=>r.actionId===m.__durableActionId)"),"report replay must be idempotent by action id");
    assert.ok(engine.includes("DURABLE_TYPES=new Set(['ready','start','vote','chat','pm','coinreq','report','trump','play','gift','rg','rd'])"),"coin gifts and manager financial actions must enter the durable room-action queue");
    assert.ok(engine.includes("transferCoins(c.id,r.owner,n,actionId)"),"room gifts to the owner must pass the stable client action ID into the idempotent transfer");
    assert.ok(engine.includes("String(actionId||'')")&&engine.includes("String(actionId).toLowerCase()"),"gift transfer retries and replay must reuse the durable action id as their idempotency key");
    assert.ok(engine.includes("m.__durableActionId=actionId")&&engine.includes("'hot','amount'"),"durable gift replay must retain its action id and amount");
    assert.ok(engine.includes("'gift','rg','rd'")&&engine.includes("'pid','n'"),"room-manager gifts and chest deposits must be durably queued with recipient and amount");
    assert.ok(engine.includes("transferCoins(c.id,pid,n,m.__durableActionId)"),"manager gifts must reuse the durable action ID for transfer idempotency");
    assert.ok(engine.includes("eventId:'hokm_chest_'+stableId"),"room chest deposits must retain the same event ID on replay");
    assert.ok(roomReference.includes("actionId:crypto.randomUUID().replace"),"room UI must generate a stable action ID for each financial command");
    assert.ok(engine.includes("pending_room_action_replay_failed"),"failed replay must fail closed instead of silently advancing the queue");

    assert.ok(engine.includes("saved[code]?.rules?.private"),"private rooms must enforce invitation access");
    assert.match(engine,/INTERNAL_API.*api\/me/);
    assert.ok(engine.includes("for(const T of tables.values())for(const seat of T.seats||[])"),"room indexes must be rebuilt from recovered snapshots");
    assert.ok(engine.includes("duplicate_player_seat_in_snapshot"),"ambiguous duplicate seats in a recovered snapshot must fail closed");
    assert.ok(engine.includes("scheduleReconnectExpiry"),"disconnected players must retain their seats during a reconnect grace period");
    assert.ok(engine.includes("T.G&&!T.G.pot&&!T.G.settlementDone&&['dealing','fee_pending'].includes(T.G.phase)&&Array.isArray(T.G.feeBatch)")&&engine.includes("deal(T,Number.isInteger(T.G.pendingHakem)?T.G.pendingHakem:0)"),"restart after fee batch persistence must retry the exact idempotent reservation instead of leaving the room stuck");
    assert.ok(engine.includes("T.G?.phase==='vasat'")&&engine.includes("vasat_resume_card_missing"),"restart during partner trump selection must resume trump selection, not auto-play a card");
    assert.ok(engine.includes("T.G?.phase==='play'&&T.G.trick?.length===4&&T.G.turn===-1")&&engine.includes("endTrick(T)"),"restart after the fourth card must resolve the completed trick instead of scheduling an invalid turn");
    assert.ok(engine.includes("clearReconnect(c.id)"),"successful reconnect must cancel seat expiry");
    assert.ok(engine.includes("runRoomSerial(T,()=>{if(reconnectTimers.get(id)!==timer)return;reconnectTimers.delete(id);if(!online.has(id)&&where.get(id)===T&&!T.league)leave(id)})"),"reconnect expiry must be serialized and invalidated if the player reconnects before the queued expiry runs");
    assert.ok(engine.includes("clearReconnect(s.id);where.delete(s.id)"),"room cleanup must cancel reconnect timers for every removed human seat");
    assert.ok(engine.includes("const resumed=where.get(c.id)"),"hello must restore the existing room state");
    const closeStart=engine.indexOf("function close(c){"),resumeStart=engine.indexOf("function resume(){",closeStart);
    const closeHandler=closeStart>=0&&resumeStart>closeStart?engine.slice(closeStart,resumeStart):"";
    assert.ok(closeHandler.includes("scheduleReconnectExpiry(c.id,T,60000)"),"disconnect must keep the seat for the reconnect grace period");
    assert.doesNotMatch(closeHandler,/later\(T,800,\(\)=>auto\(T,i\)\)/,"disconnect must not immediately skip the disconnected player turn");
    assert.match(await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8"),/api\/me.*api\/verify.*api\/wallet/);
    const source=await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8");
    assert.ok(source.includes("const sessionGuard=setInterval(async()=>"));
    assert.ok(source.includes('path==="/api/ws-ticket"'));
    assert.ok(source.includes("expiresAt:Date.now()+30000"));
    assert.ok(source.includes("wsTickets.delete(hash(ticket))"));
    assert.ok(source.includes('path==="/api/leaderboard"'));
    assert.ok(source.includes('hokm_get_leaderboard'));
    assert.ok(source.includes("loadLeaderboard=async()=>"));
    assert.ok(source.includes("hkLeaderboardPanel"));
    assert.ok(source.includes("clearInterval(sessionGuard)"));
    assert.ok(source.includes("messageCount>120"));
    assert.ok(source.includes("Date.now()-lastPongAt>60000"));
    assert.ok(source.includes("lastPongAt=Date.now()"));
    assert.ok(source.includes("writeQueue.catch(()=>{}).then(async()=>"));
    assert.ok(source.includes("ws.close(1008,\"message rate exceeded\")"));
    const ticketRequired=await fetch(`http://127.0.0.1:${port}/api/ws-ticket`,{method:"POST"});
    assert.equal(ticketRequired.status,401,"WebSocket tickets must require an authenticated session");
    const wsStatus=await new Promise((resolve,reject)=>{
      const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=invalid`);
      const timer=setTimeout(()=>{ws.terminate();reject(new Error("WebSocket auth check timed out"))},5000);
      ws.once("unexpected-response",(_req,response)=>{clearTimeout(timer);resolve(response.statusCode);ws.terminate()});
      ws.once("error",error=>{clearTimeout(timer);reject(error)});
    });
    assert.equal(wsStatus,401);
    const deniedWs=await new Promise((resolve,reject)=>{
      const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=invalid`,{headers:{Origin:"https://evil.example"}});
      const timer=setTimeout(()=>{ws.terminate();reject(new Error("WebSocket origin check timed out"))},5000);
      ws.once("unexpected-response",(_req,response)=>{clearTimeout(timer);resolve(response.statusCode);ws.terminate()});
      ws.once("error",error=>{clearTimeout(timer);reject(error)});
    });

    assert.equal(deniedWs,403);
    const liveSockets=[];
    try {
      const liveCount=1000,perIpLimit=20;
      const qaTokens=Array.from({length:liveCount},(_,i)=>
        createHash("sha256").update("qa-live-ws-player-"+i).digest("hex"));
      const liveTickets=await Promise.all(qaTokens.map(async token=>{
        const ticketResponse=await fetch(`http://127.0.0.1:${port}/api/ws-ticket`,{
          method:"POST",headers:{Authorization:"Bearer "+token,Origin:"https://game.example"}
        });
        assert.equal(ticketResponse.status,201,"each synthetic player must receive an authenticated one-time ticket");
        return (await ticketResponse.json()).ticket;
      }));
      for(let offset=0;offset<liveCount;offset+=100){
        await Promise.all(liveTickets.slice(offset,offset+100).map((ticket,batchIndex)=>new Promise((resolve,reject)=>{
          const index=offset+batchIndex,sourceIp="127.0.0."+String(1+Math.floor(index/perIpLimit));
          const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=${encodeURIComponent(ticket)}`,{
            localAddress:sourceIp,headers:{Origin:"https://game.example"}
          });
          const timer=setTimeout(()=>{ws.terminate();reject(new Error("authenticated WebSocket connect timed out for player "+index))},15000);
          ws.once("open",()=>{
            clearTimeout(timer);liveSockets.push(ws);
            ws.send(JSON.stringify({t:"hello",name:"QA live "+index}));
            resolve();
          });
          ws.once("unexpected-response",(_req,response)=>{
            clearTimeout(timer);ws.terminate();reject(new Error("player "+index+" WebSocket rejected: "+response.statusCode));
          });
          ws.once("error",error=>{clearTimeout(timer);reject(error)});
        })));
      }
      assert.equal(liveSockets.length,liveCount,"one thousand authenticated WebSocket clients must connect in parallel batches");
      await new Promise(resolve=>setTimeout(resolve,500));
      assert.ok(liveSockets.every(ws=>ws.readyState===WebSocket.OPEN),"all one thousand authenticated sockets must remain open after hello");
    } finally {
      for(const ws of liveSockets)if(ws.readyState===WebSocket.OPEN)ws.close();
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const secret="a".repeat(64);
    for(const [route,payload] of [
      ["/internal/reserve-fees",{events:[{eventId:"fee-test",userId:"user-test",amount:-50}],ts:Date.now()}],
      ["/internal/transfer",{transferId:"transfer-test",senderId:"sender-test",recipientId:"recipient-test",amount:5,ts:Date.now()}],
      ["/internal/refund",{events:[{eventId:"refund-test",userId:"user-test",amount:50}],ts:Date.now()}],
      ["/internal/payout",{events:[{eventId:"payout-test",userId:"user-test",amount:50}],ts:Date.now()}],
      ["/internal/room-chest",{roomCode:"TST001",ts:Date.now()}],
      ["/internal/room-chest-deposit",{eventId:"roomchesttest001",roomCode:"TST001",actorId:"user-test",ownerId:"user-test",amount:10,ts:Date.now()}],
      ["/internal/bot-ledger",{events:[{eventId:"bot-ledger-test-001",botId:"hokm_bot_test_001",displayName:"Bot Test",initialBalance:1000,amount:-10,kind:"game_fee",reason:"test fee"}],ts:Date.now()}]
    ]){
      const raw=JSON.stringify(payload),signature=createHmac("sha256",secret).update(raw).digest("hex");
      const result=await fetch(`http://127.0.0.1:${port}${route}`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":signature},body:raw});
      assert.equal(result.status,200,route+" must accept a valid internal signature");
    }
    assert.ok(rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_deposit_room_chest")),"room chest deposit must call the atomic Supabase RPC");
    assert.ok(rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_apply_bot_ledger_batch")),"bot ledger writes must call the atomic idempotent Supabase RPC");
    const denied=await fetch(`http://127.0.0.1:${port}/health`,{headers:{Origin:"https://evil.example"}});
    assert.equal(denied.status,403);
    const matchPayload={matchId:"test-match-001",roomCode:"ABCD",winnerTeam:1,result:{score:[4,7],rounds:11,kot:false},players:[0,1,2,3].map(seat=>({user_id:seat===1?"user-one":null,seat,team:seat%2,score:seat%2?7:4,is_bot:seat!==1})),ts:Date.now()};
    const matchRaw=JSON.stringify(matchPayload),matchSig=createHmac("sha256",secret).update(matchRaw).digest("hex");
    const matchResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":matchSig},body:matchRaw});
    assert.equal(matchResponse.status,200);
    const matchBody=await matchResponse.json();
    assert.deepEqual(matchBody,{ok:true,duplicate:false,leagueResult:{ok:true,duplicate:true,fixtureId:"fixture-1",handsPlayed:3,handsRequired:3,finished:true,winnerTeam:1}});
    const duplicateMatchResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":matchSig},body:matchRaw});
    assert.equal(duplicateMatchResponse.status,200,"replayed match result must be handled idempotently");
    const duplicateMatchRpc=rpcCalls.filter(x=>x.url.endsWith("/rpc/hokm_record_match")&&x.body.p_match_id==="test-match-001");
    const duplicateLeagueRpc=rpcCalls.filter(x=>x.url.endsWith("/rpc/hokm_league_record_result")&&x.body.p_match_id==="test-match-001");
    assert.equal(duplicateMatchRpc.length,2,"retry must reach the database idempotency guard with the same match ID");
    assert.equal(duplicateLeagueRpc.length,2,"league fixture result retries must reach the database idempotency guard");
    assert.ok(duplicateMatchRpc.every(x=>x.body.p_match_id==="test-match-001")&&duplicateLeagueRpc.every(x=>x.body.p_match_id==="test-match-001"),"match and league retries must retain the original stable ID");
    const matchRpc=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_record_match"));
    assert.ok(matchRpc,"match completion must call the persistent Supabase RPC");
    assert.equal(matchRpc.body.p_match_id,"test-match-001");
    assert.equal(matchRpc.body.p_winner_team,1);
    assert.equal(matchRpc.body.p_players.length,4);
    assert.equal(matchRpc.body.p_players.find(x=>x.seat===1).user_id,"user-one");
    assert.equal(matchRpc.body.p_players.find(x=>x.seat===0).user_id,null);
    const badMatch={...matchPayload,matchId:"bad-match",players:matchPayload.players.slice(0,3),ts:Date.now()};
    const badRaw=JSON.stringify(badMatch),badSig=createHmac("sha256",secret).update(badRaw).digest("hex");
    const badMatchResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":badSig},body:badRaw});
    assert.equal(badMatchResponse.status,400);
    const expired={...matchPayload,ts:Date.now()-120000};
    const expiredRaw=JSON.stringify(expired),expiredSig=createHmac("sha256",secret).update(expiredRaw).digest("hex");
    const expiredResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":expiredSig},body:expiredRaw});
    assert.equal(expiredResponse.status,401);
    const internal=await fetch(`http://127.0.0.1:${port}/internal/game-event`,{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
    assert.equal(internal.status,403);
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve=>child.once("exit",resolve));
    const recoveryMatch={matchId:"recovered-match-001",roomCode:"RSM001",winnerTeam:0,result:{score:[7,3],rounds:9,kot:false},players:[0,1,2,3].map(seat=>({user_id:seat===0?"recovered-user":null,seat,team:seat%2,score:seat%2?3:7,is_bot:seat!==0}))};
    runtimeData.hub_snapshot={accounts:{"recovered-user":{coins:950,level:1,name:"Recovered"}},saved:{},tables:[{code:"RSM001",league:true,leagueFixtureId:"fixture-recovery-001",seats:[{id:"recovered-user",name:"Recovered"},{bot:true,name:"Bot 1"},{bot:true,name:"Bot 2"},{bot:true,name:"Bot 3"}],G:{phase:"over",matchRecorded:false,matchRecordPending:false,matchEvent:recoveryMatch,score:[7,3],no:9,winner:0,result:{kot:false}}}]};
    child=startApi();
    try {
      let restarted;
      for(let i=0;i<60;i++){if(child.exitCode!==null)throw new Error("restarted API exited: "+childError);try{restarted=await fetch(`http://127.0.0.1:${port}/health`);break}catch{await new Promise(resolve=>setTimeout(resolve,150))}}
      assert.equal(restarted?.status,200,"API must restart from the persisted snapshot");
      for(let i=0;i<60&&!rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_record_match")&&x.body.p_match_id==="recovered-match-001");i++)await new Promise(resolve=>setTimeout(resolve,150));
      const recovered=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_record_match")&&x.body.p_match_id==="recovered-match-001");
      assert.ok(recovered,`unfinished match record must be retried after restart; child stderr: ${childError}; observed RPCs: ${rpcCalls.map(x=>new URL(x.url,"http://test").pathname).join(",")}`);
      assert.equal(recovered.body.p_winner_team,0);
      assert.equal(recovered.body.p_players[0].user_id,"recovered-user");
      for(let i=0;i<60&&!rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_league_record_result")&&x.body.p_match_id==="recovered-match-001");i++)await new Promise(resolve=>setTimeout(resolve,150));
      const recoveredLeague=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_league_record_result")&&x.body.p_match_id==="recovered-match-001");
      assert.ok(recoveredLeague,"league fixture result must be retried after a Node restart using the persisted match ID");
      assert.equal(recoveredLeague.body.p_room_code,"RSM001");
      assert.ok(fixtureReads.some(url=>url.includes("RSM001")),"duplicate league result recovery must reload the persisted fixture status");

      child.kill("SIGTERM");
      await new Promise(resolve=>child.once("exit",resolve));
      const payoutEvent={eventId:"hokm_prize_recovery_seat_0",userId:"recovered-user",amount:50,kind:"game_prize",reason:"recovery test"};
      const payoutSnapshot={accounts:{"recovered-user":{coins:450,level:1,name:"Recovered"}},saved:{},tables:[{code:"PAY001",fee:10,room:"1",rules:{win:7,hakemKot:false},seats:[{id:"recovered-user",name:"Recovered"},{bot:true,name:"Bot 1",coins:100},{bot:true,name:"Bot 2",coins:100},{bot:true,name:"Bot 3",coins:100}],G:{phase:"settling",score:[0,0],pot:100,turn:-1,finishInfo:{team:0,kot:false,h:0,winners:[0,2],share:50},settlementId:"hokm_prize_recovery",payoutBatch:[payoutEvent],botPayoutApplied:false}}]};
      runtimeData.hub_snapshot=payoutSnapshot;
      holdNextPayout=true;
      child=startApi();
      let payoutHealth;
      for(let i=0;i<60;i++){try{payoutHealth=await fetch(`http://127.0.0.1:${port}/health`);break}catch{await new Promise(resolve=>setTimeout(resolve,150))}}
      assert.equal(payoutHealth?.status,200);
      await Promise.race([payoutHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("first payout attempt did not reach Supabase")),5000))]);
      const recoveryPayouts=()=>payoutCalls.filter(call=>call.body.p_events?.some(e=>e.eventId===payoutEvent.eventId));
      assert.ok(recoveryPayouts().length>=1,"first settlement attempt must reach the payout RPC");
      child.kill("SIGKILL");
      await new Promise(resolve=>child.once("exit",resolve));
      runtimeOwner="";runtimeLeaseUntil=0;
      child=startApi();
      let retryHealth;
      for(let i=0;i<60;i++){try{retryHealth=await fetch(`http://127.0.0.1:${port}/health`);break}catch{await new Promise(resolve=>setTimeout(resolve,150))}}
      assert.equal(retryHealth?.status,200);
      for(let i=0;i<60&&recoveryPayouts().length<2;i++)await new Promise(resolve=>setTimeout(resolve,150));
      const recoveredAttempts=recoveryPayouts();
      assert.ok(recoveredAttempts.length>=2,"settlement must retry after a crash");
      for(const retry of recoveredAttempts.slice(1))assert.deepEqual(retry.body.p_events,recoveredAttempts[0].body.p_events,"every retry must reuse the exact same idempotency event IDs and payload");
      assert.equal(recoveredAttempts.at(-1).body.p_events[0].eventId,payoutEvent.eventId);

    } finally {
      child.kill("SIGTERM");
      await new Promise(resolve=>child.once("exit",resolve));
      db.closeAllConnections?.();
      await new Promise(resolve=>db.close(resolve));
    }
  }
});
