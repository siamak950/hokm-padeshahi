import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import WebSocket from "ws";

test("Node API boots with server-side Supabase credentials and enforces CORS", async () => {
  const db = createServer((req, res) => {
    res.writeHead(200, {"content-type":"application/json"});
    res.end(JSON.stringify({value:{key:"a".repeat(64)},key:"internal_game_key"}));
  });
  await new Promise(resolve => db.listen(0,"127.0.0.1",resolve));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL(".", import.meta.url),
    env: {...process.env,PORT:String(port),SUPABASE_URL:`http://127.0.0.1:${db.address().port}`,SUPABASE_SECRET_KEY:"test-only-not-a-real-secret",ALLOWED_ORIGINS:"https://game.example",HOKM_STATE_FILE:`/tmp/hokm-node-test-${process.pid}.json`},
    stdio:["ignore","pipe","pipe"]
  });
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
    assert.equal(page.status,200);
    const html=await page.text();
    assert.match(html,/<html/i);
    assert.match(html,/hkLeaderboardPanel/);
    assert.match(html,/api\/leaderboard/);
    assert.match(html,/Authorization:\x27Bearer \x27\+token/);
    assert.doesNotMatch(html,/workers\.dev|window\.hkSrv=\(\)=>\{/);
    assert.match(html,/\/ws\?token=/);
    assert.ok(html.includes("window.HOKM_API_BASE||location.origin"));
    assert.ok(html.includes("window.HOKM_WS_BASE"));
    const engine=await (await import("node:fs/promises")).readFile(new URL("../backend/game-room.js",import.meta.url),"utf8");
    assert.doesNotMatch(engine,/supabase\.co\/functions|workers\.dev/);
    assert.match(engine,/INTERNAL_API.*api\/me/);
    assert.match(await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8"),/api\/me.*api\/verify.*api\/wallet/);
    const source=await (await import("node:fs/promises")).readFile(new URL("./server.js",import.meta.url),"utf8");
    assert.ok(source.includes("const sessionGuard=setInterval(async()=>"));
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
    const wsStatus=await new Promise((resolve,reject)=>{
      const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?token=invalid`);
      const timer=setTimeout(()=>{ws.terminate();reject(new Error("WebSocket auth check timed out"))},5000);
      ws.once("unexpected-response",(_req,response)=>{clearTimeout(timer);resolve(response.statusCode);ws.terminate()});
      ws.once("error",error=>{clearTimeout(timer);reject(error)});
    });
    assert.equal(wsStatus,401);
    const deniedWs=await new Promise((resolve,reject)=>{
      const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?token=invalid`,{headers:{Origin:"https://evil.example"}});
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
      ["/internal/payout",{events:[{eventId:"payout-test",userId:"user-test",amount:50}],ts:Date.now()}]
    ]){
      const raw=JSON.stringify(payload),signature=createHmac("sha256",secret).update(raw).digest("hex");
      const result=await fetch(`http://127.0.0.1:${port}${route}`,{method:"POST",headers:{"content-type":"application/json","x-game-signature":signature},body:raw});
      assert.equal(result.status,200,route+" must accept a valid internal signature");
    }
    const denied=await fetch(`http://127.0.0.1:${port}/health`,{headers:{Origin:"https://evil.example"}});
    assert.equal(denied.status,403);
    const internal=await fetch(`http://127.0.0.1:${port}/internal/game-event`,{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
    assert.equal(internal.status,403);
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve=>db.close(resolve));
  }
});
