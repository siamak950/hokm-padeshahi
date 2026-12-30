-- RECOVERED APPLICATION RPC DEFINITIONS FOR SELF-HOSTED POSTGRESQL
-- Exact definitions recovered from checked-in migrations.
-- Functions only: tables/columns must exist in the reviewed baseline first.
-- Role grants below target the private local role hokm_app.
-- Do not apply to the existing hosted production database.

-- Source: supabase/migrations/20261230150000_add_idempotent_coin_requests.sql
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

revoke all on function public.hokm_resolve_coin_request(uuid,text,boolean,text) from public;
grant execute on function public.hokm_resolve_coin_request(uuid,text,boolean,text) to hokm_app;

-- Source: final definition from supabase/migrations/20261230190000_add_theme_release_targets.sql
-- This supersedes the earlier definition in 20261230180000.
create or replace function public.hokm_publish_theme_release(p_release_id uuid,p_admin_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_role text; r public.hokm_theme_releases%rowtype;
begin
 perform pg_advisory_xact_lock(hashtext('hokm_theme_release_publish'));
 select role into v_role from public.hokm_users where id=p_admin_id;
 if v_role is distinct from 'admin' then raise exception 'admin_required'; end if;
 select * into r from public.hokm_theme_releases where id=p_release_id for update;
 if not found then raise exception 'theme_release_not_found'; end if;
 update public.hokm_theme_releases set status='archived' where status='published' and (r.target='both' or target='both' or target=r.target);
 update public.hokm_theme_releases set status='published',published_at=now() where id=p_release_id;
 return jsonb_build_object('ok',true,'id',r.id,'version',r.version,'target',r.target);
end; $$;

revoke all on function public.hokm_publish_theme_release(uuid,text) from public;
grant execute on function public.hokm_publish_theme_release(uuid,text) to hokm_app;
