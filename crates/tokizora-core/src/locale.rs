//! What the device says about weeks and clocks. Never stored: the host sends it when it starts and
//! when it changes. A preference in [`EnginePreferences`](crate::model::EnginePreferences) wins.

use jiff::civil::{Date, Weekday};
use jiff::ToSpan;
use serde::{Deserialize, Serialize};

use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::model::{CoreError, ProjectedDay, ProjectedRange, QuietHoursConfig, WeekStart};
use crate::nlp::{parse_quick_add_in, ParsedQuickAdd};
use crate::templates::find_named;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DeviceLocale {
    /// Labels say `2:30 PM` instead of `14:30`.
    pub hour12: bool,
    /// First day of the week where the device is set to be.
    pub week_start: WeekStart,
}

impl WeekStart {
    pub fn weekday(self) -> Weekday {
        match self {
            WeekStart::Sunday => Weekday::Sunday,
            WeekStart::Monday => Weekday::Monday,
            WeekStart::Saturday => Weekday::Saturday,
        }
    }

    /// First day of the week `date` is in.
    pub fn week_of(self, date: Date) -> Date {
        let since = i64::from(self.weekday().until(date.weekday()));
        date.saturating_sub(since.days())
    }
}

/// `HH:MM` in `text` as the device writes times. `24:00`, the end of a day, is midnight.
pub(crate) fn clock_text(text: &str, hour12: bool) -> String {
    if !hour12 {
        return text.to_string();
    }
    let chars: Vec<char> = text.chars().collect();
    let digit = |i: usize| chars.get(i).and_then(|c| c.to_digit(10));
    let mut out = String::with_capacity(text.len() + 6);
    let mut i = 0;
    while i < chars.len() {
        let starts = i == 0 || !chars[i - 1].is_ascii_digit();
        if let (true, Some(a), Some(b), Some(':'), Some(c), Some(d), None) =
            (starts, digit(i), digit(i + 1), chars.get(i + 2), digit(i + 3), digit(i + 4), digit(i + 5))
        {
            let hour = a * 10 + b;
            let half = if hour % 24 < 12 { "AM" } else { "PM" };
            out.push_str(&format!("{}:{c}{d} {half}", if hour % 12 == 0 { 12 } else { hour % 12 }));
            i += 5;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

impl TokizoraEngine {
    pub fn set_device_locale(&mut self, locale: DeviceLocale) {
        self.locale = locale;
    }

    /// The user's choice, else the device's.
    pub fn week_start(&self) -> WeekStart {
        self.preferences().week_start.unwrap_or(self.locale.week_start)
    }

    pub(crate) fn clock(&self, text: &str) -> String {
        clock_text(text, self.locale.hour12)
    }

    pub(crate) fn clock_labels(&self, day: &mut ProjectedDay) {
        if self.locale.hour12 {
            for timed in &mut day.timed_items {
                timed.start_label = self.clock(&timed.start_label);
                timed.end_label = self.clock(&timed.end_label);
            }
        }
    }

    /// [`crate::nlp::parse_quick_add`] with this device's weeks and clock, and the user's templates.
    pub fn parse_quick_add(&self, input: &str, reference_local: &str, view_tz: &str) -> Result<ParsedQuickAdd, CoreError> {
        let locale = DeviceLocale { week_start: self.week_start(), ..self.locale };
        let named = find_named(input, self.templates());
        let mut parsed = parse_quick_add_in(input, reference_local, view_tz, locale, named.as_ref())?;
        if let Some(named) = named {
            parsed.draft.calendar_id = self.calendar_of(named.template);
        }
        Ok(parsed)
    }

    /// The whole weeks that show `month` (`YYYY-MM`): four to six of them, from the first day of the
    /// week on.
    pub fn project_month(
        &self,
        month: &str,
        view_tz: &str,
        quiet_hours: QuietHoursConfig,
        options: ProjectionOptions,
    ) -> Result<ProjectedRange, CoreError> {
        let first: Date = format!("{}-01", month.trim())
            .parse()
            .map_err(|_| CoreError::InvalidDate(format!("{month}: expected YYYY-MM")))?;
        let week_start = self.week_start();
        let start = week_start.week_of(first);
        let end = week_start.week_of(first.last_of_month()).saturating_add(6.days());
        self.project_range_with(&start.to_string(), &end.to_string(), view_tz, quiet_hours, options)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_clock_times_change() {
        let on = |s| clock_text(s, true);
        assert_eq!(on("00:00"), "12:00 AM");
        assert_eq!(on("12:05–13:30"), "12:05 PM–1:30 PM");
        assert_eq!(on("24:00"), "12:00 AM");
        assert_eq!(on("Sat Dec 12, 09:15"), "Sat Dec 12, 9:15 AM");
        assert_eq!(on("2026-12-12 · 123:45 · 1:30"), "2026-12-12 · 123:45 · 1:30");
        assert_eq!(clock_text("14:30", false), "14:30");
    }

    #[test]
    fn a_week_begins_on_its_first_day() {
        // 2026-12-13 is a Sunday.
        let day: Date = "2026-12-13".parse().unwrap();
        assert_eq!(WeekStart::Sunday.week_of(day).to_string(), "2026-12-13");
        assert_eq!(WeekStart::Monday.week_of(day).to_string(), "2026-12-07");
        assert_eq!(WeekStart::Saturday.week_of(day).to_string(), "2026-12-12");
    }
}
