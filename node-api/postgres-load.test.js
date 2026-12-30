import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer as createNetServer} from "node:net";
import {once} from "node:events";
import {createHash,randomBytes} from "node:crypto";
import WebSocket from "ws";
import {createPostgresStore} from "./postgres-store.js";

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hash=value=>createHash("sha256").update(value).digest("hex");
async function freePort(){
 const probe=createNetServer();
 await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 return port;
}
async function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const exited=once(child,"exit");child.kill("SIGTERM");
 await Promise.race([exited,wait(7000)]);
 if(child.exitCode===null&&child.signalCode===null){const forced=once(child,"exit");child.kill("SIGKILL");await forced}
}
async function connectSocket(port,ticket,origin,ip){
 const ws=new WebSocket("ws://127.0.0.1:"+port+"/ws?ticket="+encodeURIComponent(ticket),{
  localAddress:ip,headers:{Origin:origin}
 });
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{ws.terminate();reject(Error("WebSocket connect timeout for "+ip))},20000);
  ws.once("open",()=>{clearTimeout(timer);resolve()});
  ws.once("error",e=>{clearTimeout(timer);reject(e)});
  ws.once("unexpected-response",(_req,res)=>{clearTimeout(timer);ws.terminate();reject(Error("WebSocket rejected: "+res.statusCode))});
 });
 return ws;
}

test("1,000 synthetic accounts authenticate and hold 1,000 local PostgreSQL-backed WebSockets",{
 skip:!process.env.DATABASE_URL,
 timeout:180000
},async()=>{
 const db=createPostgresStore({connectionString:process.env.DATABASE_URL});
 const port=await freePort(),origin="https://game.example",users=[];
 let child,stderr="";
 try{
  for(let i=0;i<1000;i++){
   const id=randomBytes(16).toString("hex");
   const token=randomBytes(32).toString("hex");
   users.push({id,token,username:"load_"+i+"_"+randomBytes(3).toString("hex")});
  }
  for(let i=0;i<users.length;i+=40){
   const batch=users.slice(i,i+40);
   const results=await Promise.all(batch.map(u=>db.rpc("hokm_register_user",{
    p_id:u.id,p_username:u.username,p_display_name:"Synthetic "+u.username,p_password_hash:"load-test-only"
   })));
   for(const result of results)assert.equal(result.error,null,JSON.stringify(result.error));
  }
  const sessions=users.map(u=>({token_hash:hash(u.token),user_id:u.id,expires_at:Date.now()+3600000}));
  const inserted=await db.from("hokm_sessions").insert(sessions);
  assert.equal(inserted.error,null,JSON.stringify(inserted.error));
  child=spawn(process.execPath,["server.js"],{
   cwd:new URL(".",import.meta.url),
   env:{...process.env,PORT:String(port),HOKM_INTERNAL_KEY:"a".repeat(64),
    HOKM_NODE_API_URL:"http://127.0.0.1:"+port,ALLOWED_ORIGINS:origin,
    TRUSTED_PROXY_IPS:"127.0.0.1,::1",PG_POOL_MAX:"30"},
   stdio:["ignore","ignore","pipe"]
  });
  child.stderr.setEncoding("utf8");child.stderr.on("data",x=>stderr+=x);
  const base="http://127.0.0.1:"+port;
  let health=null;
  for(let i=0;i<120;i++){
   if(child.exitCode!==null)throw Error("API exited before load test: "+stderr);
   try{health=await fetch(base+"/health");break}catch{await wait(100)}
  }
  assert.equal(health?.status,200,"API did not start: "+stderr);
  const tickets=[];
  for(let i=0;i<users.length;i+=100){
   const batch=users.slice(i,i+100);
   const issued=await Promise.all(batch.map(async u=>{
    const response=await fetch(base+"/api/ws-ticket",{
     method:"POST",headers:{authorization:"Bearer "+u.token,origin}
    });
    assert.equal(response.status,201,"ticket issue failed for "+u.username);
    return (await response.json()).ticket;
   }));
   tickets.push(...issued);
  }
  assert.equal(tickets.length,1000);
  const sockets=[];
  try{
   for(let i=0;i<tickets.length;i+=100){
    const batch=await Promise.all(tickets.slice(i,i+100).map((ticket,j)=>{
     const index=i+j,ip="127.0.0."+String(1+Math.floor(index/20));
     return connectSocket(port,ticket,origin,ip);
    }));
    sockets.push(...batch);
   }
   assert.equal(sockets.length,1000);
   assert.ok(sockets.every(ws=>ws.readyState===WebSocket.OPEN),"all 1,000 synthetic sockets must remain open");
   await wait(1000);
   assert.ok(sockets.every(ws=>ws.readyState===WebSocket.OPEN),"all sockets must remain open after the initial stability interval");
   const mem=process.memoryUsage();
   console.log("HOKM_LOAD_1000_OK",JSON.stringify({
    accounts:users.length,sessions:sessions.length,tickets:tickets.length,
    openWebSockets:sockets.filter(ws=>ws.readyState===WebSocket.OPEN).length,
    stabilityMs:1000,rssBytes:mem.rss,heapUsedBytes:mem.heapUsed,
    uptimeSeconds:Math.round(process.uptime())
   }));
  }finally{
   for(const ws of sockets)if(ws.readyState===WebSocket.OPEN)ws.close();
   await Promise.race([Promise.all(sockets.map(ws=>once(ws,"close").catch(()=>{}))),wait(5000)]);
  }
 }finally{
  await stop(child);
  await db.close();
 }
});
