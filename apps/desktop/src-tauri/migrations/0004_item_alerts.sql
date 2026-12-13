-- Tokizora Desktop local SQLite schema — Migration 0004 (additive; existing databases upgrade in place)
-- Minutes of notice for one item: NULL = the app's setting, negative = no alert.
ALTER TABLE calendar_items ADD COLUMN alert_lead_min INTEGER;
