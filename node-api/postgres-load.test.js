import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import WebSocket from "ws";
import {createPostgresStore} from "./postgres-store.js";

const hash=value=>createHash("sha256").update(value).digest("hex");
async function connectSocket(base,ticket,ip){
 const url=base.replace(/^http/,"ws")+"/ws?ticket="+encodeURIComponent(ticket);
 const ws=new WebSocket(url,{localAddress:ip});
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{ws.terminate();reject(Error("WebSocket connect timeout for "+ip))},20000);
  ws.once("open",()=>{clearTimeout(timer);resolve()});
  ws.once("error",e=>{clearTimeout(timer);reject(e)});
  ws.once("unexpected-response",(_req,res)=>{clearTimeout(timer);ws.terminate();reject(Error("WebSocket rejected: "+res.statusCode))});
 });
 return ws;
}

test("1,000 synthetic accounts authenticate against staging and hold 1,000 live VPS WebSockets",{
 skip:!process.env.DATABASE_URL||!process.env.HOKM_LOAD_BASE_URL,
 timeout:240000
},async()=>{
 const base=process.env.HOKM_LOAD_BASE_URL;
 assert.match(base,/^http:\/\/127\.0\.0\.1:3101$/,"load test must target the isolated local staging service");
 const db=createPostgresStore({connectionString:process.env.DATABASE_URL});
 const users=[],sockets=[];
 const cleanup=async()=>{
  for(const ws of sockets)if(ws.readyState===WebSocket.OPEN)ws.close();
  await Promise.race([Promise.all(sockets.map(ws=>new Promise(resolve=>ws.once("close",resolve)))),new Promise(resolve=>setTimeout(resolve,5000))]);
  const ids=users.map(u=>u.id);
  if(ids.length){
   for(const table of ["hokm_sessions","hokm_coin_ledger","hokm_wallets","hokm_users"]){
    const result=await db.from(table).delete().in(table==="hokm_sessions"?"user_id":"user_id",ids);
    if(result.error)throw Error("load test cleanup failed for "+table+": "+result.error.message);
   }
  }
 };
 try{
  const health=await fetch(base+"/health");
  assert.equal(health.status,200,"staging service health");
  for(let i=0;i<1000;i++){
   const id=randomBytes(16).toString("hex"),token=randomBytes(32).toString("hex");
   users.push({id,token,username:"__hokm_load_1000_"+i+"_"+randomBytes(3).toString("hex")});
  }
  for(let i=0;i<users.length;i+=40){
   const results=await Promise.all(users.slice(i,i+40).map(u=>db.rpc("hokm_register_user",{
    p_id:u.id,p_username:u.username,p_display_name:"Synthetic "+u.username,p_password_hash:"load-test-only"
   })));
   for(const result of results)assert.equal(result.error,null,JSON.stringify(result.error));
  }
  const sessions=users.map(u=>({token_hash:hash(u.token),user_id:u.id,expires_at:new Date(Date.now()+3600000).toISOString()}));
  const inserted=await db.from("hokm_sessions").insert(sessions);
  assert.equal(inserted.error,null,JSON.stringify(inserted.error));
  const tickets=[];
  for(let i=0;i<users.length;i+=100){
   const batch=await Promise.all(users.slice(i,i+100).map(async u=>{
    const response=await fetch(base+"/api/ws-ticket",{method:"POST",headers:{authorization:"Bearer "+u.token}});
    assert.equal(response.status,201,"ticket issue failed for "+u.username);
    return (await response.json()).ticket;
   }));
   tickets.push(...batch);
  }
  assert.equal(tickets.length,1000);
  for(let i=0;i<tickets.length;i+=100){
   const batch=await Promise.all(tickets.slice(i,i+100).map((ticket,j)=>{
    const index=i+j,ip="127.0.0."+String(1+Math.floor(index/20));
    return connectSocket(base,ticket,ip);
   }));
   sockets.push(...batch);
  }
  assert.equal(sockets.length,1000);
  assert.ok(sockets.every(ws=>ws.readyState===WebSocket.OPEN),"all 1,000 VPS sockets must be open");
  await new Promise(resolve=>setTimeout(resolve,5000));
  assert.ok(sockets.every(ws=>ws.readyState===WebSocket.OPEN),"all sockets must remain open after 5 seconds");
  const mem=process.memoryUsage();
  console.log("HOKM_LOAD_1000_OK",JSON.stringify({
   accounts:users.length,sessions:sessions.length,tickets:tickets.length,
   openWebSockets:sockets.filter(ws=>ws.readyState===WebSocket.OPEN).length,
   stabilityMs:5000,rssBytes:mem.rss,heapUsedBytes:mem.heapUsed
  }));
 }finally{
  await cleanup();
  await db.close();
 }
});
