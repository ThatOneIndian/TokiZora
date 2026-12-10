-- Tokizora Desktop (Tauri v2) local SQLite schema — Migration 0001
-- Mirrors supabase/migrations/0001_initial_schema.sql for single-user local storage.

CREATE TABLE calendar_items (
  id                    TEXT PRIMARY KEY,
  calendar_id           TEXT NOT NULL DEFAULT 'local',
  external_id           TEXT,
  ical_uid              TEXT,
  etag                  TEXT,
  item_kind             TEXT NOT NULL CHECK (item_kind IN ('context','event','task','tbd_draft')),
  title                 TEXT NOT NULL,
  notes                 TEXT NOT NULL DEFAULT '',
  location              TEXT NOT NULL DEFAULT '',
  time_mode             TEXT NOT NULL DEFAULT 'unscheduled'
                          CHECK (time_mode IN ('fixed_utc','floating_local','all_day','unscheduled')),
  start_utc             TEXT,
  end_utc               TEXT,
  start_local           TEXT,
  end_local             TEXT,
  origin_tz             TEXT,
  start_date            TEXT,
  end_date              TEXT,
  prep_min              INTEGER NOT NULL DEFAULT 0,
  travel_min            INTEGER NOT NULL DEFAULT 0,
  recovery_min          INTEGER NOT NULL DEFAULT 0,
  checklist             TEXT NOT NULL DEFAULT '[]',
  color_hex             TEXT,
  rrule                 TEXT,
  recurrence_master_id  TEXT,
  original_start_utc    TEXT,
  is_cancelled          INTEGER NOT NULL DEFAULT 0,
  is_completed          INTEGER NOT NULL DEFAULT 0,
  sync_state            TEXT NOT NULL DEFAULT 'local_only'
                          CHECK (sync_state IN ('local_only','clean','pending_push','conflict')),
  import_source         TEXT,
  position              INTEGER NOT NULL,
  updated_at_ms         INTEGER NOT NULL
);

CREATE INDEX calendar_items_master_idx ON calendar_items (recurrence_master_id);
CREATE INDEX calendar_items_kind_idx   ON calendar_items (item_kind, time_mode);

CREATE TABLE sync_outbox (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id         TEXT,
  operation       TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
  payload         TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT NOT NULL UNIQUE,
  not_before_ms   INTEGER NOT NULL,
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  processed_at_ms INTEGER,
  cancelled_at_ms INTEGER
);

CREATE INDEX sync_outbox_active_idx ON sync_outbox (not_before_ms)
  WHERE processed_at_ms IS NULL AND cancelled_at_ms IS NULL;

CREATE TABLE preferences (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
