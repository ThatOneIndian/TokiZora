use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::Timestamp;

use crate::day_notes::{self, DayNote};
use crate::tasks;
use crate::trash::{self, TrashEntry};
use crate::templates::{self, ItemTemplate};
use crate::cloud::{self, CloudState};
use crate::commands::{
    dirty_sync_state, shift_time_mode, Command, CommandHistory, EngineMutationResult,
    EngineSnapshot, HistoryEntry, PendingSyncOperation, PlanChange, PersistedPendingSync, SyncOperationKind, SYNC_GRACE_WINDOW_MS,
};
use crate::holidays::HOLIDAY_PREFIX;
use crate::ics::{parse_ics, IcsImportSummary, ImportIcsOptions, ImportWarning};
use crate::locale::DeviceLocale;
use crate::model::{
    is_hex_color, Buffers, CalendarItem, CoreError, EnginePreferences, ItemKind, Layer, LayerRole, LayerSharing,
    ProjectedDay, ProjectedRange, QuietHoursConfig, RecurrenceTzMode, SyncState, TimeMode,
};
use crate::recurrence::{expand_items_in_window, validate_rrule};
use crate::series::{self, delete_following, edit_series};
use crate::time::{project_day_items, project_range};
use crate::travel::{
    self, clamp_minutes, TravelApplyResult, TravelAuto, TravelEstimate, TravelEstimateValue,
    DemoTravel, TravelPlan, TravelRequest, TravelRequestReason, TravelSettings, TravelState, TravelWindow,
};

/// Title shown for items of a `free_busy` layer in projections.
pub const BUSY_TITLE: &str = "Busy";

/// Options for layer-aware projection.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ProjectionOptions {
    /// Also project layers whose subscription has `show_on_home = false` (for single-layer views).
    pub include_hidden_layers: bool,
}

/// Mutable working copy of all undoable engine state, used while a command executes.
#[derive(Debug, Clone)]
pub(crate) struct Working {
    pub items: Vec<CalendarItem>,
    pub layers: Vec<Layer>,
    pub prefs: EnginePreferences,
    pub travel_settings: TravelSettings,
    pub travel_plans: BTreeMap<String, TravelPlan>,
    pub templates: Vec<ItemTemplate>,
    pub day_notes: Vec<DayNote>,
    pub trash: Vec<TrashEntry>,
    pub now_ms: i64,
    pub time_zone: Option<String>,
}

/// "1 item" / "N items".
fn count_items(n: usize) -> String {
    if n == 1 {
        "1 item".to_string()
    } else {
        format!("{n} items")
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct InternalPendingSync {
    baseline: Option<CalendarItem>,
    deadline_ms: i64,
}

/// Stateful local-first calendar engine managing items, reversible command history,
/// 5-second sync-debounce queue, and dual-time day/range projections.
#[derive(Debug, Clone, Default)]
pub struct TokizoraEngine {
    pub(crate) items: Vec<CalendarItem>,
    pub(crate) layers: Vec<Layer>,
    pub(crate) prefs: EnginePreferences,
    history: CommandHistory,
    pending_sync: BTreeMap<String, InternalPendingSync>,
    travel_settings: TravelSettings,
    pub(crate) travel_plans: BTreeMap<String, TravelPlan>,
    /// Viewport of the latest tracked `plan_travel_requests` call (not persisted).
    travel_window: Option<TravelWindow>,
    pub(crate) templates: Vec<ItemTemplate>,
    pub(crate) day_notes: Vec<DayNote>,
    pub(crate) trash: Vec<TrashEntry>,
    /// The device's own calendars, as the host last read them: shown, never stored or changed.
    device_layers: Vec<Layer>,
    device_items: Vec<CalendarItem>,
    pub(crate) locale: DeviceLocale,
    /// Where the device is, for what happens "today". Told by the host, not stored.
    pub(crate) time_zone: Option<String>,
    pub(crate) cloud: Option<CloudState>,
    pub(crate) cloud_steps: u64,
    /// When the user last changed something; not stored.
    pub(crate) changed_at_ms: Option<i64>,
}

/// Every id of a device calendar or event starts with this, so they can't be mistaken for our own.
pub const DEVICE_PREFIX: &str = "device:";

impl TokizoraEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_items(items: Vec<CalendarItem>) -> Self {
        Self {
            items,
            layers: Vec::new(),
            prefs: EnginePreferences::default(),
            history: CommandHistory::new(),
            pending_sync: BTreeMap::new(),
            travel_settings: TravelSettings::default(),
            travel_plans: BTreeMap::new(),
            travel_window: None,
            templates: Vec::new(),
            day_notes: Vec::new(),
            trash: Vec::new(),
            device_layers: Vec::new(),
            device_items: Vec::new(),
            locale: DeviceLocale::default(),
            time_zone: None,
            cloud: None,
            cloud_steps: 0,
            changed_at_ms: None,
        }
    }

    /// Replaces the events shown from the device's own calendars (EventKit, `CalendarContract`).
    /// They appear read-only in projections, search, trips and open times. They are not part of
    /// snapshots, undo, exports, alerts (the device's calendar app has its own) or travel lookups.
    /// Events that make no sense are left out. An id without [`DEVICE_PREFIX`] is an error.
    pub fn set_device_calendars(&mut self, mut layers: Vec<Layer>, mut items: Vec<CalendarItem>) -> Result<(), CoreError> {
        let ids = layers.iter().map(|l| &l.id).chain(items.iter().flat_map(|i| [&i.id, &i.calendar_id]));
        if let Some(id) = ids.into_iter().find(|id| !id.starts_with(DEVICE_PREFIX)) {
            return Err(CoreError::InvalidCommand(format!("not a device calendar id: {id}")));
        }
        for layer in &mut layers {
            layer.sharing = Some(LayerSharing {
                owner_id: String::new(),
                owner_display_name: String::new(),
                my_role: LayerRole::Viewer,
                members: Vec::new(),
                remote_id: None,
            });
        }
        items.retain(|i| validate_item(i).is_ok());
        self.device_layers = layers;
        self.device_items = items;
        Ok(())
    }

    /// Layers explicitly stored in the engine (no implicit ones); this is what hosts persist.
    pub fn stored_layers(&self) -> &[Layer] {
        &self.layers
    }

    pub fn templates(&self) -> &[ItemTemplate] {
        &self.templates
    }

    pub fn preferences(&self) -> &EnginePreferences {
        &self.prefs
    }

    /// Stored layers followed by implicit layers (calendar ids used by items with no stored
    /// entry; named after their import source, or the id), so a UI can list every layer.
    pub fn list_layers(&self) -> Vec<Layer> {
        let mut out = self.layers.clone();
        let mut seen: HashSet<&str> = self.layers.iter().map(|l| l.id.as_str()).collect();
        let mut implicit: BTreeMap<&str, Layer> = BTreeMap::new();
        for item in &self.items {
            if seen.contains(item.calendar_id.as_str()) {
                continue;
            }
            implicit
                .entry(item.calendar_id.as_str())
                .or_insert_with(|| implicit_layer(&self.items, &item.calendar_id));
        }
        seen.clear();
        out.extend(implicit.into_values());
        out
    }

    pub(crate) fn layer(&self, calendar_id: &str) -> Option<&Layer> {
        self.layers.iter().chain(&self.device_layers).find(|l| l.id == calendar_id)
    }

    /// The name a person knows a calendar by, the same as `list_layers` gives, also for holidays.
    pub(crate) fn calendar_name(&self, calendar_id: &str) -> String {
        self.layer(calendar_id)
            .map(|l| l.name.clone())
            .or_else(|| crate::holidays::HolidayCountry::named(calendar_id).map(str::to_string))
            .unwrap_or_else(|| implicit_layer(&self.items, calendar_id).name)
    }

    /// Executes a reversible `Command` and arms the 5-second sync-debounce queue.
    pub fn apply(&mut self, cmd: Command, now_ms: i64) -> Result<EngineMutationResult, CoreError> {
        self.apply_with(now_ms, |w| {
            let (before, is_deletion) = (w.clone(), cmd.is_deletion());
            // What comes back brings the days that had been taken out of it along.
            let is_restore = matches!(cmd, Command::RestoreFromTrash { .. });
            let done = execute_command(w, cmd)?;
            if !is_restore {
                trash::collect(w, &before, is_deletion);
            }
            Ok(done)
        })
    }

    /// Runs `mutate` against a scratch copy of the items; on success commits it as one atomic,
    /// undoable history entry and arms the sync-debounce queue. On error nothing changes.
    fn apply_with<F>(&mut self, now_ms: i64, mutate: F) -> Result<EngineMutationResult, CoreError>
    where
        F: FnOnce(&mut Working) -> Result<(String, Vec<String>), CoreError>,
    {
        let before_items = self.items.clone();
        let before_layers = self.layers.clone();
        let before_prefs = self.prefs.clone();
        let before_travel_settings = self.travel_settings.clone();
        let before_templates = self.templates.clone();
        let before_day_notes = self.day_notes.clone();
        let mut working = Working {
            items: self.items.clone(),
            layers: self.layers.clone(),
            prefs: self.prefs.clone(),
            travel_settings: self.travel_settings.clone(),
            travel_plans: self.travel_plans.clone(),
            templates: self.templates.clone(),
            day_notes: self.day_notes.clone(),
            trash: self.trash.clone(),
            now_ms,
            time_zone: self.time_zone.clone(),
        };
        let (undo_label, mut affected_ids) = mutate(&mut working)?;
        tasks::follow_completions(&mut working, &before_items, &mut affected_ids)?;
        // A plan never outlives its item (delete, cascade, layer removal): same undoable step.
        let live: HashSet<&str> = working.items.iter().map(|i| i.id.as_str()).collect();
        working.travel_plans.retain(|id, _| live.contains(id.as_str()));
        let plan_changes = diff_plans(&self.travel_plans, &working.travel_plans);

        // Capture baselines before committing the mutation for any affected IDs not yet queued.
        let baselines = self.unqueued_baselines(&affected_ids);

        self.items = working.items;
        self.layers = working.layers;
        self.prefs = working.prefs;
        self.travel_settings = working.travel_settings;
        self.travel_plans = working.travel_plans;
        self.templates = working.templates;
        self.day_notes = working.day_notes;
        let before_trash = std::mem::replace(&mut self.trash, working.trash);
        let only_in = |a: &[TrashEntry], b: &[TrashEntry]| a.iter().filter(|e| !b.iter().any(|o| o.id == e.id)).cloned().collect();
        let (trash_added, trash_taken) = (only_in(&self.trash, &before_trash), only_in(&before_trash, &self.trash));
        self.history.push(HistoryEntry {
            undo_label: undo_label.clone(),
            affected_ids: affected_ids.clone(),
            before_items,
            after_items: self.items.clone(),
            before_layers: before_layers.clone(),
            after_layers: self.layers.clone(),
            before_prefs,
            after_prefs: self.prefs.clone(),
            before_travel_settings,
            after_travel_settings: self.travel_settings.clone(),
            before_templates,
            after_templates: self.templates.clone(),
            before_day_notes,
            after_day_notes: self.day_notes.clone(),
            trash_added,
            trash_taken,
            plan_changes,
        });

        self.changed_at_ms = Some(now_ms);
        self.enqueue_baselines(baselines, now_ms, &before_layers);
        self.reconcile_pending_sync(&affected_ids, now_ms);

        Ok(self.mutation_result(undo_label, affected_ids))
    }

    /// Imports an iCalendar (`.ics`) document as ONE undoable, idempotent step.
    ///
    /// Items are matched to earlier imports by their deterministic id (layer + `UID` [+
    /// `RECURRENCE-ID`]): unchanged items are `skipped`, changed ones `updated` in place (keeping
    /// local sidecar data such as buffers, checklist and external ids), new ones `imported`.
    /// Items absent from the file are never deleted. When nothing changes no history entry is
    /// created. Unrecoverable input yields [`CoreError::InvalidIcs`].
    pub fn import_ics(
        &mut self,
        text: &str,
        options: &ImportIcsOptions,
        now_ms: i64,
    ) -> Result<IcsImportSummary, CoreError> {
        let parsed = parse_ics(text, options)?;
        let mut warnings = parsed.warnings;
        let mut creates: Vec<CalendarItem> = Vec::new();
        let mut updates: Vec<CalendarItem> = Vec::new();
        let mut skipped = 0usize;
        let mut failed = 0usize;

        for mut item in parsed.items {
            if let Err(e) = validate_item(&item) {
                failed += 1;
                warnings.push(ImportWarning {
                    uid: item
                        .import_source
                        .as_ref()
                        .map(|s| s.uid.clone())
                        .unwrap_or_default(),
                    message: format!("item skipped: {e}"),
                });
                continue;
            }
            match self.get_item(&item.id) {
                None => {
                    stamp_recurrence_mode(&mut item, self.prefs.default_recurrence_tz_mode);
                    creates.push(item);
                }
                Some(existing) => {
                    item.buffers = existing.buffers;
                    item.checklist = existing.checklist.clone();
                    item.external_id = existing.external_id.clone();
                    item.sync_state = existing.sync_state;
                    item.alert_lead_min = existing.alert_lead_min;
                    item.countdown = existing.countdown;
                    if item.recurrence_tz_mode.is_none() {
                        item.recurrence_tz_mode = existing.recurrence_tz_mode;
                    }
                    if existing.color_hex.is_some() {
                        item.color_hex = existing.color_hex.clone();
                    }
                    if *existing == item {
                        skipped += 1;
                    } else {
                        updates.push(item);
                    }
                }
            }
        }

        let (imported, updated) = (creates.len(), updates.len());
        let mutation = if imported + updated == 0 {
            self.mutation_result(format!("Import \"{}\" (no changes)", parsed.layer_name), Vec::new())
        } else {
            let label = format!(
                "Import \"{}\" ({})",
                parsed.layer_name,
                count_items(imported + updated)
            );
            self.apply_with(now_ms, move |w| {
                let mut affected = Vec::with_capacity(creates.len() + updates.len());
                for item in updates {
                    require_writable(&w.layers, &item.calendar_id)?;
                    let Some(pos) = w.items.iter().position(|e| e.id == item.id) else {
                        return Err(CoreError::ItemNotFound(item.id));
                    };
                    affected.push(item.id.clone());
                    let mut item = item;
                    item.sync_state = dirty_sync_state(item.sync_state);
                    w.items[pos] = item;
                }
                for mut item in creates {
                    require_writable(&w.layers, &item.calendar_id)?;
                    item.sync_state = dirty_sync_state(item.sync_state);
                    affected.push(item.id.clone());
                    w.items.push(item);
                }
                Ok((label, affected))
            })?
        };

        Ok(IcsImportSummary {
            imported,
            updated,
            skipped,
            failed,
            layer_id: parsed.layer_id,
            layer_name: parsed.layer_name,
            import_id: parsed.import_id,
            warnings,
            mutation,
        })
    }

    /// Undoes the most recent command, restoring byte-identical items and cancelling
    /// any pending sync operations whose item state returned to its pre-queue baseline.
    pub fn undo(&mut self, now_ms: i64) -> Option<EngineMutationResult> {
        let entry = self.history.pop_undo()?;
        let baselines = self.unqueued_baselines(&entry.affected_ids);
        let prev_layers = self.layers.clone();
        self.step_items(&entry.after_items, entry.before_items, &entry.affected_ids);
        cloud::step_list(&mut self.layers, &entry.after_layers, entry.before_layers, |l| &l.id);
        cloud::step_value(&mut self.prefs, &entry.after_prefs, entry.before_prefs);
        cloud::step_value(&mut self.travel_settings, &entry.after_travel_settings, entry.before_travel_settings);
        cloud::step_list(&mut self.templates, &entry.after_templates, entry.before_templates, |t| &t.id);
        cloud::step_list(&mut self.day_notes, &entry.after_day_notes, entry.before_day_notes, |n| &n.id);
        self.changed_at_ms = Some(now_ms);
        self.swap_trash(&entry.trash_added, &entry.trash_taken);
        self.restore_plans(&entry.plan_changes, false);
        self.enqueue_baselines(baselines, now_ms, &prev_layers);
        self.reconcile_pending_sync(&entry.affected_ids, now_ms);

        Some(self.mutation_result(entry.undo_label, entry.affected_ids))
    }

    /// The trash may have been emptied since, so a step only takes back its own entries.
    fn swap_trash(&mut self, out: &[TrashEntry], back: &[TrashEntry]) {
        self.trash.retain(|e| !out.iter().any(|o| o.id == e.id));
        self.trash.extend(back.iter().cloned());
    }

    /// Redoes the most recently undone command and updates the sync-debounce queue.
    pub fn redo(&mut self, now_ms: i64) -> Option<EngineMutationResult> {
        let entry = self.history.pop_redo()?;
        let baselines = self.unqueued_baselines(&entry.affected_ids);
        let prev_layers = self.layers.clone();
        self.step_items(&entry.before_items, entry.after_items, &entry.affected_ids);
        cloud::step_list(&mut self.layers, &entry.before_layers, entry.after_layers, |l| &l.id);
        cloud::step_value(&mut self.prefs, &entry.before_prefs, entry.after_prefs);
        cloud::step_value(&mut self.travel_settings, &entry.before_travel_settings, entry.after_travel_settings);
        cloud::step_list(&mut self.templates, &entry.before_templates, entry.after_templates, |t| &t.id);
        cloud::step_list(&mut self.day_notes, &entry.before_day_notes, entry.after_day_notes, |n| &n.id);
        self.changed_at_ms = Some(now_ms);
        self.swap_trash(&entry.trash_taken, &entry.trash_added);
        self.restore_plans(&entry.plan_changes, true);
        self.enqueue_baselines(baselines, now_ms, &prev_layers);
        self.reconcile_pending_sync(&entry.affected_ids, now_ms);

        Some(self.mutation_result(entry.undo_label, entry.affected_ids))
    }

    pub(crate) fn can_shift(&self, item: &CalendarItem) -> bool {
        is_shiftable_candidate(item) && self.layer_allows_bulk_shift(&item.calendar_id)
    }

    /// Finds all non-completed, non-cancelled `Event`/`Task` items starting at or after
    /// `after_minute` on `date_str` in `view_tz` and shifts them atomically as one undoable step.
    ///
    /// Recurring series are included: every un-overridden occurrence that falls on `date_str` is
    /// materialized as a stored override (`id = "{master}::{originalStart}"`, `recurrenceMasterId`,
    /// `originalStartUtc` preserved) carrying the shifted time, so the master itself is untouched.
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
        self.shift_on_day(target_date, delta_min, view_tz, now_ms, |item| {
            starts_on_or_after(item, &tz, target_date, after_minute)
        })
    }

    /// Shifts what `is_meant` says of the day's items, occurrences of series included, as one step.
    pub(crate) fn shift_on_day(
        &mut self,
        target_date: Date,
        delta_min: i32,
        view_tz: &str,
        now_ms: i64,
        is_meant: impl Fn(&CalendarItem) -> Result<bool, CoreError>,
    ) -> Result<EngineMutationResult, CoreError> {
        let mut item_ids = Vec::new();
        for item in &self.items {
            if item.rrule.is_some()
                || !is_shiftable_candidate(item)
                || !self.layer_allows_bulk_shift(&item.calendar_id)
            {
                continue;
            }
            if is_meant(item)? {
                item_ids.push(item.id.clone());
            }
        }

        // Un-materialized occurrences of recurring masters on the target date.
        let mut materialized: Vec<CalendarItem> = Vec::new();
        if self.items.iter().any(|i| i.rrule.is_some()) {
            let expanded = expand_items_in_window(&self.items, target_date, target_date, view_tz)?;
            for occ in expanded {
                if occ.recurrence_master_id.is_none()
                    || occ.rrule.is_some()
                    || self.get_item(&occ.id).is_some()
                    || !is_shiftable_candidate(&occ)
                    || !self.layer_allows_bulk_shift(&occ.calendar_id)
                {
                    continue;
                }
                if is_meant(&occ)? {
                    let mut occ = occ;
                    // The stored exception must not claim the master's provider event id (a push
                    // would overwrite the whole series). `ical_uid` stays: iCal exceptions share
                    // the series UID and are told apart by RECURRENCE-ID (`original_start_utc`).
                    occ.external_id = None;
                    item_ids.push(occ.id.clone());
                    materialized.push(occ);
                }
            }
        }

        if item_ids.is_empty() {
            return Ok(self.mutation_result("Shift 0 items".to_string(), Vec::new()));
        }

        self.apply_with(now_ms, move |w| {
            w.items.extend(materialized);
            execute_command(
                w,
                Command::BulkShift {
                    item_ids,
                    delta_min,
                },
            )
        })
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
                // Entries queued while `sync_local_only_items` was on are dropped (never flushed)
                // once the preference is off and the item is still local-only.
                if !self.entry_is_active(&id, &entry) {
                    continue;
                }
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
            .filter(|(id, entry)| self.entry_is_active(id, entry))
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
        self.pending_sync
            .iter()
            .filter(|(id, entry)| self.entry_is_active(id, entry))
            .count()
    }

    pub fn next_sync_deadline_ms(&self) -> Option<i64> {
        self.pending_sync
            .iter()
            .filter(|(id, entry)| self.entry_is_active(id, entry))
            .map(|(_, e)| e.deadline_ms)
            .min()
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

    /// Unscheduled items of layers shown on home, with `free_busy` items excluded (they carry no
    /// time) and hidden layers filtered out. Raw access (`list_items`, `get_item`, snapshots) is
    /// intentionally NOT redacted: it is the persistence path, and the server never delivers
    /// details of a `free_busy` layer to the client in the first place (SYNC.md 10.5).
    pub fn list_unscheduled(&self) -> Vec<CalendarItem> {
        self.projection_items(ProjectionOptions::default())
            .iter()
            .filter(|i| !i.is_cancelled && matches!(i.time_mode, TimeMode::Unscheduled))
            .filter(|i| {
                self.layer(&i.calendar_id)
                    .and_then(Layer::my_role)
                    != Some(LayerRole::FreeBusy)
            })
            .cloned()
            .collect()
    }

    pub fn project_day(
        &self,
        date_str: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
    ) -> Result<ProjectedDay, CoreError> {
        self.project_day_with(date_str, view_tz, quiet_hours, ProjectionOptions::default())
    }

    /// Layer-aware day projection: hides `show_on_home = false` layers (unless
    /// `include_hidden_layers`), redacts `free_busy` items to untitled busy blocks, applies layer
    /// colours and flags `read_only` / `busy_only` on timed items.
    pub fn project_day_with(
        &self,
        date_str: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
        options: ProjectionOptions,
    ) -> Result<ProjectedDay, CoreError> {
        let items = self.items_between(options, date_str, date_str);
        let mut day = project_day_items(&items, date_str, view_tz, quiet_hours)?;
        self.merge_day(&mut day, &quiet_hours);
        self.annotate_day(&mut day);
        let expected = self.expected_travel_fingerprints(date_str, date_str, view_tz);
        self.annotate_travel(&mut day, &expected);
        self.clock_labels(&mut day);
        Ok(day)
    }

    pub fn project_range(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
    ) -> Result<ProjectedRange, CoreError> {
        self.project_range_with(
            start_date,
            end_date,
            view_tz,
            quiet_hours,
            ProjectionOptions::default(),
        )
    }

    pub fn project_range_with(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
        options: ProjectionOptions,
    ) -> Result<ProjectedRange, CoreError> {
        let items = self.items_between(options, start_date, end_date);
        let mut range = project_range(&items, start_date, end_date, view_tz, quiet_hours)?;
        let expected = self.expected_travel_fingerprints(start_date, end_date, view_tz);
        range.context_ribbons = self.merge_items(std::mem::take(&mut range.context_ribbons));
        for day in &mut range.days {
            self.merge_day(day, &quiet_hours);
            self.annotate_day(day);
            self.annotate_travel(day, &expected);
            self.clock_labels(day);
        }
        for item in &mut range.context_ribbons {
            self.scrub_busy_zone_hints(item);
        }
        Ok(range)
    }

    pub(crate) fn role_of(&self, calendar_id: &str) -> Option<LayerRole> {
        self.layer(calendar_id).and_then(Layer::my_role)
    }

    /// [`Self::projection_items`] with the holidays of those days. A date that makes no sense is for
    /// the projection to complain about.
    pub(crate) fn items_between(&self, options: ProjectionOptions, first: &str, last: &str) -> Cow<'_, [CalendarItem]> {
        let items = self.projection_items(options);
        let (Ok(first), Ok(last)) = (first.trim().parse(), last.trim().parse()) else { return items };
        let holidays = self.holiday_items(first, last);
        if holidays.is_empty() {
            return items;
        }
        let mut items = items.into_owned();
        items.extend(holidays);
        Cow::Owned(items)
    }

    /// Items as the home calendar sees them: layer visibility, `free_busy` redaction and colours.
    pub(crate) fn projection_items(&self, options: ProjectionOptions) -> Cow<'_, [CalendarItem]> {
        let travel = self.travel_active();
        if self.layers.is_empty() && self.device_items.is_empty() && !travel {
            return Cow::Borrowed(&self.items);
        }
        let mut out = Vec::with_capacity(self.items.len() + self.device_items.len());
        for item in self.items.iter().chain(&self.device_items) {
            let Some(layer) = self.layer(&item.calendar_id) else {
                let mut copy = item.clone();
                if travel {
                    self.apply_effective_travel(&mut copy);
                }
                out.push(copy);
                continue;
            };
            if !layer.subscription.show_on_home && !options.include_hidden_layers {
                continue;
            }
            let mut copy = if layer.my_role() == Some(LayerRole::FreeBusy) {
                redact_busy(item)
            } else {
                item.clone()
            };
            if let Some(over) = layer.subscription.color_override.as_ref() {
                copy.color_hex = Some(over.clone());
            } else if copy.color_hex.is_none() {
                copy.color_hex = layer.color_hex.clone();
            }
            if travel {
                self.apply_effective_travel(&mut copy);
            }
            out.push(copy);
        }
        Cow::Owned(out)
    }

    /// Strips zone hints (`origin_tz`, floating `origin_tz`) from projected items of `free_busy`
    /// layers: they reveal where the owner is/was. Done after expansion, which still needs them.
    fn scrub_busy_zone_hints(&self, item: &mut CalendarItem) {
        if self.layer(&item.calendar_id).and_then(Layer::my_role) != Some(LayerRole::FreeBusy) {
            return;
        }
        item.origin_tz = None;
        item.recurrence_tz_mode = None;
        if let TimeMode::FloatingLocal { origin_tz, .. } = &mut item.time_mode {
            *origin_tz = None;
        }
    }

    /// Auto travel is in effect: enabled and at least one plan carries an estimate.
    fn travel_active(&self) -> bool {
        self.travel_settings.enabled
            && self.travel_plans.values().any(|p| p.estimate.is_some())
    }

    /// Items as the planner may see them: `free_busy` layers are redacted exactly like the
    /// projection, so their location/title can never become a lookup address or origin label.
    fn travel_planner_items(&self) -> Cow<'_, [CalendarItem]> {
        let has_busy = self.layers.iter().any(|l| l.my_role() == Some(LayerRole::FreeBusy));
        if !has_busy {
            return Cow::Borrowed(&self.items);
        }
        Cow::Owned(
            self.items
                .iter()
                .map(|i| {
                    if self.layer(&i.calendar_id).and_then(Layer::my_role) == Some(LayerRole::FreeBusy) {
                        redact_busy(i)
                    } else {
                        i.clone()
                    }
                })
                .collect(),
        )
    }

    /// The estimate that overrides `item`'s manual travel buffer, if any. Never for `free_busy`
    /// items: they are someone else's redacted busy blocks.
    fn travel_estimate_for(&self, item: &CalendarItem) -> Option<&TravelEstimateValue> {
        if !self.travel_settings.enabled
            || self.layer(&item.calendar_id).and_then(Layer::my_role) == Some(LayerRole::FreeBusy)
        {
            return None;
        }
        let key = travel::plan_key(&self.travel_plans, item)?;
        self.travel_plans.get(key)?.estimate.as_ref()
    }

    /// Effective travel buffer on a projection copy; the stored item is never modified.
    fn apply_effective_travel(&self, copy: &mut CalendarItem) {
        if let Some(est) = self.travel_estimate_for(copy) {
            copy.buffers.travel_min = est.minutes.min(travel::MAX_TRAVEL_MINUTES);
        }
    }

    fn expected_travel_fingerprints(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
    ) -> HashMap<String, String> {
        if !self.travel_active() {
            return HashMap::new();
        }
        travel::expected_fingerprints(
            &self.travel_planner_items(),
            &self.travel_settings,
            &self.travel_plans,
            start_date,
            end_date,
            view_tz,
        )
    }

    fn annotate_travel(&self, day: &mut ProjectedDay, expected: &HashMap<String, String>) {
        if !self.travel_active() {
            return;
        }
        for timed in &mut day.timed_items {
            let Some(est) = self.travel_estimate_for(&timed.item) else {
                continue;
            };
            let key = travel::plan_key(&self.travel_plans, &timed.item).unwrap_or_default();
            let is_series = timed.item.rrule.is_some() || timed.item.recurrence_master_id.is_some();
            let stale = !is_series
                && expected
                    .get(key)
                    .is_some_and(|fp| *fp != est.input_fingerprint);
            timed.travel_auto = Some(TravelAuto {
                minutes: est.minutes.min(travel::MAX_TRAVEL_MINUTES),
                provider: est.provider.clone(),
                origin_label: est.origin_label.clone(),
                stale,
            });
        }
    }

    fn annotate_day(&self, day: &mut ProjectedDay) {
        day.day_notes = self.notes_on(&day.date);
        self.arrange_day(day);
        if self.layers.is_empty() && self.device_layers.is_empty() {
            return;
        }
        for item in day.all_day_items.iter_mut().chain(day.context_ribbons.iter_mut()) {
            self.scrub_busy_zone_hints(item);
        }
        for timed in &mut day.timed_items {
            self.scrub_busy_zone_hints(&mut timed.item);
            if let Some(layer) = self.layer(&timed.item.calendar_id) {
                timed.layer_color = layer.effective_color().map(str::to_string);
                timed.read_only = !layer.is_writable();
                timed.busy_only = layer.my_role() == Some(LayerRole::FreeBusy);
            }
        }
    }

    /// Whether `calendar_id` may be touched by "shift the rest of today": writable and on home.
    fn layer_allows_bulk_shift(&self, calendar_id: &str) -> bool {
        self.layer(calendar_id)
            .is_none_or(|l| l.is_writable() && l.subscription.show_on_home)
    }

    /// True when the queue entry must be ignored: local-only items are not synced unless
    /// `sync_local_only_items` is on.
    fn entry_is_active(&self, id: &str, entry: &InternalPendingSync) -> bool {
        self.prefs.sync_local_only_items
            || !is_local_only(self.get_item(id).or(entry.baseline.as_ref()))
    }

    /// Baselines (pre-change state) of `ids` that are not yet queued.
    fn unqueued_baselines(&self, ids: &[String]) -> Vec<(String, Option<CalendarItem>)> {
        ids.iter()
            .filter(|id| !self.pending_sync.contains_key(*id))
            .map(|id| (id.clone(), self.get_item(id).cloned()))
            .collect()
    }

    /// Queues the given ids (state already committed), skipping suppressed local-only items and
    /// items of read-only (viewer / free_busy) layers: those are someone else's data, so removing
    /// the layer locally ("unsubscribe") must never push deletes upstream. `prev_layers` is the
    /// layer set from before the mutation (a deleted layer only exists there).
    fn enqueue_baselines(
        &mut self,
        baselines: Vec<(String, Option<CalendarItem>)>,
        now_ms: i64,
        prev_layers: &[Layer],
    ) {
        for (id, baseline) in baselines {
            let calendar_id = self
                .get_item(&id)
                .or(baseline.as_ref())
                .map(|i| i.calendar_id.as_str());
            if let Some(cal) = calendar_id {
                let read_only = |layers: &[Layer]| {
                    layer_of(layers, cal)
                        .and_then(Layer::my_role)
                        .is_some_and(|r| !r.can_write())
                };
                if read_only(&self.layers) || read_only(prev_layers) {
                    continue;
                }
            }
            if !self.prefs.sync_local_only_items
                && is_local_only(self.get_item(&id).or(baseline.as_ref()))
            {
                continue;
            }
            self.pending_sync.insert(
                id,
                InternalPendingSync {
                    baseline,
                    deadline_ms: now_ms.saturating_add(SYNC_GRACE_WINDOW_MS),
                },
            );
        }
    }

    pub fn travel_settings(&self) -> &TravelSettings {
        &self.travel_settings
    }

    pub fn travel_plans(&self) -> &BTreeMap<String, TravelPlan> {
        &self.travel_plans
    }

    pub fn travel_state(&self) -> TravelState {
        TravelState {
            settings: self.travel_settings.clone(),
            plans: self.travel_plans.clone(),
        }
    }

    /// Requests the host should look up now (see `docs/TRAVEL.md` section 5). Pure.
    pub fn plan_travel_requests(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<Vec<TravelRequest>, CoreError> {
        self.plan_travel_requests_with(start_date, end_date, view_tz, now_ms, None)
    }

    /// [`Self::plan_travel_requests`] plus an optional plan key to re-request even when its
    /// estimate is fresh (reason `stale`): the user's Inspector "Refresh". `None` is identical
    /// to the plain planner.
    pub fn plan_travel_requests_with(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
        force_item_id: Option<&str>,
    ) -> Result<Vec<TravelRequest>, CoreError> {
        travel::plan_requests(
            &self.travel_planner_items(),
            &self.travel_settings,
            &self.travel_plans,
            start_date,
            end_date,
            view_tz,
            now_ms,
            force_item_id,
        )
    }

    /// Like [`Self::plan_travel_requests`] but remembers the viewport, which
    /// [`Self::apply_travel_estimates`] uses to re-derive the current fingerprints.
    pub fn plan_travel_requests_tracked(
        &mut self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<Vec<TravelRequest>, CoreError> {
        self.plan_travel_requests_tracked_with(start_date, end_date, view_tz, now_ms, None)
    }

    /// Tracked variant of [`Self::plan_travel_requests_with`].
    pub fn plan_travel_requests_tracked_with(
        &mut self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
        force_item_id: Option<&str>,
    ) -> Result<Vec<TravelRequest>, CoreError> {
        let requests =
            self.plan_travel_requests_with(start_date, end_date, view_tz, now_ms, force_item_id)?;
        self.travel_window = Some(TravelWindow {
            start_date: start_date.to_string(),
            end_date: end_date.to_string(),
            view_tz: view_tz.to_string(),
        });
        Ok(requests)
    }

    /// Plans the range and answers from [`travel::demo_minutes`], for hosts without a maps
    /// provider. Estimates that only got old are kept: the demo answer would be the same.
    /// Not an undoable step.
    pub fn refresh_demo_travel(
        &mut self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<DemoTravel, CoreError> {
        let requests = self.plan_travel_requests_tracked_with(start_date, end_date, view_tz, now_ms, None)?;
        let mut no_origin = Vec::new();
        let mut estimates = Vec::new();
        for r in requests {
            let Some(origin) = r.origin_address else {
                no_origin.push(r.item_id);
                continue;
            };
            if r.reason == TravelRequestReason::Stale {
                continue;
            }
            estimates.push(TravelEstimate {
                minutes: travel::demo_minutes(&origin, &r.destination, r.mode),
                provider: "mock".to_string(),
                computed_at_ms: now_ms,
                item_id: r.item_id,
                origin_label: r.origin_label,
                input_fingerprint: r.input_fingerprint,
            });
        }
        let updated = !estimates.is_empty() && !self.apply_travel_estimates(estimates, false, now_ms)?.accepted.is_empty();
        Ok(DemoTravel { no_origin, updated })
    }

    /// Stores provider answers. An estimate is accepted only when its fingerprint equals the
    /// current planned request (derived from the viewport of the latest tracked plan call);
    /// others are returned in `rejected` and ignored. With `record_history` the change is one
    /// undoable step; without it the plans are updated in place and the undo/redo stacks are not
    /// touched. Never queues provider sync. An unknown item id is [`CoreError::ItemNotFound`].
    pub fn apply_travel_estimates(
        &mut self,
        estimates: Vec<TravelEstimate>,
        record_history: bool,
        now_ms: i64,
    ) -> Result<TravelApplyResult, CoreError> {
        for est in &estimates {
            if self.get_item(&est.item_id).is_none() {
                return Err(CoreError::ItemNotFound(est.item_id.clone()));
            }
        }
        let current: HashMap<String, String> = match &self.travel_window {
            Some(w) => travel::compute_requests(
                &self.travel_planner_items(),
                &self.travel_settings,
                &self.travel_plans,
                &w.start_date,
                &w.end_date,
                &w.view_tz,
                now_ms,
            )?
            .into_iter()
            .map(|p| (p.request.item_id, p.request.input_fingerprint))
            .collect(),
            None => HashMap::new(),
        };
        let mut accepted = Vec::new();
        let mut rejected = Vec::new();
        let mut updates: Vec<(String, TravelEstimateValue)> = Vec::new();
        for est in estimates {
            let ok = self.travel_plans.contains_key(&est.item_id)
                && current.get(&est.item_id) == Some(&est.input_fingerprint);
            if !ok {
                rejected.push(est.item_id);
                continue;
            }
            accepted.push(est.item_id.clone());
            updates.push((
                est.item_id,
                TravelEstimateValue {
                    minutes: clamp_minutes(est.minutes),
                    provider: est.provider,
                    computed_at_ms: est.computed_at_ms,
                    origin_label: est.origin_label,
                    input_fingerprint: est.input_fingerprint,
                },
            ));
        }
        let changed = updates
            .iter()
            .any(|(id, v)| self.travel_plans[id].estimate.as_ref() != Some(v));
        let mutation = if !changed {
            self.mutation_result("Refresh travel times".to_string(), Vec::new())
        } else if record_history {
            self.apply_with(now_ms, move |w| {
                for (id, v) in updates {
                    if let Some(plan) = w.travel_plans.get_mut(&id) {
                        plan.estimate = Some(v);
                    }
                }
                Ok(("Refresh travel times".to_string(), Vec::new()))
            })?
        } else {
            for (id, v) in updates {
                if let Some(plan) = self.travel_plans.get_mut(&id) {
                    plan.estimate = Some(v);
                }
            }
            self.mutation_result("Refresh travel times".to_string(), Vec::new())
        };
        Ok(TravelApplyResult {
            accepted,
            rejected,
            mutation,
        })
    }

    /// Applies one history entry's per-item plan deltas (`forward` = redo).
    fn restore_plans(&mut self, changes: &[PlanChange], forward: bool) {
        for change in changes {
            let target = if forward { &change.after } else { &change.before };
            match target {
                Some(plan) => {
                    self.travel_plans.insert(change.item_id.clone(), plan.clone());
                }
                None => {
                    self.travel_plans.remove(&change.item_id);
                }
            }
        }
        let live: HashSet<&str> = self.items.iter().map(|i| i.id.as_str()).collect();
        self.travel_plans.retain(|id, _| live.contains(id.as_str()));
    }

    pub fn export_snapshot(&self) -> EngineSnapshot {
        EngineSnapshot {
            version: 1,
            items: self.items.clone(),
            layers: self.layers.clone(),
            preferences: (self.prefs != EnginePreferences::default()).then(|| self.prefs.clone()),
            pending_sync: self
                .pending_sync
                .iter()
                .map(|(item_id, entry)| PersistedPendingSync {
                    item_id: item_id.clone(),
                    baseline: entry.baseline.clone(),
                    deadline_ms: entry.deadline_ms,
                })
                .collect(),
            travel_settings: self.travel_settings.clone(),
            travel_plans: self.travel_plans.clone(),
            templates: self.templates.clone(),
            day_notes: self.day_notes.clone(),
            trash: self.trash.clone(),
            cloud: self.cloud_snapshot(),
        }
    }

    pub fn from_snapshot(snapshot: EngineSnapshot) -> Self {
        let mut engine = Self::with_items(snapshot.items);
        engine.layers = snapshot.layers;
        engine.prefs = snapshot.preferences.unwrap_or_default();
        engine.travel_settings = snapshot.travel_settings.normalized();
        engine.travel_plans = snapshot.travel_plans;
        engine.templates = snapshot.templates;
        engine.day_notes = snapshot.day_notes;
        engine.trash = snapshot.trash;
        // Orphans (item gone) and absurd minutes from damaged/hand-edited data.
        let live: HashSet<&str> = engine.items.iter().map(|i| i.id.as_str()).collect();
        engine.travel_plans.retain(|id, _| live.contains(id.as_str()));
        for plan in engine.travel_plans.values_mut() {
            if let Some(est) = plan.estimate.as_mut() {
                est.minutes = est.minutes.min(travel::MAX_TRAVEL_MINUTES);
            }
        }
        engine.pending_sync = snapshot
            .pending_sync
            .into_iter()
            .filter(|entry| !entry.item_id.is_empty())
            .map(|entry| {
                (
                    entry.item_id,
                    InternalPendingSync {
                        baseline: entry.baseline,
                        deadline_ms: entry.deadline_ms,
                    },
                )
            })
            .collect();
        if let Some(cloud) = snapshot.cloud {
            engine.restore_cloud(cloud);
        }
        engine
    }

    /// Puts a snapshot in place of everything stored. What the host told this session stays, and so
    /// does the account it syncs with: the other devices then get the same calendar.
    pub(crate) fn replace_stored(&mut self, snapshot: EngineSnapshot) {
        let device_layers = std::mem::take(&mut self.device_layers);
        let device_items = std::mem::take(&mut self.device_items);
        let locale = self.locale;
        let time_zone = self.time_zone.take();
        let (cloud, cloud_steps) = (self.cloud.take(), self.cloud_steps + 1);
        *self = Self { device_layers, device_items, locale, time_zone, cloud, cloud_steps, ..Self::from_snapshot(snapshot) };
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

    /// Takes the items one history step from `from` to `to`. What another device changed since stays.
    fn step_items(&mut self, from: &[CalendarItem], to: Vec<CalendarItem>, affected_ids: &[String]) {
        let same = |a: &CalendarItem, b: &CalendarItem| {
            a.id == b.id && (a == b || items_match_ignoring_sync_state(&Some(a.clone()), &Some(b.clone())))
        };
        if self.items.len() == from.len() && self.items.iter().zip(from).all(|(a, b)| same(a, b)) {
            self.restore_items_preserving_unrelated_sync_states(to, affected_ids);
        } else {
            let states: HashMap<String, SyncState> = self.items.iter().map(|i| (i.id.clone(), i.sync_state)).collect();
            cloud::step_list(&mut self.items, from, to, |i| &i.id);
            for item in &mut self.items {
                if let Some(state) = states.get(&item.id) {
                    item.sync_state = *state;
                }
            }
        }
    }

    fn restore_items_preserving_unrelated_sync_states(
        &mut self,
        mut restored: Vec<CalendarItem>,
        affected_ids: &[String],
    ) {
        let affected: HashSet<&str> = affected_ids.iter().map(String::as_str).collect();
        for item in &mut restored {
            if !affected.contains(item.id.as_str()) {
                if let Some(current) = self.get_item(&item.id) {
                    item.sync_state = current.sync_state;
                }
            }
        }
        self.items = restored;
    }

    fn reconcile_pending_sync(&mut self, affected_ids: &[String], now_ms: i64) {
        for id in affected_ids {
            let current = self.get_item(id).cloned();
            let matched_baseline_state = match self.pending_sync.get(id) {
                Some(entry) if items_match_ignoring_sync_state(&entry.baseline, &current) => {
                    Some(entry.baseline.as_ref().map(|b| b.sync_state))
                }
                _ => None,
            };
            if let Some(baseline_sync_state) = matched_baseline_state {
                self.pending_sync.remove(id);
                if let (Some(sync_state), Some(item)) = (
                    baseline_sync_state,
                    self.items.iter_mut().find(|i| i.id == *id),
                ) {
                    item.sync_state = sync_state;
                }
            } else if let Some(entry) = self.pending_sync.get_mut(id) {
                entry.deadline_ms = now_ms.saturating_add(SYNC_GRACE_WINDOW_MS);
                if let Some(item) = self.items.iter_mut().find(|i| i.id == *id) {
                    item.sync_state = dirty_sync_state(item.sync_state);
                }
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

fn diff_plans(
    before: &BTreeMap<String, TravelPlan>,
    after: &BTreeMap<String, TravelPlan>,
) -> Vec<PlanChange> {
    let mut changes = Vec::new();
    for (id, plan) in before {
        if after.get(id) != Some(plan) {
            changes.push(PlanChange {
                item_id: id.clone(),
                before: Some(plan.clone()),
                after: after.get(id).cloned(),
            });
        }
    }
    for (id, plan) in after {
        if !before.contains_key(id) {
            changes.push(PlanChange {
                item_id: id.clone(),
                before: None,
                after: Some(plan.clone()),
            });
        }
    }
    changes
}

fn is_local_only(item: Option<&CalendarItem>) -> bool {
    item.is_some_and(|i| i.sync_state == SyncState::LocalOnly)
}

/// Strips everything but timing from an item of a `free_busy` layer: an untitled busy block.
fn redact_busy(item: &CalendarItem) -> CalendarItem {
    let mut busy = item.clone();
    busy.title = BUSY_TITLE.to_string();
    busy.notes.clear();
    busy.location.clear();
    busy.checklist.clear();
    busy.buffers = Buffers::default();
    busy.external_id = None;
    busy.ical_uid = None;
    busy.import_source = None;
    busy.color_hex = None;
    busy.start_year = None;
    busy.trip_id = None;
    busy.trip_role = None;
    busy.zones.clear();
    busy
}

fn layer_of<'a>(layers: &'a [Layer], calendar_id: &str) -> Option<&'a Layer> {
    layers.iter().find(|l| l.id == calendar_id)
}

impl TokizoraEngine {
    /// A fresh copy of an item: same contents and time, nothing done yet, no repeat and no tie to the
    /// series, file or account it came from. Copies from a read-only calendar go to the local one.
    pub fn duplicate(&self, item: &CalendarItem, new_id: String) -> CalendarItem {
        let calendar_id = match require_writable(&self.layers, &item.calendar_id) {
            Ok(()) => item.calendar_id.clone(),
            Err(_) => "local".to_string(),
        };
        CalendarItem {
            id: new_id,
            calendar_id,
            external_id: None,
            ical_uid: None,
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: item.checklist.iter().map(|step| crate::model::ChecklistItem { done: false, ..step.clone() }).collect(),
            sync_state: SyncState::default(),
            import_source: None,
            origin_tz: None,
            recurrence_tz_mode: None,
            completed_at: None,
            start_year: None,
            ..item.clone().without_shown_parts()
        }
    }
}

/// Rejects writes to a layer where the local member is a `viewer` or `free_busy` member. Layers
/// the engine does not know (legacy data) are local and writable.
pub(crate) fn require_writable(layers: &[Layer], calendar_id: &str) -> Result<(), CoreError> {
    if calendar_id.starts_with(DEVICE_PREFIX) || calendar_id.starts_with(HOLIDAY_PREFIX) {
        return Err(CoreError::LayerReadOnly { layer_id: calendar_id.to_string(), role: LayerRole::Viewer });
    }
    if let Some(role) = layer_of(layers, calendar_id).and_then(Layer::my_role) {
        if !role.can_write() {
            return Err(CoreError::LayerReadOnly {
                layer_id: calendar_id.to_string(),
                role,
            });
        }
    }
    Ok(())
}

/// Layer synthesised for a calendar id that has items but no stored entry.
fn implicit_layer(items: &[CalendarItem], calendar_id: &str) -> Layer {
    let name = items
        .iter()
        .filter(|i| i.calendar_id == calendar_id)
        .find_map(|i| i.import_source.as_ref().map(|s| s.calendar_name.clone()))
        .unwrap_or_else(|| {
            if calendar_id == "local" {
                "Personal".to_string()
            } else {
                calendar_id.to_string()
            }
        });
    Layer {
        id: calendar_id.to_string(),
        name,
        color_hex: None,
        sharing: None,
        subscription: Default::default(),
    }
}

fn validate_layer(layer: &Layer) -> Result<(), CoreError> {
    if layer.id.trim().is_empty() {
        return Err(CoreError::InvalidLayer("layer id cannot be empty".to_string()));
    }
    if layer.name.trim().is_empty() {
        return Err(CoreError::InvalidLayer("layer name cannot be empty".to_string()));
    }
    for color in [&layer.color_hex, &layer.subscription.color_override]
        .into_iter()
        .flatten()
    {
        if !is_hex_color(color) {
            return Err(CoreError::InvalidLayer(format!(
                "invalid colour `{color}` (expected #RRGGBB)"
            )));
        }
    }
    if let Some(sharing) = &layer.sharing {
        let mut seen = HashSet::new();
        for member in &sharing.members {
            if member.member_id.trim().is_empty() || !seen.insert(member.member_id.as_str()) {
                return Err(CoreError::InvalidLayer(format!(
                    "member ids must be non-empty and unique (`{}`)",
                    member.member_id
                )));
            }
        }
    }
    Ok(())
}

fn is_shiftable_candidate(item: &CalendarItem) -> bool {
    !item.is_completed
        && !item.is_cancelled
        && matches!(item.kind, ItemKind::Event | ItemKind::Task)
}

/// True when a timed item starts on `target_date` (as seen in `tz` for `FixedUtc`, as wall-clock
/// for `FloatingLocal`) at or after `after_minute`.
fn starts_on_or_after(
    item: &CalendarItem,
    tz: &TimeZone,
    target_date: Date,
    after_minute: u16,
) -> Result<bool, CoreError> {
    Ok(match &item.time_mode {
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
    })
}

fn items_match_ignoring_sync_state(a: &Option<CalendarItem>, b: &Option<CalendarItem>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(lhs), Some(rhs)) => {
            if lhs.sync_state == rhs.sync_state {
                lhs == rhs
            } else {
                let mut rhs_norm = rhs.clone();
                rhs_norm.sync_state = lhs.sync_state;
                lhs == &rhs_norm
            }
        }
        _ => false,
    }
}

fn validate_time_mode(time_mode: &TimeMode) -> Result<(), CoreError> {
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
            if end_ts < start_ts {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_utc ({end_utc}) precedes start_utc ({start_utc})"
                )));
            }
            Ok(())
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            origin_tz,
        } => {
            validate_floating_wall_clock(start_local)?;
            validate_floating_wall_clock(end_local)?;
            if let Some(tz_name) = origin_tz {
                TimeZone::get(tz_name)
                    .map_err(|e| CoreError::InvalidTimeZone(format!("{tz_name}: {e}")))?;
            }
            let start_dt: DateTime = start_local
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDateTime(format!("{start_local}: {e}")))?;
            let end_dt: DateTime = end_local
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDateTime(format!("{end_local}: {e}")))?;
            if end_dt < start_dt {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_local ({end_local}) precedes start_local ({start_local})"
                )));
            }
            Ok(())
        }
        TimeMode::AllDay {
            start_date,
            end_date,
        } => {
            let start_d: Date = start_date
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDate(format!("{start_date}: {e}")))?;
            let end_d: Date = end_date
                .trim()
                .parse()
                .map_err(|e| CoreError::InvalidDate(format!("{end_date}: {e}")))?;
            if end_d < start_d {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_date ({end_date}) precedes start_date ({start_date})"
                )));
            }
            Ok(())
        }
        TimeMode::Unscheduled => Ok(()),
    }
}

/// Enforces the strict `YYYY-MM-DDTHH:mm[:ss]` wall-clock format for stored `FloatingLocal` values.
/// jiff alone would silently accept offsets (`+09:00`), zone annotations, or date-only strings and
/// discard that information, which would corrupt a "pinned" wall-clock time.
fn validate_floating_wall_clock(value: &str) -> Result<(), CoreError> {
    let trimmed = value.trim();
    let time_part = trimmed.split_once('T').map(|(_, t)| t);
    let ok = match time_part {
        Some(t) => {
            !t.is_empty()
                && t.bytes().all(|c| c.is_ascii_digit() || c == b':' || c == b'.')
                && !trimmed.contains('[')
        }
        None => false,
    };
    if ok {
        Ok(())
    } else {
        Err(CoreError::InvalidDateTime(format!(
            "{value}: floating time must be a zone-less YYYY-MM-DDTHH:mm:ss wall-clock"
        )))
    }
}

pub(crate) fn validate_item(item: &CalendarItem) -> Result<(), CoreError> {
    validate_time_mode(&item.time_mode)?;
    if let Some(tz_name) = &item.origin_tz {
        TimeZone::get(tz_name)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{tz_name}: {e}")))?;
    }
    for zone in &item.zones {
        TimeZone::get(zone).map_err(|e| CoreError::InvalidTimeZone(format!("{zone}: {e}")))?;
    }
    if let Some(bucket) = &item.bucket {
        bucket.from.parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{}: {e}", bucket.from)))?;
    }
    if item.repeat_after_days == Some(0) || (item.repeat_after_days.is_some() && item.rrule.is_some()) {
        return Err(CoreError::InvalidRecurrenceRule(
            "an item repeats on its days or some days after it is done, not both".to_string(),
        ));
    }
    if !item.is_cancelled {
        if let Some(rrule) = &item.rrule {
            validate_rrule(rrule)?;
            if matches!(item.time_mode, TimeMode::Unscheduled) {
                return Err(CoreError::InvalidRecurrenceRule(
                    "cannot expand rrule on an unscheduled item".to_string(),
                ));
            }
        }
    }
    Ok(())
}

/// An override/exception may not be stored in a writable layer to alter a series that lives in a
/// read-only one (it would silently change someone else's schedule on this device).
fn require_master_writable(
    items: &[CalendarItem],
    layers: &[Layer],
    item: &CalendarItem,
) -> Result<(), CoreError> {
    if let Some(master) = item
        .recurrence_master_id
        .as_deref()
        .and_then(|id| items.iter().find(|m| m.id == id))
    {
        require_writable(layers, &master.calendar_id)?;
    }
    Ok(())
}

/// Stamps the "default for new items" recurrence mode onto a recurring `FixedUtc` master that has
/// no explicit mode. Existing series are never re-stamped, so flipping the preference moves nothing.
pub(crate) fn stamp_recurrence_mode(item: &mut CalendarItem, default: RecurrenceTzMode) {
    if item.rrule.is_some()
        && item.recurrence_master_id.is_none()
        && item.recurrence_tz_mode.is_none()
        && matches!(item.time_mode, TimeMode::FixedUtc { .. })
    {
        item.recurrence_tz_mode = Some(default);
    }
}

fn execute_command(w: &mut Working, cmd: Command) -> Result<(String, Vec<String>), CoreError> {
    let cmd = match cmd {
        Command::Batch { commands } => {
            let mut done: Option<(String, Vec<String>)> = None;
            for command in commands {
                let (label, mut ids) = execute_command(w, command)?;
                match &mut done {
                    // A change to an item says more than one to its travel plan.
                    Some((_, all)) if !all.is_empty() || ids.is_empty() => all.append(&mut ids),
                    _ => done = Some((label, ids)),
                }
            }
            return done.ok_or_else(|| CoreError::InvalidCommand("nothing to do".to_string()));
        }
        Command::EditSeries { base, item, scope, new_id, view_tz } => {
            return edit_series(w, &base, &item, scope, &new_id, &view_tz);
        }
        Command::DeleteFollowing { item_id, original_start, view_tz } => {
            match delete_following(w, &item_id, &original_start, &view_tz)? {
                Some(done) => return Ok(done),
                None => Command::DeleteItem { item_id },
            }
        }
        Command::SaveItem { item, view_tz } => {
            if w.items.iter().any(|i| i.id == item.id) {
                Command::UpdateItem { item: *item }
            } else if item.recurrence_master_id.is_some() {
                return series::put_exception(w, *item, &view_tz);
            } else {
                Command::CreateItem { item: *item }
            }
        }
        Command::RemoveItem { item_id, occurrence, view_tz } => {
            match (w.items.iter().find(|i| i.id == item_id), occurrence) {
                // A stored exception is cancelled, not removed, or its series would show the day again.
                (Some(stored), _) if stored.recurrence_master_id.is_some() && stored.original_start_utc.is_some() => {
                    let mut cancelled = stored.clone();
                    cancelled.is_cancelled = true;
                    return series::put_exception(w, cancelled, &view_tz);
                }
                (Some(_), _) => Command::DeleteItem { item_id },
                (None, Some(shown)) if shown.recurrence_master_id.is_some() => {
                    let mut cancelled = *shown;
                    cancelled.is_cancelled = true;
                    return series::put_exception(w, cancelled, &view_tz);
                }
                (None, _) => return Err(CoreError::ItemNotFound(item_id)),
            }
        }
        Command::NudgeItem { item_id, occurrence, delta_min, view_tz } => {
            let source = match w.items.iter().find(|i| i.id == item_id) {
                Some(stored) => stored.clone(),
                None => match occurrence {
                    Some(shown) if shown.recurrence_master_id.is_some() => *shown,
                    _ => return Err(CoreError::ItemNotFound(item_id)),
                },
            };
            let time_mode = shift_time_mode(&source.time_mode, delta_min)?;
            let moved = CalendarItem { time_mode, ..source };
            return execute_command(w, Command::SaveItem { item: Box::new(moved), view_tz });
        }
        Command::SetBucket { item_id, span, view_tz } => return tasks::set_bucket(w, item_id, span, &view_tz),
        Command::UpsertDayNote { note } => return day_notes::upsert(w, note),
        Command::DeleteDayNote { note_id } => return day_notes::delete(w, &note_id),
        Command::RestoreFromTrash { trash_id } => return trash::restore(w, &trash_id),
        Command::UpsertTemplate { template } => return templates::upsert(w, template),
        Command::DeleteTemplate { template_id } => return templates::delete(w, &template_id),
        other => other,
    };
    let Working {
        items,
        layers,
        prefs,
        travel_settings,
        travel_plans,
        ..
    } = w;
    match cmd {
        Command::CreateItem { item } => {
            let mut item = item.without_shown_parts();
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
            validate_item(&item)?;
            require_writable(layers, &item.calendar_id)?;
            require_master_writable(items, layers, &item)?;
            stamp_recurrence_mode(&mut item, prefs.default_recurrence_tz_mode);
            item.sync_state = dirty_sync_state(item.sync_state);
            let id = item.id.clone();
            let label = format!("Create \"{}\"", item.title);
            items.push(item);
            Ok((label, vec![id]))
        }
        Command::UpdateItem { item } => {
            let mut item = item.without_shown_parts();
            let Some(pos) = items.iter().position(|existing| existing.id == item.id) else {
                return Err(CoreError::ItemNotFound(item.id));
            };
            validate_item(&item)?;
            require_writable(layers, &items[pos].calendar_id)?;
            require_writable(layers, &item.calendar_id)?;
            require_master_writable(items, layers, &item)?;
            if items[pos].rrule.is_none() {
                // Became a recurring series via this edit: it is "new" for the default.
                stamp_recurrence_mode(&mut item, prefs.default_recurrence_tz_mode);
            }
            item.sync_state = dirty_sync_state(item.sync_state);
            let id = item.id.clone();
            let label = format!("Update \"{}\"", item.title);
            let mut affected = vec![id];
            let before = std::mem::replace(&mut items[pos], item.clone());
            series::retie_exceptions(items, &before, &item, &mut affected)?;
            Ok((label, affected))
        }
        Command::DeleteItem { item_id } => {
            let Some(pos) = items.iter().position(|existing| existing.id == item_id) else {
                return Err(CoreError::ItemNotFound(item_id));
            };
            require_writable(layers, &items[pos].calendar_id)?;
            let removed = items.remove(pos);
            let label = format!("Delete \"{}\"", removed.title);
            let mut affected = vec![item_id.clone()];
            // Deleting a recurring master also removes its stored exceptions/overrides; otherwise
            // they would linger as ghost one-off items after the series is gone.
            if removed.recurrence_master_id.is_none() {
                items.retain(|candidate| {
                    if candidate.recurrence_master_id.as_deref() == Some(item_id.as_str()) {
                        affected.push(candidate.id.clone());
                        false
                    } else {
                        true
                    }
                });
            }
            Ok((label, affected))
        }
        Command::ScheduleItem { item_id, time_mode } => {
            validate_time_mode(&time_mode)?;
            let Some(existing) = items.iter_mut().find(|item| item.id == item_id) else {
                return Err(CoreError::ItemNotFound(item_id));
            };
            require_writable(layers, &existing.calendar_id)?;
            if existing.rrule.is_some()
                && !existing.is_cancelled
                && matches!(time_mode, TimeMode::Unscheduled)
            {
                return Err(CoreError::InvalidRecurrenceRule(
                    "cannot unschedule an active recurring item".to_string(),
                ));
            }
            if existing.kind == ItemKind::TbdDraft && !matches!(time_mode, TimeMode::Unscheduled) {
                existing.kind = ItemKind::Event;
            }
            if !matches!(time_mode, TimeMode::Unscheduled) {
                existing.bucket = None;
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

            let mut planned: Vec<(usize, TimeMode)> = Vec::with_capacity(unique_ids.len());
            for id in &unique_ids {
                let Some(pos) = items.iter().position(|item| item.id == *id) else {
                    return Err(CoreError::ItemNotFound(id.clone()));
                };
                require_writable(layers, &items[pos].calendar_id)?;
                let shifted = shift_time_mode(&items[pos].time_mode, delta_min)?;
                planned.push((pos, shifted));
            }

            for (pos, shifted) in planned {
                items[pos].time_mode = shifted;
                items[pos].sync_state = dirty_sync_state(items[pos].sync_state);
            }

            let label = format!(
                "Shift {} by {:+}m",
                count_items(unique_ids.len()),
                delta_min
            );
            Ok((label, unique_ids))
        }
        Command::SetPreferences { preferences } => {
            let label = if prefs.holidays != preferences.holidays {
                "Change holidays"
            } else if prefs.week_start != preferences.week_start {
                "Change the start of the week"
            } else if prefs.sky_city != preferences.sky_city || prefs.golden_above_horizon != preferences.golden_above_horizon {
                "Change moon and sun"
            } else if prefs.show_every_copy != preferences.show_every_copy {
                "Change how copies are shown"
            } else {
                "Change sync & timezone preferences"
            };
            *prefs = preferences;
            Ok((label.to_string(), Vec::new()))
        }
        Command::UpsertLayer { layer } => {
            validate_layer(&layer)?;
            let is_new = !layers.iter().any(|l| l.id == layer.id)
                && !items.iter().any(|i| i.calendar_id == layer.id);
            let label = format!(
                "{} calendar \"{}\"",
                if is_new { "Create" } else { "Update" },
                layer.name
            );
            match layers.iter_mut().find(|l| l.id == layer.id) {
                Some(existing) => *existing = layer,
                None => layers.push(layer),
            }
            Ok((label, Vec::new()))
        }
        Command::DeleteLayer { layer_id, cascade } => {
            let stored = layers.iter().position(|l| l.id == layer_id);
            let in_layer: Vec<String> = items
                .iter()
                .filter(|i| i.calendar_id == layer_id)
                .map(|i| i.id.clone())
                .collect();
            if stored.is_none() && in_layer.is_empty() {
                return Err(CoreError::LayerNotFound(layer_id));
            }
            if !in_layer.is_empty() && !cascade {
                return Err(CoreError::InvalidCommand(format!(
                    "layer {layer_id} still has {}; delete them first or use cascade",
                    count_items(in_layer.len())
                )));
            }
            let name = match stored {
                Some(pos) => layers.remove(pos).name,
                None => implicit_layer(items, &layer_id).name,
            };
            items.retain(|i| i.calendar_id != layer_id);
            Ok((format!("Delete calendar \"{name}\""), in_layer))
        }
        Command::SetLayerSubscription {
            layer_id,
            subscription,
        } => {
            if let Some(over) = &subscription.color_override {
                if !is_hex_color(over) {
                    return Err(CoreError::InvalidLayer(format!(
                        "invalid colour `{over}` (expected #RRGGBB)"
                    )));
                }
            }
            let pos = match layers.iter().position(|l| l.id == layer_id) {
                Some(pos) => pos,
                None => {
                    if !items.iter().any(|i| i.calendar_id == layer_id) {
                        return Err(CoreError::LayerNotFound(layer_id));
                    }
                    layers.push(implicit_layer(items, &layer_id));
                    layers.len() - 1
                }
            };
            layers[pos].subscription = subscription;
            Ok((format!("Update calendar \"{}\" display", layers[pos].name), Vec::new()))
        }
        // Travel commands are personal sidecar edits: no writable-layer check, and they return no
        // affected item ids so nothing is queued for provider sync.
        Command::SetTravelSettings { settings } => {
            let label = if settings.enabled != travel_settings.enabled {
                if settings.enabled {
                    "Turn on auto travel time"
                } else {
                    "Turn off auto travel time"
                }
            } else {
                "Change auto travel settings"
            };
            *travel_settings = settings.normalized();
            Ok((label.to_string(), Vec::new()))
        }
        Command::SetTravelPlan { item_id, plan } => {
            let Some(item) = items.iter().find(|i| i.id == item_id) else {
                return Err(CoreError::ItemNotFound(item_id));
            };
            let label = match &plan {
                Some(_) => format!("Auto travel for \"{}\"", item.title),
                None => format!("Remove auto travel for \"{}\"", item.title),
            };
            match plan {
                Some(mut plan) => {
                    if let Some(est) = plan.estimate.as_mut() {
                        est.minutes = est.minutes.min(travel::MAX_TRAVEL_MINUTES);
                    }
                    travel_plans.insert(item_id, plan);
                }
                None => {
                    travel_plans.remove(&item_id);
                }
            }
            Ok((label, Vec::new()))
        }
        Command::Batch { .. }
        | Command::EditSeries { .. }
        | Command::SaveItem { .. }
        | Command::RemoveItem { .. }
        | Command::NudgeItem { .. }
        | Command::DeleteFollowing { .. }
        | Command::SetBucket { .. }
        | Command::UpsertDayNote { .. }
        | Command::DeleteDayNote { .. }
        | Command::RestoreFromTrash { .. }
        | Command::UpsertTemplate { .. }
        | Command::DeleteTemplate { .. } => unreachable!("handled above"),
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
            import_source: None,
            origin_tz: None,
            recurrence_tz_mode: None,
            ..Default::default()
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
        // ev-2 is LocalOnly: its edit is shifted but never queued (default `sync_local_only_items = false`).
        assert_eq!(res.pending_sync_count, 2);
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
        assert_eq!(redo_res.pending_sync_count, 2);
        assert_eq!(redo_res.pending_sync_deadline_ms, Some(redo_time + 5000));
        assert!(redo_res.can_undo);
        assert!(!redo_res.can_redo);

        // Flush before deadline -> empty
        assert!(engine.flush_due_sync(redo_time + 4999).is_empty());
        assert_eq!(engine.pending_sync_count(), 2);

        // Flush at deadline -> emits 2 Upserts and transitions PendingPush -> Clean (LocalOnly is never flushed)
        let flushed = engine.flush_due_sync(redo_time + 5000);
        assert_eq!(flushed.len(), 2);
        assert!(flushed.iter().all(|op| op.item_id != "ev-2"));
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

    #[test]
    fn qa_validation_rejects_poisoned_commands_atomically() {
        let valid = make_item(
            "ok-1",
            ItemKind::Event,
            "Healthy Event",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T10:00:00".to_string(),
                end_local: "2026-04-10T11:00:00".to_string(),
                origin_tz: None,
            },
            SyncState::Clean,
        );
        let tbd = make_item(
            "tbd-1",
            ItemKind::TbdDraft,
            "Unscheduled Draft",
            TimeMode::Unscheduled,
            SyncState::LocalOnly,
        );
        let mut recurring = make_item(
            "rec-1",
            ItemKind::Event,
            "Weekly Sync",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T15:00:00Z".to_string(),
                end_utc: "2026-04-10T16:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        recurring.rrule = Some("FREQ=WEEKLY".to_string());

        let mut engine = TokizoraEngine::with_items(vec![valid.clone(), tbd, recurring]);

        // Bad CreateItem cases
        let bad_creates = vec![
            make_item(
                "bad-ts",
                ItemKind::Event,
                "Bad TS",
                TimeMode::FixedUtc {
                    start_utc: "not-a-timestamp".to_string(),
                    end_utc: "2026-04-10T11:00:00Z".to_string(),
                },
                SyncState::LocalOnly,
            ),
            make_item(
                "inv-utc",
                ItemKind::Event,
                "Inverted UTC",
                TimeMode::FixedUtc {
                    start_utc: "2026-04-10T12:00:00Z".to_string(),
                    end_utc: "2026-04-10T11:00:00Z".to_string(),
                },
                SyncState::LocalOnly,
            ),
            make_item(
                "bad-dt",
                ItemKind::Event,
                "Bad Local",
                TimeMode::FloatingLocal {
                    start_local: "2026-04-10T10:00:00Z".to_string(),
                    end_local: "2026-04-10T11:00:00".to_string(),
                    origin_tz: None,
                },
                SyncState::LocalOnly,
            ),
            make_item(
                "inv-local",
                ItemKind::Event,
                "Inverted Local",
                TimeMode::FloatingLocal {
                    start_local: "2026-04-10T14:00:00".to_string(),
                    end_local: "2026-04-10T13:00:00".to_string(),
                    origin_tz: None,
                },
                SyncState::LocalOnly,
            ),
            make_item(
                "bad-allday",
                ItemKind::Event,
                "Bad AllDay",
                TimeMode::AllDay {
                    start_date: "2026-02-30".to_string(),
                    end_date: "2026-03-01".to_string(),
                },
                SyncState::LocalOnly,
            ),
            make_item(
                "inv-allday",
                ItemKind::Event,
                "Inverted AllDay",
                TimeMode::AllDay {
                    start_date: "2026-04-12".to_string(),
                    end_date: "2026-04-10".to_string(),
                },
                SyncState::LocalOnly,
            ),
            {
                let mut bad_rrule = make_item(
                    "bad-rrule",
                    ItemKind::Event,
                    "Bad RRULE",
                    TimeMode::FloatingLocal {
                        start_local: "2026-04-10T10:00:00".to_string(),
                        end_local: "2026-04-10T11:00:00".to_string(),
                        origin_tz: None,
                    },
                    SyncState::LocalOnly,
                );
                bad_rrule.rrule = Some("FREQ=HOURLY".to_string());
                bad_rrule
            },
            {
                let mut unsched_rrule = make_item(
                    "unsched-rrule",
                    ItemKind::Event,
                    "Unscheduled RRULE",
                    TimeMode::Unscheduled,
                    SyncState::LocalOnly,
                );
                unsched_rrule.rrule = Some("FREQ=DAILY".to_string());
                unsched_rrule
            },
        ];

        for bad in bad_creates {
            let err = engine
                .apply(Command::CreateItem { item: bad }, 1000)
                .unwrap_err();
            assert!(!matches!(err, CoreError::ItemNotFound(_)));
            assert_eq!(engine.list_items().len(), 3);
            assert!(!engine.can_undo());
            assert_eq!(engine.pending_sync_count(), 0);
        }

        // Bad UpdateItem leaves ok-1 untouched
        let mut bad_update = valid.clone();
        bad_update.time_mode = TimeMode::FloatingLocal {
            start_local: "2026-04-10T15:00:00".to_string(),
            end_local: "2026-04-10T14:00:00".to_string(),
            origin_tz: None,
        };
        assert!(matches!(
            engine
                .apply(Command::UpdateItem { item: bad_update }, 1100)
                .unwrap_err(),
            CoreError::InvalidTimeRange(_)
        ));
        assert_eq!(engine.get_item("ok-1").unwrap(), &valid);
        assert!(!engine.can_undo());

        // Bad ScheduleItem on tbd-1 and unscheduling active recurring item fail atomically
        assert!(matches!(
            engine
                .apply(
                    Command::ScheduleItem {
                        item_id: "tbd-1".to_string(),
                        time_mode: TimeMode::FixedUtc {
                            start_utc: "2026-04-10T12:00:00Z".to_string(),
                            end_utc: "2026-04-10T11:00:00Z".to_string(),
                        },
                    },
                    1200,
                )
                .unwrap_err(),
            CoreError::InvalidTimeRange(_)
        ));
        assert_eq!(
            engine.get_item("tbd-1").unwrap().time_mode,
            TimeMode::Unscheduled
        );
        assert!(matches!(
            engine
                .apply(
                    Command::ScheduleItem {
                        item_id: "rec-1".to_string(),
                        time_mode: TimeMode::Unscheduled,
                    },
                    1300,
                )
                .unwrap_err(),
            CoreError::InvalidRecurrenceRule(_)
        ));
        assert!(!engine.can_undo());
        assert_eq!(engine.pending_sync_count(), 0);

        // Engine remains completely healthy for projection & bulk_shift_remaining
        let day = engine
            .project_day("2026-04-10", "UTC", QuietHoursConfig::default())
            .unwrap();
        assert_eq!(day.timed_items.len(), 2);
        let range = engine
            .project_range("2026-04-10", "2026-04-17", "UTC", QuietHoursConfig::default())
            .unwrap();
        assert_eq!(range.days.len(), 8);
        engine
            .bulk_shift_remaining("2026-04-10", 0, 15, "UTC", 1400)
            .unwrap();
    }

    #[test]
    fn qa_bulk_shift_extremes_atomic_rollback_and_saturating_timestamps() {
        let ev1 = make_item(
            "ev-1",
            ItemKind::Event,
            "Fixed",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T10:00:00Z".to_string(),
                end_utc: "2026-04-10T11:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let ev2 = make_item(
            "ev-2",
            ItemKind::Event,
            "Floating",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T15:00:00".to_string(),
                end_local: "2026-04-10T16:00:00".to_string(),
                origin_tz: None,
            },
            SyncState::LocalOnly,
        );
        let allday = make_item(
            "ad-1",
            ItemKind::Event,
            "AllDay",
            TimeMode::AllDay {
                start_date: "2026-04-10".to_string(),
                end_date: "2026-04-10".to_string(),
            },
            SyncState::Clean,
        );
        let unsched = make_item(
            "un-1",
            ItemKind::Task,
            "Backlog",
            TimeMode::Unscheduled,
            SyncState::LocalOnly,
        );

        let initial = vec![ev1.clone(), ev2.clone(), allday, unsched];
        let mut engine = TokizoraEngine::with_items(initial.clone());

        // Atomic rollback when a later ID does not exist
        let err_missing = engine
            .apply(
                Command::BulkShift {
                    item_ids: vec!["ev-1".to_string(), "missing-id".to_string()],
                    delta_min: 30,
                },
                1000,
            )
            .unwrap_err();
        assert!(matches!(err_missing, CoreError::ItemNotFound(_)));
        assert_eq!(engine.list_items(), initial.as_slice());
        assert!(!engine.can_undo());

        // Atomic rollback when a later ID is AllDay or Unscheduled
        let err_allday = engine
            .apply(
                Command::BulkShift {
                    item_ids: vec!["ev-1".to_string(), "ad-1".to_string()],
                    delta_min: 30,
                },
                1000,
            )
            .unwrap_err();
        assert!(matches!(err_allday, CoreError::InvalidCommand(_)));
        assert_eq!(engine.list_items(), initial.as_slice());

        let err_unsched = engine
            .apply(
                Command::BulkShift {
                    item_ids: vec!["ev-1".to_string(), "un-1".to_string()],
                    delta_min: 30,
                },
                1000,
            )
            .unwrap_err();
        assert!(matches!(err_unsched, CoreError::InvalidCommand(_)));
        assert_eq!(engine.list_items(), initial.as_slice());

        // Duplicate IDs shift only once, and extreme now_ms (i64::MAX) saturates without panic
        let dup_res = engine
            .apply(
                Command::BulkShift {
                    item_ids: vec!["ev-1".to_string(), "ev-1".to_string()],
                    delta_min: 30,
                },
                i64::MAX,
            )
            .unwrap();
        assert_eq!(dup_res.affected_ids, vec!["ev-1"]);
        assert_eq!(dup_res.pending_sync_deadline_ms, Some(i64::MAX));
        assert_eq!(
            engine.get_item("ev-1").unwrap().time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T10:30:00Z".to_string(),
                end_utc: "2026-04-10T11:30:00Z".to_string(),
            }
        );
        let undo_res = engine.undo(i64::MAX).unwrap();
        assert_eq!(undo_res.pending_sync_deadline_ms, None);
        let redo_res = engine.redo(i64::MAX).unwrap();
        assert_eq!(redo_res.pending_sync_deadline_ms, Some(i64::MAX));
        engine.undo(i64::MAX).unwrap();

        // Extreme i32::MAX / i32::MIN shifts (should either succeed cleanly with valid dates or return Err without panicking/poisoning)
        for delta in [i32::MAX, i32::MIN] {
            let mut probe = TokizoraEngine::with_items(vec![ev1.clone(), ev2.clone()]);
            match probe.apply(
                Command::BulkShift {
                    item_ids: vec!["ev-1".to_string(), "ev-2".to_string()],
                    delta_min: delta,
                },
                1000,
            ) {
                Ok(_) => {
                    // If it succeeded, resulting timestamps/datetimes must remain valid & projectable
                    let shifted_ev1 = probe.get_item("ev-1").unwrap().clone();
                    let shifted_ev2 = probe.get_item("ev-2").unwrap().clone();
                    validate_item(&shifted_ev1).unwrap();
                    validate_item(&shifted_ev2).unwrap();
                }
                Err(e) => {
                    assert!(
                        matches!(e, CoreError::InvalidTimestamp(_) | CoreError::InvalidDateTime(_)),
                        "unexpected error for extreme delta {delta}: {e:?}"
                    );
                    assert_eq!(probe.get_item("ev-1").unwrap(), &ev1);
                    assert_eq!(probe.get_item("ev-2").unwrap(), &ev2);
                }
            }
        }
    }

    #[test]
    fn qa_sync_debounce_multi_edit_partial_undo_flush_and_post_flush_undo() {
        let base_a = make_item(
            "a",
            ItemKind::Event,
            "Design v0",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T10:00:00Z".to_string(),
                end_utc: "2026-04-10T11:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let base_b = make_item(
            "b",
            ItemKind::Event,
            "Peer v0",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T12:00:00Z".to_string(),
                end_utc: "2026-04-10T13:00:00Z".to_string(),
            },
            SyncState::Clean,
        );
        let mut engine = TokizoraEngine::with_items(vec![base_a.clone(), base_b.clone()]);

        // Edit #1 on A at t=1000 -> PendingPush, deadline 6000
        let mut edit1_a = base_a.clone();
        edit1_a.title = "Design v1".to_string();
        let r1 = engine
            .apply(Command::UpdateItem { item: edit1_a.clone() }, 1000)
            .unwrap();
        assert_eq!(r1.pending_sync_count, 1);
        assert_eq!(r1.pending_sync_deadline_ms, Some(6000));
        assert_eq!(engine.get_item("a").unwrap().sync_state, SyncState::PendingPush);

        // Edit #2 on A at t=3000 -> PendingPush, deadline 8000
        let mut edit2_a = edit1_a.clone();
        edit2_a.title = "Design v2".to_string();
        let r2 = engine
            .apply(Command::UpdateItem { item: edit2_a }, 3000)
            .unwrap();
        assert_eq!(r2.pending_sync_count, 1);
        assert_eq!(r2.pending_sync_deadline_ms, Some(8000));

        // Single undo(4000) -> back to Edit #1 (NOT baseline v0!), still PendingPush in pending_sync!
        let u1 = engine.undo(4000).unwrap();
        assert_eq!(engine.get_item("a").unwrap().title, "Design v1");
        assert_eq!(engine.get_item("a").unwrap().sync_state, SyncState::PendingPush);
        assert_eq!(u1.pending_sync_count, 1);
        assert_eq!(u1.pending_sync_deadline_ms, Some(9000));

        // Second undo(4500) -> back to baseline v0, pending_sync cancelled and Clean!
        let u2 = engine.undo(4500).unwrap();
        assert_eq!(engine.get_item("a").unwrap(), &base_a);
        assert_eq!(u2.pending_sync_count, 0);
        assert_eq!(u2.pending_sync_deadline_ms, None);

        // Redo(5000) -> Edit #1, then flush at 10000 -> Clean and pending_sync empty
        let redo_res = engine.redo(5000).unwrap();
        assert_eq!(redo_res.pending_sync_count, 1);
        assert_eq!(redo_res.pending_sync_deadline_ms, Some(10000));
        let flushed = engine.flush_due_sync(10000);
        assert_eq!(flushed.len(), 1);
        assert_eq!(flushed[0].item.as_ref().unwrap().title, "Design v1");
        assert_eq!(engine.get_item("a").unwrap().sync_state, SyncState::Clean);
        assert_eq!(engine.pending_sync_count(), 0);

        // Undo(12000) AFTER flush -> reverting already-flushed Edit #1 MUST mark A as PendingPush!
        let post_flush_undo = engine.undo(12000).unwrap();
        assert_eq!(engine.get_item("a").unwrap().title, "Design v0");
        assert_eq!(
            engine.get_item("a").unwrap().sync_state,
            SyncState::PendingPush
        );
        assert_eq!(post_flush_undo.pending_sync_count, 1);
        assert_eq!(post_flush_undo.pending_sync_deadline_ms, Some(17000));

        // Redo(12500) within 5s grace window -> returns to server state v1, cancels pending sync and restores Clean!
        let post_undo_redo = engine.redo(12500).unwrap();
        assert_eq!(engine.get_item("a").unwrap().title, "Design v1");
        assert_eq!(engine.get_item("a").unwrap().sync_state, SyncState::Clean);
        assert_eq!(post_undo_redo.pending_sync_count, 0);
        assert_eq!(post_undo_redo.pending_sync_deadline_ms, None);

        // Cross-item test: edit B at t=13000, edit A at t=14000, flush both at t=20000, then undo A at t=21000:
        // B must remain Clean (not clobbered by A's before_items snapshot)!
        let mut edit_b = base_b.clone();
        edit_b.title = "Peer v1".to_string();
        engine
            .apply(Command::UpdateItem { item: edit_b }, 13000)
            .unwrap();
        let mut edit3_a = engine.get_item("a").unwrap().clone();
        edit3_a.title = "Design v3".to_string();
        engine
            .apply(Command::UpdateItem { item: edit3_a }, 14000)
            .unwrap();
        let flushed2 = engine.flush_due_sync(20000);
        assert_eq!(flushed2.len(), 2);
        assert_eq!(engine.get_item("b").unwrap().sync_state, SyncState::Clean);

        let undo_a = engine.undo(21000).unwrap();
        assert_eq!(undo_a.affected_ids, vec!["a"]);
        assert_eq!(engine.get_item("a").unwrap().title, "Design v1");
        assert_eq!(
            engine.get_item("a").unwrap().sync_state,
            SyncState::PendingPush
        );
        assert_eq!(engine.get_item("b").unwrap().title, "Peer v1");
        assert_eq!(engine.get_item("b").unwrap().sync_state, SyncState::Clean);
    }
}
