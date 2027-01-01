-- Executable normalization of the read-only function export.
-- Adds required statement terminators omitted by the catalog export serializer.
-- Reconciled with the local NOTIFY replacement in 10 before triggers are attached.

-- READ-ONLY SOURCE EXPORT from the current Hokm Padeshahi PostgreSQL database.
-- Generated for self-host migration analysis only; NOT approved for direct execution.
-- Reconcile Supabase-specific dependencies, grants, search_path, and function security before use.

CREATE OR REPLACE FUNCTION public.hokm_apply_bot_ledger_batch(p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e jsonb; v_event_id text; v_bot_id text; v_name text;
  v_initial bigint; v_amount bigint; v_kind text; v_reason text;
  v_balance bigint; v_old public.hokm_bot_ledger%rowtype;
  v_duplicate boolean := false; v_balances jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) < 1
     or jsonb_array_length(p_events) > 4 then
    raise exception 'invalid_bot_ledger_batch';
  end if;
  -- A stable event lock order serializes retries and prevents cross-batch deadlocks.
  for e in select value from jsonb_array_elements(p_events) order by value->>'eventId' loop
    v_event_id := e->>'eventId'; v_bot_id := e->>'botId';
    v_name := left(coalesce(e->>'displayName','ربات'),80);
    v_initial := coalesce((e->>'initialBalance')::bigint,1000);
    v_amount := (e->>'amount')::bigint; v_kind := e->>'kind';
    v_reason := left(coalesce(e->>'reason','رویداد مالی ربات'),160);
    if v_event_id is null or length(v_event_id) < 8 or length(v_event_id) > 180
       or v_bot_id is null or length(v_bot_id) < 8 or length(v_bot_id) > 100
       or v_initial < 0 or v_initial > 1000000000 or v_amount = 0
       or abs(v_amount) > 100000000
       or v_kind not in ('game_fee','game_prize','game_refund','manager_fund') then
      raise exception 'invalid_bot_ledger_event';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('bot-ledger:'||v_event_id,0));
    insert into public.hokm_bot_seats(id,display_name,coins)
      values(v_bot_id,v_name,v_initial) on conflict (id) do nothing;
    select coins into v_balance from public.hokm_bot_seats where id=v_bot_id for update;
    select * into v_old from public.hokm_bot_ledger where event_id=v_event_id;
    if found then
      if v_old.bot_id <> v_bot_id or v_old.amount <> v_amount
         or v_old.kind <> v_kind or v_old.reason <> v_reason then
        raise exception 'bot_ledger_event_conflict';
      end if;
      v_duplicate := true;
    else
      if v_balance + v_amount < 0 then raise exception 'bot_insufficient_balance'; end if;
      v_balance := v_balance + v_amount;
      update public.hokm_bot_seats set coins=v_balance,updated_at=now() where id=v_bot_id;
      insert into public.hokm_bot_ledger(event_id,bot_id,amount,balance_after,kind,reason)
        values(v_event_id,v_bot_id,v_amount,v_balance,v_kind,v_reason);
    end if;
    select coins into v_balance from public.hokm_bot_seats where id=v_bot_id;
    v_balances := v_balances || jsonb_build_object(v_bot_id,v_balance);
  end loop;
  return jsonb_build_object('ok',true,'duplicate',v_duplicate,'balances',v_balances);
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_apply_coin_delta(p_user_id text, p_amount bigint, p_kind text, p_reason text, p_actor_id text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare new_balance bigint; begin
 update public.hokm_wallets set balance=balance+p_amount,updated_at=now()
 where user_id=p_user_id and balance+p_amount>=0 returning balance into new_balance;
 if new_balance is null then raise exception 'wallet_not_found_or_insufficient'; end if;
 insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason,actor_id)
 values(replace(gen_random_uuid()::text,'-',''),p_user_id,p_amount,new_balance,p_kind,left(p_reason,120),p_actor_id);
 return new_balance;
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_apply_game_event(p_event_id text, p_user_id text, p_amount bigint, p_kind text, p_reason text, p_level_delta integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_balance bigint; v_level integer; v_inserted integer; v_payload public.hokm_game_event_payloads%rowtype;
begin
 if p_event_id is null or length(p_event_id)<12 or length(p_event_id)>100
 or p_user_id is null or p_user_id='' or abs(p_amount)>100000000
 or p_level_delta not between 0 and 10 or p_kind is null or p_kind=''
 then raise exception 'invalid_game_event'; end if;
 insert into public.hokm_game_event_payloads(event_id,user_id,amount,kind,reason,level_delta)
 values(p_event_id,p_user_id,p_amount,p_kind,left(coalesce(p_reason,''),120),p_level_delta)
 on conflict(event_id) do nothing;
 get diagnostics v_inserted=row_count;
 if v_inserted=0 then
  select * into v_payload from public.hokm_game_event_payloads where event_id=p_event_id;
  if not found then raise exception 'legacy_game_event_without_payload'; end if;
  if v_payload.user_id<>p_user_id or v_payload.amount<>p_amount or v_payload.kind<>p_kind
   or v_payload.reason<>left(coalesce(p_reason,''),120) or v_payload.level_delta<>p_level_delta
  then raise exception 'game_event_payload_mismatch'; end if;
  select balance into v_balance from public.hokm_wallets where user_id=p_user_id;
  if not found then raise exception 'wallet_not_found'; end if;
  select level into v_level from public.hokm_users where id=p_user_id;
  return jsonb_build_object('ok',true,'balance',v_balance,'level',v_level,'duplicate',true);
 end if;
 insert into public.hokm_game_events(event_id,user_id,event_kind)
 values(p_event_id,p_user_id,p_kind) on conflict(event_id) do nothing;
 get diagnostics v_inserted=row_count;
 if v_inserted=0 then raise exception 'legacy_game_event_without_payload'; end if;
 select balance into v_balance from public.hokm_wallets where user_id=p_user_id for update;
 if not found then raise exception 'wallet_not_found'; end if;
 if p_amount<>0 then
  update public.hokm_wallets set balance=balance+p_amount,updated_at=now()
  where user_id=p_user_id and balance+p_amount>=0 returning balance into v_balance;
  if not found then raise exception 'insufficient_balance'; end if;
  insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason)
  values(replace(gen_random_uuid()::text,'-',''),p_user_id,p_amount,v_balance,p_kind,left(coalesce(p_reason,''),120));
 end if;
 if p_level_delta>0 then
  update public.hokm_users set level=level+p_level_delta where id=p_user_id returning level into v_level;
 else
  select level into v_level from public.hokm_users where id=p_user_id;
 end if;
 return jsonb_build_object('ok',true,'balance',v_balance,'level',v_level,'duplicate',false);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_apply_payout_batch(p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e jsonb; n integer; d integer; b bigint; balances jsonb:='{}'::jsonb;
begin
 if jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events)<1 or jsonb_array_length(p_events)>4 then raise exception 'invalid_payout_batch'; end if;
 select count(distinct x->>'eventId'),count(distinct x->>'userId') into n,d from jsonb_array_elements(p_events) x;
 if n<>jsonb_array_length(p_events) or d<>jsonb_array_length(p_events) or exists(select 1 from jsonb_array_elements(p_events) x where length(coalesce(x->>'eventId','')) not between 12 and 100 or coalesce(x->>'userId','')='' or coalesce(x->>'kind','')<>'game_prize' or coalesce((x->>'amount')::bigint,0)<=0 or (x->>'amount')::bigint>100000000) then raise exception 'invalid_payout_event'; end if;
 perform pg_advisory_xact_lock(hashtextextended(x.id,0)) from (select distinct value->>'eventId' as id from jsonb_array_elements(p_events) value order by 1) x;
 select count(*) into d from public.hokm_payout_events p join jsonb_array_elements(p_events) x on p.event_id=x->>'eventId';
 if d>0 then
  if d<>jsonb_array_length(p_events) or exists(select 1 from public.hokm_payout_events p join jsonb_array_elements(p_events) x on p.event_id=x->>'eventId' where p.user_id<>x->>'userId' or p.amount<>(x->>'amount')::bigint or p.kind<>x->>'kind') then raise exception 'payout_payload_mismatch'; end if;
  for e in select value from jsonb_array_elements(p_events) loop select balance into b from public.hokm_wallets where user_id=e->>'userId'; if not found then raise exception 'wallet_not_found'; end if; balances:=balances||jsonb_build_object(e->>'userId',b); end loop;
  return jsonb_build_object('ok',true,'duplicate',true,'balances',balances);
 end if;
 if exists(select 1 from public.hokm_game_events g join jsonb_array_elements(p_events) x on g.event_id=x->>'eventId') then raise exception 'legacy_payout_event_without_payload'; end if;
 for e in select value from jsonb_array_elements(p_events) order by value->>'userId' loop select balance into b from public.hokm_wallets where user_id=e->>'userId' for update; if not found then raise exception 'wallet_not_found'; end if; end loop;
 for e in select value from jsonb_array_elements(p_events) loop
  insert into public.hokm_payout_events(event_id,user_id,amount,kind) values(e->>'eventId',e->>'userId',(e->>'amount')::bigint,'game_prize');
  insert into public.hokm_game_events(event_id,user_id,event_kind) values(e->>'eventId',e->>'userId','game_prize');
  update public.hokm_wallets set balance=balance+(e->>'amount')::bigint,updated_at=now() where user_id=e->>'userId' returning balance into b;
  insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason) values(replace(gen_random_uuid()::text,'-',''),e->>'userId',(e->>'amount')::bigint,b,'game_prize',left(coalesce(e->>'reason','جایزه بازی حکم'),120));
  balances:=balances||jsonb_build_object(e->>'userId',b);
 end loop;
 return jsonb_build_object('ok',true,'duplicate',false,'balances',balances);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_apply_refund_batch(p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e jsonb; n integer; d integer; b bigint; balances jsonb:='{}'::jsonb;
begin
 if jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events)<1 or jsonb_array_length(p_events)>4 then raise exception 'invalid_refund_batch'; end if;
 select count(distinct x->>'eventId'),count(distinct x->>'userId') into n,d from jsonb_array_elements(p_events) x;
 if n<>jsonb_array_length(p_events) or d<>jsonb_array_length(p_events) or exists(select 1 from jsonb_array_elements(p_events) x where length(coalesce(x->>'eventId','')) not between 12 and 100 or coalesce(x->>'userId','')='' or coalesce(x->>'kind','')<>'game_refund' or coalesce((x->>'amount')::bigint,0)<=0 or (x->>'amount')::bigint>100000000) then raise exception 'invalid_refund_event'; end if;
 perform pg_advisory_xact_lock(hashtextextended(x.id,0)) from (select distinct value->>'eventId' as id from jsonb_array_elements(p_events) value order by 1) x;
 select count(*) into d from public.hokm_refund_events p join jsonb_array_elements(p_events) x on p.event_id=x->>'eventId';
 if d>0 then
  if d<>jsonb_array_length(p_events) or exists(select 1 from public.hokm_refund_events p join jsonb_array_elements(p_events) x on p.event_id=x->>'eventId' where p.user_id<>x->>'userId' or p.amount<>(x->>'amount')::bigint or p.kind<>x->>'kind') then raise exception 'refund_payload_mismatch'; end if;
  for e in select value from jsonb_array_elements(p_events) loop select balance into b from public.hokm_wallets where user_id=e->>'userId'; if not found then raise exception 'wallet_not_found'; end if; balances:=balances||jsonb_build_object(e->>'userId',b); end loop;
  return jsonb_build_object('ok',true,'duplicate',true,'balances',balances);
 end if;
 if exists(select 1 from public.hokm_game_events g join jsonb_array_elements(p_events) x on g.event_id=x->>'eventId') then raise exception 'legacy_refund_event_without_payload'; end if;
 for e in select value from jsonb_array_elements(p_events) order by value->>'userId' loop select balance into b from public.hokm_wallets where user_id=e->>'userId' for update; if not found then raise exception 'wallet_not_found'; end if; end loop;
 for e in select value from jsonb_array_elements(p_events) loop
  insert into public.hokm_refund_events(event_id,user_id,amount,kind) values(e->>'eventId',e->>'userId',(e->>'amount')::bigint,'game_refund');
  insert into public.hokm_game_events(event_id,user_id,event_kind) values(e->>'eventId',e->>'userId','game_refund');
  update public.hokm_wallets set balance=balance+(e->>'amount')::bigint,updated_at=now() where user_id=e->>'userId' returning balance into b;
  insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason) values(replace(gen_random_uuid()::text,'-',''),e->>'userId',(e->>'amount')::bigint,b,'game_refund',left(coalesce(e->>'reason','بازپرداخت ورودی بازی حکم'),120));
  balances:=balances||jsonb_build_object(e->>'userId',b);
 end loop;
 return jsonb_build_object('ok',true,'duplicate',false,'balances',balances);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_broadcast_room_action()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'realtime', 'pg_temp'
AS $function$
declare v_key text;
begin
  select channel_key into v_key
  from public.hokm_room_channels
  where room_code=new.room_code;
  if v_key is not null then
    begin
      perform realtime.send(
        jsonb_build_object(
          'sequence',new.id,
          'actionId',new.action_id,
          'actionType',new.action_type,
          'userId',new.user_id,
          'createdAt',new.created_at
        ),
        'room_action',
        'hokm-room:' || new.room_code || ':' || v_key,
        false
      );
    exception when others then
      raise warning 'room broadcast failed for room %', new.room_code;
    end;
  end if;
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_check_auth_rate_limit(p_scope text, p_bucket_hash text, p_limit integer, p_window_seconds integer)
 RETURNS TABLE(allowed boolean, retry_after_seconds integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_start timestamptz; v_count integer; v_now timestamptz:=clock_timestamp();
begin
 if p_scope not in ('login_ip','login_user','register_ip','register_user')
 or p_bucket_hash !~ '^[a-f0-9]{64}$'
 or p_limit<1 or p_limit>100 or p_window_seconds<1 or p_window_seconds>86400 then
  raise exception 'invalid_rate_limit_request';
 end if;
 insert into public.hokm_auth_rate_limits(scope,bucket_hash,window_started_at,attempts,updated_at)
 values(p_scope,p_bucket_hash,v_now,1,v_now)
 on conflict(scope,bucket_hash) do update set
  attempts=case when public.hokm_auth_rate_limits.window_started_at <= v_now-make_interval(secs=>p_window_seconds) then 1 else public.hokm_auth_rate_limits.attempts+1 end,
  window_started_at=case when public.hokm_auth_rate_limits.window_started_at <= v_now-make_interval(secs=>p_window_seconds) then v_now else public.hokm_auth_rate_limits.window_started_at end,
  updated_at=v_now
 returning public.hokm_auth_rate_limits.attempts,public.hokm_auth_rate_limits.window_started_at into v_count,v_start;
 return query select v_count<=p_limit,greatest(1,ceil(extract(epoch from (v_start+make_interval(secs=>p_window_seconds)-v_now)))::integer);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_claim_room_engine(p_room_code text, p_worker_id text, p_lease_seconds integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.hokm_rooms%rowtype;
begin
 if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{16,100}$'
 or p_lease_seconds is null or p_lease_seconds not between 5 and 60 then
  raise exception 'INVALID_ENGINE_LEASE';
 end if;
 select * into v from public.hokm_rooms where code=p_room_code for update;
 if not found then raise exception 'ROOM_UNAVAILABLE'; end if;
 if v.engine_lease_until is not null and v.engine_lease_until>now() and v.engine_owner<>p_worker_id then
  return jsonb_build_object('claimed',false,'leaseUntil',v.engine_lease_until,'version',v.state_version);
 end if;
 update public.hokm_rooms set engine_owner=p_worker_id,engine_lease_until=now()+make_interval(secs=>p_lease_seconds)
 where code=p_room_code returning * into v;
 return jsonb_build_object('claimed',true,'state',v.state,'version',v.state_version,'leaseUntil',v.engine_lease_until);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_commit_room_state(p_room_code text, p_worker_id text, p_expected_version bigint, p_new_state jsonb, p_processed_action_ids bigint[] DEFAULT '{}'::bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_version bigint; v_count integer:=0;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
     or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{16,100}$'
     or p_expected_version is null or p_expected_version<0
     or jsonb_typeof(p_new_state)<>'object'
     or pg_column_size(p_new_state)>262144
     or coalesce(array_length(p_processed_action_ids,1),0)>100 then
    raise exception 'INVALID_ENGINE_COMMIT';
  end if;
  update public.hokm_rooms
    set state=p_new_state,state_version=state_version+1,updated_at=now()
    where code=p_room_code and engine_owner=p_worker_id
      and engine_lease_until>now() and state_version=p_expected_version
    returning state_version into v_version;
  if not found then
    return jsonb_build_object('committed',false,'reason','LEASE_OR_VERSION_CONFLICT');
  end if;
  if coalesce(array_length(p_processed_action_ids,1),0)>0 then
    update public.hokm_room_actions
      set processed_at=now(),state_version=v_version
      where room_code=p_room_code and id=any(p_processed_action_ids)
        and processed_at is null;
    get diagnostics v_count=row_count;
  end if;
  return jsonb_build_object('committed',true,'version',v_version,'processed',v_count);
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_deposit_room_chest(p_event_id text, p_room_code text, p_actor_id text, p_owner_id text, p_amount bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_old public.hokm_room_chest_ledger%rowtype; v_balance bigint; v_wallet bigint;
begin
  if length(coalesce(p_event_id,'')) not between 12 and 100
    or length(coalesce(p_room_code,'')) not between 3 and 16
    or coalesce(p_actor_id,'')='' or coalesce(p_owner_id,'')=''
    or p_actor_id<>p_owner_id or p_amount<=0 or p_amount>100000000
  then raise exception 'invalid_room_chest_deposit'; end if;
  perform pg_advisory_xact_lock(hashtextextended('room-chest:'||p_room_code,0));
  perform pg_advisory_xact_lock(hashtextextended('room-chest-event:'||p_event_id,0));
  select * into v_old from public.hokm_room_chest_ledger where event_id=p_event_id;
  if found then
    if v_old.room_code<>p_room_code or v_old.actor_id<>p_actor_id or v_old.amount<>p_amount or v_old.kind<>'deposit'
    then raise exception 'room_chest_event_mismatch'; end if;
    select balance into v_balance from public.hokm_room_chests where room_code=p_room_code;
    select balance into v_wallet from public.hokm_wallets where user_id=p_actor_id;
    return jsonb_build_object('ok',true,'duplicate',true,'chestBalance',v_balance,'walletBalance',v_wallet);
  end if;
  insert into public.hokm_room_chests(room_code,owner_id,balance)
    values(p_room_code,p_owner_id,0) on conflict(room_code) do nothing;
  select balance into v_balance from public.hokm_room_chests where room_code=p_room_code and owner_id=p_owner_id for update;
  if not found then raise exception 'room_chest_owner_mismatch'; end if;
  select balance into v_wallet from public.hokm_wallets where user_id=p_actor_id for update;
  if not found then raise exception 'wallet_not_found'; end if;
  if v_wallet<p_amount then raise exception 'insufficient_balance'; end if;
  update public.hokm_wallets set balance=balance-p_amount,updated_at=now()
    where user_id=p_actor_id returning balance into v_wallet;
  update public.hokm_room_chests set balance=balance+p_amount,updated_at=now()
    where room_code=p_room_code returning balance into v_balance;
  insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason,actor_id)
    values(replace(gen_random_uuid()::text,'-',''),p_actor_id,-p_amount,v_wallet,'room_chest_deposit','واریز به صندوق اتاق '||p_room_code,p_actor_id);
  insert into public.hokm_room_chest_ledger(event_id,room_code,actor_id,amount,balance_after,kind)
    values(p_event_id,p_room_code,p_actor_id,p_amount,v_balance,'deposit');
  return jsonb_build_object('ok',true,'duplicate',false,'chestBalance',v_balance,'walletBalance',v_wallet);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_ensure_room_channel(p_room_code text, p_user_id text, p_channel_key text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_key text;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
     or p_user_id is null or p_channel_key is null
     or p_channel_key !~ '^[a-f0-9]{64}$' then
    raise exception 'INVALID_ROOM_CHANNEL';
  end if;
  if not exists (
    select 1 from public.hokm_room_members
    where room_code=p_room_code and user_id=p_user_id
  ) then raise exception 'ROOM_MEMBERSHIP_REQUIRED'; end if;
  insert into public.hokm_room_channels(room_code,channel_key)
  values(p_room_code,p_channel_key)
  on conflict(room_code) do nothing;
  select channel_key into v_key from public.hokm_room_channels where room_code=p_room_code;
  return v_key;
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_get_leaderboard(p_limit integer DEFAULT 50)
 RETURNS TABLE(user_id text, username text, display_name text, matches_played bigint, wins bigint, losses bigint, total_score bigint, kot_wins bigint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select s.user_id,u.username,u.display_name,s.matches_played,s.wins,s.losses,s.total_score,s.kot_wins
 from public.hokm_player_stats s join public.hokm_users u on u.id=s.user_id
 where u.banned=false
 order by s.wins desc,s.total_score desc,s.matches_played desc
 limit greatest(1,least(coalesce(p_limit,50),100));
$function$;


CREATE OR REPLACE FUNCTION public.hokm_league_admin_config(p_season uuid, p_name text, p_min_teams integer, p_max_teams integer, p_hands smallint, p_deadline timestamp with time zone, p_duration_hours integer, p_match_interval integer, p_entry_fee bigint, p_format text, p_auto_start boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.hokm_league_seasons%rowtype;n integer;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_CONFIGURABLE';end if;
 select count(*) into n from public.hokm_league_teams where season_id=p_season;
 if p_min_teams not between 2 and 64 or p_max_teams not between p_min_teams and 64 or p_max_teams<n or p_hands not between 1 and 9 or p_hands%2=0 or p_duration_hours not between 1 and 720 or p_match_interval not between 1 and 1440 or p_entry_fee not between 0 and 10000000 or p_format not in ('single_round_robin','double_round_robin') then raise exception 'INVALID_LEAGUE_CONFIG';end if;
 update public.hokm_league_seasons set name=coalesce(nullif(trim(p_name),''),name),min_teams=p_min_teams,max_teams=p_max_teams,hands_per_match=p_hands,registration_deadline=p_deadline,duration_hours=p_duration_hours,match_interval_minutes=p_match_interval,entry_fee_per_team=p_entry_fee,format=p_format,auto_start=coalesce(p_auto_start,true) where id=p_season returning * into s;
 return jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'minTeams',s.min_teams,'maxTeams',s.max_teams,'handsPerMatch',s.hands_per_match,'registrationDeadline',s.registration_deadline,'durationHours',s.duration_hours,'matchIntervalMinutes',s.match_interval_minutes,'entryFeePerTeam',s.entry_fee_per_team,'prizePool',s.prize_pool,'format',s.format,'autoStart',s.auto_start);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_admin_resolve_fixture(p_fixture uuid, p_action text, p_rescheduled_at timestamp with time zone, p_forfeit_team uuid, p_admin_id text, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare f public.hokm_league_fixtures%rowtype;
 s public.hokm_league_seasons%rowtype;
 winner_id uuid;v_home_score integer;v_away_score integer;
begin
 if p_admin_id is null or not exists(select 1 from public.hokm_users where id=p_admin_id and role='admin' and banned=false) then
  raise exception 'LEAGUE_ADMIN_REQUIRED';
 end if;
 if p_action is null or p_action not in ('reschedule','forfeit') then raise exception 'INVALID_FIXTURE_ACTION';end if;
 select * into f from public.hokm_league_fixtures where id=p_fixture for update;
 if not found then raise exception 'FIXTURE_NOT_FOUND';end if;
 if f.status<>'postponed' then raise exception 'FIXTURE_NOT_POSTPONED';end if;
 select * into s from public.hokm_league_seasons where id=f.season_id for update;
 if not found or s.status<>'active' then raise exception 'LEAGUE_NOT_ACTIVE';end if;
 if p_action='reschedule' then
  if p_rescheduled_at is null or p_rescheduled_at<=now() or f.hands_played<>0 then raise exception 'INVALID_RESCHEDULE_TIME';end if;
  update public.hokm_league_fixtures set status='scheduled',scheduled_at=p_rescheduled_at,
   room_code=null,started_at=null,finished_at=null,match_id=null,
   hands_played=0,team0_hands_won=0,team1_hands_won=0,home_score=null,away_score=null
  where id=f.id;
  update public.hokm_league_seasons set ends_at=greatest(coalesce(ends_at,p_rescheduled_at),p_rescheduled_at+interval '1 minute')
   where id=s.id;
 elsif p_action='forfeit' then
  if p_forfeit_team is null or f.team0_id is null or f.team1_id is null or p_forfeit_team not in (f.team0_id,f.team1_id) then raise exception 'INVALID_FORFEIT_TEAM';end if;
  winner_id:=case when p_forfeit_team=f.team0_id then f.team1_id else f.team0_id end;
  v_home_score:=case when p_forfeit_team=f.home_team then 0 else 1 end;
  v_away_score:=case when p_forfeit_team=f.away_team then 0 else 1 end;
  update public.hokm_league_fixtures set status='finished',hands_played=hands_required,
   team0_hands_won=case when winner_id=team0_id then hands_required else 0 end,
   team1_hands_won=case when winner_id=team1_id then hands_required else 0 end,
   home_score=v_home_score,away_score=v_away_score,finished_at=now(),match_id=null
  where id=f.id;
  update public.hokm_league_teams set played=played+1,
   wins=wins+case when id=winner_id then 1 else 0 end,
   losses=losses+case when id=p_forfeit_team then 1 else 0 end,
   points=points+case when id=winner_id then 3 else 0 end,
   goals_for=goals_for+case when id=f.home_team then v_home_score else v_away_score end,
   goals_against=goals_against+case when id=f.home_team then v_away_score else v_home_score end,
   updated_at=now() where id in (f.home_team,f.away_team);
 end if;
 insert into public.hokm_league_fixture_admin_actions
  (fixture_id,season_id,admin_user_id,action,forfeiting_team_id,old_scheduled_at,new_scheduled_at,reason)
 values(f.id,f.season_id,p_admin_id,p_action,p_forfeit_team,f.scheduled_at,
  case when p_action='reschedule' then p_rescheduled_at else null end,
  left(coalesce(p_reason,''),300));
 if p_action='forfeit' and not exists(
  select 1 from public.hokm_league_fixtures where season_id=f.season_id and status<>'finished' and id<>f.id
 ) then
  update public.hokm_league_seasons set status='completed',completed_at=now() where id=f.season_id;
  perform public.hokm_league_payout_champion(f.season_id);
 end if;
 return jsonb_build_object('ok',true,'action',p_action,'fixtureId',f.id,
  'winnerTeamId',case when p_action='forfeit' then winner_id else null end,
  'seasonCompleted',p_action='forfeit' and not exists(select 1 from public.hokm_league_fixtures where season_id=f.season_id and status<>'finished'));
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_fixture_mark_started(p_room_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare f public.hokm_league_fixtures%rowtype;n integer;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;
 if not found then raise exception 'LEAGUE_FIXTURE_NOT_FOUND';end if;
 if f.status='playing' then return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id);end if;
 if f.status<>'scheduled' then raise exception 'LEAGUE_FIXTURE_NOT_STARTABLE';end if;
 select count(*) into n from public.hokm_room_members where room_code=p_room_code and member_type='player';
 if n<>4 then raise exception 'LEAGUE_NEEDS_FOUR_PLAYERS';end if;
 update public.hokm_league_fixtures set status='playing',started_at=now() where id=f.id;
 return jsonb_build_object('ok',true,'fixtureId',f.id,'startedAt',now());
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_guard_roster()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 perform pg_advisory_xact_lock(hashtext(new.season_id::text));
 if exists(select 1 from hokm_league_teams t where t.season_id=new.season_id and t.id<>coalesce(new.id,'00000000-0000-0000-0000-000000000000'::uuid) and (t.captain_id in (new.captain_id,new.partner_id) or t.partner_id in (new.captain_id,new.partner_id))) then
  raise exception 'PLAYER_ALREADY_REGISTERED';
 end if;
 return new;
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_payout_champion(p_season uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.hokm_league_seasons%rowtype; t public.hokm_league_teams%rowtype; captain_amount bigint; partner_amount bigint;
begin
 select * into s from public.hokm_league_seasons where id=p_season for update;
 if not found or s.status<>'completed' then raise exception 'LEAGUE_NOT_COMPLETED'; end if;
 if s.payout_completed_at is not null then return jsonb_build_object('paid',true,'duplicate',true,'prizePool',s.prize_pool); end if;
 select * into t from public.hokm_league_teams where season_id=p_season and ready=true
  order by points desc,wins desc,(goals_for-goals_against) desc,goals_for desc,created_at asc limit 1;
 if not found then raise exception 'LEAGUE_CHAMPION_NOT_FOUND'; end if;
 captain_amount:=(s.prize_pool+1)/2; partner_amount:=s.prize_pool/2;
 if captain_amount>0 then
  insert into public.hokm_league_prize_payouts(season_id,user_id,amount) values(p_season,t.captain_id,captain_amount) on conflict do nothing;
  if found then perform public.hokm_apply_coin_delta(t.captain_id,captain_amount,'league_prize','جایزه قهرمانی لیگ حکم',null); end if;
 end if;
 if partner_amount>0 then
  insert into public.hokm_league_prize_payouts(season_id,user_id,amount) values(p_season,t.partner_id,partner_amount) on conflict do nothing;
  if found then perform public.hokm_apply_coin_delta(t.partner_id,partner_amount,'league_prize','جایزه قهرمانی لیگ حکم',null); end if;
 end if;
 update public.hokm_league_seasons set champion_team_id=t.id,payout_completed_at=now() where id=p_season;
 return jsonb_build_object('paid',true,'teamId',t.id,'teamName',t.team_name,'prizePool',s.prize_pool,
  'captainAmount',captain_amount,'partnerAmount',partner_amount);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_record_result(p_match_id text, p_room_code text, p_winner_team integer, p_score0 integer, p_score1 integer, p_players jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 f public.hokm_league_fixtures%rowtype;
 t0 public.hokm_league_teams%rowtype;
 t1 public.hokm_league_teams%rowtype;
 h public.hokm_league_fixture_hands%rowtype;
 next_played integer; next0 integer; next1 integer;
 total0 integer; total1 integer; final_winner integer;
begin
 if p_match_id is null or length(p_match_id) not between 8 and 80
    or p_room_code is null or p_winner_team not in (0,1)
    or p_score0<0 or p_score1<0 or jsonb_typeof(p_players)<>'array'
    or jsonb_array_length(p_players)<>4 then
   raise exception 'INVALID_LEAGUE_RESULT';
 end if;

 -- Serialize retries by match ID even when concurrent callers target different rooms.
 perform pg_advisory_xact_lock(hashtextextended('league-match:'||p_match_id,0));

 select * into f from public.hokm_league_fixtures
 where room_code=p_room_code for update;
 if not found then return jsonb_build_object('ok',true,'leagueFixture',false); end if;
 select * into h from public.hokm_league_fixture_hands where match_id=p_match_id;
 if found then
   if h.fixture_id<>f.id or h.winner_team<>p_winner_team
      or h.team0_score<>p_score0 or h.team1_score<>p_score1 then
     raise exception 'MATCH_ID_PAYLOAD_CONFLICT';
   end if;
   return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id,'handsPlayed',f.hands_played);
 end if;
 if f.status<>'playing' or f.team0_id is null or f.team1_id is null
    or f.hands_played>=f.hands_required then raise exception 'FIXTURE_NOT_READY'; end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;
 select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if (select count(distinct nullif(x->>'user_id',''))
     from jsonb_array_elements(p_players) x
     where coalesce((x->>'is_bot')::boolean,false)=false)<>4
    or exists(select 1 from jsonb_array_elements(p_players) x
      where coalesce((x->>'is_bot')::boolean,false)=true
      or nullif(x->>'user_id','') not in
       (t0.captain_id,t0.partner_id,t1.captain_id,t1.partner_id)) then
   raise exception 'LEAGUE_PLAYER_MISMATCH';
 end if;
 insert into public.hokm_league_fixture_hands
  (match_id,fixture_id,winner_team,team0_score,team1_score,result)
 values(p_match_id,f.id,p_winner_team,p_score0,p_score1,
  coalesce((select result from public.hokm_match_history where id=p_match_id),'{}'::jsonb));
 next_played:=f.hands_played+1;
 next0:=f.team0_hands_won+case when p_winner_team=0 then 1 else 0 end;
 next1:=f.team1_hands_won+case when p_winner_team=1 then 1 else 0 end;
 total0:=coalesce(f.home_score,0)+case when f.home_team=f.team0_id then p_score0 else p_score1 end;
 total1:=coalesce(f.away_score,0)+case when f.away_team=f.team1_id then p_score1 else p_score0 end;
 final_winner:=case when next_played>=f.hands_required
   then case when next0>next1 then 0 else 1 end else null end;
 update public.hokm_league_fixtures set hands_played=next_played,
  team0_hands_won=next0,team1_hands_won=next1,home_score=total0,away_score=total1,
  status=case when final_winner is null then 'playing' else 'finished' end,
  match_id=case when final_winner is null then match_id else p_match_id end,
  finished_at=case when final_winner is null then null else now() end
 where id=f.id;
 if final_winner is not null then
   -- Lock team rows in a deterministic order to avoid cross-fixture deadlocks.
   perform 1 from public.hokm_league_teams
    where id in (f.team0_id,f.team1_id) order by id for update;
   update public.hokm_league_teams set played=played+1,
    goals_for=goals_for+case when f.home_team=f.team0_id then total0 else total1 end,
    goals_against=goals_against+case when f.home_team=f.team0_id then total1 else total0 end,
    wins=wins+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 1 else 0 end,
    losses=losses+case when id=case when final_winner=0 then f.team1_id else f.team0_id end then 1 else 0 end,
    points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 0 end,
    updated_at=now() where id in (f.team0_id,f.team1_id);
   -- Serialize the season-completion check after all fixture/team writes.
   perform 1 from public.hokm_league_seasons where id=f.season_id for update;
   if not exists(select 1 from public.hokm_league_fixtures
      where season_id=f.season_id and status<>'finished' and id<>f.id) then
     update public.hokm_league_seasons set status='completed',completed_at=now()
      where id=f.season_id;
     perform public.hokm_league_payout_champion(f.season_id);
   end if;
 end if;
 return jsonb_build_object('ok',true,'leagueFixture',true,'fixtureId',f.id,
  'handsPlayed',next_played,'handsRequired',f.hands_required,
  'finished',final_winner is not null,'winnerTeam',final_winner);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_register_team(p_captain text, p_partner text, p_name text, p_logo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.hokm_league_seasons%rowtype;t public.hokm_league_teams%rowtype;n integer;fee bigint;
begin
 select * into s from public.hokm_league_seasons where status='registration' order by created_at desc limit 1 for update;
 if not found then raise exception 'LEAGUE_CLOSED';end if;
 if p_captain is null or p_partner is null or p_captain=p_partner then raise exception 'INVALID_TEAM';end if;
 if not exists(select 1 from public.hokm_user_follows where follower_id=p_partner and following_id=p_captain) then raise exception 'PARTNER_MUST_FOLLOW_CAPTAIN';end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME';end if;
 if p_logo is not null and (length(p_logo)>200000 or p_logo !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO';end if;
 if exists(select 1 from public.hokm_league_teams where season_id=s.id and (captain_id in (p_captain,p_partner) or partner_id in (p_captain,p_partner))) then raise exception 'PLAYER_ALREADY_REGISTERED';end if;
 select count(*) into n from public.hokm_league_teams where season_id=s.id;if n>=s.max_teams then raise exception 'LEAGUE_FULL';end if;
 fee:=s.entry_fee_per_team;
 if fee>0 then perform public.hokm_apply_coin_delta(p_captain,-fee,'league_entry','هزینه ورود تیم به لیگ حکم',p_captain);end if;
 insert into public.hokm_league_teams(season_id,captain_id,partner_id,team_name,logo_url,ready,entry_paid)
 values(s.id,p_captain,p_partner,trim(p_name),p_logo,true,true) returning * into t;
 update public.hokm_league_seasons set prize_pool=prize_pool+fee where id=s.id;
 return jsonb_build_object('teamId',t.id,'seasonId',s.id,'teamName',t.team_name,'teamsRegistered',n+1,'teamsRequired',s.max_teams,'entryFeePerTeam',fee,'teamEntryFee',fee,'prizePool',s.prize_pool+fee);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_room_join(p_room_code text, p_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;v_seat integer;v_existing public.hokm_room_members%rowtype;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;
 if not found or f.status not in ('scheduled','playing') then raise exception 'LEAGUE_FIXTURE_UNAVAILABLE';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if p_user_id=t0.captain_id then v_seat:=0;elsif p_user_id=t0.partner_id then v_seat:=2;elsif p_user_id=t1.captain_id then v_seat:=1;elsif p_user_id=t1.partner_id then v_seat:=3;else raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 perform 1 from public.hokm_rooms where code=p_room_code and is_open=true for update;if not found then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then
  if v_existing.member_type='player' and v_existing.seat=v_seat then return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');end if;
  if v_existing.member_type='spectator' then
   if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=v_seat and m.user_id<>p_user_id) then raise exception 'LEAGUE_SEAT_CONFLICT';end if;
   update public.hokm_room_members set member_type='player',seat=v_seat where room_code=p_room_code and user_id=p_user_id;
   return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player','upgraded',true);
  end if;
  raise exception 'LEAGUE_SEAT_CONFLICT';
 end if;
 if (select count(*) from public.hokm_room_members where room_code=p_room_code)>=20 then raise exception 'ROOM_CHAT_FULL';end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,'player');
 return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_start(p_season uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ids uuid[];n integer;slots integer;rounds_per_leg integer;legs integer;r integer;i integer;a uuid;b uuid;tmp uuid;home uuid;away uuid;fixture_count integer:=0;s public.hokm_league_seasons%rowtype;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_REGISTRABLE';end if;
 select array_agg(id order by created_at,id) into ids from public.hokm_league_teams where season_id=p_season and ready=true;
 n:=coalesce(array_length(ids,1),0);
 if n<s.min_teams then raise exception 'LEAGUE_NEEDS_MORE_TEAMS';end if;
 if n>s.max_teams or n<2 then raise exception 'LEAGUE_EXCEEDS_MAX_TEAMS';end if;
 legs:=case when s.format='single_round_robin' then 1 else 2 end;slots:=case when n%2=0 then n else n+1 end;
 if n%2=1 then ids:=array_append(ids,null::uuid);end if;
 rounds_per_leg:=slots-1;
 update public.hokm_league_seasons set status='active',started_at=now(),ends_at=now()+make_interval(hours=>s.duration_hours) where id=p_season;
 for r in 1..(rounds_per_leg*legs) loop
  for i in 1..(slots/2) loop
   a:=ids[i];b:=ids[slots+1-i];
   if a is not null and b is not null then
    if r<=rounds_per_leg then home:=a;away:=b;else home:=b;away:=a;end if;
    insert into public.hokm_league_fixtures(season_id,round_no,leg,home_team,away_team,team0_id,team1_id,hands_required,scheduled_at)
    values(p_season,r,case when r<=rounds_per_leg then 1 else 2 end,home,away,a,b,s.hands_per_match,now()+make_interval(mins=>((r-1)*s.match_interval_minutes)));
    fixture_count:=fixture_count+1;
   end if;
  end loop;
  tmp:=ids[slots];for i in reverse slots..3 loop ids[i]:=ids[i-1];end loop;ids[2]:=tmp;
 end loop;
 return jsonb_build_object('seasonId',p_season,'rounds',rounds_per_leg*legs,'fixtures',fixture_count,'teams',n,'handsPerMatch',s.hands_per_match,'endsAt',now()+make_interval(hours=>s.duration_hours));
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_start_due()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s record;started integer:=0;completed integer:=0;result jsonb;
begin
 for s in select id from public.hokm_league_seasons where status='active' and ends_at is not null and ends_at<=now() order by ends_at for update skip locked loop
  update public.hokm_league_fixtures set status='postponed' where season_id=s.id and status='scheduled';
  update public.hokm_rooms r set is_open=false,updated_at=now() from public.hokm_league_fixtures f
   where f.season_id=s.id and f.status='postponed' and f.room_code=r.code;
  if not exists(select 1 from public.hokm_league_fixtures where season_id=s.id and status<>'finished') then
   update public.hokm_league_seasons set status='completed',completed_at=now() where id=s.id;
   perform public.hokm_league_payout_champion(s.id);completed:=completed+1;
  end if;
 end loop;
 for s in select x.id from public.hokm_league_seasons x where x.status='registration' and x.auto_start=true
  and ((x.registration_deadline is not null and x.registration_deadline<=now()) or (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.max_teams)
  and (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.min_teams
  order by x.created_at for update skip locked loop
  begin result:=public.hokm_league_start(s.id);started:=started+1;
  exception when others then raise warning 'league_auto_start_failed % %',s.id,sqlerrm;end;
 end loop;
 return jsonb_build_object('started',started,'completed',completed);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_league_update_team(p_user text, p_team uuid, p_name text, p_logo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare t hokm_league_teams%rowtype;
begin
 update hokm_league_teams t set team_name=coalesce(nullif(trim(p_name),''),t.team_name),logo_url=case when p_logo is null then t.logo_url else p_logo end,updated_at=now()
 from hokm_league_seasons s where t.id=p_team and t.season_id=s.id and s.status='registration' and t.captain_id=p_user returning t.* into t;
 if not found then raise exception 'TEAM_NOT_EDITABLE'; end if;
 if length(t.team_name) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME'; end if;
 if t.logo_url is not null and (length(t.logo_url)>200000 or t.logo_url !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO'; end if;
 return jsonb_build_object('teamId',t.id,'teamName',t.team_name,'logoUrl',t.logo_url);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_record_match(p_match_id text, p_room_code text, p_winner_team integer, p_result jsonb, p_players jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_player jsonb; v_count integer; v_existing jsonb; v_room text; v_team integer;
begin
 if p_match_id is null or length(p_match_id)<8 or length(p_match_id)>80
   or p_winner_team is null or p_winner_team not in (0,1) then raise exception 'invalid_match'; end if;
 if jsonb_typeof(p_players)<>'array' or jsonb_array_length(p_players)<>4 then raise exception 'invalid_players'; end if;
 if exists(select 1 from jsonb_array_elements(p_players) x
   where coalesce((x->>'seat')::int,-1) not between 0 and 3
   or coalesce((x->>'team')::int,-1) not in (0,1)
   or (x->>'team')::int<>(x->>'seat')::int%2
   or coalesce((x->>'is_bot')::boolean,false)<>(nullif(x->>'user_id','') is null)
   or coalesce((x->>'score')::int,0)<0) then raise exception 'invalid_match_player'; end if;
 select count(distinct (x->>'seat')::int),count(distinct nullif(x->>'user_id',''))
 into v_count,v_team from jsonb_array_elements(p_players) x;
 if v_count<>4 or v_team<>(select count(*) from jsonb_array_elements(p_players) x where nullif(x->>'user_id','') is not null)
 then raise exception 'invalid_match_seats_or_duplicate_users'; end if;
 select result,room_code,winner_team into v_existing,v_room,v_team
 from public.hokm_match_history where id=p_match_id for update;
 if found then
  if v_existing<>coalesce(p_result,'{}'::jsonb) or v_room is distinct from p_room_code or v_team is distinct from p_winner_team
  then raise exception 'match_id_payload_conflict'; end if;
  select count(*) into v_count from public.hokm_match_players where match_id=p_match_id;
  if v_count<>4 or exists(
   select 1 from jsonb_array_elements(p_players) x
   left join public.hokm_match_players mp on mp.match_id=p_match_id and mp.seat=(x->>'seat')::int
   where mp.match_id is null or mp.user_id is distinct from nullif(x->>'user_id','')
   or mp.team<>(x->>'team')::int or mp.score<>coalesce((x->>'score')::int,0)
   or mp.is_bot<>coalesce((x->>'is_bot')::boolean,false)
  ) then raise exception 'match_id_player_conflict'; end if;
  return jsonb_build_object('ok',true,'duplicate',true,'match_id',p_match_id);
 end if;
 insert into public.hokm_match_history(id,room_code,winner_team,result,ended_at)
 values(p_match_id,p_room_code,p_winner_team,coalesce(p_result,'{}'::jsonb),now());
 for v_player in select value from jsonb_array_elements(p_players) loop
  insert into public.hokm_match_players(match_id,user_id,seat,team,score,is_bot)
  values(p_match_id,nullif(v_player->>'user_id',''),(v_player->>'seat')::int,
   (v_player->>'team')::int,coalesce((v_player->>'score')::int,0),
   coalesce((v_player->>'is_bot')::boolean,false));
  if nullif(v_player->>'user_id','') is not null then
   insert into public.hokm_player_stats(user_id,matches_played,wins,losses,total_score,kot_wins,updated_at)
   values(v_player->>'user_id',1,
    case when (v_player->>'team')::int=p_winner_team then 1 else 0 end,
    case when (v_player->>'team')::int<>p_winner_team then 1 else 0 end,
    coalesce((v_player->>'score')::int,0),
    case when (v_player->>'team')::int=p_winner_team and p_result->>'kot'='true' then 1 else 0 end,now())
   on conflict(user_id) do update set
    matches_played=hokm_player_stats.matches_played+1,
    wins=hokm_player_stats.wins+excluded.wins,
    losses=hokm_player_stats.losses+excluded.losses,
    total_score=hokm_player_stats.total_score+excluded.total_score,
    kot_wins=hokm_player_stats.kot_wins+excluded.kot_wins,
    updated_at=now();
  end if;
 end loop;
 return jsonb_build_object('ok',true,'duplicate',false,'match_id',p_match_id);
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_record_room_match(p_match_id text, p_room_code text, p_winner_team smallint, p_result jsonb, p_participants jsonb, p_coin_transfers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_room public.hokm_rooms%rowtype; v_count int; v_total bigint;
begin
 if p_match_id is null or length(p_match_id)<8 or length(p_match_id)>100 then raise exception 'invalid_match_id'; end if;
 if p_winner_team not in (0,1) then raise exception 'invalid_winner_team'; end if;
 if jsonb_typeof(p_participants)<>'array' or jsonb_array_length(p_participants)<>4 then raise exception 'invalid_participants'; end if;
 if jsonb_typeof(p_coin_transfers)<>'array' or jsonb_array_length(p_coin_transfers)>500 then raise exception 'invalid_coin_transfers'; end if;
 select * into v_room from public.hokm_rooms where code=upper(p_room_code) for update;
 if not found then raise exception 'room_not_found'; end if;
 select count(distinct (x->>'seat')) into v_count from jsonb_array_elements(p_participants) x
 where (x->>'seat') ~ '^[0-3]$' and (x->>'team') in ('0','1') and length(coalesce(x->>'username','')) between 1 and 32;
 if v_count<>4 then raise exception 'invalid_participant_seats'; end if;
 select coalesce(sum(greatest(0,(x->>'amount')::bigint)),0) into v_total from jsonb_array_elements(p_coin_transfers) x
 where (x->>'amount') ~ '^[0-9]{1,15}$';
 insert into public.hokm_room_matches(match_id,room_code,finished_at,status,winner_team,result,participants,coin_transfers,total_coins_moved)
 values(p_match_id,upper(p_room_code),now(),'finished',p_winner_team,coalesce(p_result,'{}'),p_participants,p_coin_transfers,v_total)
 on conflict(match_id) do nothing;
 if not found then return jsonb_build_object('ok',true,'duplicate',true); end if;
 insert into public.hokm_room_match_players(match_id,user_id,username_snapshot,seat,team,outcome,score,coins_received,coins_sent)
 select p_match_id,nullif(x->>'user_id',''),coalesce(x->>'username','بازیکن'),(x->>'seat')::smallint,
 (x->>'team')::smallint,case when (x->>'team')::smallint=p_winner_team then 'winner' else 'loser' end,
 coalesce((x->>'score')::int,0),coalesce((x->>'coins_received')::bigint,0),coalesce((x->>'coins_sent')::bigint,0)
 from jsonb_array_elements(p_participants) x;
 return jsonb_build_object('ok',true,'duplicate',false,'totalCoinsMoved',v_total);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_register_user(p_id text, p_username text, p_display_name text, p_password_hash text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  insert into public.hokm_users(id, username, display_name, password_hash)
  values (p_id, lower(p_username), p_display_name, p_password_hash);
  insert into public.hokm_wallets(user_id, balance) values (p_id, 1000);
  insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason)
  values (replace(gen_random_uuid()::text,'-',''),p_id,1000,1000,'signup_bonus','هدیه اولیه ثبت‌نام');
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_reject_orphan_room_action(p_owner_token text, p_room_code text, p_action_row_id bigint, p_reason text DEFAULT 'room_state_not_found'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$'
 or p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_action_row_id is null or p_action_row_id<1
 or p_reason not in ('room_state_not_found','player_not_in_restored_room') then
  raise exception 'INVALID_ORPHAN_ACTION_REJECTION';
 end if;
 if not exists(select 1 from public.hokm_runtime_store where singleton=true and owner_token=p_owner_token and lease_until>now()) then
  return jsonb_build_object('rejected',false,'reason','RUNTIME_LEASE_LOST');
 end if;
 update public.hokm_room_actions set processed_at=now(),result=jsonb_build_object('status','rejected','reason',p_reason)
 where id=p_action_row_id and room_code=p_room_code and processed_at is null;
 get diagnostics v_count=row_count;
 return jsonb_build_object('rejected',v_count=1,'duplicate',v_count=0);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_reserve_game_fees(p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e jsonb; n integer; d integer; b bigint;
  balances jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events)<1
     or jsonb_array_length(p_events)>4 then raise exception 'invalid_fee_batch'; end if;
  select count(distinct x->>'eventId'),count(distinct x->>'userId')
    into n,d from jsonb_array_elements(p_events) x;
  if n<>jsonb_array_length(p_events) or d<>jsonb_array_length(p_events) or exists (
    select 1 from jsonb_array_elements(p_events) x
    where length(coalesce(x->>'eventId','')) not between 12 and 100
       or coalesce(x->>'userId','')=''
       or coalesce(x->>'kind','')<>'game_fee'
       or coalesce((x->>'amount')::bigint,0)>=0
       or (x->>'amount')::bigint < -100000000
  ) then raise exception 'invalid_fee_event'; end if;

  -- Serialize identical event IDs before checking the ledger so concurrent retries
  -- return the stored balance instead of racing on the unique event constraint.
  perform pg_advisory_xact_lock(hashtextextended(x.id,0))
    from (select distinct value->>'eventId' as id
          from jsonb_array_elements(p_events) value order by 1) x;

  select count(*) into d from public.hokm_fee_events f
  join jsonb_array_elements(p_events) x on f.event_id=x->>'eventId';
  if d>0 then
    if d<>jsonb_array_length(p_events) or exists (
      select 1 from public.hokm_fee_events f
      join jsonb_array_elements(p_events) x on f.event_id=x->>'eventId'
      where f.user_id<>x->>'userId' or f.amount<>(x->>'amount')::bigint
         or f.kind<>x->>'kind'
    ) then raise exception 'fee_payload_mismatch'; end if;
    for e in select value from jsonb_array_elements(p_events) loop
      select balance into b from public.hokm_wallets where user_id=e->>'userId';
      if not found then raise exception 'wallet_not_found'; end if;
      balances:=balances||jsonb_build_object(e->>'userId',b);
    end loop;
    return jsonb_build_object('ok',true,'duplicate',true,'balances',balances);
  end if;
  if exists (
    select 1 from public.hokm_game_events g
    join jsonb_array_elements(p_events) x on g.event_id=x->>'eventId'
  ) then raise exception 'legacy_fee_event_without_payload'; end if;

  for e in select value from jsonb_array_elements(p_events) order by value->>'userId' loop
    select balance into b from public.hokm_wallets
    where user_id=e->>'userId' for update;
    if not found then raise exception 'wallet_not_found'; end if;
    if b+(e->>'amount')::bigint<0 then raise exception 'insufficient_balance'; end if;
  end loop;

  for e in select value from jsonb_array_elements(p_events) loop
    insert into public.hokm_fee_events(event_id,user_id,amount,kind)
    values(e->>'eventId',e->>'userId',(e->>'amount')::bigint,'game_fee');
    insert into public.hokm_game_events(event_id,user_id,event_kind)
    values(e->>'eventId',e->>'userId','game_fee');
    update public.hokm_wallets set balance=balance+(e->>'amount')::bigint,updated_at=now()
    where user_id=e->>'userId' returning balance into b;
    insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason)
    values(replace(gen_random_uuid()::text,'-',''),e->>'userId',
      (e->>'amount')::bigint,b,'game_fee',left(coalesce(e->>'reason','ورودی بازی حکم'),120));
    balances:=balances||jsonb_build_object(e->>'userId',b);
  end loop;
  return jsonb_build_object('ok',true,'duplicate',false,'balances',balances);
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_room_join(p_room_code text, p_user_id text, p_member_type text DEFAULT 'player'::text, p_preferred_seat integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_room public.hokm_rooms%rowtype;v_seat integer;v_count integer;v_existing public.hokm_room_members%rowtype;v_fixture text;
begin
 if p_member_type not in ('player','spectator','host') then raise exception 'INVALID_MEMBER_TYPE';end if;
 if p_preferred_seat is not null and p_preferred_seat not between 0 and 3 then raise exception 'INVALID_SEAT';end if;
 select * into v_room from public.hokm_rooms where code=p_room_code;
 if not found or not v_room.is_open then raise exception 'ROOM_UNAVAILABLE';end if;
 v_fixture:=coalesce(v_room.rules->>'leagueFixtureId','');
 if p_member_type='player' and v_fixture<>'' then return public.hokm_league_room_join(p_room_code,p_user_id);end if;
 if p_member_type='spectator' and v_fixture<>'' and not exists(
  select 1 from public.hokm_league_fixtures f join public.hokm_league_teams t on t.id in (f.team0_id,f.team1_id)
  where f.id::text=v_fixture and (t.captain_id=p_user_id or t.partner_id=p_user_id)
 ) then raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 select * into v_room from public.hokm_rooms where code=p_room_code for update;
 if not found or not v_room.is_open then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then
  if p_member_type='player' and v_existing.member_type='spectator' then
   select count(*) into v_count from public.hokm_room_members where room_code=p_room_code and member_type='player';if v_count>=4 then raise exception 'ROOM_FULL';end if;
   if p_preferred_seat is not null then if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=p_preferred_seat and m.user_id<>p_user_id) then raise exception 'ROOM_SEAT_UNAVAILABLE';end if;v_seat:=p_preferred_seat;
   else select s into v_seat from generate_series(0,3) s where not exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=s) order by s limit 1;end if;
   update public.hokm_room_members set member_type='player',seat=v_seat where room_code=p_room_code and user_id=p_user_id;return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player','upgraded',true);
  end if;return jsonb_build_object('ok',true,'seat',v_existing.seat,'memberType',v_existing.member_type);
 end if;
 select count(*) into v_count from public.hokm_room_members where room_code=p_room_code;if v_count>=20 then raise exception 'ROOM_CHAT_FULL';end if;
 if p_member_type='player' then
  select count(*) into v_count from public.hokm_room_members where room_code=p_room_code and member_type='player';if v_count>=4 then raise exception 'ROOM_FULL';end if;
  if p_preferred_seat is not null then if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=p_preferred_seat) then raise exception 'ROOM_SEAT_UNAVAILABLE';end if;v_seat:=p_preferred_seat;
  else select s into v_seat from generate_series(0,3) s where not exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=s) order by s limit 1;end if;
 else v_seat:=null;end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,p_member_type);
 return jsonb_build_object('ok',true,'seat',v_seat,'memberType',p_member_type);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_room_leave(p_room_code text, p_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 delete from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 return jsonb_build_object('ok',true);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_claim(p_owner_token text, p_lease_seconds integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.hokm_runtime_store%rowtype;
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_lease_seconds not between 10 and 60 then raise exception 'INVALID_RUNTIME_LEASE'; end if;
  select * into v from public.hokm_runtime_store where singleton=true for update;
  if v.lease_until is not null and v.lease_until>now() and v.owner_token<>p_owner_token then
    return jsonb_build_object('claimed',false,'leaseUntil',v.lease_until,'revision',v.revision);
  end if;
  update public.hokm_runtime_store set owner_token=p_owner_token,lease_until=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
    where singleton=true returning * into v;
  return jsonb_build_object('claimed',true,'runtimeData',v.runtime_data,'revision',v.revision,'leaseUntil',v.lease_until);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_commit_room_action(p_owner_token text, p_room_code text, p_action_row_id bigint, p_runtime_snapshot jsonb, p_room_state jsonb, p_result jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_revision bigint;v_version bigint;v_action public.hokm_room_actions%rowtype;
begin
 if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$'
 or p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_action_row_id is null or p_action_row_id<1
 or jsonb_typeof(p_runtime_snapshot)<>'object' or pg_column_size(p_runtime_snapshot)>8388608
 or jsonb_typeof(p_room_state)<>'object' or pg_column_size(p_room_state)>262144
 or jsonb_typeof(coalesce(p_result,'{}'::jsonb))<>'object' or pg_column_size(coalesce(p_result,'{}'::jsonb))>8192
 then raise exception 'INVALID_RUNTIME_ACTION_COMMIT'; end if;
 select * into v_action from public.hokm_room_actions
 where id=p_action_row_id and room_code=p_room_code for update;
 if not found then raise exception 'ROOM_ACTION_NOT_FOUND'; end if;
 if v_action.processed_at is not null then
  return jsonb_build_object('committed',true,'duplicate',true,'version',v_action.state_version);
 end if;
 update public.hokm_runtime_store
 set runtime_data=jsonb_set(runtime_data,'{hub_snapshot}',p_runtime_snapshot,true),
 revision=revision+1,updated_at=now()
 where singleton=true and owner_token=p_owner_token and lease_until>now()
 returning revision into v_revision;
 if not found then return jsonb_build_object('committed',false,'reason','RUNTIME_LEASE_LOST'); end if;
 update public.hokm_rooms set state=p_room_state,state_version=state_version+1,updated_at=now()
 where code=p_room_code and engine_owner=p_owner_token and engine_lease_until>now()
 returning state_version into v_version;
 if not found then raise exception 'ROOM_ENGINE_LEASE_LOST'; end if;
 update public.hokm_room_actions set processed_at=now(),state_version=v_version,result=coalesce(p_result,'{}'::jsonb)
 where id=p_action_row_id and room_code=p_room_code and processed_at is null;
 return jsonb_build_object('committed',true,'duplicate',false,'version',v_version,'revision',v_revision);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_release(p_owner_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.hokm_runtime_store set owner_token=null,lease_until=null,updated_at=now()
    where singleton=true and owner_token=p_owner_token;
  return found;
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_renew(p_owner_token text, p_lease_seconds integer DEFAULT 30)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_lease_seconds not between 10 and 60 then raise exception 'INVALID_RUNTIME_LEASE'; end if;
  update public.hokm_runtime_store set lease_until=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
    where singleton=true and owner_token=p_owner_token and lease_until>now();
  return found;
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_store_put(p_owner_token text, p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_revision bigint;
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_key not in ('hub_snapshot','reports')
     or p_value is null or pg_column_size(p_value)>8388608 then raise exception 'INVALID_RUNTIME_WRITE'; end if;
  update public.hokm_runtime_store
    set runtime_data=jsonb_set(runtime_data,array[p_key],p_value,true),revision=revision+1,updated_at=now()
    where singleton=true and owner_token=p_owner_token and lease_until>now()
    returning revision into v_revision;
  if not found then return jsonb_build_object('saved',false,'reason','RUNTIME_LEASE_LOST'); end if;
  return jsonb_build_object('saved',true,'revision',v_revision);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_runtime_takeover(p_owner_token text, p_lease_seconds integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.hokm_runtime_store%rowtype;
begin
 if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$'
    or p_lease_seconds not between 10 and 60 then
  raise exception 'INVALID_RUNTIME_LEASE';
 end if;
 select * into v from public.hokm_runtime_store
 where singleton=true for update;
 if not found then raise exception 'RUNTIME_STORE_MISSING'; end if;
 update public.hokm_runtime_store
 set owner_token=p_owner_token,
     lease_until=now()+make_interval(secs=>p_lease_seconds),
     updated_at=now()
 where singleton=true
 returning * into v;
 return jsonb_build_object(
  'claimed',true,'runtimeData',v.runtime_data,
  'revision',v.revision,'leaseUntil',v.lease_until
 );
end;
$function$;


CREATE OR REPLACE FUNCTION public.hokm_submit_room_action(p_room_code text, p_user_id text, p_action_id text, p_action_type text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_id bigint;v_inserted integer;v_existing_type text;v_existing_payload jsonb;
begin
 if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_user_id is null or length(p_user_id)>64
 or p_action_id is null or p_action_id !~ '^[A-Za-z0-9_-]{12,80}$'
 or p_action_type not in ('ready','start','vote','chat','pm','coinreq','report','trump','play')
 or jsonb_typeof(coalesce(p_payload,'{}'::jsonb))<>'object'
 or pg_column_size(coalesce(p_payload,'{}'::jsonb))>16384 then
  raise exception 'INVALID_ROOM_ACTION';
 end if;
 perform 1 from public.hokm_rooms where code=p_room_code for update;
 if not found then raise exception 'ROOM_UNAVAILABLE'; end if;
 if not exists(select 1 from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id and member_type in ('player','host')) then
  raise exception 'ROOM_MEMBERSHIP_REQUIRED';
 end if;
 insert into public.hokm_room_actions(room_code,user_id,action_id,action_type,payload)
 values(p_room_code,p_user_id,p_action_id,p_action_type,coalesce(p_payload,'{}'::jsonb))
 on conflict(room_code,user_id,action_id) do nothing;
 get diagnostics v_inserted=row_count;
 select id,action_type,payload into v_id,v_existing_type,v_existing_payload
 from public.hokm_room_actions where room_code=p_room_code and user_id=p_user_id and action_id=p_action_id;
 if v_inserted=0 and (v_existing_type<>p_action_type or v_existing_payload<>coalesce(p_payload,'{}'::jsonb)) then
  raise exception 'ROOM_ACTION_ID_CONFLICT';
 end if;
 return jsonb_build_object('ok',true,'actionId',p_action_id,'sequence',v_id,'duplicate',v_inserted=0);
end; $function$;


CREATE OR REPLACE FUNCTION public.hokm_transfer_coins(p_transfer_id text, p_sender_id text, p_recipient_id text, p_amount bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare sb bigint; rb bigint; old public.hokm_coin_transfers%rowtype;
begin
 if length(coalesce(p_transfer_id,'')) not between 12 and 100 or coalesce(p_sender_id,'')='' or coalesce(p_recipient_id,'')='' or p_sender_id=p_recipient_id or p_amount<=0 or p_amount>100000000 then raise exception 'invalid_coin_transfer'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_transfer_id,0));
 select * into old from public.hokm_coin_transfers where transfer_id=p_transfer_id;
 if found then
  if old.sender_id<>p_sender_id or old.recipient_id<>p_recipient_id or old.amount<>p_amount then raise exception 'transfer_payload_mismatch'; end if;
  select balance into sb from public.hokm_wallets where user_id=p_sender_id;
  select balance into rb from public.hokm_wallets where user_id=p_recipient_id;
  return jsonb_build_object('ok',true,'duplicate',true,'senderBalance',sb,'recipientBalance',rb);
 end if;
 perform 1 from public.hokm_wallets where user_id in (p_sender_id,p_recipient_id) order by user_id for update;
 if (select count(*) from public.hokm_wallets where user_id in (p_sender_id,p_recipient_id))<>2 then raise exception 'wallet_not_found'; end if;
 select balance into sb from public.hokm_wallets where user_id=p_sender_id;
 if sb<p_amount then raise exception 'insufficient_balance'; end if;
 insert into public.hokm_coin_transfers(transfer_id,sender_id,recipient_id,amount) values(p_transfer_id,p_sender_id,p_recipient_id,p_amount);
 update public.hokm_wallets set balance=balance-p_amount,updated_at=now() where user_id=p_sender_id returning balance into sb;
 update public.hokm_wallets set balance=balance+p_amount,updated_at=now() where user_id=p_recipient_id returning balance into rb;
 insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason)
 values(replace(gen_random_uuid()::text,'-',''),p_sender_id,-p_amount,sb,'gift_sent','هدیه سکه به بازیکن دیگر'),(replace(gen_random_uuid()::text,'-',''),p_recipient_id,p_amount,rb,'gift_received','دریافت هدیه سکه');
 return jsonb_build_object('ok',true,'duplicate',false,'senderBalance',sb,'recipientBalance',rb);
end; $function$;

