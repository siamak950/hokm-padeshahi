alter table public.hokm_theme_releases add column if not exists target text not null default 'both';
do $$
begin
 if not exists (select 1 from pg_constraint where conname='hokm_theme_releases_target_check') then
  alter table public.hokm_theme_releases add constraint hokm_theme_releases_target_check check(target in ('players','vps','both'));
 end if;
end $$;
drop index if exists public.hokm_one_published_theme_release;
create unique index if not exists hokm_one_published_theme_release_per_target on public.hokm_theme_releases(target) where status='published';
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
revoke all on function public.hokm_publish_theme_release(uuid,text) from public,anon,authenticated;
grant execute on function public.hokm_publish_theme_release(uuid,text) to service_role;
