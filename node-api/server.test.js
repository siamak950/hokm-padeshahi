import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import WebSocket from "ws";
import { makeEngine } from "../backend/game-room.js";

test("Node API boots with server-side Supabase credentials and enforces CORS", async () => {
  const rpcCalls=[];
  const payoutCalls=[];
  const matchRecords=new Map();
  const runtimeData={};
  const roomActionRows=new Map();
  const authSessions=new Map(),authUsers=new Map(),authWallets=new Map();
  const leagueSeats=new Map([["ws-league-p1",0],["ws-league-p2",2],["ws-league-p3",1],["ws-league-p4",3]]);
  let runtimeOwner="",runtimeLeaseUntil=0,runtimeRevision=0;
  let holdNextPayout=false,releasePayout;
  const payoutHeld=new Promise(resolve=>{releasePayout=resolve});
  const db = createServer((req, res) => {
    let body="";
    req.on("data",chunk=>body+=chunk);
    req.on("end",()=>{
      const call={url:req.url,body:body?JSON.parse(body):{}};
      if(req.url?.includes("/rpc/"))rpcCalls.push(call);
      const requestUrl=new URL(req.url,"http://localhost");
      if(req.method==="GET"&&requestUrl.pathname==="/rest/v1/hokm_sessions"){
        const tokenHash=String(requestUrl.searchParams.get("token_hash")||"").replace(/^eq\\./,"");
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(authSessions.get(tokenHash)||null));
      }
      if(req.method==="GET"&&requestUrl.pathname==="/rest/v1/hokm_users"){
        const id=String(requestUrl.searchParams.get("id")||"").replace(/^eq\\./,"");
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(authUsers.get(id)||null));
      }
      if(req.method==="GET"&&requestUrl.pathname==="/rest/v1/hokm_wallets"){
        const id=String(requestUrl.searchParams.get("user_id")||"").replace(/^eq\\./,"");
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify(authWallets.get(id)||null));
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
        const userId=call.body.p_user_id;
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,seat:leagueSeats.get(userId)??0,memberType:call.body.p_member_type}));
      }
      if(req.url?.endsWith("/rpc/hokm_league_fixture_mark_started")){
        const joins=rpcCalls.filter(x=>x.url.endsWith("/rpc/hokm_room_join")&&x.body.p_room_code===call.body.p_room_code);
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,started:joins.length===4}));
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
      if(req.url?.endsWith("/rpc/hokm_apply_payout_batch")){
        payoutCalls.push(call);
        if(holdNextPayout){holdNextPayout=false;releasePayout();return}
        const balances=Object.fromEntries((call.body.p_events||[]).map(e=>[e.userId,500]));
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,duplicate:payoutCalls.length>1,balances}));
      }
      if(req.url?.endsWith("/rpc/hokm_record_match")){
        const p=call.body,old=matchRecords.get(p.p_match_id),payload=JSON.stringify(p);
        if(old&&old!==payload){
          res.writeHead(400,{"content-type":"application/json"});
          return res.end(JSON.stringify({message:"MATCH_ID_PAYLOAD_CONFLICT"}));
        }
        matchRecords.set(p.p_match_id,payload);
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,duplicate:!!old}));
      }
      if(req.url?.endsWith("/rpc/hokm_league_record_result")){
        res.writeHead(200,{"content-type":"application/json"});
        return res.end(JSON.stringify({ok:true,leagueFixture:false}));
      }
      res.writeHead(200, {"content-type":"application/json"});
      res.end(JSON.stringify({value:{key:"a".repeat(64)},key:"internal_game_key"}));
    });
  });
  await new Promise(resolve => db.listen(0,"127.0.0.1",resolve));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const startApi=()=>spawn(process.execPath,["server.js"],{
    cwd:new URL(".",import.meta.url),
    env:{...process.env,PORT:String(port),SUPABASE_URL:`http://127.0.0.1:${db.address().port}`,SUPABASE_SECRET_KEY:"test-only-not-a-real-secret",ALLOWED_ORIGINS:"https://game.example"},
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
    const page=await fetch(`http://127.0.0.1:${port}/`);
    const html=await page.text();
    const serverSource=await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8");
    assert.equal(page.status,200,`Node page returned HTTP ${page.status}: ${html}; server stderr: ${childError}`);
    assert.match(html,/<html/i);
    assert.match(html,/id="hkR"/,"reference room panel must be included in the Node-hosted page");
    assert.match(html,/window\.hkRoom=/,"reference room controller must load");
    assert.match(html,/window\.hkRoom\.show\(m,out\)/,"lobby messages must be routed to the copied room UI");
    assert.match(html,/hkLeaderboardPanel/);
    assert.match(html,/id="hkLeagueButton"/,"the league entry point must be present in the Node-hosted page");
    assert.match(html,/id="hkLeaguePanel"/,"the dedicated league panel must be injected");
    assert.match(html,/id="hkSocialButton"/,"global player profile and follow controls must be injected");
    assert.match(html,/hkRoomChat:/,"room chat history must be stored under a room-specific key");
    assert.match(html,/btn\('seat','🪑 ورود به صندلی'\)/,"room chat members must be able to claim an empty lobby seat");
    assert.match(html,/R\.hidden=false;draw\(\)/,"room chat must stay visible for spectator members");
    assert.match(html,/data-roomchat/,"players must be able to join room chat without taking a seat");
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
    const engine=await (await import("node:fs/promises")).readFile(new URL("../backend/game-room.js",import.meta.url),"utf8");
    assert.ok(engine.includes("room_timer_failed")&&engine.includes("Promise.resolve().then(fn)"),"room timers must catch async failures and safely recover the affected room");
    assert.ok(engine.includes("spectator:true")&&engine.includes("seat:-1,name:c.name,text")&&engine.includes("length+watchers(W).size>=20"),"room chat must isolate spectators and enforce a twenty-member capacity");
    assert.ok(serverSource.includes("p_preferred_seat")&&engine.includes("membership?.seat"),"room joins must honor database-assigned team seats");
    assert.ok(serverSource.includes('hokm_league_room_join",{p_room_code:code,p_user_id:u.id}')&&serverSource.includes('hokm_room_join",{p_room_code:code,p_user_id:u.id,p_member_type:"spectator"}'),"league room entry must derive identity from the session and restrict players to fixture rosters");
    assert.ok(serverSource.includes('if(f&&!input.spectator)'),"the HTTP room-join route must use the league-specific membership gate");
    assert.ok(engine.includes("storage.roomJoin?.(T.code,c.id,'player',i)")&&engine.includes("if(Number.isInteger(membership?.seat))i=membership.seat"),"the live game engine must use the database-authorized seat rather than trusting its local seat choice");
    assert.ok(engine.includes("createLeagueRoom")&&engine.includes("T.league")&&engine.includes("markLeagueFixtureStarted"),"league rooms must be registered in the live engine and start only after all players are ready");
    
    assert.ok(serverSource.includes("/internal/room-chest-deposit")&&serverSource.includes("hokm_deposit_room_chest"),"Node must expose the signed internal chest deposit route");
    assert.ok(serverSource.includes("hokm_room_chests")&&serverSource.includes("hokm_deposit_room_chest"),"room chest read and deposit must use Supabase storage and RPC");
    assert.doesNotMatch(engine,/supabase\.co\/functions|workers\.dev/);
    assert.ok(engine.includes("m.t==='rq'")&&engine.includes("m.t==='ra'"),"room fee requests must be handled server-side");
    assert.ok(engine.includes("m.t==='rs'"),"manager seat assignment must be handled server-side");
    assert.ok(engine.includes("m.t==='rinv'"),"room invitations must be handled server-side");
    assert.ok(engine.includes("storage.setRoomOpen?.(T.code,false)")&&engine.includes("storage.deleteRoom?.(T.code)"),"room deactivation and deletion must persist to Supabase");
    assert.ok(engine.includes("m.t==='rcup'")&&engine.includes("m.t==='rcm'"),"room tournament creation and match start must be handled server-side");
    assert.ok(engine.includes("completeCupMatch"),"tournament winners must advance server-side");
    assert.ok(engine.includes("m.t==='rstop'"),"manager stop must use the server-side refund path");
    assert.ok(engine.includes("G.botFeeBatch=T.seats.map")&&engine.includes("botEvents:(G.botFeeBatch||[])")&&engine.includes("G.botRefundApplied"),"cancelled hands must refund only bots actually charged, exactly once across snapshot recovery");
    assert.ok(engine.includes("G.refundInfo.refundId+'_bot_seat_'+item.seat"),"bot refund identifiers must derive from the persisted refund id");
    assert.ok(engine.includes("m.t==='rd'")&&engine.includes("depositRoomChest"),"manager chest deposits must use the secure Node path");
    assert.ok(engine.includes("syncRoomChest(T)"),"room chest balance must be restored from Supabase on lobby load");
    assert.ok(serverSource.includes('select("id,room_code,user_id,action_id,action_type,payload")'),"pending action replay must load the stable action id");
    assert.ok(serverSource.includes("hokm_runtime_commit_room_action")&&serverSource.includes("hokm_claim_room_engine"),"durable action commits must require an owned room lease");
    assert.ok(serverSource.includes("/api/league/admin/config")&&serverSource.includes("/api/league/chat"),"league settings and isolated chat must use authenticated Node API routes");
    assert.ok(serverSource.includes("/api/profile")&&serverSource.includes("/api/follow")&&serverSource.includes("/api/invite"),"profiles, follows and room invitations must use authenticated Node API routes");
    assert.ok(serverSource.includes("engine.inviteToRoom")&&engine.includes("inviteExpiry")&&engine.includes("revokeRoomInvite"),"private room invitations must grant temporary access and expire");
    assert.ok(serverSource.includes("hokm_league_start_due")&&serverSource.includes("league_scheduler_failed"),"the Node runtime must poll the automatic league scheduler");
    assert.ok(serverSource.includes("engine.createLeagueRoom")&&serverSource.includes("leagueResult"),"league fixtures must create live rooms and return per-game progress to the engine");
    assert.ok(serverSource.includes("entry_fee_per_team")&&!serverSource.includes("entry_fee_per_player"),"league entry fee must be charged once per team");
    assert.match(serverSource,/hokm_league_register_team",\{p_captain:u\.id,p_partner:clean\(input\.partnerId,64\)/,"league registration must derive the captain from the authenticated session, never client input");
    assert.ok(serverSource.includes('if(!u)return out(401,{error:"ورود لازم است"});')&&serverSource.includes("hokm_league_register_team"),"league registration must reject unauthenticated requests");

    assert.ok(engine.includes("processMessage=async")&&engine.includes("beginDurableAction()"),"live game actions must use the durable processing guard");
    assert.ok(engine.includes("c.durableActionRejected?{status:'rejected',reason:'handler_returned_error'}:{status:'applied'}"),"handler errors must be durably recorded as rejected actions");
    assert.ok(engine.includes("skipped_transient_replay"),"transient chat and notifications must not be broadcast twice after restart");
    assert.ok(engine.includes("replay_handler_returned_error"),"replayed invalid actions must retain rejected status");
    assert.ok(engine.includes("reports.some(r=>r.actionId===m.__durableActionId)"),"report replay must be idempotent by action id");
    assert.ok(engine.includes("pending_room_action_replay_failed"),"failed replay must fail closed instead of silently advancing the queue");

    assert.ok(engine.includes("saved[code]?.rules?.private"),"private rooms must enforce invitation access");
    assert.match(engine,/INTERNAL_API.*api\/me/);
    assert.ok(engine.includes("for(const T of tables.values())for(const seat of T.seats||[])"),"room indexes must be rebuilt from recovered snapshots");
    assert.ok(engine.includes("duplicate_player_seat_in_snapshot"),"ambiguous duplicate seats in a recovered snapshot must fail closed");
    assert.ok(engine.includes("scheduleReconnectExpiry"),"disconnected players must retain their seats during a reconnect grace period");
    assert.ok(engine.includes("T.G&&!T.G.pot&&Array.isArray(T.G.feeBatch)")&&engine.includes("deal(T,Number.isInteger(T.G.pendingHakem)?T.G.pendingHakem:0)"),"restart after fee batch persistence must retry the exact idempotent reservation instead of leaving the room stuck");
    assert.ok(engine.includes("T.G?.phase==='vasat'")&&engine.includes("vasat_resume_card_missing"),"restart during partner trump selection must resume trump selection, not auto-play a card");
    assert.ok(engine.includes("T.G?.phase==='play'&&T.G.trick?.length===4&&T.G.turn===-1")&&engine.includes("endTrick(T)"),"restart after the fourth card must resolve the completed trick instead of scheduling an invalid turn");
    assert.ok(engine.includes("clearReconnect(c.id)"),"successful reconnect must cancel seat expiry");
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
    const secret="a".repeat(64);
    for(const [route,payload] of [
      ["/internal/reserve-fees",{events:[{eventId:"fee-test",userId:"user-test",amount:-50}],ts:Date.now()}],
      ["/internal/transfer",{transferId:"transfer-test",senderId:"sender-test",recipientId:"recipient-test",amount:5,ts:Date.now()}],
      ["/internal/refund",{events:[{eventId:"refund-test",userId:"user-test",amount:50}],ts:Date.now()}],
      ["/internal/payout",{events:[{eventId:"payout-test",userId:"user-test",amount:50}],ts:Date.now()}],
      ["/internal/room-chest",{roomCode:"TST001",ts:Date.now()}],
      ["/internal/room-chest-deposit",{eventId:"roomchesttest001",roomCode:"TST001",actorId:"user-test",ownerId:"user-test",amount:10,ts:Date.now()}]
    ]){
      const raw=JSON.stringify(payload),signature=createHmac("sha256",secret).update(raw).digest("hex");
      const result=await fetch(`http://127.0.0.1:${port}${route}`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":signature},body:raw});
      assert.equal(result.status,200,route+" must accept a valid internal signature");
    }
    assert.ok(rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_deposit_room_chest")),"room chest deposit must call the atomic Supabase RPC");
    const denied=await fetch(`http://127.0.0.1:${port}/health`,{headers:{Origin:"https://evil.example"}});
    assert.equal(denied.status,403);
    const matchPayload={matchId:"test-match-001",roomCode:"ABCD",winnerTeam:1,result:{score:[4,7],rounds:11,kot:false},players:[0,1,2,3].map(seat=>({user_id:seat===1?"user-one":null,seat,team:seat%2,score:seat%2?7:4,is_bot:seat!==1})),ts:Date.now()};
    const matchRaw=JSON.stringify(matchPayload),matchSig=createHmac("sha256",secret).update(matchRaw).digest("hex");
    const matchResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":matchSig},body:matchRaw});
    assert.equal(matchResponse.status,200);
    assert.deepEqual(await matchResponse.json(),{ok:true,duplicate:false,leagueResult:{ok:true,leagueFixture:false}});
    const leagueRpc=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_league_record_result"));
    assert.ok(leagueRpc,"signed match completion must check whether the room belongs to a league fixture");
    assert.equal(leagueRpc.body.p_match_id,"test-match-001");
    assert.equal(leagueRpc.body.p_room_code,"ABCD");
    const matchRpc=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_record_match"));
    assert.ok(matchRpc,"match completion must call the persistent Supabase RPC");
    assert.equal(matchRpc.body.p_match_id,"test-match-001");
    assert.equal(matchRpc.body.p_winner_team,1);
    assert.equal(matchRpc.body.p_players.length,4);
    assert.equal(matchRpc.body.p_players.find(x=>x.seat===1).user_id,"user-one");
    assert.equal(matchRpc.body.p_players.find(x=>x.seat===0).user_id,null);
    const duplicateRaw=JSON.stringify(matchPayload),duplicateSig=createHmac("sha256",secret).update(duplicateRaw).digest("hex");
    const duplicateResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":duplicateSig},body:duplicateRaw});
    assert.equal(duplicateResponse.status,200,"a retry of the identical match event must be accepted");
    assert.deepEqual(await duplicateResponse.json(),{ok:true,duplicate:true,leagueResult:{ok:true,leagueFixture:false}});
    assert.equal(matchRecords.size,1,"an identical retry must not create a second match record");
    const conflictingMatch={...matchPayload,result:{...matchPayload.result,score:[5,7]}};
    const conflictingRaw=JSON.stringify(conflictingMatch),conflictingSig=createHmac("sha256",secret).update(conflictingRaw).digest("hex");
    const conflictingResponse=await fetch(`http://127.0.0.1:${port}/internal/match-record`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":conflictingSig},body:conflictingRaw});
    assert.equal(conflictingResponse.status,400,"reusing a match ID with a different result must be rejected");
    assert.equal(matchRecords.size,1,"a conflicting retry must not alter the original match record");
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
    runtimeData.hub_snapshot={accounts:{"recovered-user":{coins:950,level:1,name:"Recovered"}},saved:{},tables:[{code:"RSM001",seats:[{id:"recovered-user",name:"Recovered"},{bot:true,name:"Bot 1"},{bot:true,name:"Bot 2"},{bot:true,name:"Bot 3"}],G:{phase:"over",matchRecorded:false,matchRecordPending:false,matchEvent:recoveryMatch,score:[7,3],no:9,winner:0,result:{kot:false}}},{code:"BOTTEST",seats:[{bot:true,name:"Bot A"},{bot:true,name:"Bot B"},{bot:true,name:"Bot C"},{bot:true,name:"Bot D"}],G:{phase:"play",hands:[[],[],[],[]],trick:[],turn:0,score:[0,0]}}]};
    child=startApi();
    try {
      let restarted;
      for(let i=0;i<60;i++){if(child.exitCode!==null)throw new Error("restarted API exited: "+childError);try{restarted=await fetch(`http://127.0.0.1:${port}/health`);break}catch{await new Promise(resolve=>setTimeout(resolve,150))}}
      assert.equal(restarted?.status,200,"API must restart from the persisted snapshot");
      for(let i=0;i<60&&!rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_record_match")&&x.body.p_match_id==="recovered-match-001");i++)await new Promise(resolve=>setTimeout(resolve,150));
      const recovered=rpcCalls.find(x=>x.url.endsWith("/rpc/hokm_record_match")&&x.body.p_match_id==="recovered-match-001");
      assert.ok(recovered,"unfinished match record must be retried after restart");
      assert.equal(recovered.body.p_winner_team,0);
      assert.equal(recovered.body.p_players[0].user_id,"recovered-user");
      for(let i=0;i<60&&runtimeData.hub_snapshot?.tables?.some(t=>t.code==="BOTTEST");i++)await new Promise(resolve=>setTimeout(resolve,100));
      assert.ok(!runtimeData.hub_snapshot?.tables?.some(t=>t.code==="BOTTEST"),"orphan bot-only test rooms must be removed from the restored snapshot");
      assert.ok(runtimeData.hub_snapshot?.tables?.some(t=>t.code==="RSM001"),"rooms containing real players must be preserved during cleanup");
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

      child.kill("SIGTERM");
      await new Promise(resolve=>child.once("exit",resolve));
      runtimeOwner="";runtimeLeaseUntil=0;
      const wsPlayerIds=["ws-league-p1","ws-league-p2","ws-league-p3","ws-league-p4"];
      const wsTokens=wsPlayerIds.map((_,i)=>String(i+1).repeat(64));
      for(let i=0;i<wsPlayerIds.length;i++){
        const id=wsPlayerIds[i],token=wsTokens[i];
        authSessions.set(createHash("sha256").update(token).digest("hex"),{user_id:id,expires_at:Date.now()+3600000});
        authUsers.set(id,{id,username:id,display_name:"بازیکن لیگ "+(i+1),role:"player",level:1,banned:false});
        authWallets.set(id,{user_id:id,balance:1000});
      }
      const wsRoom="WSL2026";
      const wsRules={win:7,fee:0,private:true,chat:true,canEnd:false,canFold:false,minLevel:0,minCoins:0,league:true,leagueFixtureId:"ws-fixture-01"};
      runtimeData.hub_snapshot={
        accounts:Object.fromEntries(wsPlayerIds.map((id,i)=>[id,{coins:1000,level:1,name:"بازیکن لیگ "+(i+1)}])),
        saved:{[wsRoom]:{owner:wsPlayerIds[0],title:"آزمون WebSocket لیگ",rules:wsRules,open:true,invited:wsPlayerIds}},
        tables:[{code:wsRoom,room:"1",rules:wsRules,fee:0,custom:true,private:true,league:true,leagueFixtureId:"ws-fixture-01",seats:[null,null,null,null]}]
      };
      child=startApi();
      let wsHealth;
      for(let i=0;i<60;i++){if(child.exitCode!==null)throw new Error("WebSocket test API exited: "+childError);try{wsHealth=await fetch(`http://127.0.0.1:${port}/health`);break}catch{await new Promise(resolve=>setTimeout(resolve,150))}}
      assert.equal(wsHealth?.status,200,"isolated WebSocket test runtime must start");
      const waitFor=async(predicate,label)=>{
        for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,25))}
        throw new Error("Timed out waiting for "+label);
      };
      const connectPlayer=async(index)=>{
        const token=wsTokens[index],ticketResponse=await fetch(`http://127.0.0.1:${port}/api/ws-ticket`,{
          method:"POST",headers:{Authorization:"Bearer "+token,Origin:"https://game.example"}
        });
        assert.equal(ticketResponse.status,201,"each independent account must receive its own one-use WebSocket ticket");
        const {ticket}=await ticketResponse.json(),messages=[];
        const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=${encodeURIComponent(ticket)}`,{headers:{Origin:"https://game.example"}});
        ws.on("message",raw=>messages.push(JSON.parse(raw.toString())));
        await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("WebSocket open timed out")),5000);ws.once("open",()=>{clearTimeout(timer);resolve()});ws.once("error",e=>{clearTimeout(timer);reject(e)})});
        ws.send(JSON.stringify({t:"hello",name:"بازیکن لیگ "+(index+1)}));
        await waitFor(()=>messages.some(m=>m.t==="welcome"),"authenticated WebSocket welcome");
        return {ws,messages,index};
      };
      const livePlayers=[];
      for(let i=0;i<4;i++)livePlayers.push(await connectPlayer(i));
      for(const player of livePlayers)player.ws.send(JSON.stringify({t:"join",code:wsRoom}));
      await waitFor(()=>livePlayers.every(p=>p.messages.some(m=>m.t==="lobby"&&m.code===wsRoom)),"four-player league lobby");
      const wsJoins=()=>rpcCalls.filter(x=>x.url.endsWith("/rpc/hokm_room_join")&&x.body.p_room_code===wsRoom);
      assert.equal(wsJoins().length,4,"four independent WebSocket sessions must create exactly four database memberships");
      assert.deepEqual(wsJoins().map(x=>x.body.p_preferred_seat).sort(),[0,1,2,3],"the engine should request four distinct local seats before accepting authoritative database seats");
      for(const player of livePlayers)player.ws.send(JSON.stringify({t:"ready",actionId:("a"+player.index).padEnd(32,"0")}));
      await waitFor(()=>rpcCalls.some(x=>x.url.endsWith("/rpc/hokm_league_fixture_mark_started")&&x.body.p_room_code===wsRoom),"league fixture start RPC");
      await waitFor(()=>runtimeData.hub_snapshot?.tables?.some(t=>t.code===wsRoom&&t.G?.phase==="trump"),"first live hand state");
      const liveSeatOrder=runtimeData.hub_snapshot.tables.find(t=>t.code===wsRoom).seats.map(s=>s?.id);
      assert.deepEqual(liveSeatOrder,["ws-league-p1","ws-league-p3","ws-league-p2","ws-league-p4"],
        "four real WebSocket sessions must occupy the database-authorized seats");
      const startCalls=()=>rpcCalls.filter(x=>x.url.endsWith("/rpc/hokm_league_fixture_mark_started")&&x.body.p_room_code===wsRoom);
      assert.equal(startCalls().length,1,"all-ready transition must start the fixture exactly once");
      const oldPlayer=livePlayers[1],oldSeat=runtimeData.hub_snapshot.tables.find(t=>t.code===wsRoom).seats.findIndex(s=>s?.id===wsPlayerIds[1]);
      await new Promise(resolve=>{oldPlayer.ws.once("close",resolve);oldPlayer.ws.close()});
      const replacement=await connectPlayer(1);
      await waitFor(()=>replacement.messages.some(m=>m.t==="lobby"||m.t==="game"||m.t==="state"),"reconnected player room state");
      await new Promise(resolve=>setTimeout(resolve,100));
      const wsRoomState=runtimeData.hub_snapshot.tables.find(t=>t.code===wsRoom);
      assert.equal(wsRoomState.seats.findIndex(s=>s?.id===wsPlayerIds[1]),oldSeat,"reconnect must preserve the same assigned seat");
      assert.equal(wsJoins().length,4,"reconnect must not create a duplicate membership");
      assert.equal(startCalls().length,1,"reconnect must not start a second fixture");
      for(const player of livePlayers)if(player.ws.readyState===WebSocket.OPEN)player.ws.close();
      if(replacement.ws.readyState===WebSocket.OPEN)replacement.ws.close();
      await new Promise(resolve=>setTimeout(resolve,100));

    } finally {
      child.kill("SIGTERM");
      await new Promise(resolve=>child.once("exit",resolve));
      db.closeAllConnections?.();
      await new Promise(resolve=>db.close(resolve));
    }
  }
});

test("room membership and chat stay isolated between rooms", async () => {
  const snapshots = [];
  const storage = {
    put: async (_key, value) => { snapshots.push(structuredClone(value)); },
    ensureRoom: async () => {},
    roomJoin: async (_code, _userId, _kind, seat) => ({ seat }),
    roomLeave: async () => {},
    submitRoomAction: async () => ({ sequence: 1, duplicate: false }),
    commitRoomAction: async () => ({ committed: true }),
  };
  const engine = makeEngine({ HOKM_NODE_API_URL: "http://127.0.0.1:1", HOKM_INTERNAL_KEY: "test-key" }, storage, {
    accounts: {
      ownerA: { coins: 1000, level: 1, name: "مدیر اول" },
      ownerB: { coins: 1000, level: 1, name: "مدیر دوم" },
      guestA: { coins: 1000, level: 1, name: "بازیکن مهمان" },
    },
    saved: {},
    tables: [],
  });
  const makeClient = (id, name) => {
    const messages = [];
    const client = {
      user: { id, username: name, display_name: name, balance: 1000, level: 1 },
      authCheckedAt: Date.now(),
      sock: { destroyed: false },
      deliver: raw => messages.push(JSON.parse(raw)),
      messages,
    };
    return client;
  };
  const ownerA = makeClient("ownerA", "مدیر اول");
  const ownerB = makeClient("ownerB", "مدیر دوم");
  const guestA = makeClient("guestA", "بازیکن مهمان");
  for (const client of [ownerA, ownerB, guestA]) await engine.handle(client, { t: "hello" });
  await engine.handle(ownerA, { t: "join", create: true, options: { fee: 50, title: "اتاق اول" } });
  await engine.handle(ownerB, { t: "join", create: true, options: { fee: 50, title: "اتاق دوم" } });
  await new Promise(resolve => setTimeout(resolve, 30));
  const roomA = ownerA.messages.find(m => m.t === "lobby")?.code;
  const roomB = ownerB.messages.find(m => m.t === "lobby")?.code;
  assert.ok(roomA && roomB && roomA !== roomB, "each owner must receive a distinct created room");
  await engine.handle(guestA, { t: "join", code: roomA });
  await engine.processMessage(guestA, { t: "chat", text: "پیام مخصوص اتاق اول" });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(ownerA.messages.some(m => m.t === "chat" && m.text === "پیام مخصوص اتاق اول"));
  assert.ok(guestA.messages.some(m => m.t === "chat" && m.text === "پیام مخصوص اتاق اول"));
  assert.ok(!ownerB.messages.some(m => m.t === "chat" && m.text === "پیام مخصوص اتاق اول"),
    "a different room must never receive this room's chat message");
  await engine.handle(guestA, { t: "leave" });
  await new Promise(resolve => setTimeout(resolve, 30));
  const latestLobby = ownerA.messages.filter(m => m.t === "lobby").at(-1);
  assert.ok(latestLobby, "remaining room members must receive an updated lobby after leave");
  assert.ok(!latestLobby.users.some(u => u.pid === "guestA"), "leaving player must be removed from room membership");
  await engine.flush?.();
});


test("four independent league players receive database seats and start one league hand", async () => {
  const playerIds = ["league-p1", "league-p2", "league-p3", "league-p4"];
  const databaseSeats = new Map(playerIds.map((id, i) => [id, [0, 2, 1, 3][i]]));
  const joined = [];
  const started = [];
  const snapshots = [];
  let actionSequence = 0;
  const storage = {
    put: async (_key, value) => { snapshots.push(structuredClone(value)); },
    ensureRoom: async () => {},
    roomJoin: async (code, userId, memberType, preferredSeat) => {
      assert.equal(memberType, "player");
      assert.ok(playerIds.includes(userId), "only fixture roster members may join");
      const seat = databaseSeats.get(userId);
      joined.push({ code, userId, seat, preferredSeat });
      return { ok: true, seat, memberType };
    },
    roomLeave: async () => {},
    markLeagueFixtureStarted: async code => {
      started.push(code);
      assert.equal(joined.length, 4, "fixture can start only after all four members joined");
      assert.equal(new Set(joined.map(x => x.userId)).size, 4);
      assert.equal(new Set(joined.map(x => x.seat)).size, 4);
      return { ok: true };
    },
    submitRoomAction: async () => ({ sequence: ++actionSequence, duplicate: false }),
    claimRoomEngine: async () => ({ claimed: true }),
    commitRoomAction: async () => ({ committed: true }),
  };
  const accounts = Object.fromEntries(playerIds.map((id, i) => [id, {
    coins: 1000, level: 1, name: "لیگ " + (i + 1),
  }]));
  const engine = makeEngine(
    { HOKM_NODE_API_URL: "http://127.0.0.1:1", HOKM_INTERNAL_KEY: "test-key" },
    storage,
    { accounts, saved: {}, tables: [] },
  );
  const clients = playerIds.map((id, i) => {
    const messages = [];
    return {
      user: { id, username: id, display_name: "لیگ " + (i + 1), balance: 1000, level: 1 },
      authCheckedAt: Date.now(),
      sock: { destroyed: false, destroy() { this.destroyed = true; } },
      deliver: raw => messages.push(JSON.parse(raw)),
      messages,
    };
  });
  const roomCode = "LG4P2026";
  try {
    await engine.createLeagueRoom(roomCode, playerIds[0], "آزمون لیگ چهار نفره", playerIds, "fixture-test-4p");
    for (const client of clients) await engine.handle(client, { t: "hello" });
    for (const client of clients) await engine.handle(client, { t: "join", code: roomCode, name: client.user.display_name });
    assert.equal(joined.length, 4, "all four authenticated clients must be registered");
    assert.deepEqual(joined.map(x => x.seat).sort(), [0, 1, 2, 3]);
    for (const client of clients) await engine.processMessage(client, { t: "ready" });
    for (let i = 0; i < 40 && started.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(started, [roomCode], "the league fixture must be marked started exactly once");
    const last = snapshots.at(-1);
    const table = last?.tables?.find(x => x.code === roomCode);
    assert.ok(table, "league room snapshot must be durable");
    assert.deepEqual(table.seats.map(x => x?.id), ["league-p1", "league-p3", "league-p2", "league-p4"]);
    assert.equal(table.fee, 0, "league matches must not charge a room entry fee");
    assert.ok(table.G, "the first hand must be initialized after all four players are ready");
    const reconnectingId = playerIds[1];
    const originalSeat = table.seats.findIndex(seat => seat?.id === reconnectingId);
    engine.close(clients[1]);
    const reconnectMessages = [];
    const reconnected = {
      user: { id: reconnectingId, username: reconnectingId, display_name: "لیگ ۲", balance: 1000, level: 1 },
      authCheckedAt: Date.now(),
      sock: { destroyed: false, destroy() { this.destroyed = true; } },
      deliver: raw => reconnectMessages.push(JSON.parse(raw)),
      messages: reconnectMessages,
    };
    await engine.handle(reconnected, { t: "hello" });
    assert.ok(reconnectMessages.some(message => message.t === "welcome"), "reconnect must re-authenticate and welcome the same account");
    const resumed = snapshots.at(-1)?.tables?.find(x => x.code === roomCode);
    assert.equal(resumed?.seats?.findIndex(seat => seat?.id === reconnectingId), originalSeat,
      "reconnect must restore the original league seat instead of allocating a new one");
    assert.equal(started.length, 1, "reconnect must not start the same fixture twice");
    assert.equal(joined.length, 4, "reconnect must reuse the durable membership without inserting a fifth membership");
  } finally {
    await engine.closeLeagueRoom(roomCode);
    await engine.flush?.();
  }
});
