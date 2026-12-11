-- =============================================================================
-- Tokizora (時空) — 0003: origin-anchored recurrence + engine preferences
-- Reference schema only (not wired to a live Supabase project yet).
--
-- Mirrors tokizora-core r3 features:
--   * FixedUtc recurring masters carry `recurrence_origin_tz` and
--     `recurrence_tz_mode` ('origin' | 'follow_current'). Distinct from
--     0001's `origin_tz`, which stays tied to `floating_local` items.
--     NULL mode = legacy / effective 'origin' (existing series never move).
--   * Per-user engine preferences (core `EnginePreferences`):
--       sync_local_only_items       default false (local-only stays local)
--       default_recurrence_tz_mode  default 'origin' (stamped on NEW series only)
--   * Core `LayerSubscription.muted` maps to
--     member_calendar_settings.notifications = 'none' (no new column).
-- =============================================================================

ALTER TABLE public.calendar_items
  ADD COLUMN recurrence_origin_tz text,
  ADD COLUMN recurrence_tz_mode text
    CHECK (recurrence_tz_mode IS NULL OR recurrence_tz_mode IN ('origin', 'follow_current'));

-- Only recurring FixedUtc masters may carry recurrence anchoring.
ALTER TABLE public.calendar_items
  ADD CONSTRAINT calendar_items_recurrence_tz_fixed_utc_only
  CHECK (
    (recurrence_origin_tz IS NULL AND recurrence_tz_mode IS NULL)
    OR (time_mode = 'fixed_utc' AND rrule IS NOT NULL)
  );

COMMENT ON COLUMN public.calendar_items.recurrence_origin_tz IS
  'IANA zone a recurring FixedUtc master expands its RRULE in (creation view tz or ICS DTSTART;TZID).';
COMMENT ON COLUMN public.calendar_items.recurrence_tz_mode IS
  'origin = expand in recurrence_origin_tz; follow_current = expand in the viewer''s current tz; NULL = legacy (origin).';

CREATE TABLE public.user_engine_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  sync_local_only_items boolean NOT NULL DEFAULT false,
  default_recurrence_tz_mode text NOT NULL DEFAULT 'origin'
    CHECK (default_recurrence_tz_mode IN ('origin', 'follow_current')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER set_user_engine_preferences_updated_at
  BEFORE UPDATE ON public.user_engine_preferences
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_engine_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_engine_preferences_select_own
  ON public.user_engine_preferences
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY user_engine_preferences_insert_own
  ON public.user_engine_preferences
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY user_engine_preferences_update_own
  ON public.user_engine_preferences
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY user_engine_preferences_delete_own
  ON public.user_engine_preferences
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);
