//! Undo and redo. Each step keeps only what it changed, so a long history of a big calendar costs
//! little more than the calendar itself.

use std::collections::{HashMap, HashSet};

use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::cloud;
use crate::day_notes::DayNote;
use crate::model::{CalendarItem, EnginePreferences, Layer};
use crate::templates::ItemTemplate;
use crate::trash::TrashEntry;
use crate::travel::{TravelPlan, TravelSettings};

/// Maximum number of undoable history entries retained (oldest entries are dropped first).
pub const MAX_HISTORY_DEPTH: usize = 200;

pub(crate) trait Keyed: Clone + PartialEq + Serialize + DeserializeOwned {
    fn key(&self) -> &str;
}

macro_rules! keyed_by_id {
    ($($t:ty),+) => {$(
        impl Keyed for $t {
            fn key(&self) -> &str {
                &self.id
            }
        }
    )+};
}
keyed_by_id!(CalendarItem, Layer, ItemTemplate, DayNote);

/// What one step did to a list, enough to go either way and end with the same order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ListChange<T> {
    Parts {
        /// Taken out, with their places in the list before, ascending.
        removed: Vec<(usize, T)>,
        /// Put in, with their places in the list after, ascending.
        added: Vec<(usize, T)>,
        /// Before and after of what stayed.
        changed: Vec<(T, T)>,
    },
    /// For a list that was reordered, or that has an id twice.
    Whole { before: Vec<T>, after: Vec<T> },
}

impl<T: Keyed> ListChange<T> {
    /// `always` names entries to record even when they are the same before and after.
    pub(crate) fn between(before: &[T], after: &[T], always: &HashSet<&str>) -> Self {
        let whole = || Self::Whole { before: before.to_vec(), after: after.to_vec() };
        let was: HashMap<&str, &T> = before.iter().map(|t| (t.key(), t)).collect();
        let is: HashSet<&str> = after.iter().map(Keyed::key).collect();
        if was.len() != before.len() || is.len() != after.len() {
            return whole();
        }
        let stayed_before = before.iter().map(Keyed::key).filter(|k| is.contains(k));
        let stayed_after = after.iter().map(Keyed::key).filter(|k| was.contains_key(k));
        if !stayed_before.eq(stayed_after) {
            return whole();
        }
        let places = |list: &[T], gone: &dyn Fn(&str) -> bool| -> Vec<(usize, T)> {
            list.iter().enumerate().filter(|(_, t)| gone(t.key())).map(|(at, t)| (at, t.clone())).collect()
        };
        Self::Parts {
            removed: places(before, &|k| !is.contains(k)),
            added: places(after, &|k| !was.contains_key(k)),
            changed: after
                .iter()
                .filter_map(|new| {
                    let old = *was.get(new.key())?;
                    (old != new || always.contains(new.key())).then(|| (old.clone(), new.clone()))
                })
                .collect(),
        }
    }

    /// Takes `list` back over this step, or forward over it again. What another device changed in it
    /// since stays.
    pub(crate) fn step(&self, list: &mut Vec<T>, forward: bool) {
        let (removed, added, changed) = match self {
            Self::Whole { before, after } => {
                let (from, to) = if forward { (before, after) } else { (after, before) };
                cloud::step_list(list, from, to.clone(), Keyed::key);
                return;
            }
            Self::Parts { removed, added, changed } => (removed, added, changed),
        };
        let (out, back) = if forward { (removed, added) } else { (added, removed) };
        if !out.is_empty() || !back.is_empty() {
            let leaving: HashSet<&str> = out.iter().chain(back).map(|(_, t)| t.key()).collect();
            list.retain(|t| !leaving.contains(t.key()));
        }
        if !changed.is_empty() {
            let places: HashMap<String, usize> = list.iter().enumerate().map(|(at, t)| (t.key().to_string(), at)).collect();
            for (old, new) in changed {
                let (from, to) = if forward { (old, new) } else { (new, old) };
                // Not there: deleted on another device since, and no edit of it can be stepped.
                if let Some(&at) = places.get(to.key()) {
                    cloud::step_value(&mut list[at], from, to.clone());
                }
            }
        }
        if back.is_empty() {
            return;
        }
        // Merged in one pass: inserting one by one is slow after a big import or removal.
        let mut merged = Vec::with_capacity(list.len() + back.len());
        let mut kept = std::mem::take(list).into_iter();
        for (at, t) in back {
            merged.extend(kept.by_ref().take(at.saturating_sub(merged.len())));
            merged.push(t.clone());
        }
        merged.extend(kept);
        *list = merged;
    }
}

/// Before and after of one value, or nothing when it stayed the same.
pub(crate) fn value_change<T: PartialEq + Clone>(before: T, after: &T) -> Option<Box<(T, T)>> {
    (before != *after).then(|| Box::new((before, after.clone())))
}

/// One undoable step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HistoryEntry {
    pub undo_label: String,
    pub affected_ids: Vec<String>,
    pub items: ListChange<CalendarItem>,
    pub layers: ListChange<Layer>,
    pub templates: ListChange<ItemTemplate>,
    pub day_notes: ListChange<DayNote>,
    pub prefs: Option<Box<(EnginePreferences, EnginePreferences)>>,
    pub travel_settings: Option<Box<(TravelSettings, TravelSettings)>>,
    /// Only this step's own entries, because the trash can be emptied in between.
    pub trash_added: Vec<TrashEntry>,
    pub trash_taken: Vec<TrashEntry>,
    /// Per-item plan deltas, so un-recorded background estimate updates for other items are not
    /// clobbered when this entry is undone or redone.
    pub plan_changes: Vec<PlanChange>,
}

/// One item's travel plan before/after a history step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PlanChange {
    pub item_id: String,
    pub before: Option<TravelPlan>,
    pub after: Option<TravelPlan>,
}

/// Bounded undo and redo stacks.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct CommandHistory {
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
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notes(spec: &[(&str, &str)]) -> Vec<DayNote> {
        spec.iter().map(|(id, text)| DayNote { id: id.to_string(), date: "2026-01-01".into(), text: text.to_string() }).collect()
    }

    fn both_ways(before: &[DayNote], after: &[DayNote]) -> ListChange<DayNote> {
        let change = ListChange::between(before, after, &HashSet::new());
        let mut list = after.to_vec();
        change.step(&mut list, false);
        assert_eq!(list, before, "back");
        change.step(&mut list, true);
        assert_eq!(list, after, "forward");
        change
    }

    #[test]
    fn a_step_keeps_only_what_changed_and_restores_the_order() {
        let before = notes(&[("a", "1"), ("b", "1"), ("c", "1"), ("d", "1"), ("e", "1")]);
        let after = notes(&[("x", "1"), ("b", "2"), ("y", "1"), ("d", "1"), ("z", "1")]);
        let ListChange::Parts { removed, added, changed } = both_ways(&before, &after) else { panic!("kept whole") };
        assert_eq!((removed.len(), added.len(), changed.len()), (3, 3, 1));
        both_ways(&before, &[]);
        both_ways(&[], &after);
        both_ways(&before, &before);
    }

    #[test]
    fn a_reordered_list_or_a_repeated_id_is_kept_whole() {
        let ab = notes(&[("a", "1"), ("b", "1")]);
        for other in [notes(&[("b", "1"), ("a", "1")]), notes(&[("a", "1"), ("a", "2"), ("b", "1")])] {
            assert!(matches!(both_ways(&ab, &other), ListChange::Whole { .. }));
        }
    }
}
