//! Running late: what can move makes room, up to the next thing that cannot.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

use crate::commands::EngineMutationResult;
use crate::engine::TokizoraEngine;
use crate::model::{CoreError, ProjectedTimedItem, QuietHoursConfig};
use crate::search::civil_span;

const DAY_MIN: i32 = 1440;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunLate {
    /// Earliest first.
    pub moved: Vec<MovedPlan>,
    /// The fixed plan it stopped before; `None` when there was none or the day ended.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stopped_by: Option<StoppedBy>,
    /// Plans that could move but stayed where they are.
    pub left: usize,
    /// For a banner: `Moved 2 plans 15 min later. Stopped before Dentist at 15:00.`
    pub summary: String,
    /// `None` for a preview, or when nothing moved.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<EngineMutationResult>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedPlan {
    pub item_id: String,
    pub title: String,
    pub from_label: String,
    pub to_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoppedBy {
    pub item_id: String,
    pub title: String,
    pub start_label: String,
}

fn named(t: &ProjectedTimedItem) -> String {
    let title = t.item.shown_title().trim();
    if title.is_empty() { "Untitled" } else { title }.to_string()
}

impl TokizoraEngine {
    /// Moves the flexible plans of `date` that begin at `after_minute` or later by `delta_min`, one
    /// after the other, and stops before the first that would run into a fixed plan or the getting
    /// ready for it. One undo step. A `preview` changes nothing.
    pub fn run_late(
        &mut self,
        date: &str,
        after_minute: u16,
        delta_min: u16,
        view_tz: &str,
        preview: bool,
        now_ms: i64,
    ) -> Result<RunLate, CoreError> {
        if !(1..=720).contains(&delta_min) {
            return Err(CoreError::InvalidCommand(format!("cannot run {delta_min} minutes late")));
        }
        let day: Date = date.trim().parse().map_err(|e| CoreError::InvalidDate(format!("{date}: {e}")))?;
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let mut plans = self.project_day(date, view_tz, QuietHoursConfig::default())?.timed_items;
        plans.retain(|t| {
            let begins_today = civil_span(&t.item.time_mode, &tz).ok().flatten().is_some_and(|(from, _)| from.date() == day);
            !t.item.is_completed && begins_today && t.start_min >= after_minute
        });
        plans.sort_by_key(|t| (t.effective_start_min, t.start_min));

        let moves = |t: &ProjectedTimedItem| t.item.can_move() && !t.read_only && self.can_shift(&t.item);
        let mut moved: Vec<&ProjectedTimedItem> = Vec::new();
        let mut stopped_by = None;
        for (i, plan) in plans.iter().enumerate() {
            if !moves(plan) {
                stopped_by = Some(plan);
                break;
            }
            let end = i32::from(plan.effective_end_min) + i32::from(delta_min);
            let wall = plans[i + 1..].iter().find(|t| !moves(t));
            if let Some(wall) = wall.filter(|w| end > i32::from(w.effective_start_min)) {
                stopped_by = Some(wall);
                break;
            }
            if end > DAY_MIN {
                break;
            }
            moved.push(plan);
        }
        let left = plans.iter().filter(|t| moves(t)).count() - moved.len();
        let label = |min: i32| self.clock(&format!("{:02}:{:02}", min / 60, min % 60));
        let delta = i32::from(delta_min);
        let moved_plans: Vec<MovedPlan> = moved
            .iter()
            .map(|t| MovedPlan {
                item_id: t.occurrence_id.clone(),
                title: named(t),
                from_label: label(i32::from(t.start_min)),
                to_label: label(i32::from(t.start_min) + delta),
            })
            .collect();
        let stopped_by = stopped_by.map(|t| StoppedBy {
            item_id: t.occurrence_id.clone(),
            title: named(t),
            start_label: label(i32::from(t.start_min)),
        });
        let wall = stopped_by.as_ref().map(|s| format!("{} at {}", s.title, s.start_label));
        let what = match moved_plans.as_slice() {
            [] => String::new(),
            [one] => format!("Moved {} {delta} min later.", one.title),
            many => format!("Moved {} plans {delta} min later.", many.len()),
        };
        let summary = match (moved_plans.is_empty(), wall) {
            (true, Some(wall)) => format!("Nothing can move before {wall}."),
            (true, None) => "Nothing left to move today.".to_string(),
            (false, Some(wall)) => format!("{what} Stopped before {wall}."),
            (false, None) => what,
        };

        let ids: Vec<String> = moved_plans.iter().map(|m| m.item_id.clone()).collect();
        let result = if preview || ids.is_empty() {
            None
        } else {
            Some(self.shift_on_day(day, delta, view_tz, now_ms, |item| Ok(ids.contains(&item.id)))?)
        };
        Ok(RunLate { moved: moved_plans, stopped_by, left, summary, result })
    }
}
