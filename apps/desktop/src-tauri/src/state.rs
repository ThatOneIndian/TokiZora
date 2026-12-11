use std::sync::{Arc, Mutex, RwLock};

use rusqlite::Connection;
use tokizora_core::{
    CalendarItem, Command, EngineMutationResult, EngineSnapshot, IcsImportSummary,
    ImportIcsOptions, PendingSyncOperation, TokizoraEngine,
};

use crate::db::{self, UserPreferences, UserPreferencesPatch};
use crate::debounce::{DebounceHandle, NoopSink, SyncSink};
use crate::error::IpcError;

/// Shared desktop host state owned by Tauri (`tauri::State<DesktopState>`).
pub struct DesktopState {
    pub engine: RwLock<TokizoraEngine>,
    pub db: Mutex<Connection>,
    pub debounce: DebounceHandle,
    pub sink: Arc<dyn SyncSink>,
}

impl DesktopState {
    /// Hydrates a [`TokizoraEngine`] from `conn` and constructs `DesktopState`.
    pub fn from_connection(conn: Connection, sink: Arc<dyn SyncSink>) -> Result<Self, IpcError> {
        let engine = TokizoraEngine::from_snapshot(EngineSnapshot {
            version: 1,
            items: db::load_items(&conn)?,
            layers: db::load_layers(&conn)?,
            preferences: Some(db::load_engine_preferences(&conn)?),
            // Desktop persists its queue in the SQLite outbox, not in the snapshot.
            pending_sync: Vec::new(),
        });
        Ok(Self {
            engine: RwLock::new(engine),
            db: Mutex::new(conn),
            debounce: DebounceHandle::new(),
            sink,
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
        let next_engine = TokizoraEngine::from_snapshot(snapshot);
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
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
        let next_engine = TokizoraEngine::with_items(initial_items.unwrap_or_default());
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let before = engine.clone();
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
