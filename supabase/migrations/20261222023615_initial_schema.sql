-- ============================================================================
-- Tokizora Calendar (時空) — Initial PostgreSQL 15+ / Supabase Schema
-- ============================================================================
-- Mirrors the canonical domain model in `crates/tokizora-core/src/model.rs`
-- and the 5-second debounced sync command queue in `commands.rs`.
--
-- Design Principles:
--   1. Dual-Time Storage: Every calendar item declares `time_mode`
--      (`fixed_utc`, `floating_local`, `all_day`, `unscheduled`) with a strict
--      table-level CHECK constraint guaranteeing mutually exclusive fields.
--   2. Sidecar Metadata Pattern: Buffers (`prep_min`, `travel_min`,
--      `recovery_min`), checklists, `item_kind`, and `floating_local` semantics
--      live in first-class columns—never stuffed into external descriptions.
--   3. 5-Second Debounce Outbox: `sync_outbox` enforces `not_before_at`
--      (`now() + interval '5 seconds'`) so locally undone edits cancel before
--      hitting external providers.
--   4. Privacy Mirror Loop Guard: `privacy_mirror_rules`, `mirror_instances`,
--      and `mirror_origin_key` prevent infinite cross-calendar echo loops.
--   5. Security & Performance: Explicit RLS (`SELECT`, `INSERT`, `UPDATE`,
--      `DELETE`) on every table scoped `TO authenticated` with initPlan-cached
--      `(select auth.uid()) = user_id`, plus explicit B-tree indexes on every
--      foreign key and `user_id` column.
--
-- Known core-model gaps (reference schema vs `crates/tokizora-core/src/model.rs`).
-- See docs/SYNC.md section 3.1 for the full list and the proposed resolution.
--   * Identifiers: core ids / `calendarId` are free-form strings (seed data uses
--     `seed-ctx-...`, every user's default calendar is `"local"`). `calendars`
--     and `calendar_items` therefore use `text` ids with a composite primary key
--     `(id, user_id)`: ids are unique per owner, not globally. Anything that
--     looks a calendar up by id must also match its owner (`user_id` /
--     `owner_id`); see `is_calendar_member(owner, calendar, role)` in 0002.
--   * Buffers: core stores `u16` (0..65535); this schema caps each at 1440.
--   * Zero-length items (end == start) are valid in core; the CHECKs below
--     therefore use `>=` (not `>`).
--   * `isCancelled` / `recurrenceMasterId` / `originalStartUtc` map 1:1 to
--     `is_cancelled` / `recurrence_master_id` / `original_start_utc`.
--   * Not persisted here by design: `EngineSnapshot.version`, undo/redo history,
--     the pending-sync map (runtime-only in core) and web `UserPreferences`
--     (theme, viewTz, secondaryTimeZones, viewMode, quietHoursCollapsed,
--     tbdDrawerOpen) which stay device-local.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Shared Trigger Function: updated_at Maintenance
-- ----------------------------------------------------------------------------
-- Uses SECURITY INVOKER and an empty search_path with schema-qualified
-- `pg_catalog.now()` to prevent search_path hijacking.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Connected External Calendar Accounts
-- ----------------------------------------------------------------------------
-- Credentials (OAuth refresh tokens / CalDAV app passwords) are stored in
-- Supabase Vault and referenced exclusively via `vault_secret_id`.

CREATE TABLE public.connected_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL
    CHECK (provider IN ('google', 'microsoft', 'icloud', 'caldav')),
  provider_account_id text NOT NULL,
  account_email text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  vault_secret_id uuid,
  scopes text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'needs_reauth', 'paused', 'error')),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT connected_accounts_user_provider_account_uq
    UNIQUE (user_id, provider, provider_account_id),
  CONSTRAINT connected_accounts_id_user_uq
    UNIQUE (id, user_id)
);

CREATE INDEX connected_accounts_user_id_idx
  ON public.connected_accounts (user_id);

CREATE TRIGGER set_connected_accounts_updated_at
  BEFORE UPDATE ON public.connected_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.connected_accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY connected_accounts_select_own
  ON public.connected_accounts
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY connected_accounts_insert_own
  ON public.connected_accounts
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY connected_accounts_update_own
  ON public.connected_accounts
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY connected_accounts_delete_own
  ON public.connected_accounts
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 2. Calendars (Local-Only & Provider-Synced)
-- ----------------------------------------------------------------------------
-- `connected_account_id` is NULL for local-only Tokizora calendars.
-- Provider-specific incremental sync cursors (`google_sync_token`,
-- `ms_delta_link`, `caldav_ctag`) and webhook channel metadata live here.

CREATE TABLE public.calendars (
  id text NOT NULL
    CHECK (char_length(id) BETWEEN 1 AND 200),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  connected_account_id uuid,
  external_calendar_id text,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  color_hex text
    CHECK (color_hex IS NULL OR color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  default_time_zone text,
  is_primary boolean NOT NULL DEFAULT false,
  is_visible boolean NOT NULL DEFAULT true,
  is_read_only boolean NOT NULL DEFAULT false,
  google_sync_token text,
  google_channel_id text,
  google_channel_expiration timestamptz,
  ms_delta_link text,
  ms_subscription_id text,
  ms_subscription_expiration timestamptz,
  caldav_url text,
  caldav_ctag text,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendars_pkey
    PRIMARY KEY (id, user_id),
  CONSTRAINT calendars_connected_account_user_fk
    FOREIGN KEY (connected_account_id, user_id)
    REFERENCES public.connected_accounts(id, user_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX calendars_account_external_calendar_uidx
  ON public.calendars (connected_account_id, external_calendar_id)
  WHERE connected_account_id IS NOT NULL AND external_calendar_id IS NOT NULL;

CREATE INDEX calendars_user_id_idx
  ON public.calendars (user_id);

CREATE INDEX calendars_connected_account_id_idx
  ON public.calendars (connected_account_id);

CREATE TRIGGER set_calendars_updated_at
  BEFORE UPDATE ON public.calendars
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calendars ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendars_select_own
  ON public.calendars
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY calendars_insert_own
  ON public.calendars
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY calendars_update_own
  ON public.calendars
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY calendars_delete_own
  ON public.calendars
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 3. Calendar Items (1:1 Mirror of `tokizora_core::model::CalendarItem`)
-- ----------------------------------------------------------------------------
-- Stores events, context ribbons, tasks, and TBD drafts alongside dual-time
-- fields, sidecar buffer wings, checklists, recurrence rules/overrides, and
-- sync/mirror loop-guard metadata.

CREATE TABLE public.calendar_items (
  id text NOT NULL
    CHECK (char_length(id) BETWEEN 1 AND 200),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  external_id text,
  ical_uid text,
  etag text,
  item_kind text NOT NULL
    CHECK (item_kind IN ('context', 'event', 'task', 'tbd_draft')),
  title text NOT NULL,
  notes text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  time_mode text NOT NULL DEFAULT 'unscheduled'
    CHECK (time_mode IN ('fixed_utc', 'floating_local', 'all_day', 'unscheduled')),
  start_utc timestamptz,
  end_utc timestamptz,
  start_local text
    CHECK (start_local IS NULL OR start_local ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$'),
  end_local text
    CHECK (end_local IS NULL OR end_local ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$'),
  origin_tz text,
  start_date date,
  end_date date,
  -- Sidecar metadata (buffers, sub-task checklist, custom accent color)
  prep_min integer NOT NULL DEFAULT 0
    CHECK (prep_min >= 0 AND prep_min <= 1440),
  travel_min integer NOT NULL DEFAULT 0
    CHECK (travel_min >= 0 AND travel_min <= 1440),
  recovery_min integer NOT NULL DEFAULT 0
    CHECK (recovery_min >= 0 AND recovery_min <= 1440),
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(checklist) = 'array'),
  color_hex text
    CHECK (color_hex IS NULL OR color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  -- Viewport-only recurrence master & exception override pointers
  rrule text,
  recurrence_master_id text,
  original_start_utc timestamptz,
  is_cancelled boolean NOT NULL DEFAULT false,
  -- Completion state (for tasks and checklists)
  is_completed boolean NOT NULL DEFAULT false,
  -- Sync & privacy-mirror loop guard state
  sync_state text NOT NULL DEFAULT 'local_only'
    CHECK (sync_state IN ('local_only', 'clean', 'pending_push', 'conflict')),
  mirror_origin_item_id text,
  mirror_origin_key text,
  fuzzy_dedup_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendar_items_pkey
    PRIMARY KEY (id, user_id),
  CONSTRAINT calendar_items_calendar_user_fk
    FOREIGN KEY (calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT calendar_items_recurrence_master_user_fk
    FOREIGN KEY (recurrence_master_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT calendar_items_mirror_origin_user_fk
    FOREIGN KEY (mirror_origin_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE SET NULL (mirror_origin_item_id),

  CONSTRAINT calendar_items_time_mode_consistency_chk CHECK (
    (
      time_mode = 'fixed_utc'
      AND start_utc IS NOT NULL
      AND end_utc IS NOT NULL
      AND end_utc >= start_utc
      AND start_local IS NULL
      AND end_local IS NULL
      AND origin_tz IS NULL
      AND start_date IS NULL
      AND end_date IS NULL
    )
    OR (
      time_mode = 'floating_local'
      AND start_local IS NOT NULL
      AND end_local IS NOT NULL
      AND end_local >= start_local
      AND start_utc IS NULL
      AND end_utc IS NULL
      AND start_date IS NULL
      AND end_date IS NULL
    )
    OR (
      time_mode = 'all_day'
      AND start_date IS NOT NULL
      AND end_date IS NOT NULL
      AND end_date >= start_date
      AND start_utc IS NULL
      AND end_utc IS NULL
      AND start_local IS NULL
      AND end_local IS NULL
      AND origin_tz IS NULL
    )
    OR (
      time_mode = 'unscheduled'
      AND start_utc IS NULL
      AND end_utc IS NULL
      AND start_local IS NULL
      AND end_local IS NULL
      AND origin_tz IS NULL
      AND start_date IS NULL
      AND end_date IS NULL
    )
  ),

  -- Core rejects an active `rrule` on an unscheduled item (`validate_item` in
  -- engine.rs); a cancelled item skips that validation, so it is allowed here too.
  CONSTRAINT calendar_items_rrule_requires_schedule_chk CHECK (
    rrule IS NULL OR is_cancelled OR time_mode <> 'unscheduled'
  ),

  CONSTRAINT calendar_items_recurrence_override_chk CHECK (
    (recurrence_master_id IS NULL)
    OR (recurrence_master_id <> id AND rrule IS NULL)
  ),

  CONSTRAINT calendar_items_no_self_mirror_chk CHECK (
    mirror_origin_item_id IS NULL OR mirror_origin_item_id <> id
  )
);

CREATE UNIQUE INDEX calendar_items_calendar_external_id_uidx
  ON public.calendar_items (user_id, calendar_id, external_id)
  WHERE external_id IS NOT NULL;

-- Explicit B-tree indexes on all FK columns and user_id
CREATE INDEX calendar_items_user_id_idx
  ON public.calendar_items (user_id);

CREATE INDEX calendar_items_calendar_id_idx
  ON public.calendar_items (calendar_id);

CREATE INDEX calendar_items_recurrence_master_id_idx
  ON public.calendar_items (recurrence_master_id);

CREATE INDEX calendar_items_mirror_origin_item_id_idx
  ON public.calendar_items (mirror_origin_item_id);

-- Deduplication and mirror loop-guard partial indexes
CREATE INDEX calendar_items_user_ical_uid_idx
  ON public.calendar_items (user_id, ical_uid)
  WHERE ical_uid IS NOT NULL;

CREATE INDEX calendar_items_user_fuzzy_dedup_hash_idx
  ON public.calendar_items (user_id, fuzzy_dedup_hash)
  WHERE fuzzy_dedup_hash IS NOT NULL;

CREATE INDEX calendar_items_user_mirror_origin_key_idx
  ON public.calendar_items (user_id, mirror_origin_key)
  WHERE mirror_origin_key IS NOT NULL;

-- Viewport time-range & recurrence partial indexes
CREATE INDEX calendar_items_viewport_fixed_utc_idx
  ON public.calendar_items (user_id, start_utc, end_utc)
  WHERE time_mode = 'fixed_utc' AND is_cancelled = false;

CREATE INDEX calendar_items_viewport_floating_local_idx
  ON public.calendar_items (user_id, start_local, end_local)
  WHERE time_mode = 'floating_local' AND is_cancelled = false;

CREATE INDEX calendar_items_viewport_all_day_idx
  ON public.calendar_items (user_id, start_date, end_date)
  WHERE time_mode = 'all_day' AND is_cancelled = false;

CREATE INDEX calendar_items_viewport_unscheduled_idx
  ON public.calendar_items (user_id, item_kind)
  WHERE time_mode = 'unscheduled' AND is_cancelled = false;

CREATE INDEX calendar_items_recurrence_masters_idx
  ON public.calendar_items (user_id, calendar_id)
  WHERE rrule IS NOT NULL AND is_cancelled = false;

CREATE TRIGGER set_calendar_items_updated_at
  BEFORE UPDATE ON public.calendar_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.calendar_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendar_items_select_own
  ON public.calendar_items
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY calendar_items_insert_own
  ON public.calendar_items
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY calendar_items_update_own
  ON public.calendar_items
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY calendar_items_delete_own
  ON public.calendar_items
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. Cross-Account Item Deduplication Links
-- ----------------------------------------------------------------------------
-- Links duplicate copies of the same event across synced providers (e.g., an
-- invitation appearing on both Google Work and iCloud Personal calendars).

CREATE TABLE public.item_dedup_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  primary_item_id text NOT NULL,
  duplicate_item_id text NOT NULL,
  match_reason text NOT NULL
    CHECK (match_reason IN ('ical_uid', 'fuzzy_title_time', 'manual')),
  confidence smallint NOT NULL DEFAULT 100
    CHECK (confidence BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT item_dedup_links_primary_item_user_fk
    FOREIGN KEY (primary_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT item_dedup_links_duplicate_item_user_fk
    FOREIGN KEY (duplicate_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT item_dedup_links_distinct_items_chk
    CHECK (primary_item_id <> duplicate_item_id),
  CONSTRAINT item_dedup_links_user_duplicate_uq
    UNIQUE (user_id, duplicate_item_id)
);

CREATE INDEX item_dedup_links_user_id_idx
  ON public.item_dedup_links (user_id);

CREATE INDEX item_dedup_links_primary_item_id_idx
  ON public.item_dedup_links (primary_item_id);

CREATE INDEX item_dedup_links_duplicate_item_id_idx
  ON public.item_dedup_links (duplicate_item_id);

CREATE TRIGGER set_item_dedup_links_updated_at
  BEFORE UPDATE ON public.item_dedup_links
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.item_dedup_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY item_dedup_links_select_own
  ON public.item_dedup_links
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY item_dedup_links_insert_own
  ON public.item_dedup_links
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY item_dedup_links_update_own
  ON public.item_dedup_links
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY item_dedup_links_delete_own
  ON public.item_dedup_links
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. Privacy Mirroring Rules
-- ----------------------------------------------------------------------------
-- Projects availability blocks (e.g., Personal -> Work as "Busy") without
-- leaking private event titles, notes, or locations.

CREATE TABLE public.privacy_mirror_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_calendar_id text NOT NULL,
  target_calendar_id text NOT NULL,
  visibility_mode text NOT NULL DEFAULT 'busy_only'
    CHECK (visibility_mode IN ('busy_only', 'masked_title', 'full')),
  masked_title_template text NOT NULL DEFAULT 'Busy',
  sync_buffers boolean NOT NULL DEFAULT false,
  include_tentative boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT privacy_mirror_rules_id_user_uq
    UNIQUE (id, user_id),
  CONSTRAINT privacy_mirror_rules_source_calendar_user_fk
    FOREIGN KEY (source_calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT privacy_mirror_rules_target_calendar_user_fk
    FOREIGN KEY (target_calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT privacy_mirror_rules_distinct_calendars_chk
    CHECK (source_calendar_id <> target_calendar_id),
  CONSTRAINT privacy_mirror_rules_user_source_target_uq
    UNIQUE (user_id, source_calendar_id, target_calendar_id)
);

CREATE INDEX privacy_mirror_rules_user_id_idx
  ON public.privacy_mirror_rules (user_id);

CREATE INDEX privacy_mirror_rules_source_calendar_id_idx
  ON public.privacy_mirror_rules (source_calendar_id);

CREATE INDEX privacy_mirror_rules_target_calendar_id_idx
  ON public.privacy_mirror_rules (target_calendar_id);

CREATE TRIGGER set_privacy_mirror_rules_updated_at
  BEFORE UPDATE ON public.privacy_mirror_rules
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.privacy_mirror_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY privacy_mirror_rules_select_own
  ON public.privacy_mirror_rules
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY privacy_mirror_rules_insert_own
  ON public.privacy_mirror_rules
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY privacy_mirror_rules_update_own
  ON public.privacy_mirror_rules
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY privacy_mirror_rules_delete_own
  ON public.privacy_mirror_rules
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 6. Privacy Mirror Instances
-- ----------------------------------------------------------------------------
-- Tracks the materialized mirror item on the target calendar and its
-- `mirror_origin_key` so inbound webhooks never re-mirror a mirror.

CREATE TABLE public.mirror_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL,
  source_item_id text NOT NULL,
  target_item_id text,
  target_external_id text,
  mirror_origin_key text NOT NULL,
  last_mirrored_hash text,
  last_mirrored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT mirror_instances_rule_user_fk
    FOREIGN KEY (rule_id, user_id)
    REFERENCES public.privacy_mirror_rules(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT mirror_instances_source_item_user_fk
    FOREIGN KEY (source_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT mirror_instances_target_item_user_fk
    FOREIGN KEY (target_item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE SET NULL (target_item_id),
  CONSTRAINT mirror_instances_rule_source_uq
    UNIQUE (rule_id, source_item_id),
  CONSTRAINT mirror_instances_user_origin_key_uq
    UNIQUE (user_id, mirror_origin_key)
);

CREATE INDEX mirror_instances_user_id_idx
  ON public.mirror_instances (user_id);

CREATE INDEX mirror_instances_rule_id_idx
  ON public.mirror_instances (rule_id);

CREATE INDEX mirror_instances_source_item_id_idx
  ON public.mirror_instances (source_item_id);

CREATE INDEX mirror_instances_target_item_id_idx
  ON public.mirror_instances (target_item_id);

CREATE TRIGGER set_mirror_instances_updated_at
  BEFORE UPDATE ON public.mirror_instances
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.mirror_instances ENABLE ROW LEVEL SECURITY;

CREATE POLICY mirror_instances_select_own
  ON public.mirror_instances
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY mirror_instances_insert_own
  ON public.mirror_instances
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY mirror_instances_update_own
  ON public.mirror_instances
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY mirror_instances_delete_own
  ON public.mirror_instances
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 7. Debounced Sync Outbox
-- ----------------------------------------------------------------------------
-- Holds outbound provider mutations with a default 5-second grace window
-- (`not_before_at`). If the user undoes a command before `not_before_at`,
-- `cancelled_at` is stamped and the external provider call is skipped.

CREATE TABLE public.sync_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  item_id text,
  target_item_id text NOT NULL,
  operation text NOT NULL
    CHECK (operation IN ('upsert', 'delete')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload) = 'object'),
  idempotency_key text NOT NULL,
  not_before_at timestamptz NOT NULL DEFAULT (now() + interval '5 seconds'),
  attempt_count integer NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  last_error text,
  processed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT sync_outbox_calendar_user_fk
    FOREIGN KEY (calendar_id, user_id)
    REFERENCES public.calendars(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT sync_outbox_item_user_fk
    FOREIGN KEY (item_id, user_id)
    REFERENCES public.calendar_items(id, user_id)
    ON DELETE SET NULL (item_id),
  CONSTRAINT sync_outbox_terminal_state_chk
    CHECK (NOT (processed_at IS NOT NULL AND cancelled_at IS NOT NULL)),
  CONSTRAINT sync_outbox_user_idempotency_uq
    UNIQUE (user_id, idempotency_key)
);

CREATE INDEX sync_outbox_user_id_idx
  ON public.sync_outbox (user_id);

CREATE INDEX sync_outbox_calendar_id_idx
  ON public.sync_outbox (calendar_id);

CREATE INDEX sync_outbox_item_id_idx
  ON public.sync_outbox (item_id);

CREATE INDEX sync_outbox_active_due_idx
  ON public.sync_outbox (user_id, not_before_at)
  WHERE processed_at IS NULL AND cancelled_at IS NULL;

CREATE INDEX sync_outbox_active_target_item_idx
  ON public.sync_outbox (user_id, target_item_id)
  WHERE processed_at IS NULL AND cancelled_at IS NULL;

CREATE TRIGGER set_sync_outbox_updated_at
  BEFORE UPDATE ON public.sync_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.sync_outbox ENABLE ROW LEVEL SECURITY;

CREATE POLICY sync_outbox_select_own
  ON public.sync_outbox
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY sync_outbox_insert_own
  ON public.sync_outbox
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY sync_outbox_update_own
  ON public.sync_outbox
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY sync_outbox_delete_own
  ON public.sync_outbox
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);
