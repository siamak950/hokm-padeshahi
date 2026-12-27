create table if not exists public.hokm_room_chests (
  room_code text primary key,
  owner_id text not null references public.hokm_users(id) on delete restrict,
  balance bigint not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.hokm_room_chest_ledger (
  event_id text primary key check (length(event_id) between 12 and 100),
  room_code text not null references public.hokm_room_chests(room_code) on delete restrict,
  actor_id text not null references public.hokm_users(id) on delete restrict,
  amount bigint not null check (amount > 0 and amount <= 100000000),
  balance_after bigint not null check (balance_after >= 0),
  kind text not null check (kind = 'deposit'),
  created_at timestamptz not null default now()
);
create index if not exists hokm_room_chest_ledger_room_created_idx on public.hokm_room_chest_ledger(room_code,created_at desc);
alter table public.hokm_room_chests enable row level security;
alter table public.hokm_room_chest_ledger enable row level security;
revoke all on public.hokm_room_chests,public.hokm_room_chest_ledger from anon,authenticated;
grant select,insert,update on public.hokm_room_chests to service_role;
grant select,insert on public.hokm_room_chest_ledger to service_role;
create or replace function public.hokm_deposit_room_chest(p_event_id text,p_room_code text,p_actor_id text,p_owner_id text,p_amount bigint)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_old public.hokm_room_chest_ledger%rowtype;v_balance bigint;v_wallet bigint;
begin
 if length(coalesce(p_event_id,'')) not between 12 and 100 or length(coalesce(p_room_code,'')) not between 3 and 16 or coalesce(p_actor_id,'')='' or coalesce(p_owner_id,'')='' or p_actor_id<>p_owner_id or p_amount<=0 or p_amount>100000000 then raise exception 'invalid_room_chest_deposit';end if;
 perform pg_advisory_xact_lock(hashtextextended('room-chest:'||p_room_code,0));
 perform pg_advisory_xact_lock(hashtextextended('room-chest-event:'||p_event_id,0));
 select * into v_old from public.hokm_room_chest_ledger where event_id=p_event_id;
 if found then
  if v_old.room_code<>p_room_code or v_old.actor_id<>p_actor_id or v_old.amount<>p_amount or v_old.kind<>'deposit' then raise exception 'room_chest_event_mismatch';end if;
  select balance into v_balance from public.hokm_room_chests where room_code=p_room_code;
  select balance into v_wallet from public.hokm_wallets where user_id=p_actor_id;
  return jsonb_build_object('ok',true,'duplicate',true,'chestBalance',v_balance,'walletBalance',v_wallet);
 end if;
 insert into public.hokm_room_chests(room_code,owner_id,balance) values(p_room_code,p_owner_id,0) on conflict(room_code) do nothing;
 select balance into v_balance from public.hokm_room_chests where room_code=p_room_code and owner_id=p_owner_id for update;
 if not found then raise exception 'room_chest_owner_mismatch';end if;
 select balance into v_wallet from public.hokm_wallets where user_id=p_actor_id for update;
 if not found then raise exception 'wallet_not_found';end if;
 if v_wallet<p_amount then raise exception 'insufficient_balance';end if;
 update public.hokm_wallets set balance=balance-p_amount,updated_at=now() where user_id=p_actor_id returning balance into v_wallet;
 update public.hokm_room_chests set balance=balance+p_amount,updated_at=now() where room_code=p_room_code returning balance into v_balance;
 insert into public.hokm_coin_ledger(id,user_id,amount,balance_after,kind,reason,actor_id) values(replace(gen_random_uuid()::text,'-',''),p_actor_id,-p_amount,v_wallet,'room_chest_deposit','واریز به صندوق اتاق '||p_room_code,p_actor_id);
 insert into public.hokm_room_chest_ledger(event_id,room_code,actor_id,amount,balance_after,kind) values(p_event_id,p_room_code,p_actor_id,p_amount,v_balance,'deposit');
 return jsonb_build_object('ok',true,'duplicate',false,'chestBalance',v_balance,'walletBalance',v_wallet);
end;$$;
revoke all on function public.hokm_deposit_room_chest(text,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.hokm_deposit_room_chest(text,text,text,text,bigint) to service_role;