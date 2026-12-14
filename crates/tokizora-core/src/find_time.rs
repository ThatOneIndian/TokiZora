//! Finding open times: long enough for a new event with its prep, travel and recovery, inside the
//! hours asked for, in one or two time zones at once.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::time::is_stay;
use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::locale::clock_text;
use crate::model::{Buffers, CalendarItem, CoreError, ItemKind, TimeMode};
use crate::recurrence::expand_items_in_window;

const MAX_DAYS: u16 = 60;
/// Starts are offered on the quarter hour.
const STEP_MS: i64 = 15 * 60_000;
/// Later starts in the same gap are on the half hour and at least this far apart, for a choice
/// rather than a list.
const SPREAD_MS: i64 = 2 * 60 * 60_000;
const SPREAD_STEP_MS: i64 = 30 * 60_000;
const PER_DAY: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FindTimeOptions {
    pub duration_min: u16,
    /// Room the new event needs before and after.
    pub buffers: Buffers,
    /// First day to look at in the view zone; never before now.
    pub from: Option<String>,
    pub days: u16,
    /// Hours the event itself must fall in, as minutes of the day, in both zones.
    pub earliest_min: u16,
    pub latest_min: u16,
    /// The other person's zone.
    pub other_tz: Option<String>,
    /// Leaves out Saturday and Sunday, in both zones.
    pub weekdays_only: bool,
    pub limit: usize,
}

impl Default for FindTimeOptions {
    fn default() -> Self {
        FindTimeOptions {
            duration_min: 60,
            buffers: Buffers::default(),
            from: None,
            days: 14,
            earliest_min: 9 * 60,
            latest_min: 18 * 60,
            other_tz: None,
            weekdays_only: false,
            limit: 20,
        }
    }
}

/// An open time, ready to become an event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTime {
    /// Day in the view zone.
    pub date: String,
    pub start_utc: String,
    pub end_utc: String,
    pub start_label: String,
    pub end_label: String,
    /// The same moment in the other zone, if one was asked for.
    pub other: Option<OtherTime>,
    /// Something that lasts the whole day, such as a trip. It does not block the time.
    pub day_note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherTime {
    pub date: String,
    pub start_label: String,
    pub end_label: String,
    /// Days from the view zone's date: `1` is "next day".
    pub day_offset: i32,
}

type Span = (i64, i64);

impl TokizoraEngine {
    /// Open times, soonest first. Every timed item on the home calendar counts as busy with its own
    /// buffers, other people's busy blocks included; completed items and all-day ones do not.
    pub fn find_time(
        &self,
        options: &FindTimeOptions,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<Vec<OpenTime>, CoreError> {
        let zone = |name: &str| {
            TimeZone::get(name).map_err(|e| CoreError::InvalidTimeZone(format!("{name}: {e}")))
        };
        let tz = zone(view_tz)?;
        let other = options.other_tz.as_deref().map(zone).transpose()?;
        let (from, to) = (options.earliest_min, options.latest_min);
        if options.duration_min == 0 || to > 1440 || from.saturating_add(options.duration_min) > to {
            return Err(CoreError::InvalidTimeRange(
                "the event does not fit between those hours".to_string(),
            ));
        }
        let today = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?
            .to_zoned(tz.clone())
            .date();
        let first = match &options.from {
            Some(s) => s.trim().parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")))?.max(today),
            None => today,
        };
        let last = first.saturating_add(i64::from(options.days.clamp(1, MAX_DAYS) - 1).days());

        // A day more on each side: events and buffers cross midnight.
        let items = self.items_between(ProjectionOptions::default(), &first.to_string(), &last.to_string());
        let shown = expand_items_in_window(
            &items,
            first.yesterday().unwrap_or(first),
            last.tomorrow().unwrap_or(last),
            view_tz,
        )?;
        let busy = busy_spans(&shown, &tz);
        let before = ms(options.buffers.prep_min) + ms(options.buffers.travel_min);
        let after = ms(options.buffers.recovery_min);
        let length = ms(options.duration_min);

        let mut out = Vec::new();
        let mut date = first;
        while date <= last && out.len() < options.limit {
            let mut allowed = hours_on(date, &tz, options);
            if let Some(other) = &other {
                // The other zone's working day can start on the date before or after.
                let theirs: Vec<Span> = [date.yesterday().ok(), Some(date), date.tomorrow().ok()]
                    .into_iter()
                    .flatten()
                    .flat_map(|d| hours_on(d, other, options))
                    .collect();
                allowed = overlap(&allowed, &theirs);
            }
            let day_note = day_note(&shown, date);
            let mut starts = Vec::new();
            for window in &allowed {
                for (open, close) in gaps(*window, &busy, before, after) {
                    let mut start = round_up(open.max(now_ms + before), STEP_MS);
                    while start + length <= close {
                        starts.push(start);
                        start = round_up(start + length.max(SPREAD_MS), SPREAD_STEP_MS);
                    }
                }
            }
            for start in starts.into_iter().take(PER_DAY).take(options.limit - out.len()) {
                out.push(describe(start, start + length, &tz, other.as_ref(), day_note.clone(), self.locale.hour12)?);
            }
            match date.tomorrow() {
                Ok(next) => date = next,
                Err(_) => break,
            }
        }
        Ok(out)
    }
}

fn ms(minutes: u16) -> i64 {
    i64::from(minutes) * 60_000
}

fn round_up(at: i64, step: i64) -> i64 {
    (at + step - 1).div_euclid(step) * step
}

fn at_ms(local: DateTime, tz: &TimeZone) -> Option<i64> {
    tz.to_ambiguous_zoned(local).compatible().ok().map(|z| z.timestamp().as_millisecond())
}

/// The hours asked for on one local date, empty on a day that is left out.
fn hours_on(date: Date, tz: &TimeZone, options: &FindTimeOptions) -> Vec<Span> {
    use jiff::civil::Weekday::{Saturday, Sunday};
    if options.weekdays_only && matches!(date.weekday(), Saturday | Sunday) {
        return Vec::new();
    }
    let edge = |minute: u16| {
        let midnight = date.to_datetime(jiff::civil::Time::midnight());
        at_ms(midnight.checked_add(i64::from(minute).minutes()).ok()?, tz)
    };
    edge(options.earliest_min).zip(edge(options.latest_min)).into_iter().collect()
}

fn overlap(a: &[Span], b: &[Span]) -> Vec<Span> {
    let mut out: Vec<Span> = a
        .iter()
        .flat_map(|x| b.iter().map(move |y| (x.0.max(y.0), x.1.min(y.1))))
        .filter(|s| s.0 < s.1)
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// Busy time with buffers, in order and merged.
fn busy_spans(items: &[CalendarItem], tz: &TimeZone) -> Vec<Span> {
    let mut spans: Vec<Span> = items
        .iter()
        .filter(|i| !i.is_cancelled && !i.is_completed && i.kind != ItemKind::Context && !is_stay(i))
        .filter_map(|i| {
            let (start, end) = match &i.time_mode {
                TimeMode::FixedUtc { start_utc, end_utc } => (
                    start_utc.parse::<Timestamp>().ok()?.as_millisecond(),
                    end_utc.parse::<Timestamp>().ok()?.as_millisecond(),
                ),
                TimeMode::FloatingLocal { start_local, end_local, .. } => {
                    (at_ms(start_local.parse().ok()?, tz)?, at_ms(end_local.parse().ok()?, tz)?)
                }
                TimeMode::AllDay { .. } | TimeMode::Unscheduled => return None,
            };
            let b = &i.buffers;
            Some((start - ms(b.prep_min) - ms(b.travel_min), end.max(start) + ms(b.recovery_min)))
        })
        .collect();
    spans.sort_unstable();
    let mut merged: Vec<Span> = Vec::new();
    for span in spans {
        match merged.last_mut() {
            Some(last) if span.0 <= last.1 => last.1 = last.1.max(span.1),
            _ => merged.push(span),
        }
    }
    merged
}

/// Where the event itself may lie in `window` so that its own buffers also miss everything busy.
fn gaps(window: Span, busy: &[Span], before: i64, after: i64) -> Vec<Span> {
    let mut out = Vec::new();
    let mut open = window.0;
    for &(start, end) in busy {
        let (blocked_from, free_from) = (start - after, end + before);
        if free_from <= open {
            continue;
        }
        if blocked_from >= window.1 {
            break;
        }
        if blocked_from > open {
            out.push((open, blocked_from));
        }
        open = free_from;
    }
    if open < window.1 {
        out.push((open, window.1));
    }
    out
}

fn day_note(items: &[CalendarItem], date: Date) -> Option<String> {
    items
        .iter()
        .filter(|i| !i.is_cancelled && !i.title.trim().is_empty())
        .find(|i| match &i.time_mode {
            TimeMode::AllDay { start_date, end_date } => {
                start_date.parse::<Date>().is_ok_and(|s| s <= date) && end_date.parse::<Date>().is_ok_and(|e| e >= date)
            }
            _ => false,
        })
        .map(|i| i.title.clone())
}

fn describe(
    start: i64,
    end: i64,
    tz: &TimeZone,
    other: Option<&TimeZone>,
    day_note: Option<String>,
    hour12: bool,
) -> Result<OpenTime, CoreError> {
    let stamp = |at: i64| {
        Timestamp::from_millisecond(at).map_err(|e| CoreError::InvalidTimestamp(format!("{at}: {e}")))
    };
    let (start, end) = (stamp(start)?, stamp(end)?);
    let label = |at: Timestamp, tz: &TimeZone| at.to_zoned(tz.clone()).strftime("%H:%M").to_string();
    let label = |at: Timestamp, tz: &TimeZone| clock_text(&label(at, tz), hour12);
    let date = start.to_zoned(tz.clone()).date();
    Ok(OpenTime {
        date: date.to_string(),
        start_utc: start.to_string(),
        end_utc: end.to_string(),
        start_label: label(start, tz),
        end_label: label(end, tz),
        other: other.map(|other| {
            let there = start.to_zoned(other.clone()).date();
            OtherTime {
                date: there.to_string(),
                start_label: label(start, other),
                end_label: label(end, other),
                day_offset: date.until(there).map_or(0, |s| s.get_days()),
            }
        }),
        day_note,
    })
}
