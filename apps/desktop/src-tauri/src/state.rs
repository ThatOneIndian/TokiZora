use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use rusqlite::Connection;
use tokizora_core::run_late::RunLate;
use tokizora_core::{
    CalendarItem, Command, DeviceLocale, EngineMutationResult, EngineSnapshot, IcsImportSummary,
    ImportIcsOptions, PendingSyncOperation, TokizoraEngine, TravelApplyResult, TravelEstimate,
    TravelRequest,
};

use crate::db::{self, UserPreferences, UserPreferencesPatch};
use crate::debounce::{DebounceHandle, NoopSink, SyncSink};
use crate::error::IpcError;
use crate::settings::{self, DesktopSettings};

/// Shared desktop host state owned by Tauri (`tauri::State<DesktopState>`).
pub struct DesktopState {
    pub engine: RwLock<TokizoraEngine>,
    pub db: Mutex<Connection>,
    pub debounce: DebounceHandle,
    pub sink: Arc<dyn SyncSink>,
    /// Where the database file lives (backups sit beside it); `None` for an in-memory one.
    pub data_dir: Option<PathBuf>,
    /// Held for the whole of any backup operation (outermost: before the engine or database lock).
    pub backup_lock: Mutex<()>,
    /// What the device says about weeks and the clock. Never stored; kept when the engine is replaced.
    /// Lock order: the engine first, then this; never the other way round.
    pub locale: Mutex<DeviceLocale>,
    /// The zone the engine was last given.
    time_zone: Mutex<Option<String>>,
}

impl DesktopState {
    /// Hydrates a [`TokizoraEngine`] from `conn` and constructs `DesktopState`.
    pub fn from_connection(conn: Connection, sink: Arc<dyn SyncSink>) -> Result<Self, IpcError> {
        let locale = crate::locale::system().unwrap_or_default();
        let mut engine = TokizoraEngine::from_snapshot(EngineSnapshot {
            version: 1,
            items: db::load_items(&conn)?,
            layers: db::load_layers(&conn)?,
            preferences: Some(db::load_engine_preferences(&conn)?),
            travel_settings: db::load_travel_settings(&conn)?,
            travel_plans: db::load_travel_plans(&conn)?,
            // Desktop persists its queue in the SQLite outbox, not in the snapshot.
            pending_sync: Vec::new(),
            templates: db::load_list(&conn, "templates")?,
            day_notes: db::load_list(&conn, "day_notes")?,
            trash: db::load_list(&conn, "trash")?,
            cloud: db::load_list(&conn, "cloud")?.pop(),
        });
        crate::locale::give(&mut engine, locale, crate::locale::time_zone())?;
        let data_dir = conn
            .path()
            .filter(|path| !path.is_empty())
            .and_then(|path| Path::new(path).parent().map(Path::to_path_buf));
        Ok(Self {
            engine: RwLock::new(engine),
            db: Mutex::new(conn),
            debounce: DebounceHandle::new(),
            sink,
            data_dir,
            backup_lock: Mutex::new(()),
            locale: Mutex::new(locale),
            time_zone: Mutex::new(crate::locale::time_zone()),
        })
    }

    /// Convenience constructor with the Round 2 [`NoopSink`].
    pub fn from_connection_default(conn: Connection) -> Result<Self, IpcError> {
        Self::from_connection(conn, Arc::new(NoopSink))
    }

    /// Runs a core mutation under the engine write lock, persists affected rows + outbox
    /// transactionally, and rolls back `*engine` if SQLite fails.
    pub fn apply_command_inner(
        &self,
        command: Command,
        now_ms: i64,
    ) -> Result<(EngineMutationResult, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let res = engine.apply(command, now_ms)?;
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::persist_mutation(&mut db, &engine, &res.affected_ids, now_ms) {
            *engine = before;
            return Err(err);
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((res, next_deadline))
    }

    /// Plans travel lookups for a viewport (pure on the data; remembers the viewport in memory so
    /// later estimate fingerprints can be validated). Persists nothing.
    pub fn plan_travel_requests_inner(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
        force_item_id: Option<&str>,
    ) -> Result<Vec<TravelRequest>, IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        Ok(engine.plan_travel_requests_tracked_with(
            start_date,
            end_date,
            view_tz,
            now_ms,
            force_item_id,
        )?)
    }

    /// Applies provider answers and persists the sidecar only (never the outbox or item rows).
    pub fn apply_travel_estimates_inner(
        &self,
        estimates: Vec<TravelEstimate>,
        record_history: bool,
        now_ms: i64,
    ) -> Result<TravelApplyResult, IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let res = engine.apply_travel_estimates(estimates, record_history, now_ms)?;
        if !res.accepted.is_empty() {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = db::persist_travel(&mut db, &engine, now_ms) {
                *engine = before;
                return Err(err);
            }
        }
        Ok(res)
    }

    /// Coarse-grained JSON dispatch with persistence. Item/layer/preference changes rewrite the
    /// item table (existing behaviour); travel-only changes persist just the travel sidecar and
    /// leave the sync outbox untouched.
    pub fn dispatch_json_inner(
        &self,
        request_json: &str,
        now_ms: i64,
    ) -> Result<(String, Option<i64>), IpcError> {
        let now = now_ms;
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let before_items = engine.list_items().to_vec();
        let before_layers = engine.stored_layers().to_vec();
        let before_prefs = engine.preferences().clone();
        let before_lists = (engine.templates().to_vec(), engine.day_notes().to_vec(), engine.trash().to_vec());
        let before_cloud = engine.cloud_steps();
        let before_travel = (engine.travel_settings().clone(), engine.travel_plans().clone());
        let out = engine.dispatch_json(request_json, now)?;
        if engine.list_items() != before_items.as_slice()
            || engine.stored_layers() != before_layers.as_slice()
            || engine.preferences() != &before_prefs
        {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = crate::db::replace_all_items(&mut db, &engine, now) {
                *engine = before;
                return Err(err);
            }
        } else if engine.travel_settings() != &before_travel.0 || engine.travel_plans() != &before_travel.1 {
            // Travel-only change: persist the sidecar without touching items or the sync outbox.
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = crate::db::persist_travel(&mut db, &engine, now) {
                *engine = before;
                return Err(err);
            }
        }
        if engine.cloud_steps() != before_cloud
            || (engine.templates(), engine.day_notes(), engine.trash())
                != (&before_lists.0[..], &before_lists.1[..], &before_lists.2[..])
        {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = crate::db::persist_lists(&mut db, &engine) {
                *engine = before;
                return Err(err);
            }
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((out, next_deadline))
    }

    pub fn bulk_shift_remaining_inner(
        &self,
        date_str: &str,
        after_minute: u16,
        delta_min: i32,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<(EngineMutationResult, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let res =
            engine.bulk_shift_remaining(date_str, after_minute, delta_min, view_tz, now_ms)?;
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::persist_mutation(&mut db, &engine, &res.affected_ids, now_ms) {
            *engine = before;
            return Err(err);
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((res, next_deadline))
    }

    /// "Running late" on an alert: the core moves what can move for the rest of today, counted from
    /// now in the view zone, as one undo step.
    pub fn running_late_inner(
        &self,
        delta_min: u16,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<(RunLate, Option<i64>), IpcError> {
        let now = jiff::Timestamp::from_millisecond(now_ms)
            .and_then(|t| t.in_tz(view_tz))
            .map(|z| z.datetime())
            .map_err(|e| IpcError::new("invalidTimestamp", e.to_string()))?;
        let minute = now.hour() as u16 * 60 + now.minute() as u16;
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let late = engine.run_late(&now.date().to_string(), minute, delta_min, view_tz, false, now_ms)?;
        if let Some(res) = &late.result {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = db::persist_mutation(&mut db, &engine, &res.affected_ids, now_ms) {
                *engine = before;
                return Err(err);
            }
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((late, next_deadline))
    }

    pub fn undo_inner(
        &self,
        now_ms: i64,
    ) -> Result<(Option<EngineMutationResult>, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let Some(res) = engine.undo(now_ms) else {
            return Ok((None, engine.next_sync_deadline_ms()));
        };
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::persist_mutation(&mut db, &engine, &res.affected_ids, now_ms) {
            *engine = before;
            return Err(err);
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((Some(res), next_deadline))
    }

    pub fn redo_inner(
        &self,
        now_ms: i64,
    ) -> Result<(Option<EngineMutationResult>, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let Some(res) = engine.redo(now_ms) else {
            return Ok((None, engine.next_sync_deadline_ms()));
        };
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::persist_mutation(&mut db, &engine, &res.affected_ids, now_ms) {
            *engine = before;
            return Err(err);
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((Some(res), next_deadline))
    }

    pub fn flush_due_sync_inner(
        &self,
        now_ms: i64,
    ) -> Result<(Vec<PendingSyncOperation>, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let flushed = engine.flush_due_sync(now_ms);
        if !flushed.is_empty() {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) = db::mark_outbox_processed(&mut db, &engine, &flushed, now_ms) {
                *engine = before;
                return Err(err);
            }
            drop(db);
            self.sink.dispatch(flushed.clone());
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((flushed, next_deadline))
    }

    pub fn load_snapshot_inner(&self, snapshot: EngineSnapshot, now_ms: i64) -> Result<(), IpcError> {
        let mut next_engine = TokizoraEngine::from_snapshot(snapshot);
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let locale = *self.locale.lock().map_err(IpcError::poisoned)?;
        crate::locale::give(&mut next_engine, locale, crate::locale::time_zone())?;
        *engine = next_engine;
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::replace_all_items(&mut db, &engine, now_ms) {
            *engine = before;
            return Err(err);
        }
        Ok(())
    }

    pub fn reset_engine_inner(
        &self,
        initial_items: Option<Vec<CalendarItem>>,
        now_ms: i64,
    ) -> Result<Vec<CalendarItem>, IpcError> {
        let mut next_engine = TokizoraEngine::with_items(initial_items.unwrap_or_default());
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let locale = *self.locale.lock().map_err(IpcError::poisoned)?;
        crate::locale::give(&mut next_engine, locale, crate::locale::time_zone())?;
        *engine = next_engine;
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        if let Err(err) = db::replace_all_items(&mut db, &engine, now_ms) {
            *engine = before;
            return Err(err);
        }
        Ok(engine.list_items().to_vec())
    }

    pub fn import_ics_inner(
        &self,
        ics_text: &str,
        options: &ImportIcsOptions,
        now_ms: i64,
    ) -> Result<(IcsImportSummary, Option<i64>), IpcError> {
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
        let summary = engine.import_ics(ics_text, options, now_ms)?;
        if !summary.mutation.affected_ids.is_empty() {
            let mut db = self.db.lock().map_err(IpcError::poisoned)?;
            if let Err(err) =
                db::persist_mutation(&mut db, &engine, &summary.mutation.affected_ids, now_ms)
            {
                *engine = before;
                return Err(err);
            }
        }
        let next_deadline = engine.next_sync_deadline_ms();
        Ok((summary, next_deadline))
    }

    /// The Mac's own answer when there is one (it sees the 24-hour switch; a web view does not), else
    /// what the page sent. Given to the engine; nothing is saved, so the database is never rewritten
    /// because of it.
    pub fn sync_device_locale_inner(&self, page: DeviceLocale) -> Result<DeviceLocale, IpcError> {
        let next = crate::locale::system().unwrap_or(page);
        self.set_device_locale_inner(next)?;
        Ok(next)
    }

    /// Looks again at what macOS says (the alerts tick); a no-op elsewhere.
    pub fn refresh_system_locale(&self) -> Result<(), IpcError> {
        match crate::locale::system() {
            Some(next) => self.set_device_locale_inner(next),
            None => Ok(()),
        }
    }

    pub fn set_device_locale_inner(&self, next: DeviceLocale) -> Result<(), IpcError> {
        let mut current = self.locale.lock().map_err(IpcError::poisoned)?;
        let mut zone = self.time_zone.lock().map_err(IpcError::poisoned)?;
        let here = crate::locale::time_zone();
        if *current == next && *zone == here {
            return Ok(());
        }
        *current = next;
        zone.clone_from(&here);
        drop((current, zone));
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        Ok(crate::locale::give(&mut engine, next, here)?)
    }

    pub fn desktop_settings_inner(&self) -> Result<DesktopSettings, IpcError> {
        let db = self.db.lock().map_err(IpcError::poisoned)?;
        settings::load(&db)
    }

    pub fn save_desktop_settings_inner(&self, next: &DesktopSettings) -> Result<(), IpcError> {
        let db = self.db.lock().map_err(IpcError::poisoned)?;
        settings::save(&db, next)
    }

    pub fn get_preferences_inner(&self) -> Result<UserPreferences, IpcError> {
        let db = self.db.lock().map_err(IpcError::poisoned)?;
        db::get_preferences(&db)
    }

    pub fn update_preferences_inner(
        &self,
        patch: UserPreferencesPatch,
    ) -> Result<UserPreferences, IpcError> {
        let mut db = self.db.lock().map_err(IpcError::poisoned)?;
        db::update_preferences(&mut db, patch)
    }
}
