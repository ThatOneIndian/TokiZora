//! Public holidays worked out by rule, with nothing to download.
//!
//! They are read-only calendars of their own, switched on in the preferences. Like the device's
//! calendars they are shown but never stored, exported, alerted about or used for travel.

use jiff::civil::{Date, Weekday};
use jiff::ToSpan;
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::model::{Buffers, CalendarItem, ItemKind, SyncState, TimeMode};

/// Every id of a holiday or its calendar starts with this.
pub const HOLIDAY_PREFIX: &str = "holidays:";

/// Today's laws hold from 2022 on (2020 and 2021 had days moved for the Olympics). The equinox
/// formula is good until 2099; the Cabinet Office confirms each year's two days the February before.
const YEARS: std::ops::RangeInclusive<i16> = 2022..=2099;

const COLOR: &str = "#E684A7";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum HolidayCountry {
    #[serde(rename = "jp")]
    Japan,
    #[serde(rename = "us")]
    UnitedStates,
}

impl HolidayCountry {
    pub const ALL: [HolidayCountry; 2] = [HolidayCountry::Japan, HolidayCountry::UnitedStates];

    fn code(self) -> &'static str {
        match self {
            HolidayCountry::Japan => "jp",
            HolidayCountry::UnitedStates => "us",
        }
    }

    fn calendar_id(self) -> String {
        format!("{HOLIDAY_PREFIX}{}", self.code())
    }

    fn calendar_name(self) -> &'static str {
        match self {
            HolidayCountry::Japan => "Holidays · Japan",
            HolidayCountry::UnitedStates => "Holidays · United States",
        }
    }

    /// The name of the holiday calendar with this id.
    pub(crate) fn named(calendar_id: &str) -> Option<&'static str> {
        Self::ALL.into_iter().find(|c| c.calendar_id() == calendar_id).map(Self::calendar_name)
    }
}

/// A holiday calendar that can be switched on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HolidayCalendar {
    pub country: HolidayCountry,
    pub calendar_id: String,
    pub name: String,
    pub color_hex: String,
    pub is_on: bool,
}

/// One day: its English name and, in Japan, its own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holiday {
    pub date: Date,
    pub name: &'static str,
    pub local_name: Option<&'static str>,
}

/// The holidays of one year, in order. Empty outside the years the rules cover.
pub fn holidays(country: HolidayCountry, year: i16) -> Vec<Holiday> {
    if !YEARS.contains(&year) {
        return Vec::new();
    }
    let mut days = match country {
        HolidayCountry::Japan => japan(year),
        HolidayCountry::UnitedStates => united_states(year),
    };
    days.sort_by_key(|d| d.date);
    days
}

fn day(year: i16, month: i8, day: i8) -> Date {
    Date::constant(year, month, day)
}

/// `nth(2026, 1, 2, Monday)`: the second Monday of January. `-1` is the last.
fn nth(year: i16, month: i8, n: i8, weekday: Weekday) -> Date {
    day(year, month, 1).nth_weekday_of_month(n, weekday).expect("every month has four of each weekday")
}

fn japan(year: i16) -> Vec<Holiday> {
    use Weekday::{Monday, Sunday};
    let since = f64::from(year - 1980);
    let leap = f64::from((year - 1980).div_euclid(4));
    let equinox = |base: f64| (base + 0.242194 * since - leap).floor() as i8;
    let named: Vec<(Date, &str, &str)> = vec![
        (day(year, 1, 1), "New Year's Day", "元日"),
        (nth(year, 1, 2, Monday), "Coming of Age Day", "成人の日"),
        (day(year, 2, 11), "National Foundation Day", "建国記念の日"),
        (day(year, 2, 23), "Emperor's Birthday", "天皇誕生日"),
        (day(year, 3, equinox(20.8431)), "Vernal Equinox Day", "春分の日"),
        (day(year, 4, 29), "Shōwa Day", "昭和の日"),
        (day(year, 5, 3), "Constitution Memorial Day", "憲法記念日"),
        (day(year, 5, 4), "Greenery Day", "みどりの日"),
        (day(year, 5, 5), "Children's Day", "こどもの日"),
        (nth(year, 7, 3, Monday), "Marine Day", "海の日"),
        (day(year, 8, 11), "Mountain Day", "山の日"),
        (nth(year, 9, 3, Monday), "Respect for the Aged Day", "敬老の日"),
        (day(year, 9, equinox(23.2488)), "Autumnal Equinox Day", "秋分の日"),
        (nth(year, 10, 2, Monday), "Sports Day", "スポーツの日"),
        (day(year, 11, 3), "Culture Day", "文化の日"),
        (day(year, 11, 23), "Labor Thanksgiving Day", "勤労感謝の日"),
    ];
    let is_named = |d: Date| named.iter().any(|n| n.0 == d);
    let mut out: Vec<Holiday> =
        named.iter().map(|&(date, name, local)| Holiday { date, name, local_name: Some(local) }).collect();
    for &(date, ..) in &named {
        // A Sunday holiday gives the next day that is not one itself.
        if date.weekday() == Sunday {
            if let Some(substitute) = date.series(1.day()).find(|d| !is_named(*d)) {
                out.push(Holiday { date: substitute, name: "Substitute Holiday", local_name: Some("振替休日") });
            }
        }
        // A single day caught between two holidays becomes one.
        let between = date.saturating_add(1.day());
        if !is_named(between) && is_named(date.saturating_add(2.days())) && date.weekday() != Sunday {
            out.push(Holiday { date: between, name: "Citizens' Holiday", local_name: Some("国民の休日") });
        }
    }
    out
}

fn united_states(year: i16) -> Vec<Holiday> {
    use Weekday::{Monday, Saturday, Sunday, Thursday};
    let fixed = [
        (1, 1, "New Year's Day", "New Year's Day (observed)"),
        (6, 19, "Juneteenth", "Juneteenth (observed)"),
        (7, 4, "Independence Day", "Independence Day (observed)"),
        (11, 11, "Veterans Day", "Veterans Day (observed)"),
        (12, 25, "Christmas Day", "Christmas Day (observed)"),
    ];
    let plain = |date: Date, name: &'static str| Holiday { date, name, local_name: None };
    let mut out = vec![
        plain(nth(year, 1, 3, Monday), "Martin Luther King Jr. Day"),
        plain(nth(year, 2, 3, Monday), "Washington's Birthday"),
        plain(nth(year, 5, -1, Monday), "Memorial Day"),
        plain(nth(year, 9, 1, Monday), "Labor Day"),
        plain(nth(year, 10, 2, Monday), "Columbus Day"),
        plain(nth(year, 11, 4, Thursday), "Thanksgiving Day"),
    ];
    for (month, dom, name, observed) in fixed {
        out.push(plain(day(year, month, dom), name));
        // New Year's Day of the next year can be observed on this year's last day.
        for of in [year, year + 1] {
            let date = day(of, month, dom);
            let off = match date.weekday() {
                Saturday => date.saturating_sub(1.day()),
                Sunday => date.saturating_add(1.day()),
                _ => continue,
            };
            if off.year() == year {
                out.push(plain(off, observed));
            }
        }
    }
    out
}

pub(crate) fn is_holiday_calendar(calendar_id: &str) -> bool {
    HolidayCountry::ALL.iter().any(|c| c.calendar_id() == calendar_id)
}

fn item(country: HolidayCountry, holiday: &Holiday) -> CalendarItem {
    let date = holiday.date.to_string();
    CalendarItem {
        id: format!("{}:{date}", country.calendar_id()),
        calendar_id: country.calendar_id(),
        external_id: None,
        ical_uid: None,
        kind: ItemKind::Event,
        title: holiday.name.to_string(),
        notes: holiday.local_name.unwrap_or_default().to_string(),
        location: String::new(),
        time_mode: TimeMode::AllDay { start_date: date.clone(), end_date: date },
        buffers: Buffers::default(),
        rrule: None,
        recurrence_master_id: None,
        original_start_utc: None,
        is_cancelled: false,
        is_completed: false,
        checklist: Vec::new(),
        color_hex: Some(COLOR.to_string()),
        sync_state: SyncState::LocalOnly,
        import_source: None,
        origin_tz: None,
        recurrence_tz_mode: None,
        ..Default::default()
    }
}

impl TokizoraEngine {
    pub fn holiday_calendars(&self) -> Vec<HolidayCalendar> {
        HolidayCountry::ALL
            .into_iter()
            .map(|country| HolidayCalendar {
                country,
                calendar_id: country.calendar_id(),
                name: country.calendar_name().to_string(),
                color_hex: COLOR.to_string(),
                is_on: self.preferences().holidays.contains(&country),
            })
            .collect()
    }

    /// Holidays of the calendars that are on, from `first` to `last`. The Japanese name is in `notes`.
    pub(crate) fn holiday_items(&self, first: Date, last: Date) -> Vec<CalendarItem> {
        let on = &self.preferences().holidays;
        let mut out = Vec::new();
        for country in HolidayCountry::ALL.into_iter().filter(|c| on.contains(c)) {
            for year in first.year().max(*YEARS.start())..=last.year().min(*YEARS.end()) {
                let days = holidays(country, year);
                out.extend(days.iter().filter(|h| h.date >= first && h.date <= last).map(|h| item(country, h)));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dates(country: HolidayCountry, year: i16) -> Vec<String> {
        holidays(country, year).iter().map(|h| h.date.strftime("%m-%d").to_string()).collect()
    }

    /// Cabinet Office, syukujitsu.csv (read 2026-12-13).
    #[test]
    fn japan_matches_the_official_list() {
        let official: [(i16, &str); 4] = [
            (2024, "01-01 01-08 02-11 02-12 02-23 03-20 04-29 05-03 05-04 05-05 05-06 07-15 08-11 08-12 09-16 09-22 09-23 10-14 11-03 11-04 11-23"),
            (2025, "01-01 01-13 02-11 02-23 02-24 03-20 04-29 05-03 05-04 05-05 05-06 07-21 08-11 09-15 09-23 10-13 11-03 11-23 11-24"),
            (2026, "01-01 01-12 02-11 02-23 03-20 04-29 05-03 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23"),
            (2027, "01-01 01-11 02-11 02-23 03-21 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23"),
        ];
        for (year, list) in official {
            assert_eq!(dates(HolidayCountry::Japan, year).join(" "), list, "{year}");
        }
        let in_2026 = holidays(HolidayCountry::Japan, 2026);
        let name = |d: &str| in_2026.iter().find(|h| h.date.to_string() == d).unwrap().local_name.unwrap();
        assert_eq!(name("2026-05-06"), "振替休日");
        assert_eq!(name("2026-09-22"), "国民の休日");
        assert_eq!(name("2026-11-23"), "勤労感謝の日");
    }

    /// OPM, federal holidays (read 2026-12-13): the days off, observed where the day itself is a weekend.
    #[test]
    fn the_united_states_match_the_official_list() {
        let official: [(i16, &str); 4] = [
            (2024, "01-01 01-15 02-19 05-27 06-19 07-04 09-02 10-14 11-11 11-28 12-25"),
            (2025, "01-01 01-20 02-17 05-26 06-19 07-04 09-01 10-13 11-11 11-27 12-25"),
            (2026, "01-01 01-19 02-16 05-25 06-19 07-03 09-07 10-12 11-11 11-26 12-25"),
            // New Year's Day 2028 is a Saturday, so 2027 ends with a day off; OPM lists it under 2028.
            (2027, "01-01 01-18 02-15 05-31 06-18 07-05 09-06 10-11 11-11 11-25 12-24 12-31"),
        ];
        for (year, list) in official {
            let off: Vec<String> = holidays(HolidayCountry::UnitedStates, year)
                .iter()
                .filter(|h| !matches!(h.date.weekday(), Weekday::Saturday | Weekday::Sunday))
                .map(|h| h.date.strftime("%m-%d").to_string())
                .collect();
            assert_eq!(off.join(" "), list, "{year}");
        }
        // The day itself is there as well.
        let fourth = holidays(HolidayCountry::UnitedStates, 2026);
        assert!(fourth.iter().any(|h| h.date.to_string() == "2026-07-04" && h.name == "Independence Day"));
        assert!(fourth.iter().any(|h| h.date.to_string() == "2026-07-03" && h.name == "Independence Day (observed)"));
    }

    #[test]
    fn one_holiday_a_day_and_none_outside_the_years_covered() {
        for country in HolidayCountry::ALL {
            for year in YEARS {
                let mut days = dates(country, year);
                let count = days.len();
                days.dedup();
                assert_eq!(days.len(), count, "{country:?} {year}");
            }
            assert!(holidays(country, 2021).is_empty());
            assert!(holidays(country, 2100).is_empty());
        }
    }
}
