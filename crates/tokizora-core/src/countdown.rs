//! Days until something: trips, and anything the user marked.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, ItemKind, LayerRole};
use crate::recurrence::{check_readable, expand_items_in_window};
use crate::search::civil_span;

/// How far ahead the next time of a repeating item is looked for.
const REPEAT_REACH_DAYS: i64 = 366;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Countdown {
    /// Ready to open; a repeating item comes as its next occurrence.
    pub item: CalendarItem,
    /// First day in the view zone. A widget counts from it again at midnight.
    pub date: String,
    pub days: i32,
    /// `Today`, `Tomorrow` or `12 days`.
    pub label: String,
}

impl CalendarItem {
    /// The user's choice; trips count down unless told not to.
    pub fn counts_down(&self) -> bool {
        self.countdown.unwrap_or(self.kind == ItemKind::Context)
    }
}

impl TokizoraEngine {
    /// What is being counted down to, soonest first, from the calendars shown at home. Something that
    /// has begun or is done is no longer waited for; one that begins today still shows, all day long.
    pub fn countdowns(&self, view_tz: &str, limit: usize, now_ms: i64) -> Result<Vec<Countdown>, CoreError> {
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let today = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?
            .to_zoned(tz.clone())
            .date();
        let items = self.projection_items(ProjectionOptions::default());
        let is_waited_for = |i: &CalendarItem| !i.is_cancelled && !i.is_completed && i.counts_down();
        let first_day = |i: &CalendarItem| civil_span(&i.time_mode, &tz).ok().flatten().map(|(start, _)| start.date());

        let mut found: Vec<(Date, CalendarItem)> = Vec::new();
        for item in items.iter() {
            // A changed day of a series comes up with its series.
            if item.recurrence_master_id.is_some()
                || !is_waited_for(item)
                || check_readable(item).is_err()
                || self.role_of(&item.calendar_id) == Some(LayerRole::FreeBusy)
            {
                continue;
            }
            let Some(start) = first_day(item) else { continue };
            if item.rrule.is_none() {
                if start >= today {
                    found.push((start, item.clone()));
                }
                continue;
            }
            let family: Vec<CalendarItem> = items
                .iter()
                .filter(|i| i.id == item.id || i.recurrence_master_id.as_ref() == Some(&item.id))
                .cloned()
                .collect();
            let from = today.max(start);
            let mut next: Option<(Date, CalendarItem)> = None;
            for occurrence in expand_items_in_window(&family, from, from.saturating_add(REPEAT_REACH_DAYS.days()), view_tz)? {
                let Some(day) = first_day(&occurrence) else { continue };
                if day >= today && is_waited_for(&occurrence) && next.as_ref().is_none_or(|(best, _)| day < *best) {
                    next = Some((day, occurrence));
                }
            }
            found.extend(next);
        }
        found.sort_by(|a, b| (a.0, &a.1.title, &a.1.id).cmp(&(b.0, &b.1.title, &b.1.id)));
        found.truncate(limit);
        Ok(found
            .into_iter()
            .map(|(day, item)| {
                let days = today.until(day).map_or(0, |s| s.get_days());
                let label = match days {
                    0 => "Today".to_string(),
                    1 => "Tomorrow".to_string(),
                    n => format!("{n} days"),
                };
                Countdown { item, date: day.to_string(), days, label }
            })
            .collect())
    }
}
