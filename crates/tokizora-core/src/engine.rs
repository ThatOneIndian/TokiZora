use std::collections::{BTreeMap, HashSet};

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::Timestamp;

use crate::commands::{
    dirty_sync_state, shift_time_mode, Command, CommandHistory, EngineMutationResult,
    EngineSnapshot, HistoryEntry, PendingSyncOperation, SyncOperationKind, SYNC_GRACE_WINDOW_MS,
};
use crate::model::{
    CalendarItem, CoreError, ItemKind, ProjectedDay, ProjectedRange, QuietHoursConfig, SyncState,
    TimeMode,
};
use crate::time::{project_day_items, project_range};

#[derive(Debug, Clone, PartialEq, Eq)]
struct InternalPendingSync {
    baseline: Option<CalendarItem>,
    deadline_ms: i64,
}

/// Stateful local-first calendar engine managing items, reversible command history,
/// 5-second sync-debounce queue, and dual-time day/range projections.
#[derive(Debug, Clone, Default)]
pub struct TokizoraEngine {
    items: Vec<CalendarItem>,
    history: CommandHistory,
    pending_sync: BTreeMap<String, InternalPendingSync>,
}

impl TokizoraEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_items(items: Vec<CalendarItem>) -> Self {
        Self {
            items,
            history: CommandHistory::new(),
            pending_sync: BTreeMap::new(),
        }
    }

    /// Executes a reversible `Command` and arms the 5-second sync-debounce queue.
    pub fn apply(&mut self, cmd: Command, now_ms: i64) -> Result<EngineMutationResult, CoreError> {
        let before_items = self.items.clone();
        let mut working_items = self.items.clone();
        let (undo_label, affected_ids) = execute_command(&mut working_items, cmd)?;

        // Capture baselines before committing the mutation for any affected IDs not yet queued.
        let mut baselines: Vec<(String, Option<CalendarItem>)> =
            Vec::with_capacity(affected_ids.len());
        for id in &affected_ids {
            if !self.pending_sync.contains_key(id) {
                baselines.push((id.clone(), self.get_item(id).cloned()));
            }
        }

        self.items = working_items;
        self.history.push(HistoryEntry {
            undo_label: undo_label.clone(),
            affected_ids: affected_ids.clone(),
            before_items,
            after_items: self.items.clone(),
        });

        for (id, baseline) in baselines {
            self.pending_sync.insert(
                id,
                InternalPendingSync {
                    baseline,
                    deadline_ms: now_ms + SYNC_GRACE_WINDOW_MS,
                },
            );
        }
        self.reconcile_pending_sync(&affected_ids, now_ms);

        Ok(self.mutation_result(undo_label, affected_ids))
    }

    /// Undoes the most recent command, restoring byte-identical items and cancelling
    /// any pending sync operations whose item state returned to its pre-queue baseline.
    pub fn undo(&mut self, now_ms: i64) -> Option<EngineMutationResult> {
        let entry = self.history.pop_undo()?;

        for id in &entry.affected_ids {
            if !self.pending_sync.contains_key(id) {
                self.pending_sync.insert(
                    id.clone(),
                    InternalPendingSync {
                        baseline: self.get_item(id).cloned(),
                        deadline_ms: now_ms + SYNC_GRACE_WINDOW_MS,
                    },
                );
            }
        }

        self.items = entry.before_items;
        self.reconcile_pending_sync(&entry.affected_ids, now_ms);

        Some(self.mutation_result(entry.undo_label, entry.affected_ids))
    }

    /// Redoes the most recently undone command and updates the sync-debounce queue.
    pub fn redo(&mut self, now_ms: i64) -> Option<EngineMutationResult> {
        let entry = self.history.pop_redo()?;

        for id in &entry.affected_ids {
            if !self.pending_sync.contains_key(id) {
                self.pending_sync.insert(
                    id.clone(),
                    InternalPendingSync {
                        baseline: self.get_item(id).cloned(),
                        deadline_ms: now_ms + SYNC_GRACE_WINDOW_MS,
                    },
                );
            }
        }

        self.items = entry.after_items;
        self.reconcile_pending_sync(&entry.affected_ids, now_ms);

        Some(self.mutation_result(entry.undo_label, entry.affected_ids))
    }

    /// Finds all non-completed, non-cancelled, non-master `Event`/`Task` items starting at
    /// or after `after_minute` on `date_str` in `view_tz` and shifts them atomically.
    pub fn bulk_shift_remaining(
        &mut self,
        date_str: &str,
        after_minute: u16,
        delta_min: i32,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<EngineMutationResult, CoreError> {
        let tz = TimeZone::get(view_tz)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let target_date: Date = date_str
            .trim()
            .parse()
            .map_err(|e| CoreError::InvalidDate(format!("{date_str}: {e}")))?;

        let mut item_ids = Vec::new();
        for item in &self.items {
            if item.is_completed
                || item.is_cancelled
                || item.rrule.is_some()
                || !matches!(item.kind, ItemKind::Event | ItemKind::Task)
            {
                continue;
            }

            let matches = match &item.time_mode {
                TimeMode::FixedUtc { start_utc, .. } => {
                    let ts: Timestamp = start_utc
                        .trim()
                        .parse()
                        .map_err(|e| CoreError::InvalidTimestamp(format!("{start_utc}: {e}")))?;
                    let zoned = ts.to_zoned(tz.clone());
                    let start_min = (zoned.hour() as u16) * 60 + (zoned.minute() as u16);
                    zoned.date() == target_date && start_min >= after_minute
                }
                TimeMode::FloatingLocal { start_local, .. } => {
                    let dt: DateTime = start_local
                        .trim()
                        .parse()
                        .map_err(|e| CoreError::InvalidDateTime(format!("{start_local}: {e}")))?;
                    let start_min = (dt.hour() as u16) * 60 + (dt.minute() as u16);
                    dt.date() == target_date && start_min >= after_minute
                }
                TimeMode::AllDay { .. } | TimeMode::Unscheduled => false,
            };

            if matches {
                item_ids.push(item.id.clone());
            }
        }

        if item_ids.is_empty() {
            return Ok(self.mutation_result("Shift 0 items".to_string(), Vec::new()));
        }

        self.apply(
            Command::BulkShift {
                item_ids,
                delta_min,
            },
            now_ms,
        )
    }

    /// Drains all pending sync operations whose debounce deadline has expired (`<= now_ms`),
    /// transitioning flushed `PendingPush` items to `Clean`.
    pub fn flush_due_sync(&mut self, now_ms: i64) -> Vec<PendingSyncOperation> {
        let due_ids: Vec<String> = self
            .pending_sync
            .iter()
            .filter(|(_, entry)| entry.deadline_ms <= now_ms)
            .map(|(id, _)| id.clone())
            .collect();

        let mut ops = Vec::with_capacity(due_ids.len());
        for id in due_ids {
            if let Some(entry) = self.pending_sync.remove(&id) {
                if let Some(item) = self.items.iter_mut().find(|i| i.id == id) {
                    if item.sync_state == SyncState::PendingPush {
                        item.sync_state = SyncState::Clean;
                    }
                    ops.push(PendingSyncOperation {
                        item_id: id,
                        kind: SyncOperationKind::Upsert,
                        item: Some(item.clone()),
                        deadline_ms: entry.deadline_ms,
                    });
                } else {
                    ops.push(PendingSyncOperation {
                        item_id: id,
                        kind: SyncOperationKind::Delete,
                        item: None,
                        deadline_ms: entry.deadline_ms,
                    });
                }
            }
        }
        ops
    }

    /// Returns a snapshot of currently queued pending sync operations without flushing them.
    pub fn pending_sync_operations(&self) -> Vec<PendingSyncOperation> {
        self.pending_sync
            .iter()
            .map(|(id, entry)| {
                if let Some(item) = self.get_item(id) {
                    PendingSyncOperation {
                        item_id: id.clone(),
                        kind: SyncOperationKind::Upsert,
                        item: Some(item.clone()),
                        deadline_ms: entry.deadline_ms,
                    }
                } else {
                    PendingSyncOperation {
                        item_id: id.clone(),
                        kind: SyncOperationKind::Delete,
                        item: None,
                        deadline_ms: entry.deadline_ms,
                    }
                }
            })
            .collect()
    }

    pub fn pending_sync_count(&self) -> usize {
        self.pending_sync.len()
    }

    pub fn next_sync_deadline_ms(&self) -> Option<i64> {
        self.pending_sync.values().map(|e| e.deadline_ms).min()
    }

    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }

    pub fn list_items(&self) -> &[CalendarItem] {
        &self.items
    }

    pub fn get_item(&self, item_id: &str) -> Option<&CalendarItem> {
        self.items.iter().find(|i| i.id == item_id)
    }

    pub fn list_unscheduled(&self) -> Vec<CalendarItem> {
        self.items
            .iter()
            .filter(|i| !i.is_cancelled && matches!(i.time_mode, TimeMode::Unscheduled))
            .cloned()
            .collect()
    }

    pub fn project_day(
        &self,
        date_str: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
    ) -> Result<ProjectedDay, CoreError> {
        project_day_items(&self.items, date_str, view_tz, quiet_hours)
    }

    pub fn project_range(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
    ) -> Result<ProjectedRange, CoreError> {
        project_range(&self.items, start_date, end_date, view_tz, quiet_hours)
    }

    pub fn export_snapshot(&self) -> EngineSnapshot {
        EngineSnapshot {
            version: 1,
            items: self.items.clone(),
        }
    }

    pub fn from_snapshot(snapshot: EngineSnapshot) -> Self {
        Self::with_items(snapshot.items)
    }

    pub fn export_snapshot_json(&self) -> Result<String, CoreError> {
        serde_json::to_string(&self.export_snapshot())
            .map_err(|e| CoreError::SerializationError(e.to_string()))
    }

    pub fn from_snapshot_json(json: &str) -> Result<Self, CoreError> {
        let snapshot: EngineSnapshot = serde_json::from_str(json)
            .map_err(|e| CoreError::SerializationError(e.to_string()))?;
        Ok(Self::from_snapshot(snapshot))
    }

    fn reconcile_pending_sync(&mut self, affected_ids: &[String], now_ms: i64) {
        for id in affected_ids {
            let current = self.get_item(id).cloned();
            let should_remove = match self.pending_sync.get(id) {
                Some(entry) => entry.baseline == current,
                None => false,
            };
            if should_remove {
                self.pending_sync.remove(id);
            } else if let Some(entry) = self.pending_sync.get_mut(id) {
                entry.deadline_ms = now_ms + SYNC_GRACE_WINDOW_MS;
            }
        }
    }

    fn mutation_result(&self, undo_label: String, affected_ids: Vec<String>) -> EngineMutationResult {
        EngineMutationResult {
            undo_label,
            affected_ids,
            pending_sync_deadline_ms: self.next_sync_deadline_ms(),
            can_undo: self.can_undo(),
            can_redo: self.can_redo(),
            pending_sync_count: self.pending_sync_count(),
        }
    }
}

fn execute_command(
    items: &mut Vec<CalendarItem>,
    cmd: Command,
) -> Result<(String, Vec<String>), CoreError> {
    match cmd {
        Command::CreateItem { mut item } => {
            if item.id.trim().is_empty() {
                return Err(CoreError::InvalidCommand(
                    "item id cannot be empty".to_string(),
                ));
            }
            if items.iter().any(|existing| existing.id == item.id) {
                return Err(CoreError::InvalidCommand(format!(
                    "item already exists: {}",
                    item.id
                )));
            }
            item.sync_state = dirty_sync_state(item.sync_state);
            let id = item.id.clone();
            let label = format!("Create \"{}\"", item.title);
            items.push(item);
            Ok((label, vec![id]))
        }
        Command::UpdateItem { mut item } => {
            let Some(pos) = items.iter().position(|existing| existing.id == item.id) else {
                return Err(CoreError::ItemNotFound(item.id));
            };
            item.sync_state = dirty_sync_state(item.sync_state);
            let id = item.id.clone();
            let label = format!("Update \"{}\"", item.title);
            items[pos] = item;
            Ok((label, vec![id]))
        }
        Command::DeleteItem { item_id } => {
            let Some(pos) = items.iter().position(|existing| existing.id == item_id) else {
                return Err(CoreError::ItemNotFound(item_id));
            };
            let removed = items.remove(pos);
            let label = format!("Delete \"{}\"", removed.title);
            Ok((label, vec![item_id]))
        }
        Command::ScheduleItem { item_id, time_mode } => {
            let Some(existing) = items.iter_mut().find(|item| item.id == item_id) else {
                return Err(CoreError::ItemNotFound(item_id));
            };
            if existing.kind == ItemKind::TbdDraft && !matches!(time_mode, TimeMode::Unscheduled) {
                existing.kind = ItemKind::Event;
            }
            existing.time_mode = time_mode;
            existing.sync_state = dirty_sync_state(existing.sync_state);
            let label = format!("Schedule \"{}\"", existing.title);
            Ok((label, vec![item_id]))
        }
        Command::BulkShift {
            item_ids,
            delta_min,
        } => {
            let mut seen = HashSet::new();
            let mut unique_ids = Vec::new();
            for id in item_ids {
                if seen.insert(id.clone()) {
                    unique_ids.push(id);
                }
            }
            if unique_ids.is_empty() {
                return Err(CoreError::InvalidCommand(
                    "bulkShift requires at least one item_id".to_string(),
                ));
            }

            for id in &unique_ids {
                let Some(existing) = items.iter_mut().find(|item| item.id == *id) else {
                    return Err(CoreError::ItemNotFound(id.clone()));
                };
                existing.time_mode = shift_time_mode(&existing.time_mode, delta_min)?;
                existing.sync_state = dirty_sync_state(existing.sync_state);
            }

            let label = format!("Shift {} item(s) by {:+}m", unique_ids.len(), delta_min);
            Ok((label, unique_ids))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Buffers;

    fn make_item(id: &str, kind: ItemKind, title: &str, time_mode: TimeMode, sync_state: SyncState) -> CalendarItem {
        CalendarItem {
            id: id.to_string(),
            calendar_id: "local".to_string(),
            external_id: None,
            ical_uid: None,
            kind,
            title: title.to_string(),
            notes: String::new(),
            location: String::new(),
            time_mode,
            buffers: Buffers::default(),
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state,
        }
    }

    #[test]
    fn spec_test_6_bulk_shift_undo_redo_and_5s_sync_debounce_cancellation() {
        // 3 afternoon events mixing FixedUtc and FloatingLocal on 2026-04-10 in America/Los_Angeles (PDT, UTC-7)
        // 13:00 PDT = 20:00Z, 15:00 local, 16:30 PDT = 23:30Z
        // Plus an earlier 09:00 event and a completed 14:00 task that must NOT be shifted.
        let morning = make_item(
            "morning",
            ItemKind::Event,
            "Standup",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T16:00:00Z".to_string(), // 09:00 PDT
                end_utc: "2026-04-10T16:30:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let ev1 = make_item(
            "ev-1",
            ItemKind::Event,
            "Product Sync",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T20:00:00Z".to_string(), // 13:00 PDT
                end_utc: "2026-04-10T21:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let ev2 = make_item(
            "ev-2",
            ItemKind::Event,
            "Tokyo Dinner Prep",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T15:00:00".to_string(),
                end_local: "2026-04-10T16:00:00".to_string(),
                origin_tz: Some("America/Los_Angeles".to_string()),
            },
            SyncState::LocalOnly,
        );
        let ev3 = make_item(
            "ev-3",
            ItemKind::Task,
            "Ship PR",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T23:30:00Z".to_string(), // 16:30 PDT
                end_utc: "2026-04-11T00:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let mut completed_task = make_item(
            "done-task",
            ItemKind::Task,
            "Already Done",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T14:00:00".to_string(),
                end_local: "2026-04-10T14:30:00".to_string(),
                origin_tz: None,
            },
            SyncState::Clean,
        );
        completed_task.is_completed = true;

        let original_items = vec![morning, ev1, ev2, ev3, completed_task];
        let mut engine = TokizoraEngine::with_items(original_items.clone());

        let now_ms = 1_000_000i64;
        // Shift all non-completed events/tasks >= 12:00 (720 min) by +30m
        let res = engine
            .bulk_shift_remaining("2026-04-10", 720, 30, "America/Los_Angeles", now_ms)
            .unwrap();

        assert_eq!(res.affected_ids, vec!["ev-1", "ev-2", "ev-3"]);
        assert_eq!(res.pending_sync_deadline_ms, Some(now_ms + 5000));
        assert_eq!(res.pending_sync_count, 3);
        assert!(res.can_undo);
        assert!(!res.can_redo);

        // Verify shifted times and sync states
        assert_eq!(
            engine.get_item("morning").unwrap().time_mode,
            original_items[0].time_mode
        );
        assert_eq!(
            engine.get_item("done-task").unwrap().time_mode,
            original_items[4].time_mode
        );
        assert_eq!(
            engine.get_item("ev-1").unwrap().time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T20:30:00Z".to_string(),
                end_utc: "2026-04-10T21:30:00Z".to_string(),
            }
        );
        assert_eq!(
            engine.get_item("ev-1").unwrap().sync_state,
            SyncState::PendingPush
        );
        assert_eq!(
            engine.get_item("ev-2").unwrap().time_mode,
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T15:30:00".to_string(),
                end_local: "2026-04-10T16:30:00".to_string(),
                origin_tz: Some("America/Los_Angeles".to_string()),
            }
        );
        assert_eq!(
            engine.get_item("ev-2").unwrap().sync_state,
            SyncState::LocalOnly
        );
        assert_eq!(
            engine.get_item("ev-3").unwrap().time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-04-11T00:00:00Z".to_string(),
                end_utc: "2026-04-11T00:30:00Z".to_string(),
            }
        );

        // Undo within 5s grace window -> byte-identical original items & cancelled pending sync!
        let undo_res = engine.undo(now_ms + 2_000).expect("undo succeeds");
        assert_eq!(engine.list_items(), original_items.as_slice());
        assert_eq!(undo_res.pending_sync_count, 0);
        assert_eq!(undo_res.pending_sync_deadline_ms, None);
        assert_eq!(engine.pending_sync_count(), 0);
        assert!(engine.pending_sync_operations().is_empty());
        assert!(!undo_res.can_undo);
        assert!(undo_res.can_redo);

        // Redo re-applies shifted items and re-arms 5s sync debounce!
        let redo_time = now_ms + 3_000;
        let redo_res = engine.redo(redo_time).expect("redo succeeds");
        assert_eq!(redo_res.pending_sync_count, 3);
        assert_eq!(redo_res.pending_sync_deadline_ms, Some(redo_time + 5000));
        assert!(redo_res.can_undo);
        assert!(!redo_res.can_redo);

        // Flush before deadline -> empty
        assert!(engine.flush_due_sync(redo_time + 4999).is_empty());
        assert_eq!(engine.pending_sync_count(), 3);

        // Flush at deadline -> emits 3 Upserts and transitions PendingPush -> Clean (LocalOnly stays LocalOnly)
        let flushed = engine.flush_due_sync(redo_time + 5000);
        assert_eq!(flushed.len(), 3);
        assert!(flushed.iter().all(|op| op.kind == SyncOperationKind::Upsert));
        assert_eq!(engine.pending_sync_count(), 0);
        assert_eq!(engine.get_item("ev-1").unwrap().sync_state, SyncState::Clean);
        assert_eq!(
            engine.get_item("ev-2").unwrap().sync_state,
            SyncState::LocalOnly
        );
        assert_eq!(engine.get_item("ev-3").unwrap().sync_state, SyncState::Clean);
    }

    #[test]
    fn schedule_item_promotes_tbd_draft_preserves_task_and_undoes_cleanly() {
        let tbd = make_item(
            "tbd-1",
            ItemKind::TbdDraft,
            "Dinner with Sam",
            TimeMode::Unscheduled,
            SyncState::Clean,
        );
        let task = make_item(
            "task-1",
            ItemKind::Task,
            "Lab Report",
            TimeMode::Unscheduled,
            SyncState::LocalOnly,
        );
        let mut engine = TokizoraEngine::with_items(vec![tbd.clone(), task.clone()]);
        assert_eq!(engine.list_unscheduled().len(), 2);

        let slot = TimeMode::FloatingLocal {
            start_local: "2026-04-12T19:00:00".to_string(),
            end_local: "2026-04-12T20:30:00".to_string(),
            origin_tz: Some("Asia/Tokyo".to_string()),
        };

        engine
            .apply(
                Command::ScheduleItem {
                    item_id: "tbd-1".to_string(),
                    time_mode: slot.clone(),
                },
                1000,
            )
            .unwrap();
        assert_eq!(engine.get_item("tbd-1").unwrap().kind, ItemKind::Event);
        assert_eq!(engine.get_item("tbd-1").unwrap().time_mode, slot);
        assert_eq!(engine.list_unscheduled().len(), 1);

        // Task remains ItemKind::Task when scheduled
        engine
            .apply(
                Command::ScheduleItem {
                    item_id: "task-1".to_string(),
                    time_mode: slot,
                },
                1200,
            )
            .unwrap();
        assert_eq!(engine.get_item("task-1").unwrap().kind, ItemKind::Task);
        assert!(engine.list_unscheduled().is_empty());

        // Undo restores TbdDraft & Unscheduled byte-identically
        engine.undo(1500).unwrap();
        engine.undo(1600).unwrap();
        assert_eq!(engine.get_item("tbd-1").unwrap(), &tbd);
        assert_eq!(engine.get_item("task-1").unwrap(), &task);
        assert_eq!(engine.pending_sync_count(), 0);
    }

    #[test]
    fn create_then_delete_within_grace_cancels_sync_and_cross_midnight_negative_shift() {
        let mut engine = TokizoraEngine::new();
        let created = make_item(
            "temp-1",
            ItemKind::Event,
            "Quick Coffee",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T00:15:00".to_string(),
                end_local: "2026-04-10T00:45:00".to_string(),
                origin_tz: None,
            },
            SyncState::Clean,
        );

        engine
            .apply(Command::CreateItem { item: created }, 1000)
            .unwrap();
        assert_eq!(engine.pending_sync_count(), 1);

        // Negative shift across midnight (-30m -> 2026-04-09T23:45:00 .. 2026-04-10T00:15:00)
        engine
            .apply(
                Command::BulkShift {
                    item_ids: vec!["temp-1".to_string()],
                    delta_min: -30,
                },
                1500,
            )
            .unwrap();
        assert_eq!(
            engine.get_item("temp-1").unwrap().time_mode,
            TimeMode::FloatingLocal {
                start_local: "2026-04-09T23:45:00".to_string(),
                end_local: "2026-04-10T00:15:00".to_string(),
                origin_tz: None,
            }
        );

        // Delete within 5s cancels pending sync because baseline was None!
        let del_res = engine
            .apply(
                Command::DeleteItem {
                    item_id: "temp-1".to_string(),
                },
                2000,
            )
            .unwrap();
        assert_eq!(del_res.pending_sync_count, 0);
        assert_eq!(del_res.pending_sync_deadline_ms, None);

        // Empty bulk_shift_remaining returns 0 affected without pushing onto undo_stack
        let before_undo = engine.can_undo();
        let noop = engine
            .bulk_shift_remaining("2026-04-10", 720, 15, "UTC", 3000)
            .unwrap();
        assert!(noop.affected_ids.is_empty());
        assert_eq!(noop.can_undo, before_undo);
    }

    #[test]
    fn command_and_snapshot_camel_case_json_roundtrip() {
        let item = make_item(
            "s1",
            ItemKind::Event,
            "Sync",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T10:00:00Z".to_string(),
                end_utc: "2026-04-10T11:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let cmd = Command::BulkShift {
            item_ids: vec!["s1".to_string()],
            delta_min: 30,
        };
        let cmd_val = serde_json::to_value(&cmd).unwrap();
        assert_eq!(cmd_val["kind"], "bulkShift");
        assert_eq!(cmd_val["itemIds"][0], "s1");
        assert_eq!(cmd_val["deltaMin"], 30);
        let cmd_decoded: Command = serde_json::from_value(cmd_val).unwrap();
        assert_eq!(cmd_decoded, cmd);

        let sched_cmd = Command::ScheduleItem {
            item_id: "s1".to_string(),
            time_mode: TimeMode::Unscheduled,
        };
        let sched_val = serde_json::to_value(&sched_cmd).unwrap();
        assert_eq!(sched_val["kind"], "scheduleItem");
        assert_eq!(sched_val["itemId"], "s1");
        assert_eq!(sched_val["timeMode"]["kind"], "unscheduled");

        let engine = TokizoraEngine::with_items(vec![item]);
        let json = engine.export_snapshot_json().unwrap();
        let val: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(val["version"], 1);
        assert_eq!(val["items"][0]["id"], "s1");

        let restored = TokizoraEngine::from_snapshot_json(&json).unwrap();
        assert_eq!(restored.list_items(), engine.list_items());
        let day = restored
            .project_day("2026-04-10", "UTC", QuietHoursConfig::default())
            .unwrap();
        assert_eq!(day.timed_items.len(), 1);
    }
}
