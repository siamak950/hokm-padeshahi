create table if not exists public.hokm_coin_requests (
 id uuid primary key default gen_random_uuid(),
 user_id text not null references public.hokm_users(id) on delete restrict,
 request_type text not null check(request_type in ('free','purchase')),
 amount bigint not null check(amount between 1 and 100000000),
 receipt_data text,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 admin_user_id text references public.hokm_users(id) on delete restrict,
 admin_reason text,
 ledger_balance_after bigint,
 created_at timestamptz not null default now(),
 resolved_at timestamptz,
 check((request_type='purchase' and receipt_data is not null) or (request_type='free' and receipt_data is null))
);
create index if not exists hokm_coin_requests_status_created_idx on public.hokm_coin_requests(status,created_at desc);
create index if not exists hokm_coin_requests_user_created_idx on public.hokm_coin_requests(user_id,created_at desc);
alter table public.hokm_coin_requests enable row level security;
revoke all on public.hokm_coin_requests from public,anon,authenticated;
grant select,insert,update on public.hokm_coin_requests to service_role;
create or replace function public.hokm_resolve_coin_request(p_request_id uuid,p_admin_id text,p_approve boolean,p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.hokm_coin_requests%rowtype; v_role text; v_balance bigint;
begin
 select role into v_role from public.hokm_users where id=p_admin_id;
 if v_role is distinct from 'admin' then raise exception 'admin_required'; end if;
 select * into r from public.hokm_coin_requests where id=p_request_id for update;
 if not found then raise exception 'coin_request_not_found'; end if;
 if r.status<>'pending' then
  return jsonb_build_object('ok',true,'duplicate',true,'status',r.status,'balance',r.ledger_balance_after);
 end if;
 if p_approve then
  select public.hokm_apply_coin_delta(p_user_id:=r.user_id,p_amount:=r.amount,p_kind:=case when r.request_type='free' then 'admin_credit' else 'purchase_credit' end,p_reason:=left(coalesce(nullif(p_reason,''),case when r.request_type='free' then 'تأیید درخواست سکه رایگان' else 'تأیید خرید سکه' end),160),p_actor_id:=p_admin_id) into v_balance;
  update public.hokm_coin_requests set status='approved',admin_user_id=p_admin_id,admin_reason=left(coalesce(p_reason,''),300),ledger_balance_after=v_balance,resolved_at=now() where id=p_request_id;
 else
  update public.hokm_coin_requests set status='rejected',admin_user_id=p_admin_id,admin_reason=left(coalesce(p_reason,''),300),resolved_at=now() where id=p_request_id;
 end if;
 return jsonb_build_object('ok',true,'duplicate',false,'status',case when p_approve then 'approved' else 'rejected' end,'balance',v_balance);
end; $$;
revoke all on function public.hokm_resolve_coin_request(uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.hokm_resolve_coin_request(uuid,text,boolean,text) to service_role;
