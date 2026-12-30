-- Self-hosted additions required by node-api/server.js.
-- Apply after 11-selfhost-table-baseline.sql and 12-selfhost-functions-normalized.sql,
-- before 07-runtime-table-grants-and-policies.sql.
-- Private PostgreSQL only: the Node API's hokm_app role is the sole runtime caller.

CREATE TABLE IF NOT EXISTS public.hokm_coin_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id text NOT NULL REFERENCES public.hokm_users(id) ON DELETE RESTRICT,
 request_type text NOT NULL CHECK(request_type IN ('free','purchase')),
 amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 100000000),
 receipt_data text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 admin_user_id text REFERENCES public.hokm_users(id) ON DELETE RESTRICT,
 admin_reason text,
 ledger_balance_after bigint,
 created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,
 CHECK((request_type='purchase' AND receipt_data IS NOT NULL) OR (request_type='free' AND receipt_data IS NULL))
);
CREATE INDEX IF NOT EXISTS hokm_coin_requests_status_created_idx ON public.hokm_coin_requests(status,created_at DESC);
CREATE INDEX IF NOT EXISTS hokm_coin_requests_user_created_idx ON public.hokm_coin_requests(user_id,created_at DESC);
ALTER TABLE public.hokm_coin_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hokm_coin_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.hokm_resolve_coin_request(p_request_id uuid,p_admin_id text,p_approve boolean,p_reason text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.hokm_coin_requests%ROWTYPE; v_role text; v_balance bigint;
BEGIN
 SELECT role INTO v_role FROM public.hokm_users WHERE id=p_admin_id;
 IF v_role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'admin_required'; END IF;
 SELECT * INTO r FROM public.hokm_coin_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'coin_request_not_found'; END IF;
 IF r.status<>'pending' THEN
  RETURN jsonb_build_object('ok',true,'duplicate',true,'status',r.status,'balance',r.ledger_balance_after);
 END IF;
 IF p_approve THEN
  SELECT public.hokm_apply_coin_delta(p_user_id:=r.user_id,p_amount:=r.amount,p_kind:=CASE WHEN r.request_type='free' THEN 'admin_credit' ELSE 'purchase_credit' END,p_reason:=left(coalesce(nullif(p_reason,''),CASE WHEN r.request_type='free' THEN 'تأیید درخواست سکه رایگان' ELSE 'تأیید خرید سکه' END),160),p_actor_id:=p_admin_id) INTO v_balance;
  UPDATE public.hokm_coin_requests SET status='approved',admin_user_id=p_admin_id,admin_reason=left(coalesce(p_reason,''),300),ledger_balance_after=v_balance,resolved_at=now() WHERE id=p_request_id;
 ELSE
  UPDATE public.hokm_coin_requests SET status='rejected',admin_user_id=p_admin_id,admin_reason=left(coalesce(p_reason,''),300),resolved_at=now() WHERE id=p_request_id;
 END IF;
 RETURN jsonb_build_object('ok',true,'duplicate',false,'status',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,'balance',v_balance);
END; $$;
REVOKE ALL ON FUNCTION public.hokm_resolve_coin_request(uuid,text,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hokm_resolve_coin_request(uuid,text,boolean,text) TO hokm_app;

CREATE TABLE IF NOT EXISTS public.hokm_theme_releases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 version bigint NOT NULL UNIQUE CHECK(version BETWEEN 1 AND 9223372036854775807),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 notes text NOT NULL DEFAULT '' CHECK(length(notes)<=2000),
 css text NOT NULL DEFAULT '' CHECK(length(css)<=40000),
 ui jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(ui)='object'),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','paused','archived')),
 created_by text NOT NULL REFERENCES public.hokm_users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.hokm_theme_installs (
 user_id text NOT NULL REFERENCES public.hokm_users(id) ON DELETE CASCADE,
 version bigint NOT NULL,
 installed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,version)
);
CREATE INDEX IF NOT EXISTS hokm_theme_installs_version_idx ON public.hokm_theme_installs(version,installed_at DESC);
ALTER TABLE public.hokm_theme_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_theme_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hokm_theme_releases,public.hokm_theme_installs FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.hokm_theme_releases ADD COLUMN IF NOT EXISTS target text NOT NULL DEFAULT 'both';
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='hokm_theme_releases_target_check') THEN
  ALTER TABLE public.hokm_theme_releases ADD CONSTRAINT hokm_theme_releases_target_check CHECK(target IN ('players','vps','both'));
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS hokm_one_published_theme_release_per_target ON public.hokm_theme_releases(target) WHERE status='published';

CREATE OR REPLACE FUNCTION public.hokm_publish_theme_release(p_release_id uuid,p_admin_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text; r public.hokm_theme_releases%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('hokm_theme_release_publish'));
 SELECT role INTO v_role FROM public.hokm_users WHERE id=p_admin_id;
 IF v_role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'admin_required'; END IF;
 SELECT * INTO r FROM public.hokm_theme_releases WHERE id=p_release_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'theme_release_not_found'; END IF;
 UPDATE public.hokm_theme_releases SET status='archived' WHERE status='published' AND (r.target='both' OR target='both' OR target=r.target);
 UPDATE public.hokm_theme_releases SET status='published',published_at=now() WHERE id=p_release_id;
 RETURN jsonb_build_object('ok',true,'id',r.id,'version',r.version,'target',r.target);
END; $$;
REVOKE ALL ON FUNCTION public.hokm_publish_theme_release(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hokm_publish_theme_release(uuid,text) TO hokm_app;

-- hokm_app has only request creation/read and theme draft/release access through
-- the reviewed table grants in 07-runtime-table-grants-and-policies.sql.
