use std::collections::{BTreeSet, HashMap};

use jiff::civil::{Date, DateTime, Time, Weekday};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Span, Timestamp};

use crate::model::{CalendarItem, CoreError, RecurrenceTzMode, TimeMode};

const MAX_OCCURRENCE_ITERATIONS: usize = 10_000;
const MAX_EMPTY_PERIODS: usize = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ByDaySpec {
    pub(crate) ord: Option<i8>,
    pub(crate) weekday: Weekday,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum UntilBound {
    Timestamp(Timestamp),
    Floating(DateTime),
    Date(Date),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedRRule {
    pub(crate) freq: Freq,
    pub(crate) interval: i64,
    pub(crate) count: Option<usize>,
    pub(crate) until: Option<UntilBound>,
    pub(crate) by_day: Vec<ByDaySpec>,
    pub(crate) by_month_day: Vec<i8>,
    pub(crate) by_month: Vec<i8>,
    pub(crate) by_set_pos: Vec<i16>,
    pub(crate) wkst: Weekday,
    pub(crate) tzid: Option<TimeZone>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum OverrideKey {
    Utc(Timestamp),
    Floating(DateTime),
    Date(Date),
    Raw(String),
}

impl OverrideKey {
    fn parse(raw: &str) -> Self {
        let trimmed = raw.trim();
        if let Ok(ts) = trimmed.parse::<Timestamp>() {
            return Self::Utc(ts);
        }
        // A date alone also parses as its midnight, and then never matches an all-day series.
        if !trimmed.contains(['T', 't', ' ']) {
            if let Ok(d) = trimmed.parse::<Date>() {
                return Self::Date(d);
            }
        }
        if let Ok(dt) = trimmed.parse::<DateTime>() {
            return Self::Floating(dt);
        }
        Self::Raw(trimmed.to_string())
    }
}

/// Expands recurring items strictly within `visible_range ± 14 days`.
pub fn expand_for_visible_range(
    items: &[CalendarItem],
    visible_start: Date,
    visible_end: Date,
    view_tz: &str,
) -> Result<Vec<CalendarItem>, CoreError> {
    if visible_end < visible_start {
        return Err(CoreError::InvalidTimeRange(format!(
            "visible_end ({visible_end}) precedes visible_start ({visible_start})"
        )));
    }
    let window_start = add_days(visible_start, -14)?;
    let window_end = add_days(visible_end, 14)?;
    expand_items_in_window(items, window_start, window_end, view_tz)
}

/// Expands recurring items within `[window_start, window_end]` (inclusive civil dates in `view_tz`).
///
/// Zone a recurring `FixedUtc` master expands in:
/// * `origin_tz` set and effective mode `Origin` (item mode, else `Origin`): the origin zone.
/// * `origin_tz` set and mode `FollowCurrent`: `view_tz` (an RRULE `TZID=` prefix is ignored).
/// * `origin_tz` unset (legacy): the RRULE `TZID=` prefix if present, else `view_tz`.
///
/// The engine's `default_recurrence_tz_mode` preference is applied only when an item is created
/// (stamped into `recurrence_tz_mode`), never at expansion time, so changing it never moves
/// existing occurrences.
///
/// An item whose dates, zone or rule make no sense is left out, a series with all of its
/// occurrences and a changed day alone (see [`check_readable`]). Only a bad window or `view_tz` fails.
pub fn expand_items_in_window(
    items: &[CalendarItem],
    window_start: Date,
    window_end: Date,
    view_tz: &str,
) -> Result<Vec<CalendarItem>, CoreError> {
    if window_end < window_start {
        return Err(CoreError::InvalidTimeRange(format!(
            "window_end ({window_end}) precedes window_start ({window_start})"
        )));
    }
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;

    // Group overrides by master id.
    let mut overrides_by_master: HashMap<String, Vec<(OverrideKey, &CalendarItem)>> =
        HashMap::new();
    let mut master_ids: BTreeSet<String> = BTreeSet::new();

    for item in items {
        if item.rrule.is_some() && item.recurrence_master_id.is_none() {
            master_ids.insert(item.id.clone());
        }
    }

    for item in items {
        if let Some(master_id) = &item.recurrence_master_id {
            let key = item
                .original_start_utc
                .as_deref()
                .map(OverrideKey::parse)
                .unwrap_or_else(|| OverrideKey::Raw(String::new()));
            overrides_by_master
                .entry(master_id.clone())
                .or_default()
                .push((key, item));
        }
    }

    let mut result = Vec::new();

    let expand = |item: &CalendarItem, out: &mut Vec<CalendarItem>| -> Result<(), CoreError> {
        if let Some(rrule_str) = &item.rrule {
            if item.recurrence_master_id.is_some() {
                return Ok(());
            }
            let rule = parse_rrule(rrule_str)?;
            let master_overrides = overrides_by_master
                .get(&item.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            return expand_master(
                item,
                &rule,
                master_overrides,
                window_start,
                window_end,
                &tz,
                out,
            );
        }
        // If this override belongs to a master in `items`, `expand_master` handles it.
        // If its master is absent, preserve non-cancelled override if it overlaps the window.
        let has_master = item.recurrence_master_id.as_ref().is_some_and(|id| master_ids.contains(id));
        if !has_master && item_overlaps_window(item, window_start, window_end, &tz)? {
            out.push(item.clone());
        }
        Ok(())
    };
    for item in items.iter().filter(|i| !i.is_cancelled) {
        let sound = result.len();
        // A damaged item is left out, not everything around it.
        if expand(item, &mut result).is_err() {
            result.truncate(sound);
        }
    }
    for item in &mut result {
        item.display_title = counted_title(item, &tz);
    }
    Ok(result)
}

/// Why an item can't be placed on any day, if it can't.
pub(crate) fn check_readable(item: &CalendarItem) -> Result<(), CoreError> {
    match &item.rrule {
        Some(rrule) if item.recurrence_master_id.is_none() => {
            let (tz, _) = rule_zone(item, &parse_rrule(rrule)?, &TimeZone::UTC)?;
            build_master_timing(item, &tz).map(|_| ())
        }
        _ => item_overlaps_window(item, Date::MIN, Date::MAX, &TimeZone::UTC).map(|_| ()),
    }
}

/// "Mom's Birthday" counted from 1966 is "Mom's 60th Birthday" in 2026.
fn counted_title(item: &CalendarItem, tz: &TimeZone) -> Option<String> {
    let year = match &item.time_mode {
        TimeMode::AllDay { start_date, .. } => start_date.parse::<Date>().ok()?.year(),
        TimeMode::FloatingLocal { start_local, .. } => start_local.parse::<DateTime>().ok()?.year(),
        TimeMode::FixedUtc { start_utc, .. } => start_utc.parse::<Timestamp>().ok()?.to_zoned(tz.clone()).year(),
        TimeMode::Unscheduled => return None,
    };
    let n = year.checked_sub(item.start_year?).filter(|n| *n > 0)?;
    let is_word = |w: &str, name: &str| w.trim_matches(|c: char| !c.is_alphabetic()).eq_ignore_ascii_case(name);
    let words: Vec<&str> = item.title.split_whitespace().collect();
    let birthday = words.iter().position(|w| is_word(w, "birthday"));
    if birthday.is_none() && !words.iter().any(|w| is_word(w, "anniversary")) {
        return Some(format!("{} · {n} {}", item.title.trim(), if n == 1 { "year" } else { "years" }));
    }
    let ordinal = format!("{n}{}", match (n % 10, n % 100) {
        (_, 11..=13) => "th",
        (1, _) => "st",
        (2, _) => "nd",
        (3, _) => "rd",
        _ => "th",
    });
    // Whose it is comes first: "Ana and Tom's 3rd Wedding Anniversary".
    let is_owner = |w: &&str| ["'s", "’s", "s'", "s’"].iter().any(|end| w.ends_with(end));
    let at = words.iter().rposition(is_owner).map(|i| i + 1).or(birthday).unwrap_or(0);
    let mut counted = words.clone();
    counted.insert(at, &ordinal);
    Some(counted.join(" "))
}

#[derive(Debug, Clone)]
pub(crate) enum MasterTiming {
    FixedUtc {
        master_date: Date,
        master_time: Time,
        duration: SignedDuration,
        duration_days: i64,
    },
    FloatingLocal {
        master_date: Date,
        master_time: Time,
        duration: Span,
        duration_days: i64,
        origin_tz: Option<String>,
    },
    AllDay {
        master_date: Date,
        span_days: i64,
    },
}

pub(crate) struct GeneratedOccurrence {
    pub(crate) time_mode: TimeMode,
    pub(crate) canonical_key: String,
    pub(crate) match_key: OverrideKey,
    pub(crate) occ_date: Date,
    pub(crate) occ_ts: Option<Timestamp>,
    pub(crate) occ_dt: Option<DateTime>,
}

pub(crate) fn build_master_timing(item: &CalendarItem, tz: &TimeZone) -> Result<MasterTiming, CoreError> {
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let start_ts = parse_timestamp(start_utc)?;
            let end_ts = parse_timestamp(end_utc)?;
            if end_ts < start_ts {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_utc ({end_utc}) precedes start_utc ({start_utc})"
                )));
            }
            let duration = end_ts.duration_since(start_ts);
            let start_z = start_ts.to_zoned(tz.clone());
            let end_z = end_ts.to_zoned(tz.clone());
            let duration_days = days_between(start_z.date(), end_z.date())?.max(0);
            Ok(MasterTiming::FixedUtc {
                master_date: start_z.date(),
                master_time: start_z.time(),
                duration,
                duration_days,
            })
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            origin_tz,
        } => {
            let start_dt = parse_datetime(start_local)?;
            let end_dt = parse_datetime(end_local)?;
            if end_dt < start_dt {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_local ({end_local}) precedes start_local ({start_local})"
                )));
            }
            let duration = start_dt
                .until(end_dt)
                .map_err(|e| CoreError::InvalidTimeRange(format!("invalid duration: {e}")))?;
            let duration_days = days_between(start_dt.date(), end_dt.date())?.max(0);
            Ok(MasterTiming::FloatingLocal {
                master_date: start_dt.date(),
                master_time: start_dt.time(),
                duration,
                duration_days,
                origin_tz: origin_tz.clone(),
            })
        }
        TimeMode::AllDay {
            start_date,
            end_date,
        } => {
            let start_d = parse_date(start_date)?;
            let end_d = parse_date(end_date)?;
            if end_d < start_d {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_date ({end_date}) precedes start_date ({start_date})"
                )));
            }
            let span_days = days_between(start_d, end_d)?;
            Ok(MasterTiming::AllDay {
                master_date: start_d,
                span_days,
            })
        }
        TimeMode::Unscheduled => Err(CoreError::InvalidRecurrenceRule(
            "cannot expand rrule on an unscheduled item".to_string(),
        )),
    }
}

pub(crate) fn build_occurrence(
    timing: &MasterTiming,
    occ_date: Date,
    tz: &TimeZone,
) -> Result<GeneratedOccurrence, CoreError> {
    match timing {
        MasterTiming::FixedUtc {
            master_time,
            duration,
            ..
        } => {
            let occ_civil = occ_date.to_datetime(*master_time);
            let occ_z = occ_civil.to_zoned(tz.clone()).map_err(|e| {
                CoreError::InvalidDateTime(format!("failed to zone {occ_civil} in {tz:?}: {e}"))
            })?;
            let start_ts = occ_z.timestamp();
            let end_ts = start_ts.checked_add(*duration).map_err(|e| {
                CoreError::InvalidTimestamp(format!("overflow adding duration: {e}"))
            })?;
            let canonical = start_ts.to_string();
            Ok(GeneratedOccurrence {
                time_mode: TimeMode::FixedUtc {
                    start_utc: canonical.clone(),
                    end_utc: end_ts.to_string(),
                },
                canonical_key: canonical,
                match_key: OverrideKey::Utc(start_ts),
                occ_date,
                occ_ts: Some(start_ts),
                occ_dt: Some(occ_z.datetime()),
            })
        }
        MasterTiming::FloatingLocal {
            master_time,
            duration,
            origin_tz,
            ..
        } => {
            let start_dt = occ_date.to_datetime(*master_time);
            let end_dt = start_dt.checked_add(*duration).map_err(|e| {
                CoreError::InvalidDateTime(format!("overflow adding floating duration: {e}"))
            })?;
            let canonical = start_dt.to_string();
            Ok(GeneratedOccurrence {
                time_mode: TimeMode::FloatingLocal {
                    start_local: canonical.clone(),
                    end_local: end_dt.to_string(),
                    origin_tz: origin_tz.clone(),
                },
                canonical_key: canonical,
                match_key: OverrideKey::Floating(start_dt),
                occ_date,
                occ_ts: None,
                occ_dt: Some(start_dt),
            })
        }
        MasterTiming::AllDay { span_days, .. } => {
            let end_d = add_days(occ_date, *span_days)?;
            let canonical = occ_date.to_string();
            Ok(GeneratedOccurrence {
                time_mode: TimeMode::AllDay {
                    start_date: canonical.clone(),
                    end_date: end_d.to_string(),
                },
                canonical_key: canonical,
                match_key: OverrideKey::Date(occ_date),
                occ_date,
                occ_ts: None,
                occ_dt: None,
            })
        }
    }
}

fn exceeds_until(occ: &GeneratedOccurrence, until: &UntilBound, tz: &TimeZone) -> bool {
    match until {
        UntilBound::Date(until_d) => occ.occ_date > *until_d,
        UntilBound::Floating(until_dt) => match occ.occ_dt {
            Some(dt) => dt > *until_dt,
            None => occ.occ_date > until_dt.date(),
        },
        UntilBound::Timestamp(until_ts) => match occ.occ_ts {
            Some(ts) => ts > *until_ts,
            None => match occ.occ_dt {
                Some(dt) => dt
                    .to_zoned(tz.clone())
                    .map(|z| z.timestamp() > *until_ts)
                    .unwrap_or(false),
                None => {
                    let until_d = until_ts.to_zoned(tz.clone()).date();
                    occ.occ_date > until_d
                }
            },
        },
    }
}

/// The zone a `FixedUtc` master is anchored to (`Origin` mode with a valid `origin_tz`), if any.
fn master_origin_tz(master: &CalendarItem) -> Result<Option<TimeZone>, CoreError> {
    let Some(name) = master.origin_tz.as_deref() else {
        return Ok(None);
    };
    if !matches!(master.time_mode, TimeMode::FixedUtc { .. }) {
        return Ok(None);
    }
    let mode = master.recurrence_tz_mode.unwrap_or(RecurrenceTzMode::Origin);
    if mode != RecurrenceTzMode::Origin {
        return Ok(None);
    }
    TimeZone::get(name)
        .map(Some)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{name}: {e}")))
}

/// Zone the master's series is generated in, and whether that is the viewer's own. `FollowCurrent`
/// masters with an `origin_tz` ignore any RRULE `TZID=` prefix; legacy masters (no `origin_tz`)
/// keep the prefix-or-view behaviour.
pub(crate) fn rule_zone(
    master: &CalendarItem,
    rule: &ParsedRRule,
    view_tz: &TimeZone,
) -> Result<(TimeZone, bool), CoreError> {
    if let Some(tz) = master_origin_tz(master)? {
        return Ok((tz, false));
    }
    let anchored_follow =
        master.origin_tz.is_some() && matches!(master.time_mode, TimeMode::FixedUtc { .. });
    Ok(match &rule.tzid {
        Some(tz) if !anchored_follow => (tz.clone(), false),
        _ => (view_tz.clone(), true),
    })
}

/// Dates of a series' occurrences from its start, exceptions included. Stops after `through`; with
/// `None` the rule must end by itself (`COUNT` or `UNTIL`).
pub(crate) fn series_dates(
    rule: &ParsedRRule,
    timing: &MasterTiming,
    tz: &TimeZone,
    through: Option<Date>,
) -> Result<Vec<Date>, CoreError> {
    let first = match timing {
        MasterTiming::FixedUtc { master_date, .. }
        | MasterTiming::FloatingLocal { master_date, .. }
        | MasterTiming::AllDay { master_date, .. } => *master_date,
    };
    let last = through.unwrap_or(Date::MAX);
    let mut dates = Vec::new();
    let mut empty_periods = 0;
    for period in 0.. {
        let candidates = period_candidates(rule, first, period)?;
        empty_periods = if candidates.is_empty() { empty_periods + 1 } else { 0 };
        for date in candidates.into_iter().filter(|d| *d >= first) {
            let ended = match &rule.until {
                Some(until) => exceeds_until(&build_occurrence(timing, date, tz)?, until, tz),
                None => false,
            };
            if ended || date > last || rule.count.is_some_and(|c| dates.len() >= c)
                || dates.len() >= MAX_OCCURRENCE_ITERATIONS
            {
                return Ok(dates);
            }
            dates.push(date);
        }
        if empty_periods >= MAX_EMPTY_PERIODS
            || period_exceeds_bounds(rule, first, period + 1, last, tz)?
        {
            break;
        }
    }
    Ok(dates)
}

pub(crate) fn weekday_code(day: Weekday) -> &'static str {
    match day {
        Weekday::Monday => "MO",
        Weekday::Tuesday => "TU",
        Weekday::Wednesday => "WE",
        Weekday::Thursday => "TH",
        Weekday::Friday => "FR",
        Weekday::Saturday => "SA",
        Weekday::Sunday => "SU",
    }
}

#[allow(clippy::too_many_arguments)]
fn expand_master(
    master: &CalendarItem,
    rule: &ParsedRRule,
    overrides: &[(OverrideKey, &CalendarItem)],
    window_start: Date,
    window_end: Date,
    view_tz: &TimeZone,
    out: &mut Vec<CalendarItem>,
) -> Result<(), CoreError> {
    let (rule_tz, _) = rule_zone(master, rule, view_tz)?;
    let rule_tz = &rule_tz;
    let timing = build_master_timing(master, rule_tz)?;
    let (master_date, duration_days) = match &timing {
        MasterTiming::FixedUtc {
            master_date,
            duration_days,
            ..
        } => (*master_date, *duration_days),
        MasterTiming::FloatingLocal {
            master_date,
            duration_days,
            ..
        } => (*master_date, *duration_days),
        MasterTiming::AllDay {
            master_date,
            span_days,
        } => (*master_date, *span_days),
    };

    let mut consumed_overrides = vec![false; overrides.len()];
    let mut emitted_count = 0usize;
    let mut empty_periods = 0usize;

    // Fast-forward start period only when COUNT is absent so COUNT remains exact from master_date.
    // Use a >= 3-day margin on search_start_date and +2-day margin on search_end_date so rule_tz vs view_tz
    // date differences across the International Date Line never clip boundary occurrences.
    let search_start_date = add_days_clamped(window_start, -(duration_days + 3)).unwrap_or(Date::MIN);
    let search_end_date = add_days_clamped(window_end, 2).unwrap_or(Date::MAX);
    let mut period_idx: i64 = if rule.count.is_none() && search_start_date > master_date {
        fast_forward_period(rule, master_date, search_start_date)?
    } else {
        0
    };

    'outer: loop {
        if empty_periods >= MAX_EMPTY_PERIODS || emitted_count >= MAX_OCCURRENCE_ITERATIONS {
            break;
        }

        let candidates = period_candidates(rule, master_date, period_idx)?;
        period_idx += 1;

        if candidates.is_empty() {
            empty_periods += 1;
            if period_exceeds_bounds(rule, master_date, period_idx, search_end_date, rule_tz)? {
                break;
            }
            continue;
        }

        let mut had_valid_candidate = false;
        for occ_date in candidates {
            if occ_date < master_date {
                continue;
            }
            had_valid_candidate = true;
            empty_periods = 0;

            if occ_date > search_end_date {
                break 'outer;
            }

            let occ = build_occurrence(&timing, occ_date, rule_tz)?;

            if let Some(until) = &rule.until {
                if exceeds_until(&occ, until, rule_tz) {
                    break 'outer;
                }
            }

            emitted_count += 1;
            if let Some(max_count) = rule.count {
                if emitted_count > max_count {
                    break 'outer;
                }
            }
            if emitted_count > MAX_OCCURRENCE_ITERATIONS {
                break 'outer;
            }

            let mut matched_override: Option<&CalendarItem> = None;
            for (idx, (ov_key, ov_item)) in overrides.iter().enumerate() {
                if !consumed_overrides[idx] && *ov_key == occ.match_key {
                    consumed_overrides[idx] = true;
                    matched_override = Some(*ov_item);
                }
            }

            if let Some(ov_item) = matched_override {
                if !ov_item.is_cancelled
                    && item_overlaps_window(ov_item, window_start, window_end, view_tz).unwrap_or(false)
                {
                    out.push(ov_item.clone());
                }
                continue;
            }

            let mut instance = master.clone();
            instance.id = format!("{}::{}", master.id, occ.canonical_key);
            instance.rrule = None;
            instance.recurrence_master_id = Some(master.id.clone());
            instance.original_start_utc = Some(occ.canonical_key);
            instance.time_mode = occ.time_mode;

            if item_overlaps_window(&instance, window_start, window_end, view_tz)? {
                out.push(instance);
            }
        }

        if !had_valid_candidate {
            empty_periods += 1;
            if period_exceeds_bounds(rule, master_date, period_idx, search_end_date, rule_tz)? {
                break;
            }
        }
    }

    // Emit any non-cancelled overrides whose original start lay outside the expanded search
    // but whose modified time falls inside [window_start, window_end].
    // Deduplicate duplicate overrides sharing the same non-empty original_start_utc (last wins).
    let mut unconsumed_latest: Vec<(Option<&OverrideKey>, &CalendarItem)> = Vec::new();
    for (idx, (ov_key, ov_item)) in overrides.iter().enumerate() {
        if consumed_overrides[idx] {
            continue;
        }
        let is_empty_raw = matches!(ov_key, OverrideKey::Raw(s) if s.is_empty());
        if is_empty_raw {
            unconsumed_latest.push((None, *ov_item));
        } else if let Some(existing) = unconsumed_latest
            .iter_mut()
            .find(|(k, _)| k.is_some_and(|prev| prev == ov_key))
        {
            existing.1 = *ov_item;
        } else {
            unconsumed_latest.push((Some(ov_key), *ov_item));
        }
    }
    for (_, ov_item) in unconsumed_latest {
        if !ov_item.is_cancelled
            && item_overlaps_window(ov_item, window_start, window_end, view_tz).unwrap_or(false)
        {
            out.push(ov_item.clone());
        }
    }

    Ok(())
}

fn fast_forward_period(
    rule: &ParsedRRule,
    master_date: Date,
    target_start: Date,
) -> Result<i64, CoreError> {
    let diff_days = days_between(master_date, target_start)?;
    if diff_days <= 0 {
        return Ok(0);
    }
    let period = match rule.freq {
        Freq::Daily => diff_days / rule.interval,
        Freq::Weekly => {
            let master_ws = week_start(master_date, rule.wkst)?;
            let target_ws = week_start(target_start, rule.wkst)?;
            let weeks = days_between(master_ws, target_ws)? / 7;
            (weeks / rule.interval).max(0)
        }
        Freq::Monthly => {
            let months = (target_start.year() as i64 - master_date.year() as i64) * 12
                + (target_start.month() as i64 - master_date.month() as i64);
            (months / rule.interval).max(0)
        }
        Freq::Yearly => {
            let years = target_start.year() as i64 - master_date.year() as i64;
            (years / rule.interval).max(0)
        }
    };
    Ok(period.saturating_sub(1))
}

fn period_exceeds_bounds(
    rule: &ParsedRRule,
    master_date: Date,
    period_idx: i64,
    search_end_date: Date,
    rule_tz: &TimeZone,
) -> Result<bool, CoreError> {
    let probe = match rule.freq {
        Freq::Daily => add_days_clamped(master_date, period_idx.saturating_mul(rule.interval)),
        Freq::Weekly => {
            let ws = week_start(master_date, rule.wkst)?;
            add_days_clamped(ws, period_idx.saturating_mul(rule.interval).saturating_mul(7))
        }
        Freq::Monthly => {
            let (y, m) = add_months_i64(
                master_date.year(),
                master_date.month(),
                period_idx.saturating_mul(rule.interval),
            );
            if y > 9999 {
                return Ok(true);
            }
            Date::new(y as i16, m, 1).ok()
        }
        Freq::Yearly => {
            let y = master_date.year() as i64 + period_idx.saturating_mul(rule.interval);
            if y > 9999 {
                return Ok(true);
            }
            Date::new(y as i16, 1, 1).ok()
        }
    };
    let Some(probe_date) = probe else {
        return Ok(true);
    };
    if probe_date > search_end_date {
        return Ok(true);
    }
    if let Some(until) = &rule.until {
        let until_date = match until {
            UntilBound::Date(d) => *d,
            UntilBound::Floating(dt) => dt.date(),
            UntilBound::Timestamp(ts) => ts.to_zoned(rule_tz.clone()).date(),
        };
        if probe_date > add_days_clamped(until_date, 2).unwrap_or(Date::MAX) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn period_candidates(
    rule: &ParsedRRule,
    master_date: Date,
    period_idx: i64,
) -> Result<Vec<Date>, CoreError> {
    let raw = match rule.freq {
        Freq::Daily => {
            let Some(d) = add_days_clamped(master_date, period_idx.saturating_mul(rule.interval))
            else {
                return Ok(Vec::new());
            };
            if !rule.by_month.is_empty() && !rule.by_month.contains(&d.month()) {
                return Ok(Vec::new());
            }
            if !rule.by_month_day.is_empty() && !matches_bymonthday(d, &rule.by_month_day) {
                return Ok(Vec::new());
            }
            if !rule.by_day.is_empty()
                && !rule.by_day.iter().any(|spec| spec.weekday == d.weekday())
            {
                return Ok(Vec::new());
            }
            vec![d]
        }
        Freq::Weekly => {
            let ws_base = week_start(master_date, rule.wkst)?;
            let Some(ws) =
                add_days_clamped(ws_base, period_idx.saturating_mul(rule.interval).saturating_mul(7))
            else {
                return Ok(Vec::new());
            };
            let mut out = Vec::new();
            for offset in 0..7i64 {
                let Some(d) = add_days_clamped(ws, offset) else {
                    continue;
                };
                let weekday_ok = if rule.by_day.is_empty() {
                    d.weekday() == master_date.weekday()
                } else {
                    rule.by_day.iter().any(|spec| spec.weekday == d.weekday())
                };
                if !weekday_ok {
                    continue;
                }
                if !rule.by_month.is_empty() && !rule.by_month.contains(&d.month()) {
                    continue;
                }
                if !rule.by_month_day.is_empty() && !matches_bymonthday(d, &rule.by_month_day) {
                    continue;
                }
                out.push(d);
            }
            out
        }
        Freq::Monthly => {
            let (y, m) = add_months_i64(
                master_date.year(),
                master_date.month(),
                period_idx.saturating_mul(rule.interval),
            );
            if !(1..=9999).contains(&y) {
                return Ok(Vec::new());
            }
            if !rule.by_month.is_empty() && !rule.by_month.contains(&m) {
                return Ok(Vec::new());
            }
            month_candidates(y as i16, m, master_date.day(), rule)?
        }
        Freq::Yearly => {
            let y = master_date.year() as i64 + period_idx.saturating_mul(rule.interval);
            if !(1..=9999).contains(&y) {
                return Ok(Vec::new());
            }
            let year = y as i16;
            if rule.by_month.is_empty() && !rule.by_day.is_empty() && rule.by_month_day.is_empty()
            {
                year_byday_candidates(year, &rule.by_day)?
            } else {
                let months: Vec<i8> = if rule.by_month.is_empty() {
                    vec![master_date.month()]
                } else {
                    let mut ms = rule.by_month.clone();
                    ms.sort_unstable();
                    ms.dedup();
                    ms
                };
                let mut out = Vec::new();
                for m in months {
                    out.extend(month_candidates(year, m, master_date.day(), rule)?);
                }
                out
            }
        }
    };

    Ok(apply_bysetpos(raw, &rule.by_set_pos))
}

fn apply_bysetpos(candidates: Vec<Date>, by_set_pos: &[i16]) -> Vec<Date> {
    if by_set_pos.is_empty() || candidates.is_empty() {
        return candidates;
    }
    let len = candidates.len();
    let mut selected = BTreeSet::new();
    for &pos in by_set_pos {
        if pos > 0 {
            let idx = (pos - 1) as usize;
            if idx < len {
                selected.insert(candidates[idx]);
            }
        } else if pos < 0 {
            let from_end = (-pos) as usize;
            if from_end <= len {
                selected.insert(candidates[len - from_end]);
            }
        }
    }
    selected.into_iter().collect()
}

fn month_candidates(
    year: i16,
    month: i8,
    default_day: i8,
    rule: &ParsedRRule,
) -> Result<Vec<Date>, CoreError> {
    let first = Date::new(year, month, 1)
        .map_err(|e| CoreError::InvalidDate(format!("{year}-{month:02}-01: {e}")))?;
    let dim = first.days_in_month();

    let by_month_day_set: Option<BTreeSet<i8>> = if rule.by_month_day.is_empty() {
        None
    } else {
        let mut set = BTreeSet::new();
        for &md in &rule.by_month_day {
            if md > 0 && md <= dim {
                set.insert(md);
            } else if md < 0 {
                let resolved = dim + 1 + md;
                if (1..=dim).contains(&resolved) {
                    set.insert(resolved);
                }
            }
        }
        Some(set)
    };

    let by_day_set: Option<BTreeSet<i8>> = if rule.by_day.is_empty() {
        None
    } else {
        let mut set = BTreeSet::new();
        for spec in &rule.by_day {
            let mut matching_days = Vec::new();
            for day in 1..=dim {
                let d = Date::new(year, month, day)
                    .map_err(|e| CoreError::InvalidDate(format!("{year}-{month:02}-{day:02}: {e}")))?;
                if d.weekday() == spec.weekday {
                    matching_days.push(day);
                }
            }
            match spec.ord {
                None => {
                    for day in matching_days {
                        set.insert(day);
                    }
                }
                Some(ord) if ord > 0 => {
                    if let Some(&day) = matching_days.get((ord - 1) as usize) {
                        set.insert(day);
                    }
                }
                Some(ord) => {
                    let from_end = (-ord) as usize;
                    if from_end <= matching_days.len() {
                        set.insert(matching_days[matching_days.len() - from_end]);
                    }
                }
            }
        }
        Some(set)
    };

    let selected_days: Vec<i8> = match (by_month_day_set, by_day_set) {
        (Some(md), Some(bd)) => md.intersection(&bd).copied().collect(),
        (Some(md), None) => md.into_iter().collect(),
        (None, Some(bd)) => bd.into_iter().collect(),
        (None, None) => {
            if default_day <= dim {
                vec![default_day]
            } else {
                Vec::new()
            }
        }
    };

    let mut dates = Vec::with_capacity(selected_days.len());
    for day in selected_days {
        dates.push(
            Date::new(year, month, day)
                .map_err(|e| CoreError::InvalidDate(format!("{year}-{month:02}-{day:02}: {e}")))?,
        );
    }
    Ok(dates)
}

fn year_byday_candidates(year: i16, specs: &[ByDaySpec]) -> Result<Vec<Date>, CoreError> {
    let start = Date::new(year, 1, 1)
        .map_err(|e| CoreError::InvalidDate(format!("{year}-01-01: {e}")))?;
    let days_in_year = if start.in_leap_year() { 366 } else { 365 };
    let mut all_days = BTreeSet::new();
    for spec in specs {
        let mut matching = Vec::new();
        for offset in 0..days_in_year {
            let d = add_days(start, offset)?;
            if d.weekday() == spec.weekday {
                matching.push(d);
            }
        }
        match spec.ord {
            None => {
                all_days.extend(matching);
            }
            Some(ord) if ord > 0 => {
                if let Some(&d) = matching.get((ord - 1) as usize) {
                    all_days.insert(d);
                }
            }
            Some(ord) => {
                let from_end = (-ord) as usize;
                if from_end <= matching.len() {
                    all_days.insert(matching[matching.len() - from_end]);
                }
            }
        }
    }
    Ok(all_days.into_iter().collect())
}

fn matches_bymonthday(date: Date, by_month_day: &[i8]) -> bool {
    let dim = date.days_in_month();
    by_month_day.iter().any(|&md| {
        if md > 0 {
            date.day() == md
        } else {
            date.day() == (dim + 1 + md)
        }
    })
}

fn item_overlaps_window(
    item: &CalendarItem,
    window_start: Date,
    window_end: Date,
    tz: &TimeZone,
) -> Result<bool, CoreError> {
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let start_ts = parse_timestamp(start_utc)?;
            let end_ts = parse_timestamp(end_utc)?;
            if end_ts < start_ts {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_utc ({end_utc}) precedes start_utc ({start_utc})"
                )));
            }
            let start_z = start_ts.to_zoned(tz.clone());
            let end_z = end_ts.to_zoned(tz.clone());
            let item_start = start_z.date();
            let item_end = if end_ts > start_ts && end_z.time() == Time::MIN {
                end_z.date().yesterday().map_err(|e| {
                    CoreError::InvalidDate(format!("date underflow for {end_z}: {e}"))
                })?
            } else {
                end_z.date()
            };
            Ok(item_start <= window_end && item_end >= window_start)
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            ..
        } => {
            let start_dt = parse_datetime(start_local)?;
            let end_dt = parse_datetime(end_local)?;
            if end_dt < start_dt {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_local ({end_local}) precedes start_local ({start_local})"
                )));
            }
            let item_start = start_dt.date();
            let item_end = if end_dt > start_dt && end_dt.time() == Time::MIN {
                end_dt.date().yesterday().map_err(|e| {
                    CoreError::InvalidDate(format!("date underflow for {end_dt}: {e}"))
                })?
            } else {
                end_dt.date()
            };
            Ok(item_start <= window_end && item_end >= window_start)
        }
        TimeMode::AllDay {
            start_date,
            end_date,
        } => {
            let start_d = parse_date(start_date)?;
            let end_d = parse_date(end_date)?;
            if end_d < start_d {
                return Err(CoreError::InvalidTimeRange(format!(
                    "end_date ({end_date}) precedes start_date ({start_date})"
                )));
            }
            Ok(start_d <= window_end && end_d >= window_start)
        }
        TimeMode::Unscheduled => Ok(false),
    }
}

pub(crate) fn validate_rrule(raw: &str) -> Result<(), CoreError> {
    parse_rrule(raw).map(|_| ())
}

pub(crate) fn parse_rrule(raw: &str) -> Result<ParsedRRule, CoreError> {
    let trimmed = raw.trim();
    let body = if trimmed
        .get(..6)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("RRULE:"))
    {
        trimmed[6..].trim()
    } else {
        trimmed
    };
    if body.is_empty() {
        return Err(CoreError::InvalidRecurrenceRule(
            "empty RRULE string".to_string(),
        ));
    }

    let mut freq: Option<Freq> = None;
    let mut interval: i64 = 1;
    let mut count: Option<usize> = None;
    let mut until: Option<UntilBound> = None;
    let mut by_day: Vec<ByDaySpec> = Vec::new();
    let mut by_month_day: Vec<i8> = Vec::new();
    let mut by_month: Vec<i8> = Vec::new();
    let mut by_set_pos: Vec<i16> = Vec::new();
    let mut wkst: Weekday = Weekday::Monday;
    let mut tzid: Option<TimeZone> = None;

    for part in body.split(';') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let (key, val) = part.split_once('=').ok_or_else(|| {
            CoreError::InvalidRecurrenceRule(format!("missing '=' in RRULE segment: {part}"))
        })?;
        let key_upper = key.trim().to_ascii_uppercase();
        let val_trimmed = val.trim();
        if val_trimmed.is_empty() {
            return Err(CoreError::InvalidRecurrenceRule(format!(
                "empty value for RRULE key {key_upper}"
            )));
        }

        match key_upper.as_str() {
            "FREQ" => {
                freq = Some(match val_trimmed.to_ascii_uppercase().as_str() {
                    "DAILY" => Freq::Daily,
                    "WEEKLY" => Freq::Weekly,
                    "MONTHLY" => Freq::Monthly,
                    "YEARLY" => Freq::Yearly,
                    other => {
                        return Err(CoreError::InvalidRecurrenceRule(format!(
                            "unsupported FREQ={other}"
                        )));
                    }
                });
            }
            "INTERVAL" => {
                let parsed: i64 = val_trimmed.parse().map_err(|_| {
                    CoreError::InvalidRecurrenceRule(format!("invalid INTERVAL={val_trimmed}"))
                })?;
                if parsed <= 0 {
                    return Err(CoreError::InvalidRecurrenceRule(format!(
                        "INTERVAL must be >= 1, got {parsed}"
                    )));
                }
                interval = parsed;
            }
            "COUNT" => {
                let parsed: usize = val_trimmed.parse().map_err(|_| {
                    CoreError::InvalidRecurrenceRule(format!("invalid COUNT={val_trimmed}"))
                })?;
                if parsed == 0 {
                    return Err(CoreError::InvalidRecurrenceRule(
                        "COUNT must be >= 1".to_string(),
                    ));
                }
                count = Some(parsed);
            }
            "UNTIL" => {
                until = Some(parse_until(val_trimmed)?);
            }
            "BYDAY" => {
                for token in val_trimmed.split(',') {
                    by_day.push(parse_byday_token(token.trim())?);
                }
            }
            "BYMONTHDAY" => {
                for token in val_trimmed.split(',') {
                    let md: i8 = token.trim().parse().map_err(|_| {
                        CoreError::InvalidRecurrenceRule(format!("invalid BYMONTHDAY={token}"))
                    })?;
                    if md == 0 || !(-31..=31).contains(&md) {
                        return Err(CoreError::InvalidRecurrenceRule(format!(
                            "BYMONTHDAY out of range: {md}"
                        )));
                    }
                    by_month_day.push(md);
                }
            }
            "BYMONTH" => {
                for token in val_trimmed.split(',') {
                    let mo: i8 = token.trim().parse().map_err(|_| {
                        CoreError::InvalidRecurrenceRule(format!("invalid BYMONTH={token}"))
                    })?;
                    if !(1..=12).contains(&mo) {
                        return Err(CoreError::InvalidRecurrenceRule(format!(
                            "BYMONTH out of range: {mo}"
                        )));
                    }
                    by_month.push(mo);
                }
            }
            "BYSETPOS" => {
                for token in val_trimmed.split(',') {
                    let pos: i16 = token.trim().parse().map_err(|_| {
                        CoreError::InvalidRecurrenceRule(format!("invalid BYSETPOS={token}"))
                    })?;
                    if pos == 0 || !(-366..=366).contains(&pos) {
                        return Err(CoreError::InvalidRecurrenceRule(format!(
                            "BYSETPOS out of range: {pos}"
                        )));
                    }
                    by_set_pos.push(pos);
                }
            }
            "WKST" => {
                wkst = parse_weekday_code(val_trimmed)?;
            }
            "TZID" => {
                let parsed_tz = TimeZone::get(val_trimmed).map_err(|e| {
                    CoreError::InvalidTimeZone(format!("TZID {val_trimmed}: {e}"))
                })?;
                tzid = Some(parsed_tz);
            }
            other => {
                return Err(CoreError::InvalidRecurrenceRule(format!(
                    "unsupported RRULE property: {other}"
                )));
            }
        }
    }

    let freq = freq.ok_or_else(|| {
        CoreError::InvalidRecurrenceRule("missing required FREQ in RRULE".to_string())
    })?;

    Ok(ParsedRRule {
        freq,
        interval,
        count,
        until,
        by_day,
        by_month_day,
        by_month,
        by_set_pos,
        wkst,
        tzid,
    })
}

fn parse_byday_token(token: &str) -> Result<ByDaySpec, CoreError> {
    if !token.is_ascii() || token.len() < 2 {
        return Err(CoreError::InvalidRecurrenceRule(format!(
            "invalid BYDAY token: {token}"
        )));
    }
    let split_idx = token.len() - 2;
    let (ord_str, wd_str) = token.split_at(split_idx);
    let weekday = parse_weekday_code(wd_str)?;
    let ord = if ord_str.is_empty() {
        None
    } else {
        let parsed: i8 = ord_str.parse().map_err(|_| {
            CoreError::InvalidRecurrenceRule(format!("invalid BYDAY ordinal in {token}"))
        })?;
        if parsed == 0 || !(-53..=53).contains(&parsed) {
            return Err(CoreError::InvalidRecurrenceRule(format!(
                "BYDAY ordinal out of range in {token}"
            )));
        }
        Some(parsed)
    };
    Ok(ByDaySpec { ord, weekday })
}

fn parse_weekday_code(code: &str) -> Result<Weekday, CoreError> {
    match code.to_ascii_uppercase().as_str() {
        "MO" => Ok(Weekday::Monday),
        "TU" => Ok(Weekday::Tuesday),
        "WE" => Ok(Weekday::Wednesday),
        "TH" => Ok(Weekday::Thursday),
        "FR" => Ok(Weekday::Friday),
        "SA" => Ok(Weekday::Saturday),
        "SU" => Ok(Weekday::Sunday),
        _ => Err(CoreError::InvalidRecurrenceRule(format!(
            "invalid weekday code: {code}"
        ))),
    }
}

fn parse_until(val: &str) -> Result<UntilBound, CoreError> {
    // Basic compact iCalendar UTC: YYYYMMDDTHHMMSSZ
    if val.is_ascii()
        && val.len() == 16
        && val[8..9].eq_ignore_ascii_case("T")
        && val[15..16].eq_ignore_ascii_case("Z")
    {
        let dt = parse_compact_datetime(&val[..15])?;
        let ts = dt
            .to_zoned(TimeZone::UTC)
            .map_err(|e| CoreError::InvalidRecurrenceRule(format!("invalid UNTIL {val}: {e}")))?
            .timestamp();
        return Ok(UntilBound::Timestamp(ts));
    }
    // Compact iCalendar floating: YYYYMMDDTHHMMSS
    if val.is_ascii() && val.len() == 15 && val[8..9].eq_ignore_ascii_case("T") {
        let dt = parse_compact_datetime(val)?;
        return Ok(UntilBound::Floating(dt));
    }
    // Compact iCalendar date: YYYYMMDD
    if val.len() == 8 && val.chars().all(|c| c.is_ascii_digit()) {
        let d = parse_compact_date(val)?;
        return Ok(UntilBound::Date(d));
    }
    // RFC 3339 timestamp
    if let Ok(ts) = val.parse::<Timestamp>() {
        return Ok(UntilBound::Timestamp(ts));
    }
    // ISO floating datetime
    if let Ok(dt) = val.parse::<DateTime>() {
        return Ok(UntilBound::Floating(dt));
    }
    // ISO date YYYY-MM-DD
    if let Ok(d) = val.parse::<Date>() {
        return Ok(UntilBound::Date(d));
    }
    Err(CoreError::InvalidRecurrenceRule(format!(
        "invalid UNTIL value: {val}"
    )))
}

fn parse_compact_date(s: &str) -> Result<Date, CoreError> {
    if s.len() != 8 || !s.chars().all(|c| c.is_ascii_digit()) {
        return Err(CoreError::InvalidRecurrenceRule(format!(
            "invalid compact date: {s}"
        )));
    }
    let year: i16 = s[0..4]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid year in {s}")))?;
    let month: i8 = s[4..6]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid month in {s}")))?;
    let day: i8 = s[6..8]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid day in {s}")))?;
    Date::new(year, month, day)
        .map_err(|e| CoreError::InvalidRecurrenceRule(format!("invalid date {s}: {e}")))
}

fn parse_compact_datetime(s: &str) -> Result<DateTime, CoreError> {
    if !s.is_ascii() || s.len() != 15 || !s[8..9].eq_ignore_ascii_case("T") {
        return Err(CoreError::InvalidRecurrenceRule(format!(
            "invalid compact datetime: {s}"
        )));
    }
    let date = parse_compact_date(&s[0..8])?;
    let hour: i8 = s[9..11]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid hour in {s}")))?;
    let min: i8 = s[11..13]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid minute in {s}")))?;
    let sec: i8 = s[13..15]
        .parse()
        .map_err(|_| CoreError::InvalidRecurrenceRule(format!("invalid second in {s}")))?;
    let time = Time::new(hour, min, sec, 0)
        .map_err(|e| CoreError::InvalidRecurrenceRule(format!("invalid time in {s}: {e}")))?;
    Ok(date.to_datetime(time))
}

fn parse_timestamp(s: &str) -> Result<Timestamp, CoreError> {
    s.trim()
        .parse::<Timestamp>()
        .map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
}

fn parse_datetime(s: &str) -> Result<DateTime, CoreError> {
    s.trim()
        .parse::<DateTime>()
        .map_err(|e| CoreError::InvalidDateTime(format!("{s}: {e}")))
}

fn parse_date(s: &str) -> Result<Date, CoreError> {
    s.trim()
        .parse::<Date>()
        .map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")))
}

fn add_days(date: Date, days: i64) -> Result<Date, CoreError> {
    let span = Span::new()
        .try_days(days)
        .map_err(|e| CoreError::InvalidDate(format!("date overflow adding {days} to {date}: {e}")))?;
    date.checked_add(span)
        .map_err(|e| CoreError::InvalidDate(format!("date overflow adding {days} to {date}: {e}")))
}

fn add_days_clamped(date: Date, days: i64) -> Option<Date> {
    let span = Span::new().try_days(days).ok()?;
    date.checked_add(span).ok()
}

pub(crate) fn days_between(a: Date, b: Date) -> Result<i64, CoreError> {
    a.until(b)
        .map(|s| s.get_days() as i64)
        .map_err(|e| CoreError::InvalidDate(format!("date difference error ({a}..{b}): {e}")))
}

fn week_start(date: Date, wkst: Weekday) -> Result<Date, CoreError> {
    let d_idx = weekday_mon0(date.weekday());
    let w_idx = weekday_mon0(wkst);
    let back = (d_idx - w_idx).rem_euclid(7);
    add_days(date, -back)
}

fn weekday_mon0(w: Weekday) -> i64 {
    match w {
        Weekday::Monday => 0,
        Weekday::Tuesday => 1,
        Weekday::Wednesday => 2,
        Weekday::Thursday => 3,
        Weekday::Friday => 4,
        Weekday::Saturday => 5,
        Weekday::Sunday => 6,
    }
}

fn add_months_i64(year: i16, month: i8, delta_months: i64) -> (i64, i8) {
    let total = (year as i64) * 12 + (month as i64 - 1) + delta_months;
    let new_year = total.div_euclid(12);
    let new_month = total.rem_euclid(12) + 1;
    (new_year, new_month as i8)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Buffers, ItemKind, SyncState};

    fn make_master(id: &str, title: &str, time_mode: TimeMode, rrule: &str) -> CalendarItem {
        CalendarItem {
            id: id.to_string(),
            calendar_id: "local".to_string(),
            external_id: None,
            ical_uid: None,
            kind: ItemKind::Event,
            title: title.to_string(),
            notes: String::new(),
            location: String::new(),
            time_mode,
            buffers: Buffers::default(),
            rrule: Some(rrule.to_string()),
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state: SyncState::LocalOnly,
            import_source: None,
            origin_tz: None,
            recurrence_tz_mode: None,
            ..Default::default()
        }
    }

    #[test]
    fn visible_range_weekly_with_cancelled_and_modified_overrides() {
        // Master starts 2026-03-03 (Tue) 18:00Z -> 19:00Z, weekly on Tuesdays.
        let master = make_master(
            "standup",
            "Weekly Standup",
            TimeMode::FixedUtc {
                start_utc: "2026-03-03T18:00:00Z".to_string(),
                end_utc: "2026-03-03T19:00:00Z".to_string(),
            },
            "RRULE:FREQ=WEEKLY;BYDAY=TU",
        );

        // Note: 2026-03-08 is US DST spring forward in America/Los_Angeles.
        // 2026-03-03T18:00:00Z = 10:00 PST. After DST, 10:00 PDT = 17:00:00Z.
        // Cancelled occurrence on 2026-03-17 using .000Z format to verify timestamp normalization!
        let mut cancelled_override = master.clone();
        cancelled_override.id = "standup-cancel-0317".to_string();
        cancelled_override.rrule = None;
        cancelled_override.recurrence_master_id = Some("standup".to_string());
        cancelled_override.original_start_utc = Some("2026-03-17T17:00:00.000Z".to_string());
        cancelled_override.is_cancelled = true;

        // Time-shifted override on 2026-03-24 (moved from 17:00Z to 20:00Z, renamed)
        let mut moved_override = master.clone();
        moved_override.id = "standup-moved-0324".to_string();
        moved_override.title = "Moved Standup".to_string();
        moved_override.rrule = None;
        moved_override.recurrence_master_id = Some("standup".to_string());
        moved_override.original_start_utc = Some("2026-03-24T17:00:00Z".to_string());
        moved_override.time_mode = TimeMode::FixedUtc {
            start_utc: "2026-03-24T20:00:00Z".to_string(),
            end_utc: "2026-03-24T21:00:00Z".to_string(),
        };

        // Visible range: 2026-03-16..=2026-03-22 -> expanded window: 2026-03-02..=2026-04-05.
        // Tuesdays in 2026-03-02..=2026-04-05:
        // 2026-03-03 (18:00Z), 2026-03-10 (17:00Z), 2026-03-17 (cancelled!), 2026-03-24 (moved!), 2026-03-31 (17:00Z).
        let expanded = expand_for_visible_range(
            &[master, cancelled_override, moved_override],
            "2026-03-16".parse().unwrap(),
            "2026-03-22".parse().unwrap(),
            "America/Los_Angeles",
        )
        .expect("expand");

        let keys: Vec<(String, String)> = expanded
            .iter()
            .map(|i| match &i.time_mode {
                TimeMode::FixedUtc { start_utc, .. } => (i.title.clone(), start_utc.clone()),
                _ => unreachable!(),
            })
            .collect();

        assert_eq!(
            keys,
            vec![
                ("Weekly Standup".into(), "2026-03-03T18:00:00Z".into()),
                ("Weekly Standup".into(), "2026-03-10T17:00:00Z".into()),
                ("Moved Standup".into(), "2026-03-24T20:00:00Z".into()),
                ("Weekly Standup".into(), "2026-03-31T17:00:00Z".into()),
            ]
        );
        // Strictly bounded: 2026-04-07 must NOT be present
        assert!(!expanded.iter().any(|i| i.id.contains("2026-04-07")));
    }

    #[test]
    fn rrule_count_and_until_and_daily_monthly() {
        // COUNT=3 daily starting 2026-05-01, even if window is wider
        let daily = make_master(
            "daily-1",
            "Hydrate",
            TimeMode::FloatingLocal {
                start_local: "2026-05-01T09:00:00".to_string(),
                end_local: "2026-05-01T09:15:00".to_string(),
                origin_tz: None,
            },
            "FREQ=DAILY;INTERVAL=2;COUNT=3",
        );

        let expanded_daily = expand_items_in_window(
            &[daily],
            "2026-05-01".parse().unwrap(),
            "2026-05-30".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert_eq!(expanded_daily.len(), 3);
        assert_eq!(
            expanded_daily[0].original_start_utc.as_deref(),
            Some("2026-05-01T09:00:00")
        );
        assert_eq!(
            expanded_daily[1].original_start_utc.as_deref(),
            Some("2026-05-03T09:00:00")
        );
        assert_eq!(
            expanded_daily[2].original_start_utc.as_deref(),
            Some("2026-05-05T09:00:00")
        );

        // Monthly on last Friday (-1FR) with UNTIL=20260731
        let monthly = make_master(
            "monthly-1",
            "Retro",
            TimeMode::AllDay {
                start_date: "2026-05-01".to_string(),
                end_date: "2026-05-01".to_string(),
            },
            "FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20260731",
        );

        let expanded_monthly = expand_items_in_window(
            &[monthly],
            "2026-05-01".parse().unwrap(),
            "2026-09-30".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        let dates: Vec<&str> = expanded_monthly
            .iter()
            .map(|i| i.original_start_utc.as_deref().unwrap())
            .collect();
        // Last Fridays: May 29, June 26, July 31 (August excluded by UNTIL)
        assert_eq!(dates, vec!["2026-05-29", "2026-06-26", "2026-07-31"]);
    }

    #[test]
    fn rrule_fast_forward_old_infinite_series_is_fast() {
        let old_daily = make_master(
            "old-daily",
            "Morning Walk",
            TimeMode::FloatingLocal {
                start_local: "2010-01-01T07:00:00".to_string(),
                end_local: "2010-01-01T07:30:00".to_string(),
                origin_tz: None,
            },
            "FREQ=DAILY",
        );

        let expanded = expand_items_in_window(
            &[old_daily],
            "2026-04-01".parse().unwrap(),
            "2026-04-05".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert_eq!(expanded.len(), 5);
        assert_eq!(
            expanded[0].original_start_utc.as_deref(),
            Some("2026-04-01T07:00:00")
        );
        assert_eq!(
            expanded[4].original_start_utc.as_deref(),
            Some("2026-04-05T07:00:00")
        );
    }

    #[test]
    fn rrule_yearly_bymonthday_and_offset_override_matching() {
        let mut yearly = make_master(
            "anniv",
            "End of Feb Check",
            TimeMode::FixedUtc {
                start_utc: "2024-02-29T18:00:00Z".to_string(),
                end_utc: "2024-02-29T19:00:00Z".to_string(),
            },
            "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1",
        );
        // Cancel 2026-02-28 using an equivalent -08:00 RFC3339 offset string
        let mut cancel_2026 = yearly.clone();
        cancel_2026.id = "anniv-cancel-2026".to_string();
        cancel_2026.rrule = None;
        cancel_2026.recurrence_master_id = Some("anniv".to_string());
        cancel_2026.original_start_utc = Some("2026-02-28T10:00:00-08:00".to_string());
        cancel_2026.is_cancelled = true;
        yearly.notes = "Annual".to_string();

        let expanded_2026 = expand_items_in_window(
            &[yearly.clone(), cancel_2026],
            "2026-02-01".parse().unwrap(),
            "2026-03-10".parse().unwrap(),
            "America/Los_Angeles",
        )
        .unwrap();
        assert!(expanded_2026.is_empty());

        let expanded_2027 = expand_items_in_window(
            &[yearly],
            "2027-02-01".parse().unwrap(),
            "2027-03-10".parse().unwrap(),
            "America/Los_Angeles",
        )
        .unwrap();
        assert_eq!(expanded_2027.len(), 1);
        assert_eq!(
            expanded_2027[0].original_start_utc.as_deref(),
            Some("2027-02-28T18:00:00Z")
        );
    }

    #[test]
    fn fixed_utc_rrule_tzid_la_viewed_in_tokyo_across_date_line_and_dst() {
        // Master starts 2026-03-03T18:00:00Z (10:00 PST Tue in LA; 2026-03-04 03:00 JST Wed in Tokyo!).
        let master = make_master(
            "standup-tzid",
            "Weekly Standup",
            TimeMode::FixedUtc {
                start_utc: "2026-03-03T18:00:00Z".to_string(),
                end_utc: "2026-03-03T19:00:00Z".to_string(),
            },
            "TZID=America/Los_Angeles;FREQ=WEEKLY;BYDAY=TU",
        );

        let mut cancelled_0317 = master.clone();
        cancelled_0317.id = "standup-cancel-0317".to_string();
        cancelled_0317.rrule = None;
        cancelled_0317.recurrence_master_id = Some("standup-tzid".to_string());
        cancelled_0317.original_start_utc = Some("2026-03-17T17:00:00Z".to_string());
        cancelled_0317.is_cancelled = true;

        let mut moved_0324 = master.clone();
        moved_0324.id = "standup-moved-0324".to_string();
        moved_0324.title = "Moved Standup".to_string();
        moved_0324.rrule = None;
        moved_0324.recurrence_master_id = Some("standup-tzid".to_string());
        moved_0324.original_start_utc = Some("2026-03-24T17:00:00Z".to_string());
        moved_0324.time_mode = TimeMode::FixedUtc {
            start_utc: "2026-03-24T20:00:00Z".to_string(),
            end_utc: "2026-03-24T21:00:00Z".to_string(),
        };

        // Viewed in Asia/Tokyo (+09:00): visible_range 2026-03-16..=2026-03-22 -> window 2026-03-02..=2026-04-05.
        // Because TZID=America/Los_Angeles is honored, LA DST (18:00Z -> 17:00Z) and overrides match identically!
        let tokyo_expanded = expand_for_visible_range(
            &[master, cancelled_0317, moved_0324],
            "2026-03-16".parse().unwrap(),
            "2026-03-22".parse().unwrap(),
            "Asia/Tokyo",
        )
        .unwrap();

        let keys: Vec<(String, String)> = tokyo_expanded
            .iter()
            .map(|i| match &i.time_mode {
                TimeMode::FixedUtc { start_utc, .. } => (i.title.clone(), start_utc.clone()),
                _ => unreachable!(),
            })
            .collect();

        assert_eq!(
            keys,
            vec![
                ("Weekly Standup".into(), "2026-03-03T18:00:00Z".into()),
                ("Weekly Standup".into(), "2026-03-10T17:00:00Z".into()),
                ("Moved Standup".into(), "2026-03-24T20:00:00Z".into()),
                ("Weekly Standup".into(), "2026-03-31T17:00:00Z".into()),
            ]
        );

        // Extreme IDL boundary test: Pacific/Kiritimati (UTC+14) vs Pacific/Pago_Pago (UTC-11), 25h shift (2 calendar days!).
        // 2026-03-12 00:30+14 = 2026-03-11T10:30:00Z = 2026-03-10 23:30-11 (2 calendar days earlier!).
        let kiritimati_daily = make_master(
            "idl-daily",
            "IDL Ping",
            TimeMode::FixedUtc {
                start_utc: "2026-03-05T10:30:00Z".to_string(),
                end_utc: "2026-03-05T10:45:00Z".to_string(),
            },
            "TZID=Pacific/Kiritimati;FREQ=DAILY",
        );
        let pago_window = expand_items_in_window(
            &[kiritimati_daily],
            "2026-03-10".parse().unwrap(),
            "2026-03-10".parse().unwrap(),
            "Pacific/Pago_Pago",
        )
        .unwrap();
        assert_eq!(pago_window.len(), 1);
        assert_eq!(
            pago_window[0].original_start_utc.as_deref(),
            Some("2026-03-11T10:30:00Z")
        );
    }

    #[test]
    fn monthly_31st_and_leap_day_yearly_skip_cleanly() {
        let monthly_31 = make_master(
            "m31",
            "Month End",
            TimeMode::FloatingLocal {
                start_local: "2026-01-31T12:00:00".to_string(),
                end_local: "2026-01-31T13:00:00".to_string(),
                origin_tz: None,
            },
            "FREQ=MONTHLY",
        );
        let m31_out = expand_items_in_window(
            &[monthly_31],
            "2026-01-01".parse().unwrap(),
            "2026-05-31".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        let m31_dates: Vec<&str> = m31_out
            .iter()
            .map(|i| i.original_start_utc.as_deref().unwrap())
            .collect();
        assert_eq!(
            m31_dates,
            vec![
                "2026-01-31T12:00:00",
                "2026-03-31T12:00:00",
                "2026-05-31T12:00:00",
            ]
        );

        let leap_yearly = make_master(
            "leap",
            "Leap Day",
            TimeMode::AllDay {
                start_date: "2024-02-29".to_string(),
                end_date: "2024-02-29".to_string(),
            },
            "FREQ=YEARLY",
        );
        let leap_out = expand_items_in_window(
            &[leap_yearly],
            "2024-01-01".parse().unwrap(),
            "2028-12-31".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        let leap_dates: Vec<&str> = leap_out
            .iter()
            .map(|i| i.original_start_utc.as_deref().unwrap())
            .collect();
        assert_eq!(leap_dates, vec!["2024-02-29", "2028-02-29"]);
    }

    #[test]
    fn bysetpos_and_invalid_overflow_rrules_return_err_without_panic() {
        // Last weekday (Mon-Fri) of each month using BYSETPOS=-1
        let last_weekday = make_master(
            "lwd",
            "Month Close",
            TimeMode::AllDay {
                start_date: "2026-01-01".to_string(),
                end_date: "2026-01-01".to_string(),
            },
            "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
        );
        let lwd_out = expand_items_in_window(
            &[last_weekday],
            "2026-01-01".parse().unwrap(),
            "2026-03-31".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        let lwd_dates: Vec<&str> = lwd_out
            .iter()
            .map(|i| i.original_start_utc.as_deref().unwrap())
            .collect();
        // Jan 31 is Sat -> Jan 30 (Fri); Feb 28 is Sat -> Feb 27 (Fri); Mar 31 is Tue -> Mar 31
        assert_eq!(lwd_dates, vec!["2026-01-30", "2026-02-27", "2026-03-31"]);

        // Invalid / empty / zero-interval / zero-count / overflow / UTF-8 RRULEs
        let bad_rules = [
            "",
            "RRULE:",
            "INTERVAL=1",
            "FREQ=DAILY;INTERVAL=0",
            "FREQ=DAILY;INTERVAL=-2",
            "FREQ=DAILY;COUNT=0",
            "FREQ=DAILY;INTERVAL=99999999999999999999999",
            "FREQ=DAILY;COUNT=99999999999999999999999",
            "FREQ=HOURLY",
            "FREQ=DAILY;BYDAY=日本語",
            "あいうえお",
            "FREQ=DAILY;BYSETPOS=0",
            "FREQ=DAILY;BYSETPOS=400",
            "FREQ=DAILY;UNTIL=20260230T000000Z",
        ];
        for rrule in bad_rules {
            let m = make_master(
                "bad",
                "Bad",
                TimeMode::AllDay {
                    start_date: "2026-01-01".to_string(),
                    end_date: "2026-01-01".to_string(),
                },
                rrule,
            );
            let err = check_readable(&m).unwrap_err();
            let shown = expand_items_in_window(
                &[m],
                "2026-01-01".parse().unwrap(),
                "2026-01-31".parse().unwrap(),
                "UTC",
            )
            .unwrap();
            assert!(shown.is_empty(), "{rrule:?}");
            assert!(
                matches!(err, CoreError::InvalidRecurrenceRule(_)),
                "expected InvalidRecurrenceRule for {rrule:?}, got {err:?}"
            );
        }

        // Unknown TZID returns InvalidTimeZone
        let bad_tz = make_master(
            "bad-tz",
            "Bad TZ",
            TimeMode::FixedUtc {
                start_utc: "2026-01-01T10:00:00Z".to_string(),
                end_utc: "2026-01-01T11:00:00Z".to_string(),
            },
            "TZID=Mars/Olympus_Mons;FREQ=DAILY",
        );
        let tz_err = check_readable(&bad_tz).unwrap_err();
        let shown = expand_items_in_window(
            &[bad_tz],
            "2026-01-01".parse().unwrap(),
            "2026-01-05".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert!(shown.is_empty());
        assert!(matches!(tz_err, CoreError::InvalidTimeZone(_)));

        // Impossible Feb 30 & huge interval terminate cleanly with zero occurrences
        let impossible = make_master(
            "imp",
            "Impossible",
            TimeMode::AllDay {
                start_date: "2026-01-01".to_string(),
                end_date: "2026-01-01".to_string(),
            },
            "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
        );
        let imp_out = expand_items_in_window(
            &[impossible],
            "2026-01-01".parse().unwrap(),
            "2027-01-01".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert!(imp_out.is_empty());

        let huge_interval = make_master(
            "huge",
            "Huge",
            TimeMode::AllDay {
                start_date: "2026-01-01".to_string(),
                end_date: "2026-01-01".to_string(),
            },
            "FREQ=DAILY;INTERVAL=1000000000000",
        );
        let huge_out = expand_items_in_window(
            &[huge_interval],
            "2026-01-01".parse().unwrap(),
            "2026-02-01".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert_eq!(huge_out.len(), 1);
    }

    #[test]
    fn override_edge_cases_duplicates_and_out_of_window_moves() {
        let master = make_master(
            "series",
            "Series",
            TimeMode::FixedUtc {
                start_utc: "2026-01-06T18:00:00Z".to_string(),
                end_utc: "2026-01-06T19:00:00Z".to_string(),
            },
            "FREQ=WEEKLY;BYDAY=TU",
        );

        // 1. Duplicate overrides for 2026-03-17 (in-window): second (cancelled) wins, neither emits!
        let mut ov_in_1 = master.clone();
        ov_in_1.id = "ov-in-1".to_string();
        ov_in_1.title = "Modified 1".to_string();
        ov_in_1.rrule = None;
        ov_in_1.recurrence_master_id = Some("series".to_string());
        ov_in_1.original_start_utc = Some("2026-03-17T18:00:00Z".to_string());

        let mut ov_in_2_cancel = ov_in_1.clone();
        ov_in_2_cancel.id = "ov-in-2".to_string();
        ov_in_2_cancel.is_cancelled = true;

        // 2. Override moving an instance FROM outside visible_range±14d (2026-01-06) INTO visible_range (2026-03-18)
        let mut ov_from_outside = master.clone();
        ov_from_outside.id = "ov-from-outside".to_string();
        ov_from_outside.title = "Pulled In From Jan".to_string();
        ov_from_outside.rrule = None;
        ov_from_outside.recurrence_master_id = Some("series".to_string());
        ov_from_outside.original_start_utc = Some("2026-01-06T18:00:00Z".to_string());
        ov_from_outside.time_mode = TimeMode::FixedUtc {
            start_utc: "2026-03-18T18:00:00Z".to_string(),
            end_utc: "2026-03-18T19:00:00Z".to_string(),
        };

        // 3. Override moving an instance FROM inside visible_range (2026-03-24) TO outside visible_range±14d (2026-05-01)
        let mut ov_to_outside = master.clone();
        ov_to_outside.id = "ov-to-outside".to_string();
        ov_to_outside.title = "Pushed Out To May".to_string();
        ov_to_outside.rrule = None;
        ov_to_outside.recurrence_master_id = Some("series".to_string());
        ov_to_outside.original_start_utc = Some("2026-03-24T18:00:00Z".to_string());
        ov_to_outside.time_mode = TimeMode::FixedUtc {
            start_utc: "2026-05-01T18:00:00Z".to_string(),
            end_utc: "2026-05-01T19:00:00Z".to_string(),
        };

        // Visible range 2026-03-16..=2026-03-22 -> window 2026-03-02..=2026-04-05
        let out = expand_for_visible_range(
            &[
                master.clone(),
                ov_in_1,
                ov_in_2_cancel,
                ov_from_outside,
                ov_to_outside,
            ],
            "2026-03-16".parse().unwrap(),
            "2026-03-22".parse().unwrap(),
            "UTC",
        )
        .unwrap();

        let titles: Vec<&str> = out.iter().map(|i| i.title.as_str()).collect();
        // Tuesdays in window: Mar 3, Mar 10, Mar 17 (cancelled by ov_in_2), Mar 24 (pushed out to May), Mar 31 + Pulled In From Jan
        assert_eq!(
            titles,
            vec!["Series", "Series", "Series", "Pulled In From Jan"]
        );

        // Cancelled master suppresses uncancelled overrides
        let mut cancelled_master = master;
        cancelled_master.is_cancelled = true;
        let mut orphan_override = cancelled_master.clone();
        orphan_override.id = "ov-orphan".to_string();
        orphan_override.rrule = None;
        orphan_override.recurrence_master_id = Some("series".to_string());
        orphan_override.original_start_utc = Some("2026-03-17T18:00:00Z".to_string());
        orphan_override.is_cancelled = false;
        let cancelled_out = expand_for_visible_range(
            &[cancelled_master, orphan_override],
            "2026-03-16".parse().unwrap(),
            "2026-03-22".parse().unwrap(),
            "UTC",
        )
        .unwrap();
        assert!(cancelled_out.is_empty());
    }
}
