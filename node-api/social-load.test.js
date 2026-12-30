import test from "node:test";
import assert from "node:assert/strict";
import { makeEngine } from "../backend/game-room.js";

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function client(id){
  const messages=[];
  return {id:null,user:{id,display_name:id,balance:5000,level:10},token:"synthetic-load-token",authCheckedAt:Date.now(),name:id,messages,sock:{destroyed:false,destroy(){this.destroyed=true}},deliver(raw){messages.push(JSON.parse(raw))}};
}

test("1000 synthetic users exercise 50 rooms, spectators, room chat, private messages and manager requests",{timeout:120000},async()=>{
  const originalFetch=globalThis.fetch;
  const calls={roomChest:0,roomJoin:0,roomLeave:0,actions:0};
  const storage={
    async ensureRoom(){return {ok:true}},
    async roomJoin(){calls.roomJoin++;return {ok:true}},
    async roomLeave(){calls.roomLeave++},
    async submitRoomAction(){return {sequence:++calls.actions}},
    async put(){}
  };
  globalThis.fetch=async(url)=>{
    if(String(url).includes("/internal/room-chest")){calls.roomChest++;return new Response(JSON.stringify({ok:true,balance:0}),{status:200})}
    throw Error("Unexpected request from isolated synthetic load: "+url);
  };
  const engine=makeEngine({HOKM_INTERNAL_KEY:"qa-only-key".padEnd(64,"x"),HOKM_NODE_API_URL:"http://qa.invalid"},storage,{accounts:{},saved:{},tables:[]});
  const all=[],rooms=[];
  try{
    for(let r=0;r<50;r++){
      const group=Array.from({length:20},(_,i)=>client("load-"+r+"-"+i));
      all.push(...group);
      const [owner,...members]=group;
      await engine.handle(owner,{t:"hello"});
      await engine.handle(owner,{t:"join",create:true,options:{fee:50,win:7,turn:15,chat:true,private:false,title:"Load room "+r}});
      await wait(2);
      const lobby=owner.messages.findLast(m=>m.t==="lobby");
      assert.ok(lobby?.code,"room owner must receive a room code");
      for(const player of members.slice(0,3)){
        await engine.handle(player,{t:"hello"});
        await engine.handle(player,{t:"join",code:lobby.code});
      }
      for(const spectator of members.slice(3)){
        await engine.handle(spectator,{t:"hello"});
        await engine.handle(spectator,{t:"watch",code:lobby.code});
      }
      rooms.push({code:lobby.code,owner,players:members.slice(0,3),spectators:members.slice(3),all:group});
      await wait(25);
      const joined=owner.messages.findLast(m=>m.t==="lobby");
      assert.equal(joined.users.filter(x=>!x.spectator).length,4);
      assert.equal(joined.users.filter(x=>x.spectator).length,16);
    }

    for(const [index,room] of rooms.entries()){
      const message="synthetic room broadcast "+index;
      await engine.handle(room.owner,{t:"chat",text:message});
      await engine.handle(room.owner,{t:"pm",seat:1,text:"private test "+index});
      await engine.handle(room.owner,{t:"coinreq",seat:1});
      await engine.handle(room.players[0],{t:"rq",kind:"bet",n:100});
      await wait(3);
      const request=room.owner.messages.findLast(m=>m.t==="lobby")?.reqs?.[0];
      assert.ok(request,"room manager must receive a player's room-setting request");
      await engine.handle(room.owner,{t:"ra",id:request.id,ok:true});
      await wait(3);
      assert.ok(room.all.every(c=>c.messages.some(m=>m.t==="chat"&&m.text===message)),"room chat must reach all 20 members including spectators");
      assert.ok(room.players[0].messages.some(m=>m.t==="pm"&&m.text==="private test "+index),"private message must reach the selected seated player");
      assert.ok(room.players[0].messages.some(m=>m.t==="notice"&&m.msg.includes("درخواست سکه")),"coin request must notify its selected recipient");
      assert.ok(room.owner.messages.some(m=>m.t==="lobby"&&m.fee===100),"room manager must approve a valid room request");
    }

    assert.equal(all.length,1000);
    assert.equal(rooms.length,50);
    assert.equal(calls.roomJoin,1000,"four seats and sixteen spectators per room must be registered");
    assert.ok(calls.roomChest>=50,"room chest synchronization must be exercised");
    assert.ok(calls.actions>=100,"durable private and manager actions must be submitted");
  }finally{
    for(const room of rooms){try{await engine.handle(room.owner,{t:"rdel"})}catch{}}
    for(const c of all)try{engine.close(c)}catch{}
    await engine.flush().catch(()=>{});
    await wait(150);
    globalThis.fetch=originalFetch;
  }
});
