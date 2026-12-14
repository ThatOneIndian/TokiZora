//! Hotels and journeys: how a stay reads on each of its days, and a departure and arrival each in
//! their own time zone.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, Zoned};

use crate::engine::TokizoraEngine;
use crate::model::{CalendarItem, ProjectedDay, TimeMode, TripRole};
use crate::search::civil_span;

/// `JST`, or `GMT+7` where a zone has no letters of its own.
fn zone_name(at: &Zoned) -> String {
    let name = at.strftime("%Z").to_string();
    if !name.starts_with(['+', '-']) {
        return name;
    }
    let minutes = at.offset().seconds() / 60;
    let half = if minutes % 60 == 0 { String::new() } else { format!(":{:02}", minutes.abs() % 60) };
    format!("GMT{:+}{half}", minutes / 60)
}

impl TokizoraEngine {
    /// `10:30 PST → 15:20 JST (+1)` for a journey between two zones.
    pub(crate) fn zone_label(&self, item: &CalendarItem) -> Option<String> {
        let (TimeMode::FixedUtc { start_utc, end_utc }, [from, to]) = (&item.time_mode, item.zones.as_slice()) else { return None };
        let at = |instant: &str, zone: &str| Some(instant.parse::<Timestamp>().ok()?.to_zoned(TimeZone::get(zone).ok()?));
        let (leaves, arrives) = (at(start_utc, from)?, at(end_utc, to)?);
        let text = |z: &Zoned| format!("{} {}", self.clock(&z.strftime("%H:%M").to_string()), zone_name(z));
        let days = leaves.date().until(arrives.date()).map_or(0, |s| s.get_days());
        let later = if days == 0 { String::new() } else { format!(" ({days:+})") };
        Some(format!("{} → {}{later}", text(&leaves), text(&arrives)))
    }

    /// `Check in · Hotel Gracery` on the first day, the name alone between, `Check out · …` on the last.
    pub(crate) fn stay_title(&self, item: &CalendarItem, day: Date, tz: &TimeZone) -> Option<String> {
        let (start, end) = civil_span(&item.time_mode, tz).ok().flatten()?;
        let is_timed = !matches!(item.time_mode, TimeMode::AllDay { .. });
        // An all-day span ends at the midnight after its last day.
        let last = if is_timed { end } else { end.yesterday().ok()? };
        let what = match day {
            _ if start.date() == last.date() => return None,
            d if d == start.date() => "Check in",
            d if d == last.date() => "Check out",
            _ => return None,
        };
        let at = if day == start.date() { start } else { last };
        let time = if is_timed { format!(" {}", self.clock(&at.strftime("%H:%M").to_string())) } else { String::new() };
        Some(format!("{what}{time} · {}", item.title.trim()))
    }

    /// Stays first, then what lasts longest; journeys get both their times.
    pub(crate) fn arrange_day(&self, day: &mut ProjectedDay) {
        let (Ok(date), Ok(tz)) = (day.date.parse::<Date>(), TimeZone::get(&day.view_tz)) else { return };
        for item in &mut day.all_day_items {
            if item.trip_role == Some(TripRole::Lodging) {
                item.display_title = self.stay_title(item, date, &tz);
            }
        }
        let days = |item: &CalendarItem| match &item.time_mode {
            TimeMode::AllDay { start_date, end_date } => match (start_date.parse::<Date>(), end_date.parse::<Date>()) {
                (Ok(from), Ok(to)) => from.until(to).map_or(0, |s| s.get_days()),
                _ => 0,
            },
            _ => 0,
        };
        day.all_day_items.sort_by_key(|i| (i.trip_role != Some(TripRole::Lodging), -days(i)));
        for timed in &mut day.timed_items {
            timed.zone_label = self.zone_label(&timed.item);
        }
    }
}
