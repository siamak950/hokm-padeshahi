import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";

test("Node API boots with server-side Supabase credentials and enforces CORS", async () => {
  const db = createServer((req, res) => {
    res.writeHead(200, {"content-type":"application/json"});
    res.end(JSON.stringify({value:{key:"a".repeat(64)},key:"internal_game_key"}));
  });
  await new Promise(resolve => db.listen(0,"127.0.0.1",resolve));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL(".", import.meta.url),
    env: {...process.env,PORT:String(port),SUPABASE_URL:`http://127.0.0.1:${db.address().port}`,SUPABASE_SECRET_KEY:"test-only-not-a-real-secret",ALLOWED_ORIGINS:"https://game.example"},
    stdio:["ignore","pipe","pipe"]
  });
  let childError="";\n  child.stderr.setEncoding("utf8");\n  child.stderr.on("data",chunk=>childError+=chunk);\n  try {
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
    const denied=await fetch(`http://127.0.0.1:${port}/health`,{headers:{Origin:"https://evil.example"}});
    assert.equal(denied.status,403);
    const internal=await fetch(`http://127.0.0.1:${port}/internal/game-event`,{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
    assert.equal(internal.status,403);
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve=>db.close(resolve));
  }
});
