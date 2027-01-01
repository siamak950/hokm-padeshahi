import test from "node:test";
import assert from "node:assert/strict";
import {createPostgresStore} from "./postgres-store.js";

function fakePool(results=[]){
 const calls=[];
 return {calls,async query(text,params=[]){calls.push({text,params});const next=results.shift()||{rows:[]};return next},async end(){}};
}
test("select compiles parameterized filters, ordering and maybeSingle",async()=>{
 const pool=fakePool([{rows:[{id:"u1",username:"player"}]}]);
 const db=createPostgresStore({pool});
 const r=await db.from("hokm_users").select("id,username").eq("id","u1").order("created_at",{ascending:false}).limit(5).maybeSingle();
 assert.deepEqual(r.data,{id:"u1",username:"player"});
 assert.equal(r.error,null);
 assert.match(pool.calls[0].text,/SELECT "id","username" FROM public\."hokm_users" WHERE "id" = \$1 ORDER BY "created_at" DESC LIMIT 5/);
 assert.deepEqual(pool.calls[0].params,["u1"]);
});
test("insert returning single and update returning use parameter values",async()=>{
 const pool=fakePool([{rows:[{id:"i1"}]},{rows:[{id:"i1"}]}]);
 const db=createPostgresStore({pool});
 const a=await db.from("hokm_player_invites").insert({sender_id:"a",recipient_id:"b"}).select("id").single();
 assert.deepEqual(a.data,{id:"i1"});
 const b=await db.from("hokm_player_invites").update({status:"accepted"}).eq("id","i1").select("id").maybeSingle();
 assert.deepEqual(b.data,{id:"i1"});
 assert.deepEqual(pool.calls[1].params,["accepted","i1"]);
});
test("upsert ignoreDuplicates compiles conflict target",async()=>{
 const pool=fakePool([{rows:[]}]);
 const db=createPostgresStore({pool});
 await db.from("hokm_theme_installs").upsert({user_id:"u",version:2},{onConflict:"user_id,version",ignoreDuplicates:true});
 assert.match(pool.calls[0].text,/ON CONFLICT \("user_id","version"\) DO NOTHING/);
});
test("count head returns exact count without selecting rows",async()=>{
 const pool=fakePool([{rows:[{count:"12"}]}]);
 const db=createPostgresStore({pool});
 const r=await db.from("hokm_user_follows").select("follower_id",{count:"exact",head:true}).eq("following_id","u");
 assert.equal(r.count,12);assert.equal(r.data,null);
 assert.match(pool.calls[0].text,/SELECT count\(\*\)::bigint AS count/);
});
test("RPC calls are allowlisted and parameters are bound",async()=>{
 const pool=fakePool([{rows:[{allowed:true}]}]);
 const db=createPostgresStore({pool});
 const r=await db.rpc("hokm_check_auth_rate_limit",{p_scope:"login",p_limit:8});
 assert.deepEqual(r.data,[{allowed:true}]);
 assert.match(pool.calls[0].text,/SELECT \* FROM public\."hokm_check_auth_rate_limit"\("p_scope" => \$1,"p_limit" => \$2\)/);
 assert.deepEqual(pool.calls[0].params,["login",8]);
 const denied=await db.rpc("drop_table",{});
 assert.equal(denied.error.message,"rpc_not_allowed");
});
test("table and identifier allowlists reject unsafe SQL",async()=>{
 const pool=fakePool();const db=createPostgresStore({pool});
 assert.throws(()=>db.from("users; DROP TABLE hokm_users"),/table_not_allowed/);
 assert.throws(()=>db.from("hokm_users").select("id;DROP TABLE hokm_users"),/invalid_identifier/);
 assert.equal(pool.calls.length,0);
});

test("scalar RPC results stay scalar",async()=>{
 const pool=fakePool([{rows:[{hokm_runtime_renew:true}]}]);
 const db=createPostgresStore({pool});
 const r=await db.rpc("hokm_runtime_renew",{p_owner_token:"token",p_lease_seconds:30});
 assert.equal(r.data,true);
});

test("JSON objects and arrays are serialized as JSONB, not PostgreSQL arrays",async()=>{
 const pool=fakePool([{rows:[{ok:true}]}]);
 const db=createPostgresStore({pool});
 await db.from("hokm_rooms").insert({code:"ABCD",rules:{fee:10},state:{phase:"waiting"}});
 assert.match(pool.calls[0].text,/\$2::jsonb/);
 assert.equal(pool.calls[0].params[1],JSON.stringify({fee:10}));
 const rpc=await db.rpc("hokm_apply_bot_ledger_batch",{p_events:[{user_id:"u",amount:5}]});
 assert.equal(rpc.error,null);
 assert.match(pool.calls[1].text,/"p_events" => \$1::jsonb/);
 assert.equal(pool.calls[1].params[0],JSON.stringify([{user_id:"u",amount:5}]));
});
