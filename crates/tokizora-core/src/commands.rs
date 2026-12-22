use jiff::civil::DateTime;
use jiff::{SignedDuration, Timestamp};
use serde::{Deserialize, Serialize};

use crate::cloud::CloudSnapshot;
use crate::day_notes::DayNote;
use crate::templates::ItemTemplate;
use crate::trash::TrashEntry;
use crate::model::{BucketSpan, CalendarItem, CoreError, EnginePreferences, Layer, LayerSubscription, SyncState, TimeMode,};
use crate::series::SeriesScope;
use crate::travel::{TravelPlan, TravelSettings};
use std::collections::BTreeMap;

/// Default sync-debounce grace window in milliseconds (5 seconds).
pub const SYNC_GRACE_WINDOW_MS: i64 = 5_000;

/// Maximum number of undoable history entries retained (oldest entries are dropped first).
pub const MAX_HISTORY_DEPTH: usize = 200;

/// Reversible state mutation command executed by `TokizoraEngine`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    CreateItem {
        item: CalendarItem,
    },
    UpdateItem {
        item: CalendarItem,
    },
    DeleteItem {
        item_id: String,
    },
    /// Applies an edited occurrence (`item`, with `base` as it was shown) to that occurrence, to
    /// this and the following ones, or to all. `following` splits the series; `new_id` names the
    /// second half.
    EditSeries {
        base: Box<CalendarItem>,
        item: Box<CalendarItem>,
        scope: SeriesScope,
        #[serde(default)]
        new_id: String,
        view_tz: String,
    },
    /// Ends the series `item_id` just before the occurrence that started at `original_start`.
    DeleteFollowing {
        item_id: String,
        original_start: String,
        view_tz: String,
    },
    /// Saves an item as it was shown: updates the stored one, stores one occurrence of a series as
    /// its exception, or creates the item when it is new.
    SaveItem {
        item: Box<CalendarItem>,
        view_tz: String,
    },
    /// Deletes an item as it was shown. One occurrence of a series (`occurrence`, when it is not
    /// stored) is cancelled and kept as an exception; otherwise the series would show it again.
    RemoveItem {
        item_id: String,
        #[serde(default)]
        occurrence: Option<Box<CalendarItem>>,
        view_tz: String,
    },
    /// Moves an item as it was shown by `delta_min` minutes, keeping its length. One occurrence of
    /// a series (`occurrence`, when it is not stored) becomes an exception.
    NudgeItem {
        item_id: String,
        #[serde(default)]
        occurrence: Option<Box<CalendarItem>>,
        delta_min: i32,
        view_tz: String,
    },
    ScheduleItem {
        item_id: String,
        time_mode: TimeMode,
    },
    BulkShift {
        item_ids: Vec<String>,
        delta_min: i32,
    },
    /// Replaces the engine preferences. Reversible; never queues item sync and never retro-flushes
    /// edits that were suppressed while `sync_local_only_items` was off.
    SetPreferences {
        preferences: EnginePreferences,
    },
    /// Inserts or replaces a layer (name, colour, sharing metadata, subscription). This is also the
    /// path the (deferred) sync layer uses to apply server-side membership changes, so it is not
    /// role-gated; callers should read-modify-write to keep the local subscription.
    UpsertLayer {
        layer: Layer,
    },
    /// Removes a stored layer. Rejected while items still use the layer unless `cascade` is set,
    /// which also removes those items (and their recurrence overrides) as one undoable step. The
    /// cascade is "leave / remove my local copy", so it is allowed for read-only roles too.
    DeleteLayer {
        layer_id: String,
        #[serde(default)]
        cascade: bool,
    },
    /// Updates only the local per-layer subscription (`show_on_home`, `color_override`, `muted`).
    /// Creates the stored layer entry from the implicit one when needed. Allowed for every role.
    SetLayerSubscription {
        layer_id: String,
        subscription: LayerSubscription,
    },
    /// Replaces the personal auto-travel settings (sidecar-only: never queues provider sync).
    SetTravelSettings {
        settings: TravelSettings,
    },
    /// Enables/configures (`Some`) or disables (`None`) auto travel for one item. Sidecar-only:
    /// allowed on read-only layers, never queues provider sync.
    SetTravelPlan {
        item_id: String,
        plan: Option<TravelPlan>,
    },
    /// Takes an item off its time and into this week or month, or with no `span` just off its time.
    SetBucket {
        item_id: String,
        #[serde(default)]
        span: Option<BucketSpan>,
        view_tz: String,
    },
    UpsertDayNote {
        note: DayNote,
    },
    DeleteDayNote {
        note_id: String,
    },
    /// Puts a deletion back (see [`TokizoraEngine::list_trash`](crate::TokizoraEngine::list_trash)).
    RestoreFromTrash {
        trash_id: String,
    },
    /// Saves a template; one of the same name is replaced.
    UpsertTemplate {
        template: ItemTemplate,
    },
    DeleteTemplate {
        template_id: String,
    },
    /// Runs several commands as one undoable step, named after the first that changes an item: all or none.
    Batch {
        commands: Vec<Command>,
    },
}

impl Command {
    /// What it removes goes to the trash.
    pub(crate) fn is_deletion(&self) -> bool {
        match self {
            Command::DeleteItem { .. } | Command::RemoveItem { .. } | Command::DeleteFollowing { .. } | Command::DeleteLayer { .. } | Command::DeleteDayNote { .. } => true,
            Command::Batch { commands } => commands.iter().any(Command::is_deletion),
            _ => false,
        }
    }
}

/// Outbound sync action produced after the debounce grace window expires.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncOperationKind {
    Upsert,
    Delete,
}

/// Queued outbound provider sync operation tracked per item ID.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSyncOperation {
    pub item_id: String,
    pub kind: SyncOperationKind,
    pub item: Option<CalendarItem>,
    pub deadline_ms: i64,
}

/// Metadata returned after executing `apply`, `undo`, `redo`, or `bulk_shift_remaining`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMutationResult {
    pub undo_label: String,
    pub affected_ids: Vec<String>,
    pub pending_sync_deadline_ms: Option<i64>,
    pub can_undo: bool,
    pub can_redo: bool,
    pub pending_sync_count: usize,
}

fn default_snapshot_version() -> u32 {
    1
}

/// Serializable snapshot of engine items for local persistence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSnapshot {
    #[serde(default = "default_snapshot_version")]
    pub version: u32,
    #[serde(default)]
    pub items: Vec<CalendarItem>,
    /// Stored layers (omitted when empty; legacy snapshots load with none).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<Layer>,
    /// Engine preferences (omitted when all defaults; legacy snapshots load with defaults).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferences: Option<EnginePreferences>,
    /// Debounced sync queue, persisted so hosts without an outbox (web) keep pending
    /// pushes across reloads. Omitted when empty; legacy snapshots load with none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_sync: Vec<PersistedPendingSync>,
    /// Personal auto-travel settings (omitted when default; legacy snapshots load with defaults).
    #[serde(default, skip_serializing_if = "TravelSettings::is_default", deserialize_with = "crate::travel::lenient_settings")]
    pub travel_settings: TravelSettings,
    /// Personal per-item travel plans (omitted when empty).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty", deserialize_with = "crate::travel::lenient_plans")]
    pub travel_plans: BTreeMap<String, TravelPlan>,
    /// Templates by name (omitted when there are none).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub templates: Vec<ItemTemplate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub day_notes: Vec<DayNote>,
    /// Deletions of the last thirty days (omitted when there are none).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub trash: Vec<TrashEntry>,
    /// What this device last had in common with the account it syncs with (omitted when it does not).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud: Option<CloudSnapshot>,
}

/// One persisted entry of the engine's 5-second sync-debounce queue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedPendingSync {
    pub item_id: String,
    /// Pre-queue item state used for undo cancellation (`None` for newly created items).
    #[serde(default)]
    pub baseline: Option<CalendarItem>,
    pub deadline_ms: i64,
}

/// Snapshot-based reversible history entry guaranteeing byte-identical Undo/Redo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryEntry {
    pub undo_label: String,
    pub affected_ids: Vec<String>,
    pub before_items: Vec<CalendarItem>,
    pub after_items: Vec<CalendarItem>,
    pub before_layers: Vec<Layer>,
    pub after_layers: Vec<Layer>,
    pub before_prefs: EnginePreferences,
    pub after_prefs: EnginePreferences,
    pub before_travel_settings: TravelSettings,
    pub after_travel_settings: TravelSettings,
    pub before_templates: Vec<ItemTemplate>,
    pub after_templates: Vec<ItemTemplate>,
    pub before_day_notes: Vec<DayNote>,
    pub after_day_notes: Vec<DayNote>,
    /// Only this step's own entries, because the trash can be emptied in between.
    pub trash_added: Vec<TrashEntry>,
    pub trash_taken: Vec<TrashEntry>,
    /// Per-item plan deltas only (never whole-map snapshots), so un-recorded background estimate
    /// updates for other items are not clobbered when this entry is undone or redone.
    pub plan_changes: Vec<PlanChange>,
}

/// One item's travel plan before/after a history step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanChange {
    pub item_id: String,
    pub before: Option<TravelPlan>,
    pub after: Option<TravelPlan>,
}

/// Bounded/unbounded Undo-Redo command history stack.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CommandHistory {
    undo_stack: Vec<HistoryEntry>,
    redo_stack: Vec<HistoryEntry>,
}

impl CommandHistory {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, entry: HistoryEntry) {
        self.undo_stack.push(entry);
        if self.undo_stack.len() > MAX_HISTORY_DEPTH {
            let excess = self.undo_stack.len() - MAX_HISTORY_DEPTH;
            self.undo_stack.drain(..excess);
        }
        self.redo_stack.clear();
    }

    pub fn pop_undo(&mut self) -> Option<HistoryEntry> {
        let entry = self.undo_stack.pop()?;
        self.redo_stack.push(entry.clone());
        Some(entry)
    }

    pub fn pop_redo(&mut self) -> Option<HistoryEntry> {
        let entry = self.redo_stack.pop()?;
        self.undo_stack.push(entry.clone());
        Some(entry)
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn clear(&mut self) {
        self.undo_stack.clear();
        self.redo_stack.clear();
    }
}

/// Transitions synced items to `PendingPush` on local mutation while preserving `LocalOnly`.
pub(crate) fn dirty_sync_state(sync_state: SyncState) -> SyncState {
    match sync_state {
        SyncState::Clean | SyncState::Conflict | SyncState::PendingPush => SyncState::PendingPush,
        SyncState::LocalOnly => SyncState::LocalOnly,
    }
}

/// Shifts a `FixedUtc` or `FloatingLocal` `TimeMode` by `delta_min` minutes.
pub(crate) fn shift_time_mode(time_mode: &TimeMode, delta_min: i32) -> Result<TimeMode, CoreError> {
    let delta = SignedDuration::from_mins(delta_min as i64);
    match time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let start_ts: Timestamp = start_utc
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidTimestamp(format!("{start_utc}: {e}")))?;
            let end_ts: Timestamp = end_utc
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidTimestamp(format!("{end_utc}: {e}")))?;
            let new_start = start_ts
                .checked_add(delta)
                .map_err(|e| CoreError::InvalidTimestamp(format!("shift overflow: {e}")))?;
            let new_end = end_ts
                .checked_add(delta)
                .map_err(|e| CoreError::InvalidTimestamp(format!("shift overflow: {e}")))?;
            Ok(TimeMode::FixedUtc {
                start_utc: new_start.to_string(),
                end_utc: new_end.to_string(),
            })
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            origin_tz,
        } => {
            let start_dt: DateTime = start_local
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDateTime(format!("{start_local}: {e}")))?;
            let end_dt: DateTime = end_local
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDateTime(format!("{end_local}: {e}")))?;
            let new_start = start_dt
                .checked_add(delta)
                .map_err(|e| CoreError::InvalidDateTime(format!("shift overflow: {e}")))?;
            let new_end = end_dt
                .checked_add(delta)
                .map_err(|e| CoreError::InvalidDateTime(format!("shift overflow: {e}")))?;
            Ok(TimeMode::FloatingLocal {
                start_local: new_start.to_string(),
                end_local: new_end.to_string(),
                origin_tz: origin_tz.clone(),
            })
        }
        TimeMode::AllDay { .. } | TimeMode::Unscheduled => Err(CoreError::InvalidCommand(
            "cannot shift all-day or unscheduled time mode by minutes".to_string(),
        )),
    }
}
