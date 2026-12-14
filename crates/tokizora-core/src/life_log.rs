//! "When did I last…?": what was found, split into the last times and what is to come.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan, Unit};
use serde::{Deserialize, Serialize};

use crate::day_notes::DayNote;
use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, ItemKind, LayerRole};
use crate::search::{civil_span, find, occurrence, Side};

/// Each list is in the order it is asked for: the nearest to today first.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeLog {
    pub last: Vec<LogHit>,
    pub upcoming: Vec<LogHit>,
    /// Not done and without a day to come: undated or left over.
    pub open: Vec<LogHit>,
}

/// An item or a day note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogHit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<CalendarItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<DayNote>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// `4 months ago`, `Yesterday`, `In 3 weeks`; empty without a day.
    pub when: String,
    /// `Aug 12`, with the year when it is not this one; empty without a day.
    pub date_label: String,
    pub is_repeating: bool,
}

impl LogHit {
    fn new(title: &str, day: Option<Date>, today: Date) -> Self {
        Self {
            item: None,
            note: None,
            title: if title.trim().is_empty() { "Untitled" } else { title.trim() }.to_string(),
            date: day.map(|d| d.to_string()),
            when: day.map(|d| distance(today, d)).unwrap_or_default(),
            date_label: day.map(|d| d.strftime(if d.year() == today.year() { "%b %-d" } else { "%b %-d, %Y" }).to_string()).unwrap_or_default(),
            is_repeating: false,
        }
    }
}

/// How far `day` is from today, in the unit people would use.
pub(crate) fn distance(today: Date, day: Date) -> String {
    let days = today.until(day).map_or(0, |s| s.get_days());
    let (near, far) = if days < 0 { (day, today) } else { (today, day) };
    let months = near.until((Unit::Month, far)).map_or(0, |s| s.get_months());
    let n = days.unsigned_abs();
    let count = |n: u32, unit: &str| format!("{n} {unit}{}", if n == 1 { "" } else { "s" });
    let amount = match n {
        0 => return "Today".to_string(),
        1 => return if days < 0 { "Yesterday" } else { "Tomorrow" }.to_string(),
        2..=13 => count(n, "day"),
        14..=59 => count(n / 7, "week"),
        _ if months < 24 => count(months.unsigned_abs().max(2), "month"),
        _ => count(months.unsigned_abs() / 12, "year"),
    };
    if days < 0 { format!("{amount} ago") } else { format!("In {amount}") }
}

impl TokizoraEngine {
    /// Events, finished tasks and day notes with every word of `query`.
    pub fn life_log(&self, query: &str, view_tz: &str, limit: usize, now_ms: i64) -> Result<LifeLog, CoreError> {
        let words: Vec<String> = query.to_lowercase().split_whitespace().map(str::to_owned).collect();
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        if words.is_empty() {
            return Ok(LifeLog::default());
        }
        let instant = |ms: i64| Timestamp::from_millisecond(ms).map(|t| t.to_zoned(tz.clone()).datetime());
        let now = instant(now_ms).map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?;
        let today = now.date();
        let year = (today.to_string(), today.saturating_add(365.days()).to_string());
        let items = self.items_between(ProjectionOptions::default(), &year.0, &year.1);

        let (mut last, mut upcoming, mut open) = (Vec::new(), Vec::new(), Vec::new());
        let mut put = |item: &CalendarItem, is_repeating: bool| -> Result<(), CoreError> {
            let is_task = matches!(item.kind, ItemKind::Task | ItemKind::TbdDraft);
            let done = item.completed_at.as_deref().filter(|_| item.is_completed).and_then(|t| t.parse::<Timestamp>().ok());
            let span = match (civil_span(&item.time_mode, &tz)?, done) {
                // A task happened when it was ticked off.
                (_, Some(done)) if is_task => Some((done.to_zoned(tz.clone()).datetime(), now)),
                (span, _) => span,
            };
            let hit = |day: Option<Date>| LogHit { item: Some(item.clone()), is_repeating, ..LogHit::new(item.shown_title(), day, today) };
            match span {
                Some((start, _)) if start > now && !(is_task && item.is_completed) => upcoming.push((start, hit(Some(start.date())))),
                Some((start, _)) if !is_task || item.is_completed => last.push((start, hit(Some(start.date())))),
                span => open.push((DateTime::MAX, hit(span.map(|s| s.0.date())))),
            }
            Ok(())
        };
        for item in items.iter() {
            if item.is_cancelled || self.role_of(&item.calendar_id) == Some(LayerRole::FreeBusy) || find(item, &words).is_none() {
                continue;
            }
            let series = item.recurrence_master_id.as_deref().and_then(|id| items.iter().find(|m| m.id == id));
            if series.is_some_and(|m| find(m, &words).is_some()) {
                continue;
            }
            if item.rrule.is_none() {
                put(item, series.is_some())?;
                continue;
            }
            for side in [Side::Last, Side::Next] {
                if let Some(one) = occurrence(&items, item, view_tz, &tz, now, side)? {
                    put(&one, true)?;
                }
            }
        }
        for note in self.day_notes() {
            let text = note.text.to_lowercase();
            let Some(day) = note.date.parse::<Date>().ok().filter(|_| words.iter().all(|w| text.contains(w.as_str()))) else { continue };
            let hit = LogHit { note: Some(note.clone()), ..LogHit::new(&note.text, Some(day), today) };
            if day > today { &mut upcoming } else { &mut last }.push((day.at(0, 0, 0, 0), hit));
        }
        last.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
        upcoming.sort_by_key(|(at, _)| *at);
        let take = |list: Vec<(DateTime, LogHit)>| list.into_iter().take(limit).map(|(_, hit)| hit).collect();
        Ok(LifeLog { last: take(last), upcoming: take(upcoming), open: take(open) })
    }
}
