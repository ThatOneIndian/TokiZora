-- Tokizora Desktop local SQLite schema — Migration 0005 (additive; existing databases upgrade in place)
-- Item fields without a column of their own, as a JSON object (NULL = none set).
ALTER TABLE calendar_items ADD COLUMN extra TEXT;
-- Minutes of notice for this layer's items: NULL = the app's setting, negative = no alert.
ALTER TABLE layers ADD COLUMN alert_lead_min INTEGER;
