import { createClient } from "npm:@supabase/supabase-js@2.89.0";
const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-game-signature",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Cache-Control": "no-store"
};
const out = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
const rand = (n = 32) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return hex(b); };
const sha = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function hashPassword(p: string, salt = rand(16)) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(p), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: Uint8Array.from(salt.match(/../g)!, x => parseInt(x, 16)), iterations: 150000, hash: "SHA-256" }, k, 256);
  return salt + ":" + hex(bits);
}
async function verifyPassword(p: string, v: string) {
  const [salt, expected] = String(v || "").split(":");
  if (!salt || !expected) return false;
  const actual = (await hashPassword(p, salt)).split(":")[1];
  if (actual.length !== expected.length) return false;
  let diff = 0; for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
const clean = (v: unknown, n = 120) => String(v ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, n);
async function authAllowed(scope: string, value: string, limit: number, windowSeconds: number) {
  const bucketHash = await sha(scope + ":" + value);
  const { data, error } = await db.rpc("hokm_check_auth_rate_limit", {
    p_scope: scope, p_bucket_hash: bucketHash,
    p_limit: limit, p_window_seconds: windowSeconds
  });
  if (error || !data?.[0]) throw new Error("auth_rate_limit_unavailable");
  return data[0] as { allowed: boolean; retry_after_seconds: number };
}
async function userFor(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const { data: session } = await db.from("hokm_sessions").select("user_id,expires_at").eq("token_hash", await sha(token)).maybeSingle();
  if (!session || session.expires_at < Date.now()) return null;
  const { data: user } = await db.from("hokm_users").select("id,username,display_name,role,level,banned").eq("id", session.user_id).maybeSingle();
  if (!user || user.banned) return null;
  const { data: wallet } = await db.from("hokm_wallets").select("balance").eq("user_id", user.id).maybeSingle();
  return { ...user, balance: wallet?.balance ?? 0, token };
}
async function roomChannelKey(roomCode: string, userId: string) {
  const { data, error } = await db.rpc("hokm_ensure_room_channel", {
    p_room_code: roomCode, p_user_id: userId, p_channel_key: rand(32)
  });
  if (error || typeof data !== "string" || !/^[a-f0-9]{64}$/.test(data))
    throw new Error("room_channel_unavailable");
  return data;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET" && req.method !== "POST") return out({ error: "method_not_allowed" }, 405);
  const parts = new URL(req.url).pathname.split("/").filter(Boolean);
  const at = parts.lastIndexOf("hokm-api");
  const path = (at >= 0 ? "/" + parts.slice(at + 1).join("/") : new URL(req.url).pathname).replace(/\/+$/, "") || "/";
  try {
    if (path === "/ping") return out({ ok: true, service: "hokm-padeshahi-supabase", auth: true, gameTransport: "room_api_ready" });
    if (path === "/internal/reserve-fees" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff = expected.length ^ sig.length;
      for(let i=0;i<Math.min(expected.length,sig.length);i++) diff |= expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if(!Number.isFinite(event.ts)||Math.abs(Date.now()-event.ts)>60000||!Array.isArray(event.events)||event.events.length<1||event.events.length>4)
        return out({error:"invalid_fee_batch"},400);
      const {data,error}=await db.rpc("hokm_reserve_game_fees",{p_events:event.events});
      return error?out({error:"fee_reservation_rejected",detail:error.message},400):out(data);
    }
    if (path === "/internal/game-event" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
      const mac = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(raw));
      const expected = hex(mac);
      let diff = expected.length ^ sig.length;
      for (let i=0; i<Math.min(expected.length,sig.length); i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
      if (diff !== 0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if (!Number.isFinite(event.ts) || Math.abs(Date.now()-event.ts)>60000) return out({error:"expired_game_event"},401);
      const {data,error} = await db.rpc("hokm_apply_game_event", {
        p_event_id:event.eventId, p_user_id:event.userId, p_amount:event.amount||0,
        p_kind:event.kind||"game_event", p_reason:event.reason||"رویداد بازی",
        p_level_delta:event.levelDelta||0
      });
      return error ? out({error:"game_event_rejected"},400) : out(data);
    }
    if (path === "/internal/transfer" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff = expected.length ^ sig.length;
      for(let i=0;i<Math.min(expected.length,sig.length);i++) diff |= expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if(!Number.isFinite(event.ts)||Math.abs(Date.now()-event.ts)>60000
        ||typeof event.transferId!=="string"||typeof event.senderId!=="string"
        ||typeof event.recipientId!=="string"||!Number.isSafeInteger(event.amount)
        ||event.amount<1||event.amount>100000000)
        return out({error:"invalid_coin_transfer"},400);
      const {data,error}=await db.rpc("hokm_transfer_coins",{
        p_transfer_id:event.transferId,p_sender_id:event.senderId,
        p_recipient_id:event.recipientId,p_amount:event.amount
      });
      return error?out({error:"coin_transfer_rejected",detail:error.message},400):out(data);
    }
    if (path === "/internal/refund" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff = expected.length ^ sig.length;
      for(let i=0;i<Math.min(expected.length,sig.length);i++) diff |= expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if(!Number.isFinite(event.ts)||Math.abs(Date.now()-event.ts)>60000||!Array.isArray(event.events)||event.events.length<1||event.events.length>4)
        return out({error:"invalid_refund_batch"},400);
      const {data,error}=await db.rpc("hokm_apply_refund_batch",{p_events:event.events});
      return error?out({error:"refund_rejected",detail:error.message},400):out(data);
    }
    if (path === "/internal/payout" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff = expected.length ^ sig.length;
      for(let i=0;i<Math.min(expected.length,sig.length);i++) diff |= expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if(!Number.isFinite(event.ts)||Math.abs(Date.now()-event.ts)>60000||!Array.isArray(event.events)||event.events.length>4)
        return out({error:"invalid_payout_batch"},400);
      if(event.events.length===0) return out({ok:true,duplicate:false,balances:{}});
      const {data,error}=await db.rpc("hokm_apply_payout_batch",{p_events:event.events});
      return error?out({error:"payout_rejected",detail:error.message},400):out(data);
    }
    if (path === "/internal/match-record" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff = expected.length ^ sig.length;
      for(let i=0;i<Math.min(expected.length,sig.length);i++) diff |= expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0) return out({error:"unauthorized_game_server"},403);
      const event = JSON.parse(raw);
      if(!Number.isFinite(event.ts)||Math.abs(Date.now()-event.ts)>60000) return out({error:"expired_match_event"},401);
      if(typeof event.matchId!=="string"||!/^hokm_[A-Z0-9]{2,12}_[a-f0-9-]{8,50}$/i.test(event.matchId)||
         !Array.isArray(event.players)||event.players.length!==4||![0,1].includes(event.winnerTeam))
        return out({error:"invalid_match_event"},400);
      const seats = new Set(event.players.map(p=>p.seat));
      if(seats.size!==4||![0,1,2,3].every(s=>seats.has(s))||
         event.players.some(p=>![0,1].includes(p.team)||p.team!==p.seat%2||typeof p.is_bot!=="boolean"))
        return out({error:"invalid_match_players"},400);
      const {data,error}=await db.rpc("hokm_record_match",{
        p_match_id:event.matchId,p_room_code:clean(event.roomCode,16).toUpperCase(),
        p_winner_team:event.winnerTeam,p_result:event.result||{},
        p_players:event.players.map(p=>({user_id:p.is_bot?null:clean(p.user_id,80),seat:p.seat,team:p.team,score:Number(p.score)||0,is_bot:p.is_bot}))
      });
      return error?out({error:"match_record_rejected"},400):out(data);
    }
    if (path === "/internal/room-match" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get("X-Game-Signature") || "";
      const {data:setting} = await db.from("hokm_service_settings").select("value").eq("key","internal_game_key").maybeSingle();
      const secret = String(setting?.value?.key || "");
      if (!secret) return out({error:"game_server_not_configured"},503);
      const cryptoKey = await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const expected = hex(await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(raw)));
      let diff=expected.length^sig.length;for(let i=0;i<Math.min(expected.length,sig.length);i++)diff|=expected.charCodeAt(i)^sig.charCodeAt(i);
      if(diff!==0)return out({error:"unauthorized_game_server"},403);
      const e=JSON.parse(raw);
      if(!Number.isFinite(e.ts)||Math.abs(Date.now()-e.ts)>60000)return out({error:"expired_match_event"},401);
      const {data,error}=await db.rpc("hokm_record_room_match",{p_match_id:e.matchId,p_room_code:e.roomCode,p_winner_team:e.winnerTeam,p_result:e.result||{},p_participants:e.participants,p_coin_transfers:e.coinTransfers||[]});
      return error?out({error:"room_match_record_rejected"},400):out(data);
    }
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (path === "/api/register" && req.method === "POST") {
      const username = clean(body.username, 24).toLowerCase(), password = String(body.password || "");
      const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
      const ipLimit = await authAllowed("register_ip", ip, 5, 3600);
      const userLimit = await authAllowed("register_user", username, 3, 3600);
      if (!ipLimit.allowed || !userLimit.allowed) return out({ error: "تعداد درخواست‌های ثبت‌نام بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.", retryAfter: Math.max(ipLimit.retry_after_seconds, userLimit.retry_after_seconds) }, 429);
      const displayName = clean(body.displayName || username, 32);
      if (!/^[a-z0-9_]{3,24}$/.test(username) || password.length < 10 || password.length > 128)
        return out({ error: "نام کاربری باید ۳ تا ۲۴ نویسه و رمز حداقل ۱۰ نویسه باشد" }, 400);
      const id = rand(16), passwordHash = await hashPassword(password);
      const { error } = await db.rpc("hokm_register_user", { p_id: id, p_username: username, p_display_name: displayName, p_password_hash: passwordHash });
      if (error) return out({ error: error.code === "23505" ? "این نام کاربری قبلاً ثبت شده است" : "ثبت‌نام انجام نشد" }, 409);
      return out({ ok: true, initialCoins: 1000 }, 201);
    }
    if (path === "/api/login" && req.method === "POST") {
      const username = clean(body.username, 24).toLowerCase(), password = String(body.password || "");
      const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
      const ipLimit = await authAllowed("login_ip", ip, 15, 900);
      const userLimit = await authAllowed("login_user", username, 8, 900);
      if (!ipLimit.allowed || !userLimit.allowed) return out({ error: "تلاش‌های ورود بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.", retryAfter: Math.max(ipLimit.retry_after_seconds, userLimit.retry_after_seconds) }, 429);
      const { data: user } = await db.from("hokm_users").select("id,password_hash,banned").eq("username", username).maybeSingle();
      if (!user || user.banned) return out({ error: "نام کاربری اشتباه است" }, 401);
      const passwordOk = await verifyPassword(password, user.password_hash);
      if (!passwordOk) return out({ error: "رمز عبور اشتباه است" }, 401);
      const token = rand(), expiresAt = Date.now() + 2592000000;
      const { error } = await db.from("hokm_sessions").insert({ token_hash: await sha(token), user_id: user.id, expires_at: expiresAt });
      if (error) return out({ error: "ساخت نشست ناموفق بود" }, 500);
      return out({ ok: true, token, expiresAt });
    }
    const user = await userFor(req);
    if (path === "/api/me" || path === "/api/verify" || path === "/api/wallet") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      return out({ id: user.id, username: user.username, displayName: user.display_name, role: user.role, level: user.level, balance: user.balance });
    }
    if (path === "/api/logout" && req.method === "POST") {
      if (user) await db.from("hokm_sessions").delete().eq("token_hash", await sha(user.token));
      return out({ ok: true });
    }
    if (path.startsWith("/api/admin/")) {
      if (!user || user.role !== "admin") return out({ error: "دسترسی مدیر لازم است" }, 403);
      if (path === "/api/admin/users" && req.method === "GET") {
        const { data: users, error } = await db.from("hokm_users").select("id,username,display_name,level,banned,role,created_at").order("created_at", { ascending: false }).limit(200);
        if (error) return out({ error: "دریافت کاربران ناموفق بود" }, 500);
        const ids = (users || []).map(x => x.id);
        const { data: wallets } = await db.from("hokm_wallets").select("user_id,balance").in("user_id", ids.length ? ids : [""]);
        return out({ users: (users || []).map(x => ({ ...x, balance: wallets?.find(w => w.user_id === x.id)?.balance ?? 0 })) });
      }
      if (path === "/api/admin/ledger" && req.method === "GET") {
        const { data, error } = await db.from("hokm_coin_ledger").select("id,user_id,amount,balance_after,kind,reason,created_at").order("created_at", { ascending: false }).limit(100);
        return error ? out({ error: "دریافت دفتر تراکنش ناموفق بود" }, 500) : out({ entries: data || [] });
      }
      if (path === "/api/admin/coins" && req.method === "POST") {
        const userId = clean(body.userId, 64), amount = Math.trunc(Number(body.amount));
        if (!userId || !Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 100000000) return out({ error: "مقادیر نامعتبر است" }, 400);
        const { data, error } = await db.rpc("hokm_apply_coin_delta", { p_user_id: userId, p_amount: amount, p_kind: amount > 0 ? "admin_credit" : "admin_debit", p_reason: clean(body.reason || "تغییر توسط مدیر"), p_actor_id: user.id });
        return error ? out({ error: "کاربر پیدا نشد یا موجودی کافی نیست" }, 400) : out({ ok: true, balance: data });
      }
      if (path === "/api/admin/user-status" && req.method === "POST") {
        const userId = clean(body.userId, 64), banned = !!body.banned;
        if (!userId) return out({ error: "شناسه کاربر لازم است" }, 400);
        const { error } = await db.from("hokm_users").update({ banned }).eq("id", userId);
        if (error) return out({ error: "تغییر وضعیت ناموفق بود" }, 400);
        if (banned) await db.from("hokm_sessions").delete().eq("user_id", userId);
        return out({ ok: true, banned });
      }
      return out({ error: "مسیر پیدا نشد" }, 404);
    }
    if (path === "/api/rooms/channel" && req.method === "GET") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const roomCode = clean(new URL(req.url).searchParams.get("roomCode"), 16).toUpperCase();
      if (!/^[A-Z0-9]{4,16}$/.test(roomCode)) return out({ error: "کد اتاق نامعتبر است" }, 400);
      const limit = await authAllowed("room_channel_read", user.id + ":" + roomCode, 30, 60);
      if (!limit.allowed) return out({ error: "درخواست کلید کانال بیش از حد مجاز است", retryAfter: limit.retry_after_seconds }, 429);
      const { data: membership } = await db.from("hokm_room_members").select("room_code").eq("room_code", roomCode).eq("user_id", user.id).maybeSingle();
      if (!membership) return out({ error: "عضویت در اتاق لازم است" }, 403);
      try { return out({ ok: true, roomCode, channelKey: await roomChannelKey(roomCode, user.id) }); }
      catch { return out({ error: "دریافت کانال زنده اتاق ناموفق بود" }, 500); }
    }
    if (path === "/api/rooms/action" && req.method === "POST") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const roomCode = clean(body.roomCode, 16).toUpperCase();
      const actionId = clean(body.actionId, 80);
      const actionType = clean(body.actionType, 24);
      const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {};
      if (!/^[A-Z0-9]{4,16}$/.test(roomCode) || !/^[A-Za-z0-9_-]{12,80}$/.test(actionId))
        return out({ error: "شناسه اتاق یا رویداد نامعتبر است" }, 400);
      const allowed = new Set(["ready","start","vote","chat","pm","coinreq","report","trump","play"]);
      if (!allowed.has(actionType) || JSON.stringify(payload).length > 12000)
        return out({ error: "نوع یا اندازه رویداد مجاز نیست" }, 400);
      const limit = await authAllowed("room_action_submit", user.id + ":" + roomCode, 120, 60);
      if (!limit.allowed) return out({ error: "تعداد عملیات اتاق بیش از حد مجاز است", retryAfter: limit.retry_after_seconds }, 429);
      const { data, error } = await db.rpc("hokm_submit_room_action", {
        p_room_code: roomCode, p_user_id: user.id, p_action_id: actionId,
        p_action_type: actionType, p_payload: payload
      });
      if (error) return out({ error: error.message === "ROOM_MEMBERSHIP_REQUIRED" ? "عضویت در اتاق لازم است" : error.message === "ROOM_UNAVAILABLE" ? "اتاق در دسترس نیست" : error.message === "ROOM_ACTION_ID_CONFLICT" ? "شناسه این رویداد قبلاً با محتوای دیگری استفاده شده است" : "ثبت رویداد ناموفق بود" }, error.message === "ROOM_ACTION_ID_CONFLICT" ? 409 : 400);
      return out(data);
    }
    if (path === "/api/rooms/actions" && req.method === "GET") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const query = new URL(req.url).searchParams;
      const roomCode = clean(query.get("roomCode"), 16).toUpperCase();
      const afterId = Number(query.get("after") || 0);
      if (!/^[A-Z0-9]{4,16}$/.test(roomCode) || !Number.isSafeInteger(afterId) || afterId < 0)
        return out({ error: "پارامترهای دریافت رویداد نامعتبر است" }, 400);
      const limit = await authAllowed("room_action_poll", user.id + ":" + roomCode, 90, 60);
      if (!limit.allowed) return out({ error: "درخواست‌های همگام‌سازی بیش از حد مجاز است", retryAfter: limit.retry_after_seconds }, 429);
      const { data: membership } = await db.from("hokm_room_members").select("room_code").eq("room_code", roomCode).eq("user_id", user.id).maybeSingle();
      if (!membership) return out({ error: "عضویت در اتاق لازم است" }, 403);
      const { data, error } = await db.from("hokm_room_actions")
        .select("id,user_id,action_id,action_type,payload,created_at")
        .eq("room_code", roomCode).gt("id", afterId).order("id", { ascending: true }).limit(100);
      return error ? out({ error: "دریافت رویدادهای اتاق ناموفق بود" }, 500) : out({ actions: data || [], nextAfter: data?.length ? data[data.length - 1].id : afterId });
    }
    if (path === "/api/rooms" && req.method === "GET") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const { data: rooms, error } = await db.from("hokm_rooms").select("code,title,rules,is_open,is_private,state,updated_at,owner_id").eq("is_open", true).eq("is_private", false).order("updated_at", { ascending: false }).limit(50);
      if (error) return out({ error: "دریافت اتاق‌ها ناموفق بود" }, 500);
      const codes = (rooms || []).map(x => x.code);
      const { data: members } = await db.from("hokm_room_members").select("room_code,member_type,seat").in("room_code", codes.length ? codes : [""]);
      return out({ rooms: (rooms || []).map(r => ({ ...r, players: (members || []).filter(m => m.room_code === r.code && m.member_type === "player").length, spectators: (members || []).filter(m => m.room_code === r.code && m.member_type === "spectator").length })) });
    }
    if (path === "/api/rooms/create" && req.method === "POST") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const title = clean(body.title || "اتاق حکم", 40);
      const code = rand(4).slice(0, 6).toUpperCase();
      const { error } = await db.from("hokm_rooms").insert({ code, owner_id: user.id, title, rules: body.rules && typeof body.rules === "object" ? body.rules : {}, is_open: true, is_private: !!body.isPrivate, state: { phase: "waiting", version: 1 } });
      if (error) return out({ error: "ساخت اتاق ناموفق بود" }, 400);
      const { data: joined, error: joinError } = await db.rpc("hokm_room_join", { p_room_code: code, p_user_id: user.id, p_member_type: "player" });
      if (joinError) { await db.from("hokm_rooms").delete().eq("code", code); return out({ error: "ورود به اتاق ناموفق بود" }, 500); }
      let channelKey: string;
      try { channelKey = await roomChannelKey(code, user.id); }
      catch { await db.from("hokm_rooms").delete().eq("code", code); return out({ error: "راه‌اندازی ارتباط زنده اتاق ناموفق بود" }, 500); }
      return out({ ok: true, room: { code, title, ...joined, channelKey } }, 201);
    }
    if (path === "/api/rooms/join" && req.method === "POST") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const code = clean(body.roomCode, 16).toUpperCase();
      const memberType = body.spectator ? "spectator" : "player";
      if (!code) return out({ error: "کد اتاق لازم است" }, 400);
      const { data, error } = await db.rpc("hokm_room_join", { p_room_code: code, p_user_id: user.id, p_member_type: memberType });
      if (error) return out({ error: error.message === "ROOM_FULL" ? "اتاق ظرفیت ندارد" : "اتاق در دسترس نیست" }, 400);
      let channelKey: string;
      try { channelKey = await roomChannelKey(code, user.id); }
      catch { return out({ error: "راه‌اندازی ارتباط زنده اتاق ناموفق بود" }, 500); }
      return out({ ok: true, roomCode: code, ...data, channelKey });
    }
    if (path === "/api/rooms/leave" && req.method === "POST") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const code = clean(body.roomCode, 16).toUpperCase();
      const { data, error } = await db.rpc("hokm_room_leave", { p_room_code: code, p_user_id: user.id });
      return error ? out({ error: "خروج از اتاق ناموفق بود" }, 400) : out(data);
    }
    if (path === "/api/wallet-delta") return out({ error: "این مسیر فقط پس از راه‌اندازی موتور امن بازی فعال می‌شود" }, 503);
    if (path === "/api/chat-record" && req.method === "POST") {
      if (!user) return out({ error: "ورود لازم است" }, 401);
      const message = clean(body.message, 300);
      if (!message) return out({ error: "پیام خالی است" }, 400);
      const { error } = await db.from("hokm_chat_messages").insert({ room_code: clean(body.roomCode, 16) || null, user_id: user.id, message });
      return error ? out({ error: "ثبت پیام ناموفق بود" }, 400) : out({ ok: true });
    }
    if (path === "/api/match-record" || path === "/api/level-up") return out({ error: "این مسیر فقط توسط موتور معتبر بازی قابل اجراست" }, 403);
    return out({ error: "مسیر پیدا نشد" }, 404);
  } catch (error) {
    console.error(error);
    return out({ error: "خطای داخلی سرویس" }, 500);
  }
});