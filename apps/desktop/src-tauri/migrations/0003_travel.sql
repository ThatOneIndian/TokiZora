-- Tokizora Desktop local SQLite schema — Migration 0003 (additive; 0001/0002 databases upgrade in place)
-- Auto travel time sidecar (docs/TRAVEL.md): personal, never synced, never part of calendar_items.

-- One row per item that has auto travel enabled. `plan` is the JSON `TravelPlan`
-- ({mode, origin, estimate?}); the latest estimate is retained, no location history.
CREATE TABLE travel_plans (
  item_id        TEXT PRIMARY KEY,           -- calendar_items.id (series: master id)
  plan           TEXT NOT NULL,
  updated_at_ms  INTEGER NOT NULL DEFAULT 0
);

-- Global TravelSettings JSON lives under meta key 'travel_settings' (absent => defaults: off).
INSERT INTO meta (key, value) VALUES ('travel_settings_version', '1')
  ON CONFLICT(key) DO NOTHING;
