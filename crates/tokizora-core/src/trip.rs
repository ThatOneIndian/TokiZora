//! A trip (or any other multi-day `Context` item) as a day-by-day plan.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, ItemKind, LayerRole, TimeMode};
use crate::recurrence::expand_items_in_window;
use crate::time::is_stay;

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
    /// Days with nothing on them; a place to stay does not fill one.
    pub open_days: usize,
    /// Items put on this trip that are before or after its days, with their date in `until`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outside: Vec<TripEntry>,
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
    /// Where the night is spent, with `Check in · …` or `Check out · …` as `displayTitle` on those days.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stays: Vec<CalendarItem>,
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
    /// For a journey, in place of the times (see `ProjectedTimedItem`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zone_label: Option<String>,
}

impl TokizoraEngine {
    /// What is planned on each day of a trip: what was put on it, and everything else on those days
    /// from the calendars shown at home that is not on another trip. Something lasting several days is
    /// listed once, on its first day within the trip; a stay is on each of its days.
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
            .map(|(i, d)| TripDay { date: d.to_string(), number: i + 1, is_today: d == today, entries: Vec::new(), stays: Vec::new() })
            .collect();
        let shown_until = days.last().map_or(first, |d| date(&d.date).unwrap_or(first));

        let items = self.projection_items(ProjectionOptions::default());
        let is_plan = |i: &CalendarItem| {
            !i.is_cancelled && i.kind != ItemKind::Context && self.role_of(&i.calendar_id) != Some(LayerRole::FreeBusy)
        };
        let touches = |start: DateTime, end: DateTime| start.date() <= shown_until && (end > first.at(0, 0, 0, 0) || start.date() >= first);
        let mut outside: Vec<(DateTime, TripEntry)> = items
            .iter()
            .filter(|i| i.trip_id.as_deref() == Some(id) && i.rrule.is_none() && is_plan(i))
            .filter_map(|i| {
                let (start, end) = local_span(i, &tz)?;
                let mut entry = self.trip_entry(i.clone(), start, end);
                entry.until = Some(start.date().to_string());
                (!touches(start, end)).then_some((start, entry))
            })
            .collect();
        outside.sort_by_key(|(start, _)| *start);
        let expanded = self.merge_items(expand_items_in_window(&items, first, shown_until, view_tz)?);
        let is_elsewhere = |i: &CalendarItem| {
            i.trip_id.as_deref().is_some_and(|t| t != id && self.get_item(t).is_some_and(|trip| !trip.is_cancelled))
        };
        let mut entries: Vec<(DateTime, DateTime, CalendarItem)> = expanded
            .into_iter()
            .filter(|i| is_plan(i) && i.rrule.is_none() && !is_elsewhere(i))
            .filter_map(|i| {
                let (start, end) = local_span(&i, &tz)?;
                // Midnight belongs to the day before it.
                touches(start, end).then_some((start, end, i))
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
            let on = index(from)..=index(to).max(index(from));
            if is_stay(&item) {
                for at in on {
                    let day = &mut days[at];
                    let shown = CalendarItem { display_title: self.stay_title(&item, date(&day.date)?, &tz), ..item.clone() };
                    day.stays.push(shown);
                }
                continue;
            }
            busy[on].fill(true);
            let timed = !is_all_day(&item);
            let ends = last_day(start, end);
            let mut entry = self.trip_entry(item, start, end);
            entry.until = (ends > from && (!timed || start.date() != ends)).then(|| ends.to_string());
            days[index(from)].entries.push(entry);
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
            outside: outside.into_iter().map(|(_, entry)| entry).collect(),
        })
    }

    fn trip_entry(&self, item: CalendarItem, start: DateTime, end: DateTime) -> TripEntry {
        let timed = !matches!(item.time_mode, TimeMode::AllDay { .. });
        let label = |t: DateTime| timed.then(|| self.clock(&t.strftime("%H:%M").to_string()));
        TripEntry { start_label: label(start), end_label: label(end), until: None, zone_label: self.zone_label(&item), item }
    }

    /// The plan as text to send to people without the app. Notes stay out of it.
    pub fn trip_text(&self, id: &str, view_tz: &str, format: TripFormat, now_ms: i64) -> Result<TripText, CoreError> {
        let plan = self.trip_plan(id, view_tz, now_ms)?;
        let md = format == TripFormat::Markdown;
        let name = named(&plan.item);
        let (first, last) = (date(&plan.start_date)?, date(&plan.end_date)?);
        let count = first.until(last).map_or(0, |s| s.get_days()) + 1;
        let year = |d: Date| d.strftime("%b %-d, %Y").to_string();
        let span = match first == last {
            true => year(first),
            false if first.year() == last.year() => format!("{} – {}", first.strftime("%b %-d"), year(last)),
            false => format!("{} – {}", year(first), year(last)),
        };
        let mut out = vec![format!("{}{name}", if md { "# " } else { "" }), format!("{span} · {count} {}", if count == 1 { "day" } else { "days" })];
        if !plan.item.location.trim().is_empty() {
            out.push(plan.item.location.trim().to_string());
        }
        let line = |entry: &TripEntry, day: Option<&str>| {
            let time = match (&entry.zone_label, &entry.start_label, &entry.end_label) {
                (Some(both), _, _) => both.clone(),
                (_, Some(start), Some(end)) if start != end => format!("{start}–{end}"),
                (_, Some(start), _) => start.clone(),
                _ => String::new(),
            };
            let when = [day.unwrap_or_default(), &time].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
            let title = if md { escape(&named(&entry.item)) } else { named(&entry.item) };
            let mut text = match when.as_str() {
                "" => title,
                when if md => format!("**{when}** {title}"),
                when => format!("{when}  {title}"),
            };
            if day.is_none() {
                if let Some(until) = entry.until.as_deref().and_then(|d| d.parse::<Date>().ok()) {
                    text.push_str(&format!(" (until {})", until.strftime("%a, %b %-d")));
                }
            }
            let place = entry.item.location.split_whitespace().collect::<Vec<_>>().join(" ");
            if !place.is_empty() {
                text.push_str(&format!(" — {}", if md { escape(&place) } else { place }));
            }
            format!("- {text}")
        };
        for day in &plan.days {
            let on = date(&day.date)?;
            out.push(String::new());
            out.push(format!("{}Day {} · {}", if md { "## " } else { "" }, day.number, on.strftime("%A, %B %-d")));
            if md {
                out.push(String::new());
            }
            for stay in &day.stays {
                let is_first = stay.display_title.as_deref().is_some_and(|t| t.starts_with("Check in"));
                let place = if is_first && !stay.location.trim().is_empty() { format!(" — {}", stay.location.trim()) } else { String::new() };
                out.push(format!("- {}{place}", named(stay)));
            }
            out.extend(day.entries.iter().map(|e| line(e, None)));
            if day.stays.is_empty() && day.entries.is_empty() {
                out.push("- Nothing planned".to_string());
            }
        }
        if !plan.outside.is_empty() {
            out.extend([String::new(), format!("{}Before and after", if md { "## " } else { "" })]);
            if md {
                out.push(String::new());
            }
            for entry in &plan.outside {
                let on = entry.until.as_deref().and_then(|d| d.parse::<Date>().ok()).map(|d| d.strftime("%a, %b %-d").to_string());
                out.push(line(entry, on.as_deref()));
            }
        }
        let place = view_tz.rsplit('/').next().unwrap_or(view_tz).replace('_', " ");
        out.extend([String::new(), format!("Times are local to {place} unless marked otherwise."), String::new()]);
        let file: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c }).collect();
        Ok(TripText { file_name: format!("{}.{}", file.trim().trim_matches('.'), if md { "md" } else { "txt" }), text: out.join("\n") })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TripFormat {
    #[default]
    Text,
    Markdown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripText {
    pub file_name: String,
    pub text: String,
}

fn named(item: &CalendarItem) -> String {
    let title = item.shown_title().split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() { "Untitled".to_string() } else { title }
}

/// Keeps what someone typed from turning into formatting.
fn escape(text: &str) -> String {
    text.chars().flat_map(|c| "\\*_`[]<>#".contains(c).then_some('\\').into_iter().chain([c])).collect()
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
