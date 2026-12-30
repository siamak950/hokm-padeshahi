import test from "node:test";
import assert from "node:assert/strict";
import { makeEngine } from "../backend/game-room.js";

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const pick=(a,n)=>a[(n*17+11)%a.length];
const personas=["social","strategist","spectator","host","quiet","fast","slow","support"];
function bot(id,index){
 const messages=[];
 return {id:null,user:{id,display_name:"Player "+String(index+1).padStart(4,"0"),balance:5000,level:1+(index%30)},token:"qa-session-"+id,authCheckedAt:Date.now(),name:"Player "+index,persona:personas[index%personas.length],messages,sock:{destroyed:false,destroy(){this.destroyed=true}},deliver(raw){messages.push(JSON.parse(raw))}};
}
test("1000 human-like QA bots complete varied social, room, spectator and manager journeys",{timeout:120000},async()=>{
 const originalFetch=globalThis.fetch;
 const stats={joins:0,leaves:0,creates:0,watches:0,chats:0,privateMessages:0,coinRequests:0,roomRequests:0,approvals:0,reconnects:0};
 const storage={async ensureRoom(){return {ok:true}},async roomJoin(){stats.joins++;return {ok:true}},async roomLeave(){stats.leaves++},async submitRoomAction(){return {sequence:stats.roomRequests+1}},async put(){}};
 globalThis.fetch=async url=>{
  if(String(url).includes("/internal/room-chest"))return new Response(JSON.stringify({ok:true,balance:0}),{status:200});
  throw Error("Unexpected external call in isolated bot simulation: "+url);
 };
 const engine=makeEngine({HOKM_INTERNAL_KEY:"qa-only-key".padEnd(64,"x"),HOKM_NODE_API_URL:"http://qa.invalid"},storage,{accounts:{},saved:{},tables:[]});
 const bots=Array.from({length:1000},(_,i)=>bot("humanlike-"+String(i+1).padStart(4,"0"),i)),rooms=[];
 try{
  for(let r=0;r<50;r++){
   const group=bots.slice(r*20,r*20+20),owner=group[0];
   await engine.handle(owner,{t:"hello"});
   await engine.handle(owner,{t:"join",create:true,options:{fee:50,win:7,turn:15,chat:true,private:false,title:"Friendly room "+(r+1)}});
   stats.creates++;
   await wait(3);
   const code=owner.messages.findLast(m=>m.t==="lobby")?.code;
   assert.ok(code,"host bot should receive a valid room code");
   for(let j=1;j<20;j++){
    const b=group[j];await engine.handle(b,{t:"hello"});
    if(j<=3)await engine.handle(b,{t:"join",code});
    else {await engine.handle(b,{t:"watch",code});stats.watches++}
    if(j%5===0)await wait(2);
   }
   rooms.push({code,group,owner});
   await wait(30);
   const lobby=owner.messages.findLast(m=>m.t==="lobby");
   assert.equal(lobby.users.filter(x=>!x.spectator).length,4);
   assert.equal(lobby.users.filter(x=>x.spectator).length,16);
  }
  for(let r=0;r<rooms.length;r++){
   const room=rooms[r],members=room.group;
   const phrases=["سلام دوستان، بازی شروع کنیم؟","کی آماده است؟","این دور جالب بود!","موفق باشید 🌟","من تماشا می‌کنم."];
   const message=pick(phrases,r);
   await engine.handle(room.owner,{t:"chat",text:message});stats.chats++;
   await engine.handle(room.owner,{t:"pm",seat:1,text:"پیام خصوصی آزمایشی "+r});stats.privateMessages++;
   await engine.handle(room.owner,{t:"coinreq",seat:1});stats.coinRequests++;
   await engine.handle(members[1],{t:"rq",kind:"bet",n:100});stats.roomRequests++;
   await wait(30);
   const request=room.owner.messages.findLast(m=>m.t==="lobby")?.reqs?.[0];
   assert.ok(request,"host must receive room settings request");
   await engine.handle(room.owner,{t:"ra",id:request.id,ok:true});stats.approvals++;
   await wait(5);
   assert.ok(members.every(b=>b.messages.some(m=>m.t==="chat"&&m.text===message)));
   assert.ok(members[1].messages.some(m=>m.t==="pm"&&m.text==="پیام خصوصی آزمایشی "+r));
   assert.ok(members[1].messages.some(m=>m.t==="notice"&&String(m.msg).includes("درخواست سکه")));
   assert.ok(room.owner.messages.some(m=>m.t==="lobby"&&m.fee===100));
   if(r%5===0){
    const leaving=members[2];engine.close(leaving);stats.reconnects++;
    const replacement=bot(leaving.user.id,r*20+2);
    await engine.handle(replacement,{t:"hello"});await engine.handle(replacement,{t:"join",code:room.code});
    room.group[2]=replacement;
   }
   if(r%7===0){const spectator=members[19];engine.close(spectator);stats.leaves++;}
  }
  assert.equal(bots.length,1000);assert.equal(rooms.length,50);
  assert.equal(stats.creates,50);assert.equal(stats.watches,800);
  assert.equal(stats.privateMessages,50);assert.equal(stats.coinRequests,50);
  assert.equal(stats.roomRequests,50);assert.equal(stats.approvals,50);
  assert.ok(stats.joins>=1000);assert.ok(stats.reconnects>=10);
 }finally{
  for(const room of rooms){try{await engine.handle(room.owner,{t:"rdel"})}catch{}}
  for(const b of bots)try{engine.close(b)}catch{}
  await engine.flush().catch(()=>{});await wait(100);globalThis.fetch=originalFetch;
 }
});
