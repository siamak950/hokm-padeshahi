import { createHash, randomBytes, pbkdf2, timingSafeEqual } from "node:crypto";

const SUPABASE_URL = "https://cfycepzmzvhytplqrnkn.supabase.co";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-game-signature",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Cache-Control": "no-store"
};
const out = (data, status=200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type":"application/json; charset=utf-8" }
});
const hex = b => Buffer.from(b).toString("hex");
const rand = (n=32) => randomBytes(n).toString("hex");
const sha = s => createHash("sha256").update(s).digest("hex");
const clean = (v,n=120) => String(v ?? "").replace(/[<>\u0000-\u001f]/g,"").trim().slice(0,n);
const derive = (password,salt) => new Promise((resolve,reject) =>
  pbkdf2(password, Buffer.from(salt,"hex"), 150000, 32, "sha256",
    (err,key) => err ? reject(err) : resolve(key))
);
async function hashPassword(password) {
  const salt=rand(16), key=await derive(password,salt);
  return salt+":"+hex(key);
}
async function verifyPassword(password, stored) {
  const [salt,expected]=String(stored||"").split(":");
  if(!/^[a-f0-9]{32}$/.test(salt||"") || !/^[a-f0-9]{64}$/.test(expected||"")) {
    await derive(password,"00112233445566778899aabbccddeeff");
    return false;
  }
  const actual=await derive(password,salt), target=Buffer.from(expected,"hex");
  return actual.length===target.length && timingSafeEqual(actual,target);
}
async function db(env,path,init={}) {
  const base=(env.SUPABASE_URL||SUPABASE_URL).replace(/\/$/,"");
  const response=await fetch(base+"/rest/v1/"+path,{
    ...init, headers:{
      apikey:env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization:"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type":"application/json",
      ...(init.headers||{})
    }, signal:AbortSignal.timeout(10000)
  });
  const text=await response.text();
  let data=null; try{data=text?JSON.parse(text):null}catch{}
  if(!response.ok) throw Object.assign(new Error("database_request_failed"),{status:response.status,code:data?.code});
  return data;
}
async function rpc(env,name,args) {
  return db(env,"rpc/"+name,{method:"POST",body:JSON.stringify(args)});
}
async function authAllowed(env,scope,value,limit,windowSeconds) {
  const bucketHash=sha(scope+":"+value);
  const data=await rpc(env,"hokm_check_auth_rate_limit",{
    p_scope:scope,p_bucket_hash:bucketHash,p_limit:limit,p_window_seconds:windowSeconds
  });
  const row=Array.isArray(data)?data[0]:data;
  if(!row || typeof row.allowed!=="boolean") throw new Error("auth_rate_limit_unavailable");
  return row;
}
async function userFor(req,env) {
  const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
  if(!/^[a-f0-9]{64}$/.test(token)) return null;
  const sessions=await db(env,"hokm_sessions?select=user_id,expires_at&token_hash=eq."+sha(token)+"&limit=1");
  const session=sessions?.[0];
  if(!session || Number(session.expires_at)<Date.now()) return null;
  const users=await db(env,"hokm_users?select=id,username,display_name,role,level,banned&id=eq."+encodeURIComponent(session.user_id)+"&limit=1");
  const user=users?.[0];
  if(!user || user.banned) return null;
  const wallets=await db(env,"hokm_wallets?select=balance&user_id=eq."+encodeURIComponent(user.id)+"&limit=1");
  return {...user,balance:wallets?.[0]?.balance??0,token};
}
export async function handleNodeAuth(req,env,path) {
  if(!["/api/register","/api/login","/api/me","/api/verify","/api/wallet","/api/logout"].includes(path)) return null;
  if(!env.SUPABASE_SERVICE_ROLE_KEY) return null;
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  if(req.method!=="GET"&&req.method!=="POST") return out({error:"method_not_allowed"},405);
  try {
    const body=req.method==="POST"?await req.json().catch(()=>({})):{};
    if(path==="/api/register"&&req.method==="POST") {
      const username=clean(body.username,24).toLowerCase(),password=String(body.password||"");
      const ip=req.headers.get("cf-connecting-ip")||"unknown";
      const ipLimit=await authAllowed(env,"register_ip",ip,5,3600);
      const userLimit=await authAllowed(env,"register_user",username,3,3600);
      if(!ipLimit.allowed||!userLimit.allowed)
        return out({error:"تعداد درخواست‌های ثبت‌نام بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.",retryAfter:Math.max(ipLimit.retry_after_seconds,userLimit.retry_after_seconds)},429);
      if(!/^[a-z0-9_]{3,24}$/.test(username)||password.length<10||password.length>128)
        return out({error:"نام کاربری باید ۳ تا ۲۴ نویسه و رمز حداقل ۱۰ نویسه باشد"},400);
      const id=rand(16),passwordHash=await hashPassword(password);
      try {
        await rpc(env,"hokm_register_user",{p_id:id,p_username:username,p_display_name:clean(body.displayName||username,32),p_password_hash:passwordHash});
      } catch(e) {
        if(e.code==="23505") return out({error:"این نام کاربری قبلاً ثبت شده است"},409);
        throw e;
      }
      return out({ok:true,initialCoins:1000},201);
    }
    if(path==="/api/login"&&req.method==="POST") {
      const username=clean(body.username,24).toLowerCase(),password=String(body.password||"");
      const ip=req.headers.get("cf-connecting-ip")||"unknown";
      const ipLimit=await authAllowed(env,"login_ip",ip,15,900);
      const userLimit=await authAllowed(env,"login_user",username,8,900);
      if(!ipLimit.allowed||!userLimit.allowed)
        return out({error:"تلاش‌های ورود بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.",retryAfter:Math.max(ipLimit.retry_after_seconds,userLimit.retry_after_seconds)},429);
      const rows=await db(env,"hokm_users?select=id,password_hash,banned&username=eq."+encodeURIComponent(username)+"&limit=1");
      const user=rows?.[0],ok=await verifyPassword(password,user?.password_hash||"");
      if(!user||user.banned||!ok) return out({error:"نام کاربری یا رمز عبور نادرست است"},401);
      const token=rand(),expiresAt=Date.now()+2592000000;
      await db(env,"hokm_sessions",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({token_hash:sha(token),user_id:user.id,expires_at:expiresAt})});
      return out({ok:true,token,expiresAt});
    }
    const user=await userFor(req,env);
    if(path==="/api/me"||path==="/api/verify"||path==="/api/wallet") {
      if(!user)return out({error:"ورود لازم است"},401);
      return out({id:user.id,username:user.username,displayName:user.display_name,role:user.role,level:user.level,balance:user.balance});
    }
    if(path==="/api/logout"&&req.method==="POST") {
      if(user) await db(env,"hokm_sessions?token_hash=eq."+sha(user.token),{method:"DELETE"});
      return out({ok:true});
    }
    return out({error:"method_not_allowed"},405);
  } catch(error) {
    console.error("node_auth_error",error?.message||"unknown");
    return out({error:"خطای داخلی سرویس"},500);
  }
}
