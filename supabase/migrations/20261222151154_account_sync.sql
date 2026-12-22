-- ============================================================================
-- Account sync: one account's devices kept the same (docs/SYNC.md section 11)
-- ============================================================================
-- Every record of a calendar (item, layer, template, day note, ...) is one row
-- holding the core's own JSON, so a new field of the app needs no migration and
-- an older app never loses it. Merging happens on the devices
-- (`crates/tokizora-core/src/cloud.rs`); the server only orders writes and
-- refuses one that was made without knowing the latest.

-- One row per account. `revision` counts up with every record written, so
-- "everything above the last revision I saw" is all a device has to ask for.
-- It is also what devices listen to: small, and one event for each push.
CREATE TABLE public.sync_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.sync_records (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind ~ '^[a-zA-Z]{1,40}$'),
  id text NOT NULL CHECK (char_length(id) BETWEEN 1 AND 500),
  revision bigint NOT NULL,
  -- NULL: deleted. The row stays, so that devices that were offline hear of it.
  body jsonb CHECK (body IS NULL OR (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 1048576)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, id)
);

CREATE UNIQUE INDEX sync_records_user_revision_idx
  ON public.sync_records (user_id, revision);

ALTER TABLE public.sync_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_records ENABLE ROW LEVEL SECURITY;

-- Reading is direct; writing goes through sync_push only.
REVOKE ALL ON public.sync_accounts, public.sync_records FROM anon, authenticated;
GRANT SELECT ON public.sync_accounts, public.sync_records TO authenticated;

CREATE POLICY sync_accounts_select_own
  ON public.sync_accounts
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY sync_records_select_own
  ON public.sync_records
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- Takes `[{kind, id, baseRevision, body}]` and answers `[{kind, id, revision}]`
-- for the changes it took. One is left out when the record has another revision
-- by now than `baseRevision` (0: none, or deleted): the device fetches, merges
-- and tries again.
--
-- SECURITY DEFINER because the tables take no direct writes; it only ever
-- touches the caller's own rows.
CREATE FUNCTION public.sync_push(p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_revision bigint;
  v_change jsonb;
  v_body jsonb;
  v_current bigint;
  v_taken jsonb := '[]'::jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.jsonb_typeof(p_changes) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_array_length(p_changes) > 1000 THEN
    RAISE EXCEPTION 'expected an array of at most 1000 changes' USING ERRCODE = '22023';
  END IF;

  -- The row lock makes one account's pushes take turns until commit, so nobody
  -- can see a revision while a lower one is still to come.
  INSERT INTO public.sync_accounts (user_id) VALUES (v_user) ON CONFLICT (user_id) DO NOTHING;
  SELECT revision INTO v_revision FROM public.sync_accounts WHERE user_id = v_user FOR UPDATE;

  FOR v_change IN SELECT value FROM pg_catalog.jsonb_array_elements(p_changes) LOOP
    v_body := NULLIF(v_change -> 'body', 'null'::jsonb);
    SELECT revision INTO v_current
      FROM public.sync_records
      WHERE user_id = v_user AND kind = v_change ->> 'kind' AND id = v_change ->> 'id' AND body IS NOT NULL;
    v_current := COALESCE(v_current, 0);

    -- Deleting what is already gone is fine.
    IF v_current <> COALESCE((v_change ->> 'baseRevision')::bigint, 0)
       AND NOT (v_body IS NULL AND v_current = 0) THEN
      CONTINUE;
    END IF;

    -- One record the table refuses (too large, say) must not hold up the others.
    BEGIN
      INSERT INTO public.sync_records (user_id, kind, id, revision, body)
      VALUES (v_user, v_change ->> 'kind', v_change ->> 'id', v_revision + 1, v_body)
      ON CONFLICT (user_id, kind, id)
      DO UPDATE SET revision = EXCLUDED.revision, body = EXCLUDED.body, updated_at = pg_catalog.now();
    EXCEPTION WHEN check_violation OR not_null_violation THEN
      CONTINUE;
    END;
    v_revision := v_revision + 1;

    v_taken := v_taken || pg_catalog.jsonb_build_object(
      'kind', v_change ->> 'kind', 'id', v_change ->> 'id', 'revision', v_revision);
  END LOOP;

  UPDATE public.sync_accounts
    SET revision = v_revision, updated_at = pg_catalog.now()
    WHERE user_id = v_user AND revision <> v_revision;
  RETURN v_taken;
END;
$$;

-- "Delete account" in the apps: the signed-in user and, by cascade, everything
-- stored for them.
CREATE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  DELETE FROM auth.users WHERE id = auth.uid();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_push(jsonb), public.delete_my_account() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_push(jsonb), public.delete_my_account() TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sync_accounts;
  END IF;
END;
$$;
