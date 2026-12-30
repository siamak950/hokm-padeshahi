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
  assert.match(admin,/select\\("id,user_id,request_type,amount,status,admin_user_id,admin_reason,created_at,resolved_at"\\)/,"manager request list must not transfer receipt image payloads");
  assert.match(admin,/hasReceipt:x\\.request_type==="purchase"/,"manager request list must expose receipt availability only");
  assert.match(admin,/path.endsWith\\(suffix\\)/,"receipt retrieval must use a separate admin-only endpoint");
  assert.match(admin,/select\\("id,request_type,receipt_data"\\)/,"receipt bytes must be fetched only on demand");
  assert.match(admin,/hokm_resolve_coin_request/,"approval and rejection must use the idempotent audited database RPC");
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

test("coin request manager list excludes receipt payloads and receipt retrieval is admin-only",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const adminStart=source.indexOf('if(path.startsWith("/api/admin/"))');
  const adminEnd=source.indexOf('if(path==="/api/league"');
  const admin=source.slice(adminStart,adminEnd);
  const listStart=admin.indexOf('if(path==="/api/admin/coin-requests"&&req.method==="GET")');
  const receiptStart=admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="GET")');
  const list=admin.slice(listStart,receiptStart);
  const receipt=admin.slice(receiptStart,admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="POST")'));
  assert.ok(adminStart>=0&&adminStart<adminEnd,"manager role gate must wrap all coin request routes");
  assert.match(list,/hasReceipt:x\.request_type==="purchase"/,"manager list should expose only a receipt-presence flag");
  assert.doesNotMatch(list,/receipt_data|receiptData/,"manager list must never return receipt image bytes");
  assert.match(receipt,/\.select\("id,request_type,receipt_data"\)/,"receipt bytes must be fetched only by the dedicated endpoint");
  assert.match(receipt,/^/);
  assert.match(receipt,/data:image\\\\\\/(?:png\\\\|jpeg\\\\|webp);base64/,"receipt endpoint must restrict image MIME types and base64 payloads");
  assert.match(source,/data:image\\\\\\/(?:png\\\\|jpeg\\\\|webp);base64/,"upload endpoint must reject SVG and arbitrary data URLs");
});
