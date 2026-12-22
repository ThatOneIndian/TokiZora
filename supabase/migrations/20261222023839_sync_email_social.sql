-- ============================================================================
-- Tokizora Calendar (時空) — 0002: Provider Import/Sync, Email-to-Calendar, Social
-- ============================================================================
-- Additive migration on top of 20261222023615_initial_schema.sql. Design: docs/SYNC.md
-- sections 8 (provider import & sync matrix), 9 (email to calendar) and
-- 10 (friends & shared calendars). Reference DDL only: NOT wired to a live
-- Supabase project, no OAuth, no edge functions.
--
-- What 0001 already provides (NOT duplicated here):
--   * connected_accounts  : one row per linked provider account; credentials
--                           live in Supabase Vault via `vault_secret_id`.
--   * calendars           : a Tokizora layer; provider cursors (google_sync_token,
--                           ms_delta_link, caldav_ctag), push-channel metadata.
--   * calendar_items      : `external_id`, `ical_uid`, `etag` are the per-account
--                           mapping (unique per (calendar_id, external_id)).
--   * sync_outbox         : the 5s-debounced outbox; only flushed ops go out.
--
-- What this file adds:
--   A. Provider sync gaps   : CalDAV sync-token + server URL, webhook secret hashes,
--                             calendar_subscriptions (ICS feeds), import_batches,
--                             item_provenance.
--   B. Email to calendar    : inbound_email_addresses, inbound_email_drafts.
--   C. Social               : hoshizora_profiles, friendships, calendar_members,
--                             calendar_invites, member_calendar_settings, plus
--                             additive member policies on calendars/calendar_items.
--
-- Conventions reused from 0001: RLS enabled on every table, policies
-- `TO authenticated` using `(select auth.uid())`, explicit FK indexes, the
-- `public.set_updated_at()` trigger, tenant composite FKs `(col, user_id)`.
-- Secrets: tokens are stored ONLY as SHA-256 hex hashes; provider OAuth tokens,
-- app passwords and secret feed URLs are referenced by Supabase Vault id.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Helper: role rank + membership check (SECURITY DEFINER to avoid RLS recursion)
-- ----------------------------------------------------------------------------
-- The calendar owner (calendars.user_id) is an implicit 'owner' member, so a
-- calendar never needs a self-row in calendar_members. Role rank:
--   free_busy 1 < viewer 2 < editor 3 < owner 4.
-- STABLE + SET search_path = '' per Supabase guidance. EXECUTE is revoked from
-- PUBLIC/anon; only authenticated may call it. The function reads
-- calendar_members/calendars as the function owner (bypassing RLS), which is
-- what lets policies on those same tables call it without infinite recursion.

CREATE OR REPLACE FUNCTION public.calendar_role_rank(p_role text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_role
    WHEN 'free_busy' THEN 1
    WHEN 'viewer'    THEN 2
    WHEN 'editor'    THEN 3
    WHEN 'owner'     THEN 4
    ELSE 99
  END;
$$;

-- ----------------------------------------------------------------------------
-- A1. Provider sync gaps on 0001 tables (additive columns only)
-- ----------------------------------------------------------------------------
-- CalDAV (iCloud, Fastmail, Nextcloud, generic): RFC 6578 sync-token and the
-- account-level server URL (principal discovery root). Credentials (app
-- password) stay in Vault via connected_accounts.vault_secret_id.
-- Webhook authenticity: Google `X-Goog-Channel-Token` and Microsoft
-- `clientState` are secrets echoed back by the provider; store hashes only.

ALTER TABLE public.connected_accounts
  ADD COLUMN caldav_server_url text,
  ADD COLUMN read_only boolean NOT NULL DEFAULT false;

ALTER TABLE public.calendars
  ADD COLUMN caldav_sync_token text,
  ADD COLUMN google_channel_token_hash text
    CHECK (google_channel_token_hash IS NULL OR google_channel_token_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN ms_client_state_hash text
    CHECK (ms_client_state_hash IS NULL OR ms_client_state_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN full_resync_requested_at timestamptz;

COMMENT ON COLUMN public.connected_accounts.vault_secret_id IS
  'Supabase Vault secret id (OAuth refresh token / CalDAV app password). Never store the secret itself in this table.';

-- ----------------------------------------------------------------------------
-- A2. Calendar subscriptions (Tier 1: read-only webcal / ICS feeds)
-- ----------------------------------------------------------------------------
-- A subscription feeds exactly one Tokizora layer (calendars row) that MUST be
-- `is_read_only`. Feed URLs often embed a secret token (e.g. Google "secret
-- address in iCal format"), so the full URL lives in Vault.

CREATE TABLE public.calendar_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  url_vault_secret_id uuid NOT NULL,
  display_host text NOT NULL,
  poll_interval_min integer NOT NULL DEFAULT 60
    CHECK (poll_interval_min BETWEEN 15 AND 1440),
  http_etag text,
  http_last_modified text,
  content_sha256 text
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'error')),
  consecutive_failures integer NOT NULL DEFAULT 0
    CHECK (consecutive_failures >= 0),
  last_error text,
  last_polled_at timestamptz,
  next_poll_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendar_subscriptions_calendar_user_fk
    FOREIGN KEY (calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT calendar_subscriptions_calendar_uq UNIQUE (user_id, calendar_id)
);

COMMENT ON COLUMN public.calendar_subscriptions.url_vault_secret_id IS
  'Supabase Vault secret id holding the full feed URL (may embed a secret token). display_host is the only non-secret part.';

CREATE INDEX calendar_subscriptions_user_id_idx
  ON public.calendar_subscriptions (user_id);

CREATE INDEX calendar_subscriptions_due_idx
  ON public.calendar_subscriptions (next_poll_at)
  WHERE status = 'active';

CREATE OR REPLACE FUNCTION public.enforce_subscription_calendar_read_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.calendars c
    WHERE c.id = NEW.calendar_id AND c.user_id = NEW.user_id AND c.is_read_only
  ) THEN
    RAISE EXCEPTION 'subscription layer must be a read-only calendar'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER calendar_subscriptions_read_only_layer
  BEFORE INSERT OR UPDATE OF calendar_id ON public.calendar_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_subscription_calendar_read_only();

CREATE TRIGGER set_calendar_subscriptions_updated_at
  BEFORE UPDATE ON public.calendar_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calendar_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendar_subscriptions_select_own
  ON public.calendar_subscriptions FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY calendar_subscriptions_insert_own
  ON public.calendar_subscriptions FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY calendar_subscriptions_update_own
  ON public.calendar_subscriptions FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY calendar_subscriptions_delete_own
  ON public.calendar_subscriptions FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- A3. Import batches + per-item provenance (Tier 0 .ics, Tier 1 feed, email)
-- ----------------------------------------------------------------------------
-- One import = one undoable core command = one import_batches row. Provenance
-- is sidecar data: it never travels into provider `description` fields.
-- Idempotency: UNIQUE (calendar_id, ical_uid, recurrence_id) means re-importing
-- the same UID into the same layer updates rather than duplicates.

CREATE TABLE public.import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  source text NOT NULL
    CHECK (source IN ('ics_file', 'ics_feed', 'email', 'share_target')),
  source_label text NOT NULL DEFAULT '',
  content_sha256 text
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  created_count integer NOT NULL DEFAULT 0 CHECK (created_count >= 0),
  updated_count integer NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
  skipped_count integer NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  undone_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT import_batches_id_user_uq UNIQUE (id, user_id),
  CONSTRAINT import_batches_calendar_user_fk
    FOREIGN KEY (calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX import_batches_user_id_idx ON public.import_batches (user_id);
CREATE INDEX import_batches_calendar_id_idx ON public.import_batches (calendar_id);

CREATE TRIGGER set_import_batches_updated_at
  BEFORE UPDATE ON public.import_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;

CREATE POLICY import_batches_select_own
  ON public.import_batches FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY import_batches_insert_own
  ON public.import_batches FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY import_batches_update_own
  ON public.import_batches FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY import_batches_delete_own
  ON public.import_batches FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE TABLE public.item_provenance (
  item_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  batch_id uuid,
  source text NOT NULL
    CHECK (source IN ('ics_file', 'ics_feed', 'email', 'share_target')),
  ical_uid text NOT NULL,
  recurrence_id text NOT NULL DEFAULT '',
  source_sequence integer,
  -- SHA-256 of the RFC 5322 Message-ID for email-derived items (never the id).
  message_id_hash text
    CHECK (message_id_hash IS NULL OR message_id_hash ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT item_provenance_pkey
    PRIMARY KEY (item_id, user_id),
  CONSTRAINT item_provenance_item_user_fk
    FOREIGN KEY (item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT item_provenance_calendar_user_fk
    FOREIGN KEY (calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT item_provenance_batch_user_fk
    FOREIGN KEY (batch_id, user_id)
    REFERENCES public.import_batches(id, user_id)
    ON DELETE SET NULL (batch_id),
  CONSTRAINT item_provenance_calendar_uid_uq
    UNIQUE (user_id, calendar_id, ical_uid, recurrence_id)
);

CREATE INDEX item_provenance_user_id_idx ON public.item_provenance (user_id);
CREATE INDEX item_provenance_batch_id_idx ON public.item_provenance (batch_id);

ALTER TABLE public.item_provenance ENABLE ROW LEVEL SECURITY;

CREATE POLICY item_provenance_select_own
  ON public.item_provenance FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY item_provenance_insert_own
  ON public.item_provenance FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY item_provenance_update_own
  ON public.item_provenance FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY item_provenance_delete_own
  ON public.item_provenance FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- B1. Inbound email addresses (forwarding address `add+<token>@in.tokizora...`)
-- ----------------------------------------------------------------------------
-- The token is shown once at creation; only its SHA-256 is stored, so a
-- database leak cannot be turned into a mail-injection capability. Rotation =
-- revoke + create. The inbound worker uses the service role (bypasses RLS).

CREATE TABLE public.inbound_email_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL
    CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint text NOT NULL DEFAULT ''
    CHECK (char_length(token_hint) <= 6),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  sender_policy text NOT NULL DEFAULT 'verified_only'
    CHECK (sender_policy IN ('verified_only', 'allow_list')),
  allowed_senders text[] NOT NULL DEFAULT '{}',
  max_message_bytes integer NOT NULL DEFAULT 10485760
    CHECK (max_message_bytes BETWEEN 1024 AND 26214400),
  daily_limit integer NOT NULL DEFAULT 50
    CHECK (daily_limit BETWEEN 1 AND 500),
  llm_extraction_opt_in boolean NOT NULL DEFAULT false,
  llm_opt_in_at timestamptz,
  received_count integer NOT NULL DEFAULT 0 CHECK (received_count >= 0),
  last_received_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT inbound_email_addresses_id_user_uq UNIQUE (id, user_id),
  CONSTRAINT inbound_email_addresses_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT inbound_email_addresses_revoked_chk
    CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  CONSTRAINT inbound_email_addresses_llm_opt_in_chk
    CHECK (NOT llm_extraction_opt_in OR llm_opt_in_at IS NOT NULL)
);

-- At most one active forwarding address per user.
CREATE UNIQUE INDEX inbound_email_addresses_one_active_uidx
  ON public.inbound_email_addresses (user_id)
  WHERE status = 'active';

CREATE INDEX inbound_email_addresses_user_id_idx
  ON public.inbound_email_addresses (user_id);

CREATE TRIGGER set_inbound_email_addresses_updated_at
  BEFORE UPDATE ON public.inbound_email_addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.inbound_email_addresses ENABLE ROW LEVEL SECURITY;

CREATE POLICY inbound_email_addresses_select_own
  ON public.inbound_email_addresses FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_addresses_insert_own
  ON public.inbound_email_addresses FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_addresses_update_own
  ON public.inbound_email_addresses FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_addresses_delete_own
  ON public.inbound_email_addresses FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- B2. Inbound email drafts (pending confirmation; never silently on the calendar)
-- ----------------------------------------------------------------------------
-- Raw email is processed in memory and discarded. Only the extracted draft
-- (CalendarItem-shaped JSON in core camelCase) and minimal provenance are kept.
-- Drafts are NOT calendar_items, so they never enter sync_outbox or a provider
-- until the user confirms (client then runs createItem).

CREATE TABLE public.inbound_email_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  address_id uuid,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'dismissed', 'expired')),
  parser text NOT NULL
    CHECK (parser IN ('imip', 'json_ld', 'nlp', 'llm', 'share_target')),
  imip_method text
    CHECK (imip_method IS NULL OR imip_method IN ('REQUEST', 'CANCEL', 'PUBLISH', 'REPLY')),
  draft jsonb NOT NULL
    CHECK (jsonb_typeof(draft) = 'object'),
  confidence smallint NOT NULL DEFAULT 50
    CHECK (confidence BETWEEN 0 AND 100),
  sender_address text NOT NULL DEFAULT '',
  message_id_hash text NOT NULL
    CHECK (message_id_hash ~ '^[0-9a-f]{64}$'),
  draft_index smallint NOT NULL DEFAULT 0 CHECK (draft_index >= 0),
  ical_uid text,
  confirmed_item_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT inbound_email_drafts_address_user_fk
    FOREIGN KEY (address_id, user_id)
    REFERENCES public.inbound_email_addresses(id, user_id)
    ON DELETE SET NULL (address_id),
  CONSTRAINT inbound_email_drafts_confirmed_item_user_fk
    FOREIGN KEY (confirmed_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE SET NULL (confirmed_item_id),
  -- Same email delivered twice (retry, double forward) never double-drafts.
  CONSTRAINT inbound_email_drafts_message_uq
    UNIQUE (user_id, message_id_hash, draft_index)
);

CREATE INDEX inbound_email_drafts_user_id_idx
  ON public.inbound_email_drafts (user_id);
CREATE INDEX inbound_email_drafts_address_id_idx
  ON public.inbound_email_drafts (address_id);
CREATE INDEX inbound_email_drafts_confirmed_item_id_idx
  ON public.inbound_email_drafts (confirmed_item_id);
CREATE INDEX inbound_email_drafts_pending_idx
  ON public.inbound_email_drafts (user_id, received_at DESC)
  WHERE status = 'pending';
CREATE INDEX inbound_email_drafts_expiry_idx
  ON public.inbound_email_drafts (expires_at);

CREATE TRIGGER set_inbound_email_drafts_updated_at
  BEFORE UPDATE ON public.inbound_email_drafts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.inbound_email_drafts ENABLE ROW LEVEL SECURITY;

CREATE POLICY inbound_email_drafts_select_own
  ON public.inbound_email_drafts FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_drafts_insert_own
  ON public.inbound_email_drafts FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_drafts_update_own
  ON public.inbound_email_drafts FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY inbound_email_drafts_delete_own
  ON public.inbound_email_drafts FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- Retention: schedule with pg_cron / a Supabase cron edge function (service
-- role only; not callable by app roles).
CREATE OR REPLACE FUNCTION public.purge_expired_inbound_drafts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.inbound_email_drafts
  WHERE expires_at < pg_catalog.now()
     OR (status IN ('confirmed', 'dismissed', 'expired')
         AND resolved_at < pg_catalog.now() - interval '7 days');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_inbound_drafts() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- C1. Hoshizora identity (suite-wide profile + handle)
-- ----------------------------------------------------------------------------
-- One profile/handle per auth user, shared across Tokizora, Xpenzes and
-- Kotonoha (same Supabase auth project). App-scoped data stays in app tables.
-- Visibility: own row, accepted friends, and pending counterparts. Strangers
-- resolve a handle only through find_profile_by_handle() (exact match,
-- discoverable profiles only), which prevents enumeration via SELECT.

CREATE TABLE public.hoshizora_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  handle text NOT NULL
    CHECK (handle ~ '^[a-z0-9_]{3,24}$'),
  display_name text NOT NULL DEFAULT ''
    CHECK (char_length(display_name) <= 80),
  avatar_url text,
  discoverable boolean NOT NULL DEFAULT true,
  home_time_zone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT hoshizora_profiles_handle_uq UNIQUE (handle)
);

CREATE TRIGGER set_hoshizora_profiles_updated_at
  BEFORE UPDATE ON public.hoshizora_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- C2. Friendships (one row per unordered pair)
-- ----------------------------------------------------------------------------
-- States: requested -> accepted | declined; accepted -> blocked; any -> blocked
-- by either party. "Removed" = row deleted. A blocked row is invisible to the
-- blocked party and only the blocker may delete (unblock) it.

CREATE TABLE public.friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  addressee_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'accepted', 'declined', 'blocked')),
  blocked_by uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT friendships_distinct_users_chk CHECK (requester_id <> addressee_id),
  CONSTRAINT friendships_blocked_by_chk CHECK (
    (status = 'blocked' AND blocked_by IN (requester_id, addressee_id))
    OR (status <> 'blocked' AND blocked_by IS NULL)
  )
);

-- Unordered-pair uniqueness: A->B and B->A can never both exist.
CREATE UNIQUE INDEX friendships_pair_uidx
  ON public.friendships (
    (LEAST(requester_id, addressee_id)),
    (GREATEST(requester_id, addressee_id))
  );

CREATE INDEX friendships_requester_id_idx ON public.friendships (requester_id);
CREATE INDEX friendships_addressee_id_idx ON public.friendships (addressee_id);
CREATE INDEX friendships_blocked_by_idx ON public.friendships (blocked_by);

CREATE OR REPLACE FUNCTION public.friendships_enforce_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
BEGIN
  IF NEW.requester_id <> OLD.requester_id OR NEW.addressee_id <> OLD.addressee_id THEN
    RAISE EXCEPTION 'friendship parties are immutable' USING ERRCODE = '23514';
  END IF;
  -- Service role (no JWT subject) is trusted to run maintenance transitions.
  IF v_uid IS NULL OR NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'requested' AND NEW.status IN ('accepted', 'declined') THEN
    IF v_uid <> OLD.addressee_id THEN
      RAISE EXCEPTION 'only the addressee may respond to a request' USING ERRCODE = '42501';
    END IF;
    NEW.responded_at := pg_catalog.now();
  ELSIF NEW.status = 'blocked' AND OLD.status <> 'blocked' THEN
    NEW.blocked_by := v_uid;
    NEW.responded_at := pg_catalog.now();
  ELSE
    RAISE EXCEPTION 'illegal friendship transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER friendships_enforce_transition_trg
  BEFORE UPDATE ON public.friendships
  FOR EACH ROW EXECUTE FUNCTION public.friendships_enforce_transition();

CREATE TRIGGER set_friendships_updated_at
  BEFORE UPDATE ON public.friendships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;

CREATE POLICY friendships_select_party
  ON public.friendships FOR SELECT TO authenticated
  USING (
    (select auth.uid()) IN (requester_id, addressee_id)
    AND (status <> 'blocked' OR blocked_by = (select auth.uid()))
  );

CREATE POLICY friendships_insert_requester
  ON public.friendships FOR INSERT TO authenticated
  WITH CHECK (
    requester_id = (select auth.uid())
    AND status = 'requested'
    AND blocked_by IS NULL
  );

-- Parties may update their own rows; the trigger enforces which transitions.
-- A blocked row can be updated only by the blocker (e.g. nothing but delete in
-- practice), so the blocked party cannot touch it even if they guessed the id.
CREATE POLICY friendships_update_party
  ON public.friendships FOR UPDATE TO authenticated
  USING (
    (select auth.uid()) IN (requester_id, addressee_id)
    AND (status <> 'blocked' OR blocked_by = (select auth.uid()))
  )
  WITH CHECK ((select auth.uid()) IN (requester_id, addressee_id));

CREATE POLICY friendships_delete_party
  ON public.friendships FOR DELETE TO authenticated
  USING (
    (select auth.uid()) IN (requester_id, addressee_id)
    AND (status <> 'blocked' OR blocked_by = (select auth.uid()))
  );

-- Profiles RLS (after friendships exists)
ALTER TABLE public.hoshizora_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY hoshizora_profiles_select_visible
  ON public.hoshizora_profiles FOR SELECT TO authenticated
  USING (
    (select auth.uid()) = user_id
    OR EXISTS (
      SELECT 1 FROM public.friendships f
      WHERE f.status IN ('accepted', 'requested')
        AND (
          (f.requester_id = (select auth.uid()) AND f.addressee_id = hoshizora_profiles.user_id)
          OR (f.addressee_id = (select auth.uid()) AND f.requester_id = hoshizora_profiles.user_id)
        )
    )
  );
CREATE POLICY hoshizora_profiles_insert_own
  ON public.hoshizora_profiles FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY hoshizora_profiles_update_own
  ON public.hoshizora_profiles FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY hoshizora_profiles_delete_own
  ON public.hoshizora_profiles FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- Exact-handle lookup for "add friend" (no enumeration). Rate-limit at the edge.
CREATE OR REPLACE FUNCTION public.find_profile_by_handle(p_handle text)
RETURNS TABLE (user_id uuid, handle text, display_name text, avatar_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.user_id, p.handle, p.display_name, p.avatar_url
  FROM public.hoshizora_profiles p
  WHERE (select auth.uid()) IS NOT NULL
    AND p.handle = pg_catalog.lower(p_handle)
    AND p.discoverable
    AND p.user_id <> (select auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.friendships f
      WHERE f.status = 'blocked'
        AND f.blocked_by = p.user_id
        AND (select auth.uid()) IN (f.requester_id, f.addressee_id)
    );
$$;

REVOKE ALL ON FUNCTION public.find_profile_by_handle(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_profile_by_handle(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- C3. Shared calendars: members
-- ----------------------------------------------------------------------------
-- A shared calendar IS a Tokizora layer (calendars row) owned by calendars.user_id
-- (implicit owner). Members are added ONLY through the SECURITY DEFINER invite
-- redemption functions below (no INSERT policy for app roles).

CREATE TABLE public.calendar_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id text NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL
    CHECK (role IN ('editor', 'viewer', 'free_busy')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendar_members_calendar_owner_fk
    FOREIGN KEY (calendar_id, owner_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT calendar_members_not_owner_chk CHECK (member_user_id <> owner_id),
  CONSTRAINT calendar_members_calendar_member_uq UNIQUE (owner_id, calendar_id, member_user_id)
);

CREATE INDEX calendar_members_calendar_id_idx ON public.calendar_members (calendar_id);
CREATE INDEX calendar_members_owner_id_idx ON public.calendar_members (owner_id);
CREATE INDEX calendar_members_member_user_id_idx ON public.calendar_members (member_user_id);
CREATE INDEX calendar_members_invited_by_idx ON public.calendar_members (invited_by);

CREATE OR REPLACE FUNCTION public.is_calendar_member(
  p_owner_id uuid,
  p_calendar_id text,
  p_min_role text DEFAULT 'viewer'
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM public.calendars c
      WHERE c.id = p_calendar_id
        AND c.user_id = p_owner_id
        AND c.user_id = (select auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.calendar_members m
      WHERE m.owner_id = p_owner_id
        AND m.calendar_id = p_calendar_id
        AND m.member_user_id = (select auth.uid())
        AND public.calendar_role_rank(m.role) >= public.calendar_role_rank(p_min_role)
    );
$$;

REVOKE ALL ON FUNCTION public.is_calendar_member(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_calendar_member(uuid, text, text) TO authenticated;

-- Provider-linked layers expose sync cursors and external ids; they can never
-- be shared. Only local-only Tokizora layers (connected_account_id IS NULL).
CREATE OR REPLACE FUNCTION public.calendar_members_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM public.calendars c
      WHERE c.id = NEW.calendar_id
        AND c.user_id = NEW.owner_id
        AND (c.connected_account_id IS NOT NULL OR c.is_read_only)
    ) THEN
      RAISE EXCEPTION 'only local, writable Tokizora layers can be shared'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.calendar_id <> OLD.calendar_id
       OR NEW.member_user_id <> OLD.member_user_id
       OR NEW.owner_id <> OLD.owner_id THEN
      RAISE EXCEPTION 'membership identity is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER calendar_members_guard_ins
  BEFORE INSERT ON public.calendar_members
  FOR EACH ROW EXECUTE FUNCTION public.calendar_members_guard();
CREATE TRIGGER calendar_members_guard_upd
  BEFORE UPDATE ON public.calendar_members
  FOR EACH ROW EXECUTE FUNCTION public.calendar_members_guard();

CREATE TRIGGER set_calendar_members_updated_at
  BEFORE UPDATE ON public.calendar_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calendar_members ENABLE ROW LEVEL SECURITY;

-- Everyone on a calendar (any role) can see who else is on it.
CREATE POLICY calendar_members_select_member
  ON public.calendar_members FOR SELECT TO authenticated
  USING (public.is_calendar_member(owner_id, calendar_id, 'free_busy'));

-- Owner changes roles.
CREATE POLICY calendar_members_update_owner
  ON public.calendar_members FOR UPDATE TO authenticated
  USING (public.is_calendar_member(owner_id, calendar_id, 'owner'))
  WITH CHECK (public.is_calendar_member(owner_id, calendar_id, 'owner'));

-- Owner removes anyone; a member can leave at any time.
CREATE POLICY calendar_members_delete_owner_or_self
  ON public.calendar_members FOR DELETE TO authenticated
  USING (
    public.is_calendar_member(owner_id, calendar_id, 'owner')
    OR member_user_id = (select auth.uid())
  );

-- ----------------------------------------------------------------------------
-- C4. Per-member subscription settings (private to each member)
-- ----------------------------------------------------------------------------

CREATE TABLE public.member_calendar_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id text NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  show_on_home boolean NOT NULL DEFAULT true,
  color_override text
    CHECK (color_override IS NULL OR color_override ~ '^#[0-9A-Fa-f]{6}$'),
  notifications text NOT NULL DEFAULT 'all'
    CHECK (notifications IN ('all', 'changes_only', 'none')),
  hide_from_busy boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT member_calendar_settings_calendar_owner_fk
    FOREIGN KEY (calendar_id, owner_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT member_calendar_settings_calendar_user_uq UNIQUE (owner_id, calendar_id, user_id)
);

CREATE INDEX member_calendar_settings_user_id_idx ON public.member_calendar_settings (user_id);
CREATE INDEX member_calendar_settings_calendar_id_idx ON public.member_calendar_settings (calendar_id);
CREATE INDEX member_calendar_settings_owner_id_idx ON public.member_calendar_settings (owner_id);

CREATE TRIGGER set_member_calendar_settings_updated_at
  BEFORE UPDATE ON public.member_calendar_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.member_calendar_settings ENABLE ROW LEVEL SECURITY;

-- Not even the calendar owner can read another member's settings.
CREATE POLICY member_calendar_settings_select_own
  ON public.member_calendar_settings FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY member_calendar_settings_insert_own
  ON public.member_calendar_settings FOR INSERT TO authenticated
  WITH CHECK (
    (select auth.uid()) = user_id
    AND public.is_calendar_member(owner_id, calendar_id, 'free_busy')
  );
CREATE POLICY member_calendar_settings_update_own
  ON public.member_calendar_settings FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY member_calendar_settings_delete_own
  ON public.member_calendar_settings FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- A removed/left member's local settings go with the membership.
CREATE OR REPLACE FUNCTION public.calendar_members_cleanup_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.member_calendar_settings
  WHERE owner_id = OLD.owner_id AND calendar_id = OLD.calendar_id
    AND user_id = OLD.member_user_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER calendar_members_cleanup_settings_trg
  AFTER DELETE ON public.calendar_members
  FOR EACH ROW EXECUTE FUNCTION public.calendar_members_cleanup_settings();

-- ----------------------------------------------------------------------------
-- C5. Calendar invites (friend invites + expiring link/email tokens)
-- ----------------------------------------------------------------------------
-- Link/email tokens are random (>= 128 bit) and stored only as SHA-256 hex.
-- Email invites store only a hash of the invitee address (the edge function
-- that sends the mail does not persist the address).

CREATE TABLE public.calendar_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id text NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL
    CHECK (kind IN ('friend', 'email', 'link')),
  role text NOT NULL
    CHECK (role IN ('editor', 'viewer', 'free_busy')),
  invitee_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  invitee_email_hash text
    CHECK (invitee_email_hash IS NULL OR invitee_email_hash ~ '^[0-9a-f]{64}$'),
  token_hash text
    CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 100),
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  revoked_at timestamptz,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendar_invites_calendar_owner_fk
    FOREIGN KEY (calendar_id, owner_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT calendar_invites_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT calendar_invites_kind_shape_chk CHECK (
    (kind = 'friend' AND invitee_user_id IS NOT NULL AND token_hash IS NULL)
    OR (kind IN ('email', 'link') AND token_hash IS NOT NULL AND invitee_user_id IS NULL)
  ),
  CONSTRAINT calendar_invites_use_count_chk CHECK (use_count <= max_uses),
  CONSTRAINT calendar_invites_expiry_chk CHECK (expires_at > created_at)
);

CREATE INDEX calendar_invites_calendar_id_idx ON public.calendar_invites (calendar_id);
CREATE INDEX calendar_invites_owner_id_idx ON public.calendar_invites (owner_id);
CREATE INDEX calendar_invites_invited_by_idx ON public.calendar_invites (invited_by);
CREATE INDEX calendar_invites_invitee_user_id_idx ON public.calendar_invites (invitee_user_id);
CREATE INDEX calendar_invites_accepted_by_idx ON public.calendar_invites (accepted_by);

CREATE TRIGGER set_calendar_invites_updated_at
  BEFORE UPDATE ON public.calendar_invites
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calendar_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendar_invites_select_owner_or_invitee
  ON public.calendar_invites FOR SELECT TO authenticated
  USING (
    public.is_calendar_member(owner_id, calendar_id, 'owner')
    OR invitee_user_id = (select auth.uid())
  );

-- Owner-only. A friend invite requires an accepted friendship with the invitee.
CREATE POLICY calendar_invites_insert_owner
  ON public.calendar_invites FOR INSERT TO authenticated
  WITH CHECK (
    public.is_calendar_member(owner_id, calendar_id, 'owner')
    AND invited_by = (select auth.uid())
    AND use_count = 0
    AND accepted_at IS NULL
    AND (
      kind <> 'friend'
      OR EXISTS (
        SELECT 1 FROM public.friendships f
        WHERE f.status = 'accepted'
          AND (
            (f.requester_id = (select auth.uid()) AND f.addressee_id = invitee_user_id)
            OR (f.addressee_id = (select auth.uid()) AND f.requester_id = invitee_user_id)
          )
      )
    )
  );

-- Owner may revoke / extend; the use counter is only moved by the functions.
CREATE POLICY calendar_invites_update_owner
  ON public.calendar_invites FOR UPDATE TO authenticated
  USING (public.is_calendar_member(owner_id, calendar_id, 'owner'))
  WITH CHECK (public.is_calendar_member(owner_id, calendar_id, 'owner'));

-- Owner deletes; an invited friend can decline (delete) their own invite.
CREATE POLICY calendar_invites_delete_owner_or_invitee
  ON public.calendar_invites FOR DELETE TO authenticated
  USING (
    public.is_calendar_member(owner_id, calendar_id, 'owner')
    OR invitee_user_id = (select auth.uid())
  );

-- Redeem a link/email token. Generic failure (no oracle for which condition
-- failed). The plaintext token never touches a table.
CREATE OR REPLACE FUNCTION public.redeem_calendar_invite(p_token text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_hash text;
  v_inv public.calendar_invites%ROWTYPE;
  v_inserted integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  v_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');

  SELECT * INTO v_inv FROM public.calendar_invites
  WHERE token_hash = v_hash FOR UPDATE;

  IF NOT FOUND
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.expires_at <= pg_catalog.now()
     OR v_inv.use_count >= v_inv.max_uses THEN
    RAISE EXCEPTION 'invite is not valid' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.owner_id = v_uid THEN
    RETURN v_inv.calendar_id;
  END IF;

  INSERT INTO public.calendar_members (calendar_id, owner_id, member_user_id, role, invited_by)
  VALUES (v_inv.calendar_id, v_inv.owner_id, v_uid, v_inv.role, v_inv.invited_by)
  ON CONFLICT (owner_id, calendar_id, member_user_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 1 THEN
    UPDATE public.calendar_invites
    SET use_count = use_count + 1, accepted_by = v_uid, accepted_at = pg_catalog.now()
    WHERE id = v_inv.id;
  END IF;
  RETURN v_inv.calendar_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_calendar_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_calendar_invite(text) TO authenticated;

-- Accept a direct friend invite addressed to the caller.
CREATE OR REPLACE FUNCTION public.accept_calendar_invite(p_invite_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_inv public.calendar_invites%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_inv FROM public.calendar_invites
  WHERE id = p_invite_id AND invitee_user_id = v_uid FOR UPDATE;

  IF NOT FOUND
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.accepted_at IS NOT NULL
     OR v_inv.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'invite is not valid' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.calendar_members (calendar_id, owner_id, member_user_id, role, invited_by)
  VALUES (v_inv.calendar_id, v_inv.owner_id, v_uid, v_inv.role, v_inv.invited_by)
  ON CONFLICT (owner_id, calendar_id, member_user_id) DO NOTHING;

  UPDATE public.calendar_invites
  SET use_count = 1, accepted_by = v_uid, accepted_at = pg_catalog.now()
  WHERE id = v_inv.id;
  RETURN v_inv.calendar_id;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_calendar_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_calendar_invite(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- C6. calendar_items: authorship, server revision, per-event visibility
-- ----------------------------------------------------------------------------
-- `revision` is server-assigned and bumped on every UPDATE (the ordering key for
-- last-writer-wins; see docs/SYNC.md section 10.6). `created_by` is set from the
-- JWT and immutable. user_id stays the TENANT (= calendar owner) so 0001's
-- composite FKs keep holding; authorship is `created_by`.

ALTER TABLE public.calendar_items
  ADD COLUMN created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN last_modified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
  ADD COLUMN visibility text NOT NULL DEFAULT 'default'
    CHECK (visibility IN ('default', 'private', 'busy_only'));

CREATE INDEX calendar_items_created_by_idx ON public.calendar_items (created_by);
CREATE INDEX calendar_items_last_modified_by_idx ON public.calendar_items (last_modified_by);

CREATE OR REPLACE FUNCTION public.calendar_items_track_authorship()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := coalesce(v_uid, NEW.created_by);
    NEW.last_modified_by := coalesce(v_uid, NEW.created_by);
    NEW.revision := 1;
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.last_modified_by := coalesce(v_uid, OLD.last_modified_by);
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER calendar_items_track_authorship_trg
  BEFORE INSERT OR UPDATE ON public.calendar_items
  FOR EACH ROW EXECUTE FUNCTION public.calendar_items_track_authorship();

-- Additive member policies (the 0001 owner policies are untouched).
-- Members see only 'default'-visibility items directly; 'private' and
-- 'busy_only' items are visible to their author and surface to others only as
-- busy blocks through calendar_busy_blocks(). free_busy members get NO direct
-- row access at all (rank 1 < viewer 2).
CREATE POLICY calendar_items_select_member
  ON public.calendar_items FOR SELECT TO authenticated
  USING (public.is_calendar_member(user_id, calendar_id, 'viewer'));

CREATE POLICY calendar_items_insert_member
  ON public.calendar_items FOR INSERT TO authenticated
  WITH CHECK (public.is_calendar_member(user_id, calendar_id, 'editor'));

CREATE POLICY calendar_items_update_member
  ON public.calendar_items FOR UPDATE TO authenticated
  USING (public.is_calendar_member(user_id, calendar_id, 'editor'))
  WITH CHECK (public.is_calendar_member(user_id, calendar_id, 'editor'));

CREATE POLICY calendar_items_delete_member
  ON public.calendar_items FOR DELETE TO authenticated
  USING (public.is_calendar_member(user_id, calendar_id, 'editor'));

-- RESTRICTIVE: ANDs with every permissive policy above (owner policies
-- included), so a private / busy-only event is hidden from everyone except its
-- author, the calendar owner included. Rows with no author (service-role
-- imports) stay visible.
CREATE POLICY calendar_items_visibility_author_only
  ON public.calendar_items
  AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (
    visibility = 'default'
    OR created_by IS NULL
    OR created_by = (select auth.uid())
  );

-- Members read the layer row (name/colour/tz) of calendars they belong to, any role.
CREATE POLICY calendars_select_member
  ON public.calendars FOR SELECT TO authenticated
  USING (public.is_calendar_member(user_id, id, 'free_busy'));

-- ----------------------------------------------------------------------------
-- C7. Busy blocks for free_busy members (and a safe view for everyone)
-- ----------------------------------------------------------------------------
-- Returns only time columns: no title, notes, location, checklist, buffers.
-- Includes private and busy_only events. Recurring masters/overrides are
-- returned unexpanded (rrule + exceptions) so the core engine expands them
-- inside the viewport window; `is_cancelled` lets it suppress overrides.

CREATE OR REPLACE FUNCTION public.calendar_busy_blocks(
  p_owner_id uuid,
  p_calendar_id text,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS TABLE (
  block_id text,
  time_mode text,
  start_utc timestamptz,
  end_utc timestamptz,
  start_local text,
  end_local text,
  origin_tz text,
  start_date date,
  end_date date,
  rrule text,
  recurrence_master_id text,
  original_start_utc timestamptz,
  is_cancelled boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT i.id, i.time_mode, i.start_utc, i.end_utc, i.start_local, i.end_local,
         i.origin_tz, i.start_date, i.end_date, i.rrule,
         i.recurrence_master_id, i.original_start_utc, i.is_cancelled
  FROM public.calendar_items i
  WHERE i.user_id = p_owner_id
    AND i.calendar_id = p_calendar_id
    AND public.is_calendar_member(p_owner_id, p_calendar_id, 'free_busy')
    AND i.item_kind = 'event'
    AND i.time_mode <> 'unscheduled'
    AND (
      i.rrule IS NOT NULL
      OR i.recurrence_master_id IS NOT NULL
      OR (i.time_mode = 'fixed_utc'
          AND i.start_utc < p_to AND i.end_utc >= p_from)
      OR (i.time_mode = 'floating_local'
          AND (i.start_local::timestamp AT TIME ZONE coalesce(i.origin_tz, 'UTC')) < p_to
          AND (i.end_local::timestamp AT TIME ZONE coalesce(i.origin_tz, 'UTC')) >= p_from)
      OR (i.time_mode = 'all_day'
          AND i.start_date <= (p_to AT TIME ZONE 'UTC')::date
          AND i.end_date >= (p_from AT TIME ZONE 'UTC')::date)
    );
$$;

REVOKE ALL ON FUNCTION public.calendar_busy_blocks(uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calendar_busy_blocks(uuid, text, timestamptz, timestamptz) TO authenticated;

-- Member roster with display info, without widening hoshizora_profiles RLS.
CREATE OR REPLACE FUNCTION public.calendar_member_roster(p_owner_id uuid, p_calendar_id text)
RETURNS TABLE (user_id uuid, role text, handle text, display_name text, avatar_url text, home_time_zone text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.user_id, u.role, p.handle, p.display_name, p.avatar_url, p.home_time_zone
  FROM (
    SELECT c.user_id AS user_id, 'owner'::text AS role
    FROM public.calendars c WHERE c.id = p_calendar_id AND c.user_id = p_owner_id
    UNION ALL
    SELECT m.member_user_id, m.role
    FROM public.calendar_members m
    WHERE m.owner_id = p_owner_id AND m.calendar_id = p_calendar_id
  ) u
  LEFT JOIN public.hoshizora_profiles p ON p.user_id = u.user_id
  WHERE public.is_calendar_member(p_owner_id, p_calendar_id, 'free_busy');
$$;

REVOKE ALL ON FUNCTION public.calendar_member_roster(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calendar_member_roster(uuid, text) TO authenticated;

-- Pre-flight for account deletion: shared calendars the caller owns that still
-- have other members. Ownership must be transferred (or the calendar deleted
-- for all, with notice) before the account can be removed. See docs/SYNC.md 10.9.
CREATE OR REPLACE FUNCTION public.shared_calendars_blocking_deletion()
RETURNS TABLE (calendar_id text, name text, member_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id, c.name, pg_catalog.count(m.id)
  FROM public.calendars c
  JOIN public.calendar_members m ON m.calendar_id = c.id AND m.owner_id = c.user_id
  WHERE c.user_id = (select auth.uid())
  GROUP BY c.id, c.name;
$$;

REVOKE ALL ON FUNCTION public.shared_calendars_blocking_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shared_calendars_blocking_deletion() TO authenticated;

-- ----------------------------------------------------------------------------
-- C8. Realtime (guarded: the publication exists on Supabase, not on bare Postgres)
-- ----------------------------------------------------------------------------
-- postgres_changes honours RLS, so members only receive rows they can SELECT.
-- Clients subscribe per calendar: filter `calendar_id=eq.<id>` (plus `user_id` client-side) (Realtime
-- filters cannot express a membership join).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.calendar_items;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.calendar_members;
  END IF;
END
$$;
