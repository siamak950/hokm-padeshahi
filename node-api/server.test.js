import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer as createNetServer} from "node:net";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import WebSocket from "ws";

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){
 const probe=createNetServer();
 await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 return port;
}
async function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const exited=once(child,"exit");
 child.kill("SIGTERM");
 await Promise.race([exited,wait(7000)]);
 if(child.exitCode===null&&child.signalCode===null){
  const forced=once(child,"exit");child.kill("SIGKILL");await forced;
 }
}

test("VPS deployment templates describe local PostgreSQL and no hosted runtime",async()=>{
 const [guide,service,nginx,env,pkg,client]=await Promise.all([
  readFile(new URL("../deploy/README.md",import.meta.url),"utf8"),
  readFile(new URL("../deploy/systemd/hokm-padeshahi.service",import.meta.url),"utf8"),
  readFile(new URL("../deploy/nginx/hokm-padeshahi.conf.example",import.meta.url),"utf8"),
  readFile(new URL("./.env.example",import.meta.url),"utf8"),
  readFile(new URL("./package.json",import.meta.url),"utf8"),
  readFile(new URL("../index.html",import.meta.url),"utf8")
 ]);
 assert.match(guide,/DATABASE_URL/);
 assert.match(guide,/PostgreSQL محلی|PostgreSQL روی VPS/);
 assert.doesNotMatch(guide,/SUPABASE_URL|SUPABASE_SECRET_KEY|supabase\\.co/i);
 assert.match(env,/^DATABASE_URL=/m);
 assert.doesNotMatch(env,/SUPABASE/i);
 assert.match(pkg,/"postgres": "4\.4\.0"/);
 assert.doesNotMatch(pkg,/supabase-js/i);
 assert.doesNotMatch(client,/supabase\\.co|sb_publishable|apikey/i,"source client must not contain hosted Supabase URLs or API-key headers");
 assert.match(client,/const HK_API=window\\.HOKM_API_BASE\\|\\|location\\.origin/);
 assert.match(client,/const HK_API_KEY=\\x27\\x27/);
 assert.match(service,/After=network-online\.target/);
 assert.match(service,/EnvironmentFile=\/etc\/hokm-padeshahi\.env/);
 assert.match(service,/ExecStart=\/usr\/bin\/node server\.js/);
 assert.match(nginx,/proxy_set_header X-Real-IP \$remote_addr;/);
 assert.match(nginx,/proxy_set_header Upgrade \$http_upgrade;/);
 assert.match(nginx,/proxy_set_header Connection "upgrade";/);
 const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
 assert.match(source,/createPostgresStore/);
 assert.match(source,/DATABASE_URL is required/);
 assert.doesNotMatch(source,/@supabase\/supabase-js|SUPABASE_URL|SUPABASE_SECRET_KEY/);
 assert.match(source,/db\.listen\("hokm_room_action"/);
});

test("Node API boots against local PostgreSQL and serves auth, rooms, leaderboard and WebSocket tickets",{
 skip:!process.env.DATABASE_URL,
 timeout:45000
},async()=>{
 const port=await freePort();
 const origin="https://game.example";
 const internalKey=process.env.HOKM_INTERNAL_KEY||"a".repeat(64);
 const child=spawn(process.execPath,["server.js"],{
  cwd:new URL(".",import.meta.url),
  env:{...process.env,PORT:String(port),DATABASE_URL:process.env.DATABASE_URL,
   HOKM_INTERNAL_KEY:internalKey,HOKM_NODE_API_URL:"http://127.0.0.1:"+port,
   ALLOWED_ORIGINS:origin,TRUSTED_PROXY_IPS:"127.0.0.1,::1",PG_POOL_MAX:"8"},
  stdio:["ignore","pipe","pipe"]
 });
 let stderr="",stdout="";
 child.stderr.setEncoding("utf8");child.stdout.setEncoding("utf8");
 child.stderr.on("data",x=>stderr+=x);child.stdout.on("data",x=>stdout+=x);
 const base="http://127.0.0.1:"+port;
 const headers={"content-type":"application/json",origin,"x-real-ip":"127.0.0.1"};
 try{
  let health=null;
  for(let i=0;i<100;i++){
   if(child.exitCode!==null)throw Error("API exited before health check: "+stderr);
   try{health=await fetch(base+"/health");break}catch{await wait(100)}
  }
  assert.equal(health?.status,200,"health check failed; stdout="+stdout+" stderr="+stderr);
  const healthBody=await health.json();
  assert.equal(healthBody.ok,true);
  assert.equal(healthBody.realtime,true);

  const username="local_"+Date.now().toString(36)+"_"+randomBytes(3).toString("hex");
  const password="QaTest-"+randomBytes(8).toString("hex");
  const registered=await fetch(base+"/api/register",{method:"POST",headers,body:JSON.stringify({username,password,displayName:"Local QA"})});
  const registeredText=await registered.text();
  assert.equal(registered.status,201,registeredText);
  const login=await fetch(base+"/api/login",{method:"POST",headers,body:JSON.stringify({username,password})});
  const loginText=await login.text();
  assert.equal(login.status,200,loginText);
  const session=JSON.parse(loginText);
  assert.match(session.token,/^[a-f0-9]{64}$/);

  const authHeaders={authorization:"Bearer "+session.token,origin};
  const me=await fetch(base+"/api/me",{headers:authHeaders});
  assert.equal(me.status,200);
  const profile=await me.json();
  assert.equal(profile.username,username);
  assert.equal(typeof profile.balance,"number");

  const rooms=await fetch(base+"/api/rooms",{headers:authHeaders});
  assert.equal(rooms.status,200);
  assert.ok(Array.isArray((await rooms.json()).rooms));

  const leaderboard=await fetch(base+"/api/leaderboard",{headers:authHeaders});
  assert.equal(leaderboard.status,200);
  assert.ok(Array.isArray((await leaderboard.json()).entries));

  const ticketResponse=await fetch(base+"/api/ws-ticket",{method:"POST",headers:authHeaders});
  assert.equal(ticketResponse.status,201);
  const ticket=(await ticketResponse.json()).ticket;
  assert.ok(ticket);
  const ws=new WebSocket("ws://127.0.0.1:"+port+"/ws?ticket="+encodeURIComponent(ticket),{headers:{Origin:origin}});
  await Promise.race([
   once(ws,"open"),
   new Promise((_,reject)=>setTimeout(()=>reject(Error("WebSocket upgrade timed out: "+stderr)),5000))
  ]);
  const closed=once(ws,"close");ws.close();await Promise.race([closed,wait(3000)]);

  const page=await fetch(base+"/",{headers:{origin}});
  assert.equal(page.status,200);
  const html=await page.text();
  assert.match(html,/<html/i);
  assert.match(html,/id="hkR"/);
  assert.match(html,/id="hkLeaguePanel"/);
  assert.doesNotMatch(html,/supabase\.co|sb_publishable/i);
  assert.match(html,/const HK_API=window\.HOKM_API_BASE\|\|location\.origin/);
  assert.match(html,/const HK_API_KEY=\x27\x27/);
  assert.doesNotMatch(html,/apikey/i,"served page must not send obsolete hosted API-key headers");

  const denied=await fetch(base+"/health",{headers:{origin:"https://not-allowed.example"}});
  assert.equal(denied.status,403);

  const logout=await fetch(base+"/api/logout",{method:"POST",headers:authHeaders,body:"{}"});
  assert.equal(logout.status,200);
  const afterLogout=await fetch(base+"/api/me",{headers:authHeaders});
  assert.equal(afterLogout.status,401);
 }finally{
  await stop(child);
 }
});
