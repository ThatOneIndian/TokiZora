//! Open times as text to paste into a chat.

use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan, Zoned};
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::model::CoreError;

/// One offered time; an [`OpenTime`](crate::find_time::OpenTime) is read as one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    pub start_utc: String,
    pub end_utc: String,
}

impl TokizoraEngine {
    /// A line for each slot: `Tue 16 Dec · 2:00–3:30 pm PT (Wed 7:00–8:30 am JST)`. The other zone's
    /// day is named only when it is a different one.
    pub fn format_slots(&self, slots: &[Slot], view_tz: &str, other_tz: Option<&str>) -> Result<String, CoreError> {
        let zone = |name: &str| TimeZone::get(name).map_err(|e| CoreError::InvalidTimeZone(format!("{name}: {e}")));
        let here = zone(view_tz)?;
        let there = other_tz.filter(|name| *name != view_tz).map(zone).transpose()?;
        let instant = |s: &str| {
            s.trim().parse::<Timestamp>().map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
        };
        let lines: Vec<String> = slots
            .iter()
            .map(|slot| {
                let (start, end) = (instant(&slot.start_utc)?, instant(&slot.end_utc)?);
                if end < start {
                    return Err(CoreError::InvalidTimeRange(format!("{} is before {}", slot.end_utc, slot.start_utc)));
                }
                let at = |tz: &TimeZone| (start.to_zoned(tz.clone()), end.to_zoned(tz.clone()));
                let (from, to) = at(&here);
                let mut line = format!("{} · {}", from.strftime("%a %-d %b"), self.hours(&from, &to));
                if let Some(there) = &there {
                    let (other_from, other_to) = at(there);
                    let day = if other_from.date() == from.date() { String::new() } else { other_from.strftime("%a ").to_string() };
                    line.push_str(&format!(" ({day}{})", self.hours(&other_from, &other_to)));
                }
                Ok(line)
            })
            .collect::<Result<_, _>>()?;
        Ok(lines.join("\n"))
    }

    fn hours(&self, from: &Zoned, to: &Zoned) -> String {
        let name = zone_name(from);
        if !self.locale.hour12 {
            return format!("{}–{} {name}", from.strftime("%H:%M"), to.strftime("%H:%M"));
        }
        let half = |z: &Zoned| if z.hour() < 12 { "am" } else { "pm" };
        let first = if half(from) == half(to) { String::new() } else { format!(" {}", half(from)) };
        format!("{}{first}–{} {} {name}", from.strftime("%-I:%M"), to.strftime("%-I:%M"), half(to))
    }
}

/// What people call the zone: `PT` all year where clocks change in North America, `JST`, else `UTC+8`.
fn zone_name(at: &Zoned) -> String {
    let short = at.strftime("%Z").to_string();
    let is_american = at.time_zone().iana_name().is_some_and(|n| n.starts_with("America/") || n.starts_with("US/") || n.starts_with("Canada/"));
    let in_half_a_year = at.checked_add(26.weeks()).map(|z| z.strftime("%Z").to_string());
    if is_american && in_half_a_year.is_ok_and(|other| other != short) {
        for (letter, names) in [("PT", ["PST", "PDT"]), ("MT", ["MST", "MDT"]), ("CT", ["CST", "CDT"]), ("ET", ["EST", "EDT"])] {
            if names.contains(&short.as_str()) {
                return letter.to_string();
            }
        }
    }
    // CST is also China's, and IST belongs to three countries: an offset cannot be misread.
    let is_clear = short.chars().all(|c| c.is_ascii_alphabetic()) && short != "IST" && (short != "CST" || is_american);
    if is_clear {
        return short;
    }
    let minutes = at.offset().seconds() / 60;
    let sign = if minutes < 0 { '-' } else { '+' };
    let (hours, rest) = (minutes.abs() / 60, minutes.abs() % 60);
    if rest == 0 { format!("UTC{sign}{hours}") } else { format!("UTC{sign}{hours}:{rest:02}") }
}
