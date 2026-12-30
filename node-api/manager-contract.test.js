import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("manager API is role-gated and coin changes use the audited wallet RPC",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const adminStart=source.indexOf('if(path.startsWith("/api/admin/"))');
  const adminEnd=source.indexOf('if(path==="/api/league"');
  const admin=source.slice(adminStart,adminEnd);
  assert.ok(adminStart>=0&&adminStart<adminEnd,"admin routes must have a bounded section");
  assert.match(admin,/if\(!u\|\|u\.role!=="admin"\)return out\(403/);
  assert.ok(admin.includes('/api/admin/users'));
  assert.ok(admin.includes('/api/admin/ledger'));
  assert.ok(admin.includes('/api/admin/coins'));
  assert.ok(admin.includes('db.rpc("hokm_apply_coin_delta"'));
  assert.ok(admin.includes('p_actor_id:u.id'));
  assert.ok(admin.includes('p_kind:amount>0?"admin_credit":"admin_debit"'));
});

test("coin request list omits receipt bytes and receipt retrieval stays admin-only",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  const start=source.indexOf('if(path.startsWith("/api/admin/"))');
  const end=source.indexOf('if(path==="/api/league"');
  const admin=source.slice(start,end);
  const listStart=admin.indexOf('if(path==="/api/admin/coin-requests"&&req.method==="GET")');
  const receiptStart=admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="GET")');
  const postStart=admin.indexOf('if(path.startsWith("/api/admin/coin-requests/")&&req.method==="POST")');
  const list=admin.slice(listStart,receiptStart);
  const receipt=admin.slice(receiptStart,postStart);
  assert.ok(start>=0&&start<end&&listStart>=0&&receiptStart>listStart&&postStart>receiptStart);
  assert.ok(list.includes('hasReceipt:x.request_type==="purchase"'));
  assert.doesNotMatch(list,/receipt_data|receiptData/);
  assert.ok(receipt.includes('.select("id,request_type,receipt_data")'));
  assert.ok(receipt.includes('data:image\\/(?:png|jpeg|webp);base64'));
  assert.ok(source.includes('if(path.startsWith("/api/admin/")){if(!u||u.role!=="admin")'));
});

test("manager UI exposes receipt viewing and explicit approve/reject actions",async()=>{
  const source=await readFile(new URL("./server.js",import.meta.url),"utf8");
  assert.ok(source.includes("adminreqapprove"));
  assert.ok(source.includes("adminreqreject"));
  assert.ok(source.includes("adminreceipt"));
  assert.ok(source.includes("showAdminReceipt"));
  assert.ok(source.includes("window.hkRequest('/api/admin/coin-requests/'+id+'/receipt')"));
  assert.ok(source.includes("hokm_resolve_coin_request"));
});
