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
