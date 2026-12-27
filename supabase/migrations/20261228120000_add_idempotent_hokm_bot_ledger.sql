create table if not exists public.hokm_bot_ledger (
 event_id text primary key, bot_id text not null references public.hokm_bot_seats(id) on delete restrict,
 amount bigint not null check(amount<>0), balance_after bigint not null check(balance_after>=0),
 kind text not null, reason text not null, created_at timestamptz not null default now()
);
create index if not exists hokm_bot_ledger_bot_created_idx on public.hokm_bot_ledger(bot_id,created_at desc);
alter table public.hokm_bot_seats enable row level security;
alter table public.hokm_bot_ledger enable row level security;
revoke all on public.hokm_bot_seats,public.hokm_bot_ledger from public,anon,authenticated;
grant select,insert,update on public.hokm_bot_seats to service_role;
grant select,insert on public.hokm_bot_ledger to service_role;
create or replace function public.hokm_apply_bot_ledger_batch(p_events jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e jsonb; v_event_id text; v_bot_id text; v_name text; v_initial bigint; v_amount bigint; v_kind text; v_reason text; v_balance bigint; v_old public.hokm_bot_ledger%rowtype; v_duplicate boolean:=false; v_balances jsonb:='{}'::jsonb;
begin
 if jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events)<1 or jsonb_array_length(p_events)>4 then raise exception 'invalid_bot_ledger_batch'; end if;
 for e in select value from jsonb_array_elements(p_events) loop
  v_event_id:=e->>'eventId'; v_bot_id:=e->>'botId'; v_name:=left(coalesce(e->>'displayName','ربات'),80); v_initial:=coalesce((e->>'initialBalance')::bigint,1000); v_amount:=(e->>'amount')::bigint; v_kind:=e->>'kind'; v_reason:=left(coalesce(e->>'reason','رویداد مالی ربات'),160);
  if v_event_id is null or length(v_event_id)<8 or length(v_event_id)>180 or v_bot_id is null or length(v_bot_id)<8 or length(v_bot_id)>100 or v_initial<0 or v_initial>1000000000 or v_amount=0 or abs(v_amount)>100000000 or v_kind not in ('game_fee','game_prize','game_refund','manager_fund') then raise exception 'invalid_bot_ledger_event'; end if;
  insert into public.hokm_bot_seats(id,display_name,coins) values(v_bot_id,v_name,v_initial) on conflict(id) do nothing;
  select coins into v_balance from public.hokm_bot_seats where id=v_bot_id for update;
  select * into v_old from public.hokm_bot_ledger where event_id=v_event_id;
  if found then
   if v_old.bot_id<>v_bot_id or v_old.amount<>v_amount or v_old.kind<>v_kind or v_old.reason<>v_reason then raise exception 'bot_ledger_event_conflict'; end if;
   v_duplicate:=true;
  else
   if v_balance+v_amount<0 then raise exception 'bot_insufficient_balance'; end if;
   v_balance:=v_balance+v_amount;
   update public.hokm_bot_seats set coins=v_balance,updated_at=now() where id=v_bot_id;
   insert into public.hokm_bot_ledger(event_id,bot_id,amount,balance_after,kind,reason) values(v_event_id,v_bot_id,v_amount,v_balance,v_kind,v_reason);
  end if;
  select coins into v_balance from public.hokm_bot_seats where id=v_bot_id;
  v_balances:=v_balances||jsonb_build_object(v_bot_id,v_balance);
 end loop;
 return jsonb_build_object('ok',true,'duplicate',v_duplicate,'balances',v_balances);
end; $$;
revoke all on function public.hokm_apply_bot_ledger_batch(jsonb) from public,anon,authenticated;
grant execute on function public.hokm_apply_bot_ledger_batch(jsonb) to service_role;
