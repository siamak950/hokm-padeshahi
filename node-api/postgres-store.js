import postgres from "postgres";
const TABLES=new Set([
 "hokm_chat_messages","hokm_coin_ledger","hokm_coin_requests","hokm_league_chat_messages",
 "hokm_league_fixture_admin_actions","hokm_league_fixtures","hokm_league_prize_payouts",
 "hokm_league_seasons","hokm_league_teams","hokm_player_invites","hokm_player_stats",
 "hokm_room_actions","hokm_room_chests","hokm_room_members","hokm_rooms","hokm_service_settings",
 "hokm_sessions","hokm_theme_installs","hokm_theme_releases","hokm_user_follows","hokm_users","hokm_wallets"
]);
const TABLE_RPCS=new Set(["hokm_check_auth_rate_limit","hokm_get_leaderboard"]);
const JSONB_RPC_ARGS=new Set(["p_events","p_result","p_players","p_payload","p_runtime_snapshot","p_room_state","p_value"]);
const RPCS=new Set([
 "hokm_apply_bot_ledger_batch","hokm_apply_coin_delta","hokm_apply_game_event","hokm_apply_payout_batch","hokm_apply_refund_batch",
 "hokm_check_auth_rate_limit","hokm_claim_room_engine","hokm_deposit_room_chest",
 "hokm_get_leaderboard","hokm_league_admin_config","hokm_league_admin_resolve_fixture",
 "hokm_league_fixture_mark_started","hokm_league_record_result","hokm_league_register_team",
 "hokm_league_room_join","hokm_league_start","hokm_league_start_due","hokm_league_update_team",
 "hokm_publish_theme_release","hokm_record_match","hokm_register_user",
 "hokm_reject_orphan_room_action","hokm_resolve_coin_request","hokm_room_join",
 "hokm_room_leave","hokm_reserve_game_fees","hokm_transfer_coins","hokm_runtime_claim","hokm_runtime_commit_room_action",
 "hokm_runtime_release","hokm_runtime_renew","hokm_runtime_store_put","hokm_submit_room_action"
]);
const ident=v=>{if(!/^[a-z_][a-z0-9_]*$/i.test(String(v)))throw Error("invalid_identifier");return '"'+v+'"';};
const columns=s=>{if(!s||s.trim()==="*")return "*";return s.split(",").map(x=>{const c=x.trim();if(c==="*")return c;return ident(c)}).join(",")};
const errorShape=e=>({message:e.message||"database_error",code:e.code||"DB_ERROR",details:e.detail||null,hint:e.hint||null});
class Query {
 constructor(store,table){if(!TABLES.has(table))throw Error("table_not_allowed");this.store=store;this.table=table;this.action="select";this.cols="*";this.values=null;this.filters=[];this.orders=[];this.max=null;this.returning=false;this.countMode=null;this.head=false;this.conflict=null;this.ignoreDuplicates=false;this.cardinality="many";}
 select(cols="*",opts={}){this.cols=columns(cols);this.returning=this.action!=="select";this.countMode=opts.count||null;this.head=!!opts.head;return this}
 insert(values){this.action="insert";this.values=Array.isArray(values)?values:[values];return this}
 update(values){this.action="update";this.values=values;return this}
 upsert(values,opts={}){this.action="upsert";this.values=Array.isArray(values)?values:[values];this.conflict=opts.onConflict||null;this.ignoreDuplicates=!!opts.ignoreDuplicates;return this}
 delete(){this.action="delete";return this}
 eq(k,v){this.filters.push({k,op:v===null?"is":"=",v});return this}
 gt(k,v){this.filters.push({k,op:">",v});return this}
 in(k,vs){this.filters.push({k,op:"in",v:vs});return this}
 is(k,v){this.filters.push({k,op:"is",v});return this}
 not(k,op,v){this.filters.push({k,op:"not_"+op,v});return this}
 or(expr){const parts=String(expr).split(",").map(x=>{const m=x.match(/^([a-z_][a-z0-9_]*)\.eq\.(.+)$/i);if(!m)throw Error("unsupported_or_filter");return {k:m[1],v:m[2]}});this.filters.push({op:"or",parts});return this}
 order(k,opts={}){this.orders.push({k,ascending:opts.ascending!==false});return this}
 limit(n){this.max=Math.max(0,Math.min(10000,Number(n)||0));return this}
 single(){this.cardinality="single";return this}
 maybeSingle(){this.cardinality="maybe";return this}
 whereSql(params){const parts=[];for(const f of this.filters){if(f.op==="or"){const sub=f.parts.map(x=>{params.push(x.v);return ident(x.k)+" = $"+params.length});parts.push("("+sub.join(" OR ")+")");continue}
 const c=ident(f.k);if(f.op==="is"){parts.push(f.v===null?c+" IS NULL":c+" IS NOT NULL");continue}
 if(f.op==="not_is"){parts.push(f.v===null?c+" IS NOT NULL":c+" IS DISTINCT FROM "+(params.push(f.v),"$"+params.length));continue}
 if(f.op==="in"){const vals=Array.isArray(f.v)?f.v:[];if(!vals.length){parts.push("FALSE");continue}const ps=vals.map(v=>{params.push(v);return "$"+params.length});parts.push(c+" IN ("+ps.join(",")+")");continue}
 params.push(f.v);parts.push(c+" "+f.op+" $"+params.length)
 }return parts.length?" WHERE "+parts.join(" AND "):""}
 async run(){try{
  const p=[],t='public.'+ident(this.table);let sql="",rows=[],count=null;
  if(this.action==="select"){
   const where=this.whereSql(p);
   if(this.countMode==="exact"){const c=await this.store.pool.query("SELECT count(*)::bigint AS count FROM "+t+where,p);count=Number(c.rows[0].count)}
   if(!this.head){sql="SELECT "+this.cols+" FROM "+t+where;if(this.orders.length)sql+=" ORDER BY "+this.orders.map(o=>ident(o.k)+(o.ascending?" ASC":" DESC")).join(", ");if(this.max!==null)sql+=" LIMIT "+this.max;const r=await this.store.pool.query(sql,p);rows=r.rows}
  }else if(this.action==="insert"||this.action==="upsert"){
   const values=this.values||[];if(!values.length)throw Error("empty_insert");
   const keys=[...new Set(values.flatMap(v=>Object.keys(v)))];if(!keys.length)throw Error("empty_insert");
   const params=[];const tuples=values.map(v=>"("+keys.map(k=>{const value=v[k];const json=value!==null&&typeof value==="object"&&!(value instanceof Date)&&!Buffer.isBuffer(value);params.push(json?JSON.stringify(value):value===undefined?null:value);return "$"+params.length+(json?"::jsonb":"")}).join(",")+")");
   sql="INSERT INTO "+t+" ("+keys.map(ident).join(",")+") VALUES "+tuples.join(", ");
   if(this.action==="upsert"){const conflict=(this.conflict||"").split(",").filter(Boolean);if(this.ignoreDuplicates){sql+=" ON CONFLICT ("+conflict.map(ident).join(",")+") DO NOTHING"}else{const update=keys.filter(k=>!conflict.includes(k));sql+=" ON CONFLICT ("+conflict.map(ident).join(",")+") DO UPDATE SET "+update.map(k=>ident(k)+"=EXCLUDED."+ident(k)).join(", ")}}
   if(this.returning)sql+=" RETURNING "+this.cols;const r=await this.store.pool.query(sql,params);rows=r.rows;
  }else if(this.action==="update"){
   const entries=Object.entries(this.values||{});if(!entries.length)throw Error("empty_update");const set=entries.map(([k,v])=>{const json=v!==null&&typeof v==="object"&&!(v instanceof Date)&&!Buffer.isBuffer(v);p.push(json?JSON.stringify(v):v);return ident(k)+"=$"+p.length+(json?"::jsonb":"")});sql="UPDATE "+t+" SET "+set.join(",")+this.whereSql(p);if(this.returning)sql+=" RETURNING "+this.cols;const r=await this.store.pool.query(sql,p);rows=r.rows;
  }else if(this.action==="delete"){
   sql="DELETE FROM "+t+this.whereSql(p);if(this.returning)sql+=" RETURNING "+this.cols;const r=await this.store.pool.query(sql,p);rows=r.rows;
  }
  let data=this.action==="select"?(this.head?null:rows):(this.returning?rows:null);
  if(this.cardinality==="single"){if(!rows.length)throw Object.assign(Error("JSON object requested, no rows returned"),{code:"PGRST116"});if(rows.length!==1)throw Object.assign(Error("multiple rows returned"),{code:"PGRST116"});data=rows[0]}
  if(this.cardinality==="maybe"){if(rows.length>1)throw Object.assign(Error("multiple rows returned"),{code:"PGRST116"});data=rows[0]||null}
  return {data,error:null,count};
 }catch(e){return {data:null,error:errorShape(e),count:null}}}
 then(resolve,reject){return this.run().then(resolve,reject)}
}
export function createPostgresStore(config={}){
 const sql=config.pool?null:postgres(config.connectionString||process.env.DATABASE_URL,{max:Number(process.env.PG_POOL_MAX||20),idle_timeout:30,connect_timeout:5,ssl:process.env.PGSSL==="true"?"require":false});
 const pool=config.pool||{query:async(text,params=[])=>({rows:await sql.unsafe(text,params)}),end:()=>sql.end({timeout:5})};
 return {
  pool,
  from(table){return new Query(this,table)},
  async listen(channel,callback,onlisten){if(!sql)throw Error("listen_requires_real_postgres_pool");return sql.listen(channel,callback,onlisten)},
  async rpc(name,args={}){try{
   if(!RPCS.has(name))throw Error("rpc_not_allowed");
   const entries=Object.entries(args||{});const params=entries.map(([key,value])=>JSONB_RPC_ARGS.has(key)?JSON.stringify(value??null):value);
   const call="SELECT * FROM public."+ident(name)+"("+entries.map(([key],i)=>ident(key)+" => $"+(i+1)+(JSONB_RPC_ARGS.has(key)?"::jsonb":"")).join(",")+")";
   const r=await pool.query(call,params);
   const data=r.rows.length===0?null:TABLE_RPCS.has(name)?r.rows:r.rows.length===1&&Object.keys(r.rows[0]).length===1?r.rows[0][Object.keys(r.rows[0])[0]]:r.rows;
   return {data,error:null};
  }catch(e){return {data:null,error:errorShape(e)}}},
  async close(){await pool.end()}
 };
}
