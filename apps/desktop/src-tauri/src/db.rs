use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use jiff::tz::TimeZone;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{Map, Value};
use tokizora_core::{
    Buffers, CalendarItem, ChecklistItem, EnginePreferences, ImportSource, ItemKind, Layer,
    LayerSharing, LayerSubscription, PendingSyncOperation, RecurrenceTzMode, SyncOperationKind,
    SyncState, TimeMode, TokizoraEngine, TravelPlan, TravelSettings,
};

use crate::error::IpcError;

const MIGRATION_0001: &str = include_str!("../migrations/0001_local.sql");
const MIGRATION_0002: &str = include_str!("../migrations/0002_layers_prefs.sql");
const MIGRATION_0003: &str = include_str!("../migrations/0003_travel.sql");
const MIGRATION_0004: &str = include_str!("../migrations/0004_item_alerts.sql");
const MIGRATION_0005: &str = include_str!("../migrations/0005_item_extra.sql");
pub const CURRENT_SCHEMA_VERSION: i64 = 5;
pub const MAX_SECONDARY_TIMEZONES: usize = 3;
/// Used when the Mac does not say where it is.
pub const FALLBACK_VIEW_TZ: &str = "UTC";

/// A new calendar opens in the Mac's own zone.
pub fn default_view_tz() -> String {
    crate::locale::time_zone()
        .filter(|tz| jiff::tz::TimeZone::get(tz).is_ok())
        .unwrap_or_else(|| FALLBACK_VIEW_TZ.to_string())
}

/// Bridge-level desktop user preferences, mirroring `apps/web/src/bridge/preferences.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    pub theme: String,
    pub view_tz: String,
    pub secondary_time_zones: Vec<String>,
    pub view_mode: String,
    pub quiet_hours_collapsed: bool,
    pub tbd_drawer_open: bool,
    /// Yes/no view choices by name (`busyShading`, ...). The host keeps whatever name arrives, so a
    /// new switch in the web app needs no change here.
    #[serde(default)]
    pub switches: BTreeMap<String, bool>,
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            theme: "yozora".to_string(),
            view_tz: default_view_tz(),
            secondary_time_zones: Vec::new(),
            view_mode: "week".to_string(),
            quiet_hours_collapsed: true,
            tbd_drawer_open: true,
            switches: BTreeMap::new(),
        }
    }
}

/// Partial update patch for `tokizora_update_preferences`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UserPreferencesPatch {
    pub theme: Option<String>,
    pub view_tz: Option<String>,
    pub secondary_time_zones: Option<Vec<String>>,
    pub view_mode: Option<String>,
    pub quiet_hours_collapsed: Option<bool>,
    pub tbd_drawer_open: Option<bool>,
    /// Only the booleans are kept; each key replaces that switch and leaves the others.
    pub switches: Option<BTreeMap<String, Value>>,
}

/// The booleans among `values`.
fn boolean_switches(values: &BTreeMap<String, Value>) -> BTreeMap<String, bool> {
    values.iter().filter_map(|(k, v)| v.as_bool().map(|b| (k.clone(), b))).collect()
}

/// Opens (or creates) a WAL-mode SQLite database at `path` and runs embedded migrations.
pub fn open_db(path: &Path) -> Result<Connection, IpcError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| IpcError::storage(e.to_string()))?;
    }
    let mut conn = Connection::open(path)?;
    configure_and_migrate(&mut conn)?;
    Ok(conn)
}

/// Opens an in-memory SQLite database with the full local schema (for tests).
pub fn open_in_memory() -> Result<Connection, IpcError> {
    let mut conn = Connection::open_in_memory()?;
    configure_and_migrate(&mut conn)?;
    Ok(conn)
}

fn configure_and_migrate(conn: &mut Connection) -> Result<(), IpcError> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;

    let user_version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if user_version < 1 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_0001)?;
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
    }
    if user_version < 2 {
        // Additive: existing 0001 databases keep every row and gain the new columns/tables.
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_0002)?;
        tx.pragma_update(None, "user_version", 2)?;
        tx.commit()?;
    }
    if user_version < 3 {
        // Additive: travel sidecar table only; no existing row is touched.
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_0003)?;
        tx.pragma_update(None, "user_version", 3)?;
        tx.commit()?;
    }
    if user_version < 4 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_0004)?;
        tx.pragma_update(None, "user_version", 4)?;
        tx.commit()?;
    }
    if user_version < 5 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_0005)?;
        tx.pragma_update(None, "user_version", 5)?;
        tx.commit()?;
    }
    Ok(())
}

/// JSON names of the item fields that have columns. Every other field goes into `extra`, so a new
/// one in the core is stored without a migration.
const COLUMN_FIELDS: [&str; 22] = [
    "id", "calendarId", "externalId", "icalUid", "kind", "title", "notes", "location", "timeMode",
    "buffers", "rrule", "recurrenceMasterId", "originalStartUtc", "isCancelled", "isCompleted",
    "checklist", "colorHex", "syncState", "importSource", "originTz", "recurrenceTzMode",
    "alertLeadMin",
];

fn item_extra(item: &CalendarItem) -> Result<Option<String>, IpcError> {
    let Value::Object(mut fields) = serde_json::to_value(item)? else {
        return Ok(None);
    };
    fields.retain(|name, _| !COLUMN_FIELDS.contains(&name.as_str()));
    Ok(if fields.is_empty() { None } else { Some(serde_json::to_string(&fields)?) })
}

fn with_extra(item: CalendarItem, extra: Option<String>) -> Result<CalendarItem, IpcError> {
    let Some(raw) = extra else {
        return Ok(item);
    };
    let more: Map<String, Value> = serde_json::from_str(&raw)?;
    let mut all = serde_json::to_value(&item)?;
    if let Value::Object(fields) = &mut all {
        fields.extend(more);
    }
    Ok(serde_json::from_value(all)?)
}

/// Loads all stored `CalendarItem`s ordered by `position ASC`.
pub fn load_items(conn: &Connection) -> Result<Vec<CalendarItem>, IpcError> {
    let mut stmt = conn.prepare(
        "SELECT
            id, calendar_id, external_id, ical_uid,
            item_kind, title, notes, location,
            time_mode, start_utc, end_utc, start_local, end_local, origin_tz, start_date, end_date,
            prep_min, travel_min, recovery_min,
            checklist, color_hex,
            rrule, recurrence_master_id, original_start_utc,
            is_cancelled, is_completed, sync_state, import_source,
            recurrence_origin_tz, recurrence_tz_mode, alert_lead_min, extra
         FROM calendar_items
         ORDER BY position ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let id: String = row.get(0)?;
        let calendar_id: String = row.get(1)?;
        let external_id: Option<String> = row.get(2)?;
        let ical_uid: Option<String> = row.get(3)?;
        let item_kind_str: String = row.get(4)?;
        let title: String = row.get(5)?;
        let notes: String = row.get(6)?;
        let location: String = row.get(7)?;
        let time_mode_str: String = row.get(8)?;
        let start_utc: Option<String> = row.get(9)?;
        let end_utc: Option<String> = row.get(10)?;
        let start_local: Option<String> = row.get(11)?;
        let end_local: Option<String> = row.get(12)?;
        let origin_tz: Option<String> = row.get(13)?;
        let start_date: Option<String> = row.get(14)?;
        let end_date: Option<String> = row.get(15)?;
        let prep_min: i64 = row.get(16)?;
        let travel_min: i64 = row.get(17)?;
        let recovery_min: i64 = row.get(18)?;
        let checklist_json: String = row.get(19)?;
        let color_hex: Option<String> = row.get(20)?;
        let rrule: Option<String> = row.get(21)?;
        let recurrence_master_id: Option<String> = row.get(22)?;
        let original_start_utc: Option<String> = row.get(23)?;
        let is_cancelled: i64 = row.get(24)?;
        let is_completed: i64 = row.get(25)?;
        let sync_state_str: String = row.get(26)?;
        let import_source_json: Option<String> = row.get(27)?;
        let recurrence_origin_tz: Option<String> = row.get(28)?;
        let recurrence_tz_mode: Option<String> = row.get(29)?;
        let alert_lead_min: Option<i32> = row.get(30)?;
        let extra: Option<String> = row.get(31)?;

        Ok((
            id,
            calendar_id,
            external_id,
            ical_uid,
            item_kind_str,
            title,
            notes,
            location,
            time_mode_str,
            start_utc,
            end_utc,
            start_local,
            end_local,
            origin_tz,
            start_date,
            end_date,
            prep_min,
            travel_min,
            recovery_min,
            checklist_json,
            color_hex,
            rrule,
            recurrence_master_id,
            original_start_utc,
            is_cancelled,
            is_completed,
            sync_state_str,
            import_source_json,
            recurrence_origin_tz,
            recurrence_tz_mode,
            alert_lead_min,
            extra,
        ))
    })?;

    let mut items = Vec::new();
    for row in rows {
        let (
            id,
            calendar_id,
            external_id,
            ical_uid,
            item_kind_str,
            title,
            notes,
            location,
            time_mode_str,
            start_utc,
            end_utc,
            start_local,
            end_local,
            origin_tz,
            start_date,
            end_date,
            prep_min,
            travel_min,
            recovery_min,
            checklist_json,
            color_hex,
            rrule,
            recurrence_master_id,
            original_start_utc,
            is_cancelled,
            is_completed,
            sync_state_str,
            import_source_json,
            recurrence_origin_tz,
            recurrence_tz_mode,
            alert_lead_min,
            extra,
        ) = row?;

        let kind = parse_item_kind(&item_kind_str)?;
        let sync_state = parse_sync_state(&sync_state_str)?;
        let time_mode = parse_time_mode(
            &time_mode_str,
            start_utc,
            end_utc,
            start_local,
            end_local,
            origin_tz,
            start_date,
            end_date,
        )?;
        let checklist: Vec<ChecklistItem> = serde_json::from_str(&checklist_json)?;
        let import_source: Option<ImportSource> = match import_source_json {
            Some(raw) => Some(serde_json::from_str(&raw)?),
            None => None,
        };

        let item = CalendarItem {
            id,
            calendar_id,
            external_id,
            ical_uid,
            kind,
            title,
            notes,
            location,
            time_mode,
            buffers: Buffers {
                prep_min: u16::try_from(prep_min.clamp(0, i64::from(u16::MAX))).unwrap_or(0),
                travel_min: u16::try_from(travel_min.clamp(0, i64::from(u16::MAX))).unwrap_or(0),
                recovery_min: u16::try_from(recovery_min.clamp(0, i64::from(u16::MAX)))
                    .unwrap_or(0),
            },
            rrule,
            recurrence_master_id,
            original_start_utc,
            is_cancelled: is_cancelled != 0,
            is_completed: is_completed != 0,
            checklist,
            color_hex,
            sync_state,
            import_source,
            origin_tz: recurrence_origin_tz,
            recurrence_tz_mode: match recurrence_tz_mode.as_deref() {
                None => None,
                Some("origin") => Some(RecurrenceTzMode::Origin),
                Some("follow_current") => Some(RecurrenceTzMode::FollowCurrent),
                Some(other) => {
                    return Err(IpcError::storage(format!(
                        "unknown recurrence_tz_mode: {other}"
                    )))
                }
            },
            alert_lead_min,
            ..Default::default()
        };
        items.push(with_extra(item, extra)?);
    }

    Ok(items)
}

/// Loads stored layers ordered by `position ASC`.
pub fn load_layers(conn: &Connection) -> Result<Vec<Layer>, IpcError> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color_hex, sharing, show_on_home, color_override, muted, alert_lead_min
         FROM layers ORDER BY position ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, i64>(4)?,
            row.get::<_, Option<String>>(5)?,
            row.get::<_, i64>(6)?,
            row.get::<_, Option<i32>>(7)?,
        ))
    })?;
    let mut layers = Vec::new();
    for row in rows {
        let (id, name, color_hex, sharing_json, show_on_home, color_override, muted, alert_lead_min) = row?;
        let sharing: Option<LayerSharing> = match sharing_json {
            Some(raw) => Some(serde_json::from_str(&raw)?),
            None => None,
        };
        layers.push(Layer {
            id,
            name,
            color_hex,
            sharing,
            subscription: LayerSubscription {
                show_on_home: show_on_home != 0,
                color_override,
                muted: muted != 0,
                alert_lead_min,
            },
        });
    }
    Ok(layers)
}

/// Loads the engine preferences (defaults when never written).
pub fn load_engine_preferences(conn: &Connection) -> Result<EnginePreferences, IpcError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'engine_preferences'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    match raw {
        Some(json) => Ok(serde_json::from_str(&json)?),
        None => Ok(EnginePreferences::default()),
    }
}

/// Loads the personal auto-travel settings (defaults when never written).
pub fn load_travel_settings(conn: &Connection) -> Result<TravelSettings, IpcError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'travel_settings'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    match raw {
        // Damaged personal sidecar data must never stop the calendar from opening.
        Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
        None => Ok(TravelSettings::default()),
    }
}

/// Loads per-item travel plans keyed by item id.
pub fn load_travel_plans(conn: &Connection) -> Result<BTreeMap<String, TravelPlan>, IpcError> {
    let mut stmt = conn.prepare("SELECT item_id, plan FROM travel_plans ORDER BY item_id")?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
    let mut plans = BTreeMap::new();
    for row in rows {
        let (id, json) = row?;
        if let Ok(plan) = serde_json::from_str::<TravelPlan>(&json) {
            plans.insert(id, plan);
        }
    }
    Ok(plans)
}

/// Rewrites the (small) travel sidecar from the engine. Never touches items or the outbox.
fn persist_travel_tx(tx: &Transaction<'_>, engine: &TokizoraEngine, now_ms: i64) -> Result<(), IpcError> {
    tx.execute("DELETE FROM travel_plans", [])?;
    for (id, plan) in engine.travel_plans() {
        tx.execute(
            "INSERT INTO travel_plans (item_id, plan, updated_at_ms) VALUES (?1, ?2, ?3)",
            params![id, serde_json::to_string(plan)?, now_ms],
        )?;
    }
    if engine.travel_settings().is_default() {
        tx.execute("DELETE FROM meta WHERE key = 'travel_settings'", [])?;
    } else {
        tx.execute(
            "INSERT INTO meta (key, value) VALUES ('travel_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![serde_json::to_string(engine.travel_settings())?],
        )?;
    }
    Ok(())
}

/// Persists only the travel sidecar (used for travel-only mutations).
pub fn persist_travel(conn: &mut Connection, engine: &TokizoraEngine, now_ms: i64) -> Result<(), IpcError> {
    let tx = conn.transaction()?;
    persist_travel_tx(&tx, engine, now_ms)?;
    tx.commit()?;
    Ok(())
}

/// Loads one of the lists kept whole in `meta` (`templates`, `day_notes`, `trash`, `cloud`).
pub fn load_list<T: DeserializeOwned>(conn: &Connection, key: &str) -> Result<Vec<T>, IpcError> {
    let raw: Option<String> =
        conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| row.get(0)).optional()?;
    // Damaged extras must never stop the calendar from opening.
    Ok(raw.and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default())
}

fn save_list<T: Serialize>(tx: &Transaction<'_>, key: &str, list: &[T]) -> Result<(), IpcError> {
    if list.is_empty() {
        tx.execute("DELETE FROM meta WHERE key = ?1", [key])?;
    } else {
        tx.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value",
            params![key, serde_json::to_string(list)?],
        )?;
    }
    Ok(())
}

fn persist_lists_tx(tx: &Transaction<'_>, engine: &TokizoraEngine) -> Result<(), IpcError> {
    save_list(tx, "templates", engine.templates())?;
    save_list(tx, "day_notes", engine.day_notes())?;
    save_list(tx, "trash", engine.trash())?;
    // Always with the calendar it describes, or a restart would mistake one for a change of the other.
    save_list(tx, "cloud", engine.cloud_snapshot().as_slice())
}

/// Persists only templates, day notes, the trash and the state of sync.
pub fn persist_lists(conn: &mut Connection, engine: &TokizoraEngine) -> Result<(), IpcError> {
    let tx = conn.transaction()?;
    persist_lists_tx(&tx, engine)?;
    tx.commit()?;
    Ok(())
}

/// Rewrites the (small) layers table and engine preferences from the engine's stored state.
fn persist_layers_and_prefs(tx: &Transaction<'_>, engine: &TokizoraEngine) -> Result<(), IpcError> {
    persist_travel_tx(tx, engine, 0)?;
    persist_lists_tx(tx, engine)?;
    tx.execute("DELETE FROM layers", [])?;
    for (pos, layer) in engine.stored_layers().iter().enumerate() {
        let sharing_json = match &layer.sharing {
            Some(s) => Some(serde_json::to_string(s)?),
            None => None,
        };
        tx.execute(
            "INSERT INTO layers
               (id, name, color_hex, sharing, show_on_home, color_override, muted, position, alert_lead_min)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                layer.id,
                layer.name,
                layer.color_hex,
                sharing_json,
                i64::from(layer.subscription.show_on_home),
                layer.subscription.color_override,
                i64::from(layer.subscription.muted),
                pos as i64,
                layer.subscription.alert_lead_min,
            ],
        )?;
    }
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('engine_preferences', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![serde_json::to_string(engine.preferences())?],
    )?;
    Ok(())
}

/// Persists affected items, rewrites `position` to preserve exact Vec ordering, and reconciles
/// `sync_outbox` (upserting pending ops and cancelling rows whose item returned to baseline).
pub fn persist_mutation(
    conn: &mut Connection,
    engine: &TokizoraEngine,
    affected_ids: &[String],
    now_ms: i64,
) -> Result<(), IpcError> {
    let tx = conn.transaction()?;

    for id in affected_ids {
        if let Some((pos, item)) = engine
            .list_items()
            .iter()
            .enumerate()
            .find(|(_, i)| i.id == *id)
        {
            upsert_item_row(&tx, item, pos as i64, now_ms)?;
        } else {
            tx.execute("DELETE FROM calendar_items WHERE id = ?1", params![id])?;
        }
    }

    // Keep exact `Vec<CalendarItem>` order identical across restarts.
    {
        let mut pos_stmt = tx.prepare("UPDATE calendar_items SET position = ?1 WHERE id = ?2")?;
        for (pos, item) in engine.list_items().iter().enumerate() {
            pos_stmt.execute(params![pos as i64, item.id])?;
        }
    }

    persist_layers_and_prefs(&tx, engine)?;
    reconcile_outbox(&tx, &engine.pending_sync_operations(), now_ms)?;
    tx.commit()?;
    Ok(())
}

/// Replaces all stored items in SQLite with `engine.list_items()` and cancels active outbox rows.
pub fn replace_all_items(
    conn: &mut Connection,
    engine: &TokizoraEngine,
    now_ms: i64,
) -> Result<(), IpcError> {
    let tx = conn.transaction()?;
    replace_all_tx(&tx, engine, now_ms)?;
    tx.commit()?;
    Ok(())
}

/// Replaces everything stored with a restored backup in one transaction. The outbox is emptied, not
/// just cancelled: nothing of the old calendar may reach a provider after the restore.
pub fn restore_all(conn: &mut Connection, engine: &TokizoraEngine, now_ms: i64) -> Result<(), IpcError> {
    let tx = conn.transaction()?;
    replace_all_tx(&tx, engine, now_ms)?;
    tx.execute("DELETE FROM sync_outbox", [])?;
    tx.commit()?;
    Ok(())
}

fn replace_all_tx(tx: &Transaction<'_>, engine: &TokizoraEngine, now_ms: i64) -> Result<(), IpcError> {
    tx.execute("DELETE FROM calendar_items", [])?;
    tx.execute(
        "UPDATE sync_outbox SET cancelled_at_ms = ?1
         WHERE processed_at_ms IS NULL AND cancelled_at_ms IS NULL",
        params![now_ms],
    )?;

    for (pos, item) in engine.list_items().iter().enumerate() {
        upsert_item_row(tx, item, pos as i64, now_ms)?;
    }

    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('seeded', '1')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [],
    )?;

    persist_layers_and_prefs(tx, engine)?;
    reconcile_outbox(tx, &engine.pending_sync_operations(), now_ms)?;
    Ok(())
}

/// True for a database nothing was ever saved to: the page offers first-run setup only then, so an emptied
/// or restored calendar never sees it again. Databases from before `seeded` existed count as used
/// as soon as they hold anything.
pub fn is_new_database(conn: &Connection) -> Result<bool, IpcError> {
    let used: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM meta WHERE key = 'seeded')
             OR EXISTS (SELECT 1 FROM calendar_items)
             OR EXISTS (SELECT 1 FROM layers)",
        [],
        |row| row.get(0),
    )?;
    Ok(!used)
}

/// Persists `Clean` sync states after `flush_due_sync` and marks flushed outbox rows processed.
pub fn mark_outbox_processed(
    conn: &mut Connection,
    engine: &TokizoraEngine,
    flushed: &[PendingSyncOperation],
    now_ms: i64,
) -> Result<(), IpcError> {
    if flushed.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction()?;
    for op in flushed {
        if let Some((pos, item)) = engine
            .list_items()
            .iter()
            .enumerate()
            .find(|(_, i)| i.id == op.item_id)
        {
            upsert_item_row(&tx, item, pos as i64, now_ms)?;
        }
        tx.execute(
            "UPDATE sync_outbox SET processed_at_ms = ?1
             WHERE item_id = ?2 AND processed_at_ms IS NULL AND cancelled_at_ms IS NULL",
            params![now_ms, op.item_id],
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn upsert_item_row(
    tx: &Transaction<'_>,
    item: &CalendarItem,
    position: i64,
    now_ms: i64,
) -> Result<(), IpcError> {
    let (time_mode, start_utc, end_utc, start_local, end_local, origin_tz, start_date, end_date) =
        match &item.time_mode {
            TimeMode::FixedUtc { start_utc, end_utc } => (
                "fixed_utc",
                Some(start_utc.as_str()),
                Some(end_utc.as_str()),
                None,
                None,
                None,
                None,
                None,
            ),
            TimeMode::FloatingLocal {
                start_local,
                end_local,
                origin_tz,
            } => (
                "floating_local",
                None,
                None,
                Some(start_local.as_str()),
                Some(end_local.as_str()),
                origin_tz.as_deref(),
                None,
                None,
            ),
            TimeMode::AllDay {
                start_date,
                end_date,
            } => (
                "all_day",
                None,
                None,
                None,
                None,
                None,
                Some(start_date.as_str()),
                Some(end_date.as_str()),
            ),
            TimeMode::Unscheduled => ("unscheduled", None, None, None, None, None, None, None),
        };

    let checklist_json = serde_json::to_string(&item.checklist)?;
    let import_source_json = match &item.import_source {
        Some(src) => Some(serde_json::to_string(src)?),
        None => None,
    };
    let recurrence_tz_mode = item.recurrence_tz_mode.map(|m| match m {
        RecurrenceTzMode::Origin => "origin",
        RecurrenceTzMode::FollowCurrent => "follow_current",
    });

    tx.execute(
        "INSERT INTO calendar_items (
            id, calendar_id, external_id, ical_uid,
            item_kind, title, notes, location,
            time_mode, start_utc, end_utc, start_local, end_local, origin_tz, start_date, end_date,
            prep_min, travel_min, recovery_min,
            checklist, color_hex,
            rrule, recurrence_master_id, original_start_utc,
            is_cancelled, is_completed, sync_state, import_source,
            position, updated_at_ms,
            recurrence_origin_tz, recurrence_tz_mode, alert_lead_min, extra
         ) VALUES (
            ?1, ?2, ?3, ?4,
            ?5, ?6, ?7, ?8,
            ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16,
            ?17, ?18, ?19,
            ?20, ?21,
            ?22, ?23, ?24,
            ?25, ?26, ?27, ?28,
            ?29, ?30,
            ?31, ?32, ?33, ?34
         )
         ON CONFLICT(id) DO UPDATE SET
            calendar_id = excluded.calendar_id,
            external_id = excluded.external_id,
            ical_uid = excluded.ical_uid,
            item_kind = excluded.item_kind,
            title = excluded.title,
            notes = excluded.notes,
            location = excluded.location,
            time_mode = excluded.time_mode,
            start_utc = excluded.start_utc,
            end_utc = excluded.end_utc,
            start_local = excluded.start_local,
            end_local = excluded.end_local,
            origin_tz = excluded.origin_tz,
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            prep_min = excluded.prep_min,
            travel_min = excluded.travel_min,
            recovery_min = excluded.recovery_min,
            checklist = excluded.checklist,
            color_hex = excluded.color_hex,
            rrule = excluded.rrule,
            recurrence_master_id = excluded.recurrence_master_id,
            original_start_utc = excluded.original_start_utc,
            is_cancelled = excluded.is_cancelled,
            is_completed = excluded.is_completed,
            sync_state = excluded.sync_state,
            import_source = excluded.import_source,
            position = excluded.position,
            updated_at_ms = excluded.updated_at_ms,
            recurrence_origin_tz = excluded.recurrence_origin_tz,
            recurrence_tz_mode = excluded.recurrence_tz_mode,
            alert_lead_min = excluded.alert_lead_min,
            extra = excluded.extra",
        params![
            item.id,
            item.calendar_id,
            item.external_id,
            item.ical_uid,
            item_kind_to_db(item.kind),
            item.title,
            item.notes,
            item.location,
            time_mode,
            start_utc,
            end_utc,
            start_local,
            end_local,
            origin_tz,
            start_date,
            end_date,
            i64::from(item.buffers.prep_min),
            i64::from(item.buffers.travel_min),
            i64::from(item.buffers.recovery_min),
            checklist_json,
            item.color_hex,
            item.rrule,
            item.recurrence_master_id,
            item.original_start_utc,
            i64::from(item.is_cancelled),
            i64::from(item.is_completed),
            sync_state_to_db(item.sync_state),
            import_source_json,
            position,
            now_ms,
            item.origin_tz,
            recurrence_tz_mode,
            item.alert_lead_min,
            item_extra(item)?,
        ],
    )?;

    Ok(())
}

fn reconcile_outbox(
    tx: &Transaction<'_>,
    pending_ops: &[PendingSyncOperation],
    now_ms: i64,
) -> Result<(), IpcError> {
    let active_ids: HashSet<&str> = pending_ops.iter().map(|op| op.item_id.as_str()).collect();

    // Cancel any active outbox row whose item is no longer pending (e.g. Undo returned to baseline).
    let existing_active: Vec<(i64, Option<String>)> = {
        let mut stmt = tx.prepare(
            "SELECT id, item_id FROM sync_outbox
             WHERE processed_at_ms IS NULL AND cancelled_at_ms IS NULL",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let mut active_row_by_item: std::collections::HashMap<String, i64> =
        std::collections::HashMap::new();
    for (row_id, item_id) in existing_active {
        match item_id {
            Some(ref id) if active_ids.contains(id.as_str()) => {
                active_row_by_item.insert(id.clone(), row_id);
            }
            _ => {
                tx.execute(
                    "UPDATE sync_outbox SET cancelled_at_ms = ?1 WHERE id = ?2",
                    params![now_ms, row_id],
                )?;
            }
        }
    }

    for op in pending_ops {
        let operation = match op.kind {
            SyncOperationKind::Upsert => "upsert",
            SyncOperationKind::Delete => "delete",
        };
        let payload = serde_json::to_string(op)?;
        if let Some(&row_id) = active_row_by_item.get(&op.item_id) {
            tx.execute(
                "UPDATE sync_outbox
                 SET operation = ?1, payload = ?2, not_before_ms = ?3
                 WHERE id = ?4",
                params![operation, payload, op.deadline_ms, row_id],
            )?;
        } else {
            let idempotency_key = format!("{}:{}:{}", op.item_id, op.deadline_ms, now_ms);
            tx.execute(
                "INSERT INTO sync_outbox (item_id, operation, payload, idempotency_key, not_before_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(idempotency_key) DO UPDATE SET
                   operation = excluded.operation,
                   payload = excluded.payload,
                   not_before_ms = excluded.not_before_ms,
                   cancelled_at_ms = NULL",
                params![op.item_id, operation, payload, idempotency_key, op.deadline_ms],
            )?;
        }
    }

    Ok(())
}

fn known_view_mode(mode: &str) -> Option<&'static str> {
    match mode {
        "day" => Some("day"),
        "week" => Some("week"),
        "year" => Some("year"),
        // "rolling4w" was saved before Month replaced the 4-week view.
        "month" | "rolling4w" => Some("month"),
        _ => None,
    }
}

/// Reads sanitized `UserPreferences` from the SQLite `preferences` table.
pub fn get_preferences(conn: &Connection) -> Result<UserPreferences, IpcError> {
    let mut prefs = UserPreferences::default();

    let read_str = |key: &str| -> Result<Option<String>, IpcError> {
        Ok(conn
            .query_row(
                "SELECT value FROM preferences WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?)
    };

    if let Some(theme) = read_str("theme")? {
        if matches!(theme.as_str(), "yozora" | "asazora" | "dynamic") {
            prefs.theme = theme;
        }
    }
    if let Some(view_tz) = read_str("viewTz")? {
        let trimmed = view_tz.trim();
        if is_valid_tz(trimmed) {
            prefs.view_tz = trimmed.to_string();
        }
    }
    if let Some(raw_sec) = read_str("secondaryTimeZones")? {
        if let Ok(parsed) = serde_json::from_str::<Vec<String>>(&raw_sec) {
            prefs.secondary_time_zones = sanitize_secondary_tzs(&parsed, &prefs.view_tz);
        }
    } else {
        prefs.secondary_time_zones =
            sanitize_secondary_tzs(&prefs.secondary_time_zones, &prefs.view_tz);
    }
    if let Some(view_mode) = read_str("viewMode")? {
        if let Some(view_mode) = known_view_mode(&view_mode) {
            prefs.view_mode = view_mode.into();
        }
    }
    if let Some(raw_qh) = read_str("quietHoursCollapsed")? {
        if let Ok(val) = serde_json::from_str::<bool>(&raw_qh) {
            prefs.quiet_hours_collapsed = val;
        }
    }
    if let Some(raw_tbd) = read_str("tbdDrawerOpen")? {
        if let Ok(val) = serde_json::from_str::<bool>(&raw_tbd) {
            prefs.tbd_drawer_open = val;
        }
    }
    if let Some(raw_switches) = read_str("switches")? {
        if let Ok(parsed) = serde_json::from_str::<BTreeMap<String, Value>>(&raw_switches) {
            prefs.switches = boolean_switches(&parsed);
        }
    }

    Ok(prefs)
}

/// Applies a partial preferences patch with the exact same sanitization & primary/secondary swap
/// rule as `apps/web/src/bridge/preferences.ts`, then persists to SQLite.
pub fn update_preferences(
    conn: &mut Connection,
    patch: UserPreferencesPatch,
) -> Result<UserPreferences, IpcError> {
    let current = get_preferences(conn)?;
    let mut next = current.clone();

    if let Some(theme) = patch.theme {
        if matches!(theme.as_str(), "yozora" | "asazora" | "dynamic") {
            next.theme = theme;
        }
    }
    if let Some(view_mode) = patch.view_mode {
        if let Some(view_mode) = known_view_mode(&view_mode) {
            next.view_mode = view_mode.into();
        }
    }
    if let Some(qh) = patch.quiet_hours_collapsed {
        next.quiet_hours_collapsed = qh;
    }
    if let Some(tbd) = patch.tbd_drawer_open {
        next.tbd_drawer_open = tbd;
    }
    if let Some(switches) = &patch.switches {
        next.switches.extend(boolean_switches(switches));
    }

    let mut swapped_secondaries: Option<Vec<String>> = None;
    if let Some(ref candidate_tz) = patch.view_tz {
        let trimmed = candidate_tz.trim();
        if is_valid_tz(trimmed) {
            if patch.secondary_time_zones.is_none() && trimmed != current.view_tz {
                if let Some(idx) = current
                    .secondary_time_zones
                    .iter()
                    .position(|tz| tz == trimmed)
                {
                    let mut swapped = current.secondary_time_zones.clone();
                    swapped[idx] = current.view_tz.clone();
                    swapped_secondaries = Some(swapped);
                }
            }
            next.view_tz = trimmed.to_string();
        }
    }

    let raw_secondaries = patch
        .secondary_time_zones
        .or(swapped_secondaries)
        .unwrap_or(next.secondary_time_zones);
    next.secondary_time_zones = sanitize_secondary_tzs(&raw_secondaries, &next.view_tz);

    let tx = conn.transaction()?;
    let pairs = [
        ("theme", next.theme.clone()),
        ("viewTz", next.view_tz.clone()),
        (
            "secondaryTimeZones",
            serde_json::to_string(&next.secondary_time_zones)?,
        ),
        ("viewMode", next.view_mode.clone()),
        (
            "quietHoursCollapsed",
            serde_json::to_string(&next.quiet_hours_collapsed)?,
        ),
        ("tbdDrawerOpen", serde_json::to_string(&next.tbd_drawer_open)?),
        ("switches", serde_json::to_string(&next.switches)?),
    ];
    for (k, v) in pairs {
        tx.execute(
            "INSERT INTO preferences (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![k, v],
        )?;
    }
    tx.commit()?;

    Ok(next)
}

fn is_valid_tz(tz: &str) -> bool {
    !tz.is_empty() && TimeZone::get(tz).is_ok()
}

fn sanitize_secondary_tzs(raw: &[String], primary_tz: &str) -> Vec<String> {
    let mut out = Vec::new();
    for tz in raw {
        let trimmed = tz.trim();
        if trimmed.is_empty()
            || trimmed == primary_tz
            || out.iter().any(|existing: &String| existing == trimmed)
            || !is_valid_tz(trimmed)
        {
            continue;
        }
        out.push(trimmed.to_string());
        if out.len() >= MAX_SECONDARY_TIMEZONES {
            break;
        }
    }
    out
}

fn item_kind_to_db(kind: ItemKind) -> &'static str {
    match kind {
        ItemKind::Context => "context",
        ItemKind::Event => "event",
        ItemKind::Task => "task",
        ItemKind::TbdDraft => "tbd_draft",
    }
}

fn parse_item_kind(raw: &str) -> Result<ItemKind, IpcError> {
    match raw {
        "context" => Ok(ItemKind::Context),
        "event" => Ok(ItemKind::Event),
        "task" => Ok(ItemKind::Task),
        "tbd_draft" => Ok(ItemKind::TbdDraft),
        other => Err(IpcError::storage(format!("unknown item_kind: {other}"))),
    }
}

fn sync_state_to_db(state: SyncState) -> &'static str {
    match state {
        SyncState::LocalOnly => "local_only",
        SyncState::Clean => "clean",
        SyncState::PendingPush => "pending_push",
        SyncState::Conflict => "conflict",
    }
}

fn parse_sync_state(raw: &str) -> Result<SyncState, IpcError> {
    match raw {
        "local_only" => Ok(SyncState::LocalOnly),
        "clean" => Ok(SyncState::Clean),
        "pending_push" => Ok(SyncState::PendingPush),
        "conflict" => Ok(SyncState::Conflict),
        other => Err(IpcError::storage(format!("unknown sync_state: {other}"))),
    }
}

#[allow(clippy::too_many_arguments)]
fn parse_time_mode(
    mode: &str,
    start_utc: Option<String>,
    end_utc: Option<String>,
    start_local: Option<String>,
    end_local: Option<String>,
    origin_tz: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
) -> Result<TimeMode, IpcError> {
    match mode {
        "fixed_utc" => Ok(TimeMode::FixedUtc {
            start_utc: start_utc.ok_or_else(|| IpcError::storage("missing start_utc"))?,
            end_utc: end_utc.ok_or_else(|| IpcError::storage("missing end_utc"))?,
        }),
        "floating_local" => Ok(TimeMode::FloatingLocal {
            start_local: start_local.ok_or_else(|| IpcError::storage("missing start_local"))?,
            end_local: end_local.ok_or_else(|| IpcError::storage("missing end_local"))?,
            origin_tz,
        }),
        "all_day" => Ok(TimeMode::AllDay {
            start_date: start_date.ok_or_else(|| IpcError::storage("missing start_date"))?,
            end_date: end_date.ok_or_else(|| IpcError::storage("missing end_date"))?,
        }),
        "unscheduled" => Ok(TimeMode::Unscheduled),
        other => Err(IpcError::storage(format!("unknown time_mode: {other}"))),
    }
}
