//! Finding items by what they say.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, LayerRole, TimeMode};
use crate::recurrence::expand_items_in_window;

/// How far from today a repeating item is looked for: a little over a year, so yearly ones appear.
const SERIES_REACH_DAYS: i32 = 400;

/// Where the words were found, best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SearchMatch {
    Title,
    Location,
    Checklist,
    Notes,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// Ready to open. For a repeating item, its next occurrence (or the last one).
    pub item: CalendarItem,
    /// The day to show it on in `view_tz`; `None` while it has no date.
    pub date: Option<String>,
    pub is_past: bool,
    pub is_repeating: bool,
    pub matched: SearchMatch,
}

impl TokizoraEngine {
    /// Items containing every word of `query`, ignoring case: what is coming up first, then items
    /// without a date, then the past, most recent first. Cancelled items, calendars hidden from home
    /// and other people's busy blocks are left out, as on the calendar itself.
    pub fn search(
        &self,
        query: &str,
        view_tz: &str,
        limit: usize,
        now_ms: i64,
    ) -> Result<Vec<SearchHit>, CoreError> {
        let words: Vec<String> = query.to_lowercase().split_whitespace().map(str::to_owned).collect();
        let tz = TimeZone::get(view_tz)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        if words.is_empty() {
            return Ok(Vec::new());
        }
        let now = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?
            .to_zoned(tz.clone())
            .datetime();
        // The next time each holiday comes, not one hit a year.
        let today = now.date();
        let items = self.items_between(
            ProjectionOptions::default(),
            &today.to_string(),
            &today.saturating_add(jiff::Span::new().days(365)).to_string(),
        );
        let visible = |i: &&CalendarItem| {
            !i.is_cancelled && self.role_of(&i.calendar_id) != Some(LayerRole::FreeBusy)
        };

        let mut hits: Vec<(Option<DateTime>, SearchHit)> = Vec::new();
        for item in items.iter().filter(visible) {
            let Some(matched) = find(item, &words) else { continue };
            // An exception is listed on its own only when it says something its series does not.
            let series = item.recurrence_master_id.as_deref()
                .and_then(|id| items.iter().find(|m| m.id == id));
            if series.is_some_and(|m| find(m, &words).is_some()) {
                continue;
            }
            let is_repeating = item.rrule.is_some();
            let shown = if is_repeating {
                match nearest_occurrence(&items, item, view_tz, &tz, now)? {
                    Some(occurrence) => occurrence,
                    None => continue,
                }
            } else {
                item.clone()
            };
            // One with a damaged date is still found, as if it had none.
            let (start, end) = match civil_span(&shown.time_mode, &tz).unwrap_or(None) {
                Some((start, end)) => (Some(start), Some(end)),
                None => (None, None),
            };
            hits.push((start, SearchHit {
                date: start.map(|s| s.date().to_string()),
                is_past: end.is_some_and(|e| e <= now),
                is_repeating: is_repeating || series.is_some(),
                matched,
                item: shown,
            }));
        }
        hits.sort_by(|(a, x), (b, y)| {
            let group = |h: &SearchHit| if h.is_past { 2 } else { i32::from(h.date.is_none()) };
            group(x).cmp(&group(y))
                .then_with(|| if x.is_past { b.cmp(a) } else { a.cmp(b) })
                .then(x.matched.cmp(&y.matched))
                .then_with(|| x.item.title.cmp(&y.item.title))
        });
        hits.truncate(limit);
        Ok(hits.into_iter().map(|(_, hit)| hit).collect())
    }
}

/// The best field holding a word, when all words appear somewhere in the item.
pub(crate) fn find(item: &CalendarItem, words: &[String]) -> Option<SearchMatch> {
    let checklist: Vec<&str> = item.checklist.iter().map(|c| c.label.as_str()).collect();
    let fields = [
        (SearchMatch::Title, item.title.to_lowercase()),
        (SearchMatch::Location, item.location.to_lowercase()),
        (SearchMatch::Checklist, checklist.join("\n").to_lowercase()),
        (SearchMatch::Notes, item.notes.to_lowercase()),
    ];
    let mut best = None;
    for word in words {
        let hit = fields.iter().find(|(_, text)| text.contains(word.as_str()))?.0;
        best = Some(best.map_or(hit, |b: SearchMatch| b.min(hit)));
    }
    best
}

/// Which occurrence of a series.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Side {
    /// The last that began.
    Last,
    /// The next to begin.
    Next,
}

pub(crate) fn occurrence(
    items: &[CalendarItem],
    master: &CalendarItem,
    view_tz: &str,
    tz: &TimeZone,
    now: DateTime,
    side: Side,
) -> Result<Option<CalendarItem>, CoreError> {
    let family: Vec<CalendarItem> =
        items.iter().filter(|i| i.id == master.id || i.recurrence_master_id.as_ref() == Some(&master.id)).cloned().collect();
    let Some((first, _)) = civil_span(&master.time_mode, tz).unwrap_or(None) else { return Ok(None) };
    let reach = |from: Date, days: i32| from.saturating_add(jiff::Span::new().days(days));
    let today = now.date();
    let begins = today.max(first.date());
    let windows = match side {
        Side::Next => vec![(begins, reach(begins, SERIES_REACH_DAYS))],
        // Something yearly or long over is looked for near its beginning, too.
        Side::Last => vec![(reach(today, -SERIES_REACH_DAYS), today), (first.date(), reach(first.date(), SERIES_REACH_DAYS).min(today))],
    };
    for (from, to) in windows {
        if to < from {
            continue;
        }
        let mut found = Vec::new();
        for one in expand_items_in_window(&family, from, to, view_tz)? {
            if let Some((start, _)) = civil_span(&one.time_mode, tz)? {
                if (start > now) == (side == Side::Next) {
                    found.push((start, one));
                }
            }
        }
        found.sort_by_key(|(start, _)| *start);
        let pick = if side == Side::Next { found.into_iter().next() } else { found.pop() };
        if let Some((_, one)) = pick {
            return Ok(Some(one));
        }
    }
    Ok(None)
}

fn nearest_occurrence(
    items: &[CalendarItem],
    master: &CalendarItem,
    view_tz: &str,
    tz: &TimeZone,
    now: DateTime,
) -> Result<Option<CalendarItem>, CoreError> {
    let family: Vec<CalendarItem> = items
        .iter()
        .filter(|i| i.id == master.id || i.recurrence_master_id.as_ref() == Some(&master.id))
        .cloned()
        .collect();
    let Some((first, _)) = civil_span(&master.time_mode, tz).unwrap_or(None) else { return Ok(None) };
    let reach = |from: Date, days: i32| {
        from.saturating_add(jiff::Span::new().days(days))
    };
    let pick = |start: Date, end: Date, latest: bool| -> Result<Option<CalendarItem>, CoreError> {
        let mut found = Vec::new();
        for occ in expand_items_in_window(&family, start, end, view_tz)? {
            if let Some((from, to)) = civil_span(&occ.time_mode, tz)? {
                if latest || to > now {
                    found.push((from, occ));
                }
            }
        }
        found.sort_by_key(|(from, _)| *from);
        Ok(if latest { found.pop() } else { found.into_iter().next() }.map(|(_, occ)| occ))
    };
    let today = now.date();
    // A series that starts far ahead is looked for from its own start.
    let ahead = today.max(first.date());
    if let Some(next) = pick(ahead, reach(ahead, SERIES_REACH_DAYS), false)? {
        return Ok(Some(next));
    }
    if let Some(last) = pick(reach(today, -SERIES_REACH_DAYS), today, true)? {
        return Ok(Some(last));
    }
    // Ended long ago: where it began says enough.
    pick(first.date(), reach(first.date(), SERIES_REACH_DAYS), true)
}

pub(crate) fn civil_span(mode: &TimeMode, tz: &TimeZone) -> Result<Option<(DateTime, DateTime)>, CoreError> {
    let instant = |s: &str| {
        s.trim()
            .parse::<Timestamp>()
            .map(|t| t.to_zoned(tz.clone()).datetime())
            .map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
    };
    let clock = |s: &str| {
        s.trim().parse::<DateTime>().map_err(|e| CoreError::InvalidDateTime(format!("{s}: {e}")))
    };
    let day = |s: &str| {
        s.trim().parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")))
    };
    Ok(match mode {
        TimeMode::FixedUtc { start_utc, end_utc } => Some((instant(start_utc)?, instant(end_utc)?)),
        TimeMode::FloatingLocal { start_local, end_local, .. } => {
            Some((clock(start_local)?, clock(end_local)?))
        }
        TimeMode::AllDay { start_date, end_date } => Some((
            day(start_date)?.at(0, 0, 0, 0),
            day(end_date)?.tomorrow().unwrap_or(Date::MAX).at(0, 0, 0, 0),
        )),
        TimeMode::Unscheduled => None,
    })
}
