create table if not exists public.hokm_app_releases (
 id uuid primary key default gen_random_uuid(),
 version text not null unique check(version ~ '^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$'),
 title text not null check(length(title) between 1 and 100),
 notes text not null default '' check(length(notes)<=1000),
 payload jsonb not null check(jsonb_typeof(payload)='object' and payload ? 'themeId'),
 checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
 status text not null default 'archived' check(status in ('published','archived')),
 created_by text not null references public.hokm_users(id) on delete restrict,
 created_at timestamptz not null default now(),
 published_at timestamptz
);
create unique index if not exists hokm_app_releases_one_published_idx
 on public.hokm_app_releases(status) where status='published';
create table if not exists public.hokm_app_release_installs (
 release_id uuid not null references public.hokm_app_releases(id) on delete cascade,
 user_id text not null references public.hokm_users(id) on delete cascade,
 applied_at timestamptz not null default now(),
 primary key(release_id,user_id)
);
create index if not exists hokm_app_release_installs_user_idx
 on public.hokm_app_release_installs(user_id,applied_at desc);
alter table public.hokm_app_releases enable row level security;
alter table public.hokm_app_release_installs enable row level security;
revoke all on public.hokm_app_releases from public,anon,authenticated;
revoke all on public.hokm_app_release_installs from public,anon,authenticated;
grant select,insert,update,delete on public.hokm_app_releases to service_role;
grant select,insert,update,delete on public.hokm_app_release_installs to service_role;
create or replace function public.hokm_publish_app_release(
 p_admin_id text,p_version text,p_title text,p_notes text,p_payload jsonb,p_checksum text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_role text; r public.hokm_app_releases%rowtype;
begin
 select role into v_role from public.hokm_users where id=p_admin_id;
 if v_role is distinct from 'admin' then raise exception 'admin_required'; end if;
 if p_version !~ '^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$'
  or length(p_title) not between 1 and 100 or length(coalesce(p_notes,''))>1000
  or jsonb_typeof(p_payload)<>'object' or p_payload->>'themeId' not in ('base','royal','neon2','esteghlal','perspolis')
  or p_checksum !~ '^[a-f0-9]{64}$' then raise exception 'invalid_release'; end if;
 update public.hokm_app_releases set status='archived' where status='published';
 insert into public.hokm_app_releases(version,title,notes,payload,checksum,status,created_by,published_at)
 values(p_version,p_title,coalesce(p_notes,''),p_payload,p_checksum,'published',p_admin_id,now())
 returning * into r;
 return jsonb_build_object('ok',true,'release',to_jsonb(r));
end; $$;
create or replace function public.hokm_rollback_app_release(p_admin_id text,p_release_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_role text; r public.hokm_app_releases%rowtype;
begin
 select role into v_role from public.hokm_users where id=p_admin_id;
 if v_role is distinct from 'admin' then raise exception 'admin_required'; end if;
 select * into r from public.hokm_app_releases where id=p_release_id for update;
 if not found then raise exception 'release_not_found'; end if;
 update public.hokm_app_releases set status='archived' where status='published';
 update public.hokm_app_releases set status='published',published_at=now() where id=p_release_id returning * into r;
 return jsonb_build_object('ok',true,'release',to_jsonb(r));
end; $$;
revoke all on function public.hokm_publish_app_release(text,text,text,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.hokm_rollback_app_release(text,uuid) from public,anon,authenticated;
grant execute on function public.hokm_publish_app_release(text,text,text,text,jsonb,text) to service_role;
grant execute on function public.hokm_rollback_app_release(text,uuid) to service_role;
