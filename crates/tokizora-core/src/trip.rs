//! A trip (or any other multi-day `Context` item) as a day-by-day plan.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, ItemKind, LayerRole, TimeMode};
use crate::recurrence::expand_items_in_window;

/// Longer stays are cut off here; a plan by day stops being readable anyway.
const MAX_DAYS: usize = 92;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripPlan {
    pub item: CalendarItem,
    pub start_date: String,
    pub end_date: String,
    /// Days until it starts; `0` on the first day, negative once it has begun.
    pub starts_in_days: i32,
    pub is_over: bool,
    pub days: Vec<TripDay>,
    /// Everything planned, each item once.
    pub entry_count: usize,
    /// Days with nothing on them.
    pub open_days: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripDay {
    pub date: String,
    /// `1` on the first day.
    pub number: usize,
    pub is_today: bool,
    /// All-day items first, then by start.
    pub entries: Vec<TripEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripEntry {
    /// Ready to open; a repeating item comes as that day's occurrence.
    pub item: CalendarItem,
    /// `HH:MM` in the view zone; `None` for an all-day item.
    pub start_label: Option<String>,
    pub end_label: Option<String>,
    /// The last day, for something that runs on past this one.
    pub until: Option<String>,
}

impl TokizoraEngine {
    /// What is planned on each day of a trip, from every calendar shown at home. Something lasting
    /// several days is listed once, on its first day within the trip.
    pub fn trip_plan(&self, id: &str, view_tz: &str, now_ms: i64) -> Result<TripPlan, CoreError> {
        let tz = TimeZone::get(view_tz)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let item = self.get_item(id).ok_or_else(|| CoreError::ItemNotFound(id.to_string()))?.clone();
        let (first, last) = match &item.time_mode {
            TimeMode::AllDay { start_date, end_date } => (date(start_date)?, date(end_date)?),
            _ => return Err(CoreError::InvalidTimeRange("a trip needs a first and a last day".to_string())),
        };
        let today = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?
            .to_zoned(tz.clone())
            .date();

        let mut days: Vec<TripDay> = first
            .series(1.day())
            .take_while(|d| *d <= last)
            .take(MAX_DAYS)
            .enumerate()
            .map(|(i, d)| TripDay { date: d.to_string(), number: i + 1, is_today: d == today, entries: Vec::new() })
            .collect();
        let shown_until = days.last().map_or(first, |d| date(&d.date).unwrap_or(first));

        let items = self.projection_items(ProjectionOptions::default());
        let mut entries: Vec<(DateTime, DateTime, CalendarItem)> = expand_items_in_window(&items, first, shown_until, view_tz)?
            .into_iter()
            .filter(|i| !i.is_cancelled && i.kind != ItemKind::Context && i.rrule.is_none())
            .filter(|i| self.role_of(&i.calendar_id) != Some(LayerRole::FreeBusy))
            .filter_map(|i| {
                let (start, end) = local_span(&i, &tz)?;
                // Midnight belongs to the day before it.
                let touches = start.date() <= shown_until && (end > first.at(0, 0, 0, 0) || start.date() >= first);
                touches.then_some((start, end, i))
            })
            .collect();
        let is_all_day = |i: &CalendarItem| matches!(i.time_mode, TimeMode::AllDay { .. });
        entries.sort_by(|a, b| {
            (!is_all_day(&a.2), a.0, a.1, &a.2.title, &a.2.id).cmp(&(!is_all_day(&b.2), b.0, b.1, &b.2.title, &b.2.id))
        });

        let entry_count = entries.len();
        let mut busy = vec![false; days.len()];
        for (start, end, item) in entries {
            let from = start.date().max(first);
            let to = last_day(start, end).min(shown_until);
            let index = |d: Date| usize::try_from(first.until(d).map_or(0, |s| s.get_days())).unwrap_or(0);
            busy[index(from)..=index(to).max(index(from))].fill(true);
            let timed = !is_all_day(&item);
            let label = |t: DateTime| timed.then(|| self.clock(&t.strftime("%H:%M").to_string()));
            let ends = last_day(start, end);
            days[index(from)].entries.push(TripEntry {
                start_label: label(start),
                end_label: label(end),
                until: (ends > from && (!timed || start.date() != ends)).then(|| ends.to_string()),
                item,
            });
        }

        Ok(TripPlan {
            item,
            start_date: first.to_string(),
            end_date: last.to_string(),
            starts_in_days: today.until(first).map_or(0, |s| s.get_days()),
            is_over: last < today,
            open_days: busy.iter().filter(|b| !**b).count(),
            entry_count,
            days,
        })
    }
}

fn date(text: &str) -> Result<Date, CoreError> {
    text.parse().map_err(|e| CoreError::InvalidDate(format!("{text}: {e}")))
}

/// The last day something is really on: a dinner until midnight ends on its own day.
fn last_day(start: DateTime, end: DateTime) -> Date {
    if end > start && end.time() == jiff::civil::Time::midnight() {
        end.date().yesterday().unwrap_or(end.date())
    } else {
        end.date()
    }
}

fn local_span(item: &CalendarItem, tz: &TimeZone) -> Option<(DateTime, DateTime)> {
    let local = |s: &str| Some(s.parse::<Timestamp>().ok()?.to_zoned(tz.clone()).datetime());
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => Some((local(start_utc)?, local(end_utc)?)),
        TimeMode::FloatingLocal { start_local, end_local, .. } => Some((start_local.parse().ok()?, end_local.parse().ok()?)),
        TimeMode::AllDay { start_date, end_date } => {
            Some((start_date.parse::<Date>().ok()?.at(0, 0, 0, 0), end_date.parse::<Date>().ok()?.at(0, 0, 1, 0)))
        }
        TimeMode::Unscheduled => None,
    }
}
