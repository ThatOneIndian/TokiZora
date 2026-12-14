//! Twelve months at once: how full each day is, what lasts several days, and the dates that matter.

use std::collections::{BTreeMap, HashSet};

use jiff::civil::Date;
use jiff::ToSpan;
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::holidays::is_holiday_calendar;
use crate::time::is_stay;
use crate::model::{CalendarItem, CoreError, ItemKind, QuietHoursConfig, TimeMode};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearPlan {
    pub year: i16,
    /// Every day of the year.
    pub days: Vec<YearDay>,
    /// What lasts more than a day, by start. Bars in one lane never touch.
    pub bars: Vec<YearBar>,
    pub lane_count: usize,
    /// Countdowns and urgent items, by date.
    pub marks: Vec<YearMark>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearDay {
    pub date: String,
    /// 0 (open) to 3 (full), as in the month.
    pub busy_level: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub holiday: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub has_note: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearBar {
    pub item_id: String,
    pub title: String,
    /// Cut off at the ends of the year.
    pub start_date: String,
    pub end_date: String,
    pub is_trip: bool,
    pub lane: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearMark {
    pub item_id: String,
    pub title: String,
    pub date: String,
    pub is_urgent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

impl TokizoraEngine {
    /// `calendar_ids` narrows it to those calendars; holidays and day notes stay.
    pub fn project_year(&self, year: i16, view_tz: &str, calendar_ids: Option<&[String]>) -> Result<YearPlan, CoreError> {
        let first = Date::new(year, 1, 1).map_err(|e| CoreError::InvalidDate(format!("{year}: {e}")))?;
        let is_shown = |i: &CalendarItem| calendar_ids.is_none_or(|ids| ids.contains(&i.calendar_id));
        let mut plan = YearPlan { year, days: Vec::with_capacity(366), bars: Vec::new(), lane_count: 0, marks: Vec::new() };
        let mut bars: BTreeMap<(Date, i64, String), (Date, CalendarItem)> = BTreeMap::new();
        let mut marked = HashSet::new();
        for month in 1..=12 {
            let from = Date::new(year, month, 1).unwrap_or(first);
            let range = self.project_range(&from.to_string(), &from.last_of_month().to_string(), view_tz, QuietHoursConfig::default())?;
            for day in range.days {
                let timed: Vec<_> = day.timed_items.into_iter().filter(|t| is_shown(&t.item)).collect();
                let busy_min = match calendar_ids {
                    None => day.busy_min,
                    Some(_) => crate::busy::busy_minutes(&timed, &QuietHoursConfig::default()),
                };
                let holidays: Vec<&str> =
                    day.all_day_items.iter().filter(|i| is_holiday_calendar(&i.calendar_id)).map(|i| i.title.as_str()).collect();
                plan.days.push(YearDay {
                    date: day.date.clone(),
                    busy_level: crate::busy::busy_level(busy_min),
                    holiday: (!holidays.is_empty()).then(|| holidays.join(" · ")),
                    has_note: !day.day_notes.is_empty(),
                });
                let all = timed.iter().map(|t| &t.item).chain(day.all_day_items.iter().chain(&day.context_ribbons).filter(|i| is_shown(i)));
                for item in all.filter(|i| !is_holiday_calendar(&i.calendar_id)) {
                    if (item.countdown == Some(true) || item.is_urgent) && !item.is_completed && marked.insert(item.id.clone()) {
                        plan.marks.push(YearMark {
                            item_id: item.id.clone(),
                            title: named(item),
                            date: day.date.clone(),
                            is_urgent: item.is_urgent,
                            color_hex: item.color_hex.clone(),
                        });
                    }
                    let TimeMode::AllDay { start_date, end_date } = &item.time_mode else { continue };
                    let (Ok(start), Ok(end)) = (start_date.parse::<Date>(), end_date.parse::<Date>()) else { continue };
                    if end > start {
                        let length = start.until(end).map_or(0, |s| i64::from(s.get_days()));
                        bars.entry((start.max(first), -length, item.id.clone())).or_insert_with(|| (end.min(first.last_of_year()), item.clone()));
                    }
                }
            }
        }
        // Trips keep the first lanes.
        let mut sorted: Vec<_> = bars.into_iter().collect();
        sorted.sort_by_key(|((start, _, _), (_, item))| (item.kind != ItemKind::Context, *start));
        let mut lanes: Vec<Vec<(Date, Date)>> = Vec::new();
        for ((start, _, _), (end, item)) in sorted {
            let is_free = |taken: &Vec<(Date, Date)>| taken.iter().all(|(s, e)| end.saturating_add(1.day()) < *s || start > e.saturating_add(1.day()));
            let lane = lanes.iter().position(is_free).unwrap_or_else(|| {
                lanes.push(Vec::new());
                lanes.len() - 1
            });
            lanes[lane].push((start, end));
            plan.bars.push(YearBar {
                title: named(&CalendarItem { display_title: item.display_title.clone().filter(|_| !is_stay(&item)), ..item.clone() }),
                start_date: start.to_string(),
                end_date: end.to_string(),
                is_trip: item.kind == ItemKind::Context,
                lane,
                color_hex: item.color_hex.clone(),
                item_id: item.id,
            });
        }
        plan.bars.sort_by(|a, b| (&a.start_date, a.lane).cmp(&(&b.start_date, b.lane)));
        plan.lane_count = lanes.len();
        Ok(plan)
    }
}

fn named(item: &CalendarItem) -> String {
    let title = item.shown_title().trim();
    if title.is_empty() { "Untitled" } else { title }.to_string()
}
