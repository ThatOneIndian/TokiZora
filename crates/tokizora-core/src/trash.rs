//! What was deleted, kept for thirty days so that a single plan or a whole series can come back.

use std::collections::{BTreeMap, HashMap, HashSet};

use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::day_notes::DayNote;
use crate::engine::{require_writable, TokizoraEngine, Working};
use crate::model::{CalendarItem, CoreError, Layer};
use crate::travel::TravelPlan;

pub const KEEP_DAYS: i64 = 30;
const DAY_MS: i64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrashKind {
    Item,
    Series,
    /// One day of a series.
    Occurrence,
    /// A series from one day on.
    Following,
    Calendar,
    DayNote,
}

/// One deletion, with all it takes to put it back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub id: String,
    pub deleted_ms: i64,
    pub kind: TrashKind,
    pub title: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<CalendarItem>,
    /// How items that stayed looked before: a series that was cut short, a day that was taken out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub changed: Vec<Changed>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub travel_plans: BTreeMap<String, TravelPlan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<Layer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<DayNote>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub id: String,
    /// `None`: it was only made to mark the deletion.
    pub before: Option<CalendarItem>,
}

/// A line in the trash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashLine {
    pub id: String,
    pub kind: TrashKind,
    pub title: String,
    pub deleted_ms: i64,
    /// Days until it is gone for good, 1 to 30.
    pub days_left: i64,
    /// Plans in it; a series counts once.
    pub count: usize,
    /// The plan itself, for its date and colour. The first of several.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<CalendarItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<DayNote>,
}

fn is_kept(entry: &TrashEntry, now_ms: i64) -> bool {
    now_ms - entry.deleted_ms < KEEP_DAYS * DAY_MS
}

/// Puts what a command took away in the trash. `is_deletion` is false for commands that only edit: of
/// those, days taken out of a series count.
pub(crate) fn collect(w: &mut Working, before: &Working, is_deletion: bool) {
    let now_ms = w.now_ms;
    w.trash.retain(|e| is_kept(e, now_ms));
    let old_items: HashMap<&str, &CalendarItem> = before.items.iter().map(|i| (i.id.as_str(), i)).collect();
    let mut entry = TrashEntry {
        id: String::new(),
        deleted_ms: now_ms,
        kind: TrashKind::Item,
        title: String::new(),
        items: Vec::new(),
        changed: Vec::new(),
        travel_plans: BTreeMap::new(),
        layer: None,
        note: None,
    };
    for item in &w.items {
        let old = old_items.get(item.id.as_str()).copied();
        let is_taken_out = item.is_cancelled && item.recurrence_master_id.is_some() && !old.is_some_and(|o| o.is_cancelled);
        let is_cut = is_deletion && old.is_some_and(|o| o.rrule != item.rrule);
        if is_taken_out || is_cut {
            entry.kind = if is_cut { TrashKind::Following } else { TrashKind::Occurrence };
            entry.title = item.title.clone();
            entry.changed.push(Changed { id: item.id.clone(), before: old.cloned() });
        }
    }
    if is_deletion {
        let kept: HashSet<&str> = w.items.iter().map(|i| i.id.as_str()).collect();
        entry.items = before.items.iter().filter(|i| !kept.contains(i.id.as_str())).cloned().collect();
        entry.layer = before.layers.iter().find(|l| !w.layers.iter().any(|n| n.id == l.id)).cloned();
        entry.note = before.day_notes.iter().find(|n| !w.day_notes.iter().any(|m| m.id == n.id)).cloned();
        let gone = |id: &String| entry.items.iter().any(|i| i.id == *id);
        entry.travel_plans = before.travel_plans.iter().filter(|(id, _)| gone(id)).map(|(id, p)| (id.clone(), p.clone())).collect();
    }
    if let Some(layer) = &entry.layer {
        (entry.kind, entry.title) = (TrashKind::Calendar, layer.name.clone());
    } else if let Some(note) = &entry.note {
        (entry.kind, entry.title) = (TrashKind::DayNote, note.text.clone());
    } else if entry.changed.is_empty() {
        let Some(first) = entry.items.iter().find(|i| i.recurrence_master_id.is_none()).or(entry.items.first()) else { return };
        entry.title = first.title.clone();
        if first.rrule.is_some() {
            entry.kind = TrashKind::Series;
        }
    }
    let name = entry.changed.first().map(|c| &c.id).or(entry.items.first().map(|i| &i.id)).or(entry.note.as_ref().map(|n| &n.id));
    let name = name.or(entry.layer.as_ref().map(|l| &l.id)).cloned().unwrap_or_default();
    entry.id = format!("{now_ms}:{name}");
    w.trash.retain(|e| e.id != entry.id);
    w.trash.push(entry);
}

pub(crate) fn restore(w: &mut Working, trash_id: &str) -> Result<(String, Vec<String>), CoreError> {
    let at = w.trash.iter().position(|e| e.id == trash_id).ok_or_else(|| CoreError::ItemNotFound(trash_id.to_string()))?;
    let entry = w.trash.remove(at);
    let mut affected = Vec::new();
    if let Some(layer) = entry.layer.filter(|l| !w.layers.iter().any(|n| n.id == l.id)) {
        w.layers.push(layer);
    }
    for mut item in entry.items {
        if w.items.iter().any(|i| i.id == item.id) {
            continue;
        }
        if require_writable(&w.layers, &item.calendar_id).is_err() {
            item.calendar_id = "local".to_string();
        }
        item.sync_state = crate::commands::dirty_sync_state(item.sync_state);
        affected.push(item.id.clone());
        w.items.push(item);
    }
    for changed in entry.changed {
        let Some(pos) = w.items.iter().position(|i| i.id == changed.id) else { continue };
        match changed.before {
            None => {
                w.items.remove(pos);
            }
            // The series may have been edited since: only its days come back.
            Some(before) if before.rrule.is_some() => w.items[pos].rrule = before.rrule,
            Some(before) => w.items[pos] = before,
        }
        affected.push(changed.id);
    }
    for (id, plan) in entry.travel_plans {
        w.travel_plans.entry(id).or_insert(plan);
    }
    if let Some(note) = entry.note.filter(|n| !w.day_notes.iter().any(|m| m.id == n.id)) {
        w.day_notes.push(note);
    }
    Ok((format!("Restore \"{}\"", entry.title), affected))
}

impl TokizoraEngine {
    /// Latest deletion first.
    /// As stored, oldest first.
    pub fn trash(&self) -> &[TrashEntry] {
        &self.trash
    }

    pub fn list_trash(&self, now_ms: i64) -> Vec<TrashLine> {
        let mut lines: Vec<TrashLine> = self
            .trash
            .iter()
            .rev()
            .filter(|e| is_kept(e, now_ms))
            .map(|e| {
                let own: Vec<&CalendarItem> = e.items.iter().filter(|i| i.recurrence_master_id.is_none()).collect();
                let changed = e.changed.first().and_then(|c| c.before.as_ref().or_else(|| self.get_item(&c.id)));
                TrashLine {
                    id: e.id.clone(),
                    kind: e.kind,
                    title: e.title.clone(),
                    deleted_ms: e.deleted_ms,
                    days_left: (KEEP_DAYS - (now_ms - e.deleted_ms).div_euclid(DAY_MS)).clamp(1, KEEP_DAYS),
                    count: own.len().max(usize::from(e.layer.is_none())),
                    item: own.first().copied().or(e.items.first()).or(changed).cloned(),
                    note: e.note.clone(),
                }
            })
            .collect();
        lines.sort_by_key(|l| std::cmp::Reverse(l.deleted_ms));
        lines
    }

    /// Deletes for good what is older than thirty days, or with `all` everything, or just `id`. There
    /// is no undo. Returns how many went.
    pub fn purge_trash(&mut self, all: bool, id: Option<&str>, now_ms: i64) -> Result<usize, CoreError> {
        Timestamp::from_millisecond(now_ms).map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?;
        let before = self.trash.len();
        self.trash.retain(|e| !all && id != Some(e.id.as_str()) && is_kept(e, now_ms));
        Ok(before - self.trash.len())
    }
}
