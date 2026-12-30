import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("manager API is role-gated and coin changes go through the audited ledger RPC",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const admin=source.slice(source.indexOf('if(path.startsWith("/api/admin/"))'),source.indexOf('if(path==="/api/league"'));
  assert.match(admin,/if\(!u\|\|u\.role!=="admin"\)return out\(403/,"all admin routes must reject non-admin sessions");
  assert.match(admin,/\/api\/admin\/users/,"manager can list users");
  assert.match(admin,/\/api\/admin\/ledger/,"manager can inspect the coin ledger");
  assert.match(admin,/\/api\/admin\/coins/,"manager coin adjustment endpoint must exist");
  assert.match(admin,/db\.rpc\("hokm_apply_coin_delta"/,"manager coin changes must use the atomic audited wallet RPC");
  assert.match(admin,/p_actor_id:u\.id/,"ledger must identify the acting manager");
  assert.match(admin,/p_kind:amount>0\?"admin_credit":"admin_debit"/,"credits and debits must be distinguishable in the ledger");
  assert.match(admin,/Math\.abs\(amount\)>1e8/,"manager adjustments must enforce a bounded amount");
});

test("manager-only API must not be exposed through unauthenticated or player routes",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const guard=source.indexOf('if(path.startsWith("/api/admin/"))');
  const users=source.indexOf('if(path==="/api/admin/users"');
  const ledger=source.indexOf('if(path==="/api/admin/ledger"');
  const coins=source.indexOf('if(path==="/api/admin/coins"');
  assert.ok(guard>=0&&guard<users&&guard<ledger&&guard<coins,"the admin role gate must precede every manager endpoint");
  assert.match(source,/\/api\/chat-record/,"authenticated chat recording endpoint must exist");
  assert.match(source,/\/api\/rooms\/create/,"authenticated room creation endpoint must exist");
  assert.match(source,/\/api\/rooms\/join/,"authenticated room joining endpoint must exist");
});
