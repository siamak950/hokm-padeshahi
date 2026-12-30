create table if not exists public.hokm_theme_releases (
 id uuid primary key default gen_random_uuid(),
 version bigint not null unique check(version between 1 and 9223372036854775807),
 title text not null check(length(title) between 1 and 100),
 notes text not null default '' check(length(notes)<=2000),
 css text not null default '' check(length(css)<=40000),
 ui jsonb not null default '{}'::jsonb check(jsonb_typeof(ui)='object'),
 status text not null default 'draft' check(status in ('draft','published','paused','archived')),
 created_by text not null references public.hokm_users(id) on delete restrict,
 created_at timestamptz not null default now(),
 published_at timestamptz
);
create unique index if not exists hokm_one_published_theme_release
 on public.hokm_theme_releases(status) where status='published';
create table if not exists public.hokm_theme_installs (
 user_id text not null references public.hokm_users(id) on delete cascade,
 version bigint not null,
 installed_at timestamptz not null default now(),
 primary key(user_id,version)
);
create index if not exists hokm_theme_installs_version_idx
 on public.hokm_theme_installs(version,installed_at desc);
alter table public.hokm_theme_releases enable row level security;
alter table public.hokm_theme_installs enable row level security;
revoke all on public.hokm_theme_releases from public,anon,authenticated;
revoke all on public.hokm_theme_installs from public,anon,authenticated;
grant select,insert,update on public.hokm_theme_releases to service_role;
grant select,insert on public.hokm_theme_installs to service_role;
create or replace function public.hokm_publish_theme_release(p_release_id uuid,p_admin_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_role text; r public.hokm_theme_releases%rowtype;
begin
 select role into v_role from public.hokm_users where id=p_admin_id;
 if v_role is distinct from 'admin' then raise exception 'admin_required'; end if;
 select * into r from public.hokm_theme_releases where id=p_release_id for update;
 if not found then raise exception 'theme_release_not_found'; end if;
 update public.hokm_theme_releases set status='archived' where status='published';
 update public.hokm_theme_releases set status='published',published_at=now() where id=p_release_id;
 return jsonb_build_object('ok',true,'id',r.id,'version',r.version);
end; $$;
revoke all on function public.hokm_publish_theme_release(uuid,text) from public,anon,authenticated;
grant execute on function public.hokm_publish_theme_release(uuid,text) to service_role;
