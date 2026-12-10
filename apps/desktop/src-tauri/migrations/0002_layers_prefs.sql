-- Tokizora Desktop local SQLite schema — Migration 0002 (additive; existing 0001 databases upgrade in place)
-- Shared-layer model, engine preferences, and origin-anchored recurrence fields.

-- Zone a recurring FixedUtc master is anchored to (distinct from the FloatingLocal `origin_tz`
-- column, which belongs to the time mode) and its per-series mode ('origin' | 'follow_current').
ALTER TABLE calendar_items ADD COLUMN recurrence_origin_tz TEXT;
ALTER TABLE calendar_items ADD COLUMN recurrence_tz_mode TEXT
  CHECK (recurrence_tz_mode IS NULL OR recurrence_tz_mode IN ('origin','follow_current'));

CREATE TABLE layers (
  id              TEXT PRIMARY KEY,           -- equals calendar_items.calendar_id
  name            TEXT NOT NULL,
  color_hex       TEXT,
  sharing         TEXT,                       -- JSON LayerSharing (owner, myRole, members, remoteId) or NULL
  show_on_home    INTEGER NOT NULL DEFAULT 1,
  color_override  TEXT,
  muted           INTEGER NOT NULL DEFAULT 0,
  position        INTEGER NOT NULL
);

-- Engine preferences (EnginePreferences JSON under key 'engine_preferences'); host UI preferences
-- stay in `preferences`.
INSERT INTO meta (key, value) VALUES ('engine_preferences_version', '1')
  ON CONFLICT(key) DO NOTHING;
