import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createPostgresStore} from "./postgres-store.js";

test("local PostgreSQL role can read, execute named RPCs and hold/release runtime lease",{
 skip:!process.env.DATABASE_URL
},async()=>{
 const db=createPostgresStore({connectionString:process.env.DATABASE_URL});
 const owner="ci-"+randomBytes(24).toString("hex");
 try{
  const read=await db.from("hokm_users").select("id").limit(1);
  assert.equal(read.error,null);
  assert.ok(Array.isArray(read.data));

  const rate=await db.rpc("hokm_check_auth_rate_limit",{
   p_scope:"ci_integration",p_bucket_hash:randomBytes(32).toString("hex"),
   p_limit:5,p_window_seconds:60
  });
  assert.equal(rate.error,null);
  assert.ok(Array.isArray(rate.data));
  assert.equal(typeof rate.data[0]?.allowed,"boolean");

  const claim=await db.rpc("hokm_runtime_claim",{p_owner_token:owner,p_lease_seconds:30});
  assert.equal(claim.error,null);
  assert.equal(claim.data?.claimed,true);

  const release=await db.rpc("hokm_runtime_release",{p_owner_token:owner});
  assert.equal(release.error,null);
  assert.equal(release.data,true);
 }finally{
  await db.close();
 }
});
