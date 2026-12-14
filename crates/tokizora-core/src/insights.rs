//! Where the time goes, added up on the device.

use std::collections::BTreeMap;

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::model::{CoreError, ItemKind, QuietHoursConfig};

const MAX_DAYS: i32 = 366;

/// Planned time from `start_date` to `end_date`, beside the same number of days before. All-day items
/// and other people's busy time are not counted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    pub start_date: String,
    pub end_date: String,
    /// What overlaps counts once here, and in full for its calendars.
    pub total_min: u32,
    /// `12 h 30 min`
    pub total_label: String,
    pub previous_min: u32,
    /// `2 h more than before`, `About the same as before`; empty when there was nothing before.
    pub change_label: String,
    pub travel_min: u32,
    pub travel_label: String,
    pub tasks_done: usize,
    pub days: Vec<DayTime>,
    /// Most time first.
    pub calendars: Vec<CalendarTime>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayTime {
    pub date: String,
    pub minutes: u32,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarTime {
    pub calendar_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    pub minutes: u32,
    pub label: String,
    pub previous_min: u32,
    /// Part of all calendars' time, 0 to 1.
    pub share: f64,
}

pub(crate) fn length(minutes: u32) -> String {
    match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m} min"),
        (h, 0) => format!("{h} h"),
        (h, m) => format!("{h} h {m} min"),
    }
}

#[derive(Default)]
struct Sum {
    days: Vec<(String, u32)>,
    calendars: BTreeMap<String, u32>,
    travel: u32,
}

impl TokizoraEngine {
    pub fn insights(&self, start: &str, end: &str, view_tz: &str) -> Result<Insights, CoreError> {
        let date = |s: &str| s.trim().parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")));
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let (start, end) = (date(start)?, date(end)?);
        let length_days = start.until(end).map_or(-1, |s| s.get_days()) + 1;
        if !(1..=MAX_DAYS).contains(&length_days) {
            return Err(CoreError::InvalidTimeRange(format!("{start} to {end}")));
        }
        let now = self.sum_time(start, end, view_tz)?;
        let before = self.sum_time(start.saturating_sub(length_days.days()), start.saturating_sub(1.day()), view_tz)?;
        let total = |sum: &Sum| sum.days.iter().map(|d| d.1).sum::<u32>();
        let (total_min, previous_min) = (total(&now), total(&before));

        let all: u32 = now.calendars.values().sum();
        let mut calendars: Vec<CalendarTime> = now
            .calendars
            .iter()
            .map(|(id, minutes)| {
                let layer = self.layer(id);
                CalendarTime {
                    name: layer.map_or_else(|| id.clone(), |l| l.name.clone()),
                    color_hex: layer.and_then(|l| l.effective_color()).map(str::to_string),
                    minutes: *minutes,
                    label: length(*minutes),
                    previous_min: before.calendars.get(id).copied().unwrap_or(0),
                    share: f64::from(*minutes) / f64::from(all.max(1)),
                    calendar_id: id.clone(),
                }
            })
            .collect();
        calendars.sort_by(|a, b| b.minutes.cmp(&a.minutes).then_with(|| a.name.cmp(&b.name)));

        let done_on = |at: &str| at.parse::<Timestamp>().ok().map(|t| t.to_zoned(tz.clone()).date());
        let is_task = |kind: ItemKind| matches!(kind, ItemKind::Task | ItemKind::TbdDraft);
        let tasks_done = self
            .list_items()
            .iter()
            .filter(|i| is_task(i.kind) && i.is_completed)
            .filter_map(|i| done_on(i.completed_at.as_deref()?))
            .filter(|d| (start..=end).contains(d))
            .count();
        let gap = total_min.abs_diff(previous_min);
        let change_label = match previous_min {
            0 => String::new(),
            // Less than a twentieth is not worth a number.
            _ if gap * 20 < previous_min.max(total_min) => "About the same as before".to_string(),
            _ => format!("{} {} than before", length(gap), if total_min > previous_min { "more" } else { "less" }),
        };
        Ok(Insights {
            start_date: start.to_string(),
            end_date: end.to_string(),
            total_min,
            total_label: length(total_min),
            previous_min,
            change_label,
            travel_min: now.travel,
            travel_label: length(now.travel),
            tasks_done,
            days: now.days.into_iter().map(|(date, minutes)| DayTime { date, minutes, label: length(minutes) }).collect(),
            calendars,
        })
    }

    fn sum_time(&self, start: Date, end: Date, view_tz: &str) -> Result<Sum, CoreError> {
        let range = self.project_range(&start.to_string(), &end.to_string(), view_tz, QuietHoursConfig::default())?;
        let mut sum = Sum::default();
        for day in range.days {
            let (mut minutes, mut reached) = (0, 0);
            let mut timed: Vec<_> = day.timed_items.iter().filter(|t| !t.busy_only && t.item.kind != ItemKind::TbdDraft).collect();
            timed.sort_by_key(|t| t.start_min);
            for t in timed {
                *sum.calendars.entry(t.item.calendar_id.clone()).or_default() += u32::from(t.end_min.saturating_sub(t.start_min));
                sum.travel += t.travel_wing.map_or(0, |w| u32::from(w.duration_min));
                minutes += u32::from(t.end_min.saturating_sub(t.start_min.max(reached)));
                reached = reached.max(t.end_min);
            }
            sum.days.push((day.date, minutes));
        }
        sum.calendars.retain(|_, minutes| *minutes > 0);
        Ok(sum)
    }
}
