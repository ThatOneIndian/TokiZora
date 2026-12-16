//! Edits that reach past one occurrence of a repeating series: "this and following" and "all".
//!
//! Exceptions (overrides) are tied to the series by the original start of the occurrence they
//! replace, so whenever a series moves, its exceptions are re-tied here; otherwise a cancelled
//! occurrence would come back and a changed one would show twice.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp};
use serde::{Deserialize, Serialize};

use crate::commands::dirty_sync_state;
use crate::engine::{require_writable, stamp_recurrence_mode, validate_item, Working};
use crate::model::{CalendarItem, CoreError, TimeMode};
use crate::recurrence::{
    build_master_timing, build_occurrence, days_between, parse_rrule, rule_zone, series_dates,
    weekday_code, Freq, MasterTiming, ParsedRRule,
};

/// Which occurrences an edit applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SeriesScope {
    /// Only this occurrence, kept as an exception to the series.
    One,
    Following,
    All,
}

/// A series opened up for editing at one of its occurrences.
struct Slot {
    master_pos: usize,
    master: CalendarItem,
    rule: ParsedRRule,
    rule_text: String,
    tz: TimeZone,
    /// The series follows the viewer, so its bounds must be wall-clock rather than instants.
    follows_viewer: bool,
    timing: MasterTiming,
    date: Date,
    /// Occurrence dates of the series before `date`.
    earlier: Vec<Date>,
}

impl Slot {
    fn find(
        w: &Working,
        master_id: &str,
        original_start: &str,
        view_tz: &str,
    ) -> Result<Self, CoreError> {
        let master_pos = w
            .items
            .iter()
            .position(|i| i.id == master_id)
            .ok_or_else(|| CoreError::ItemNotFound(master_id.to_string()))?;
        let master = w.items[master_pos].clone();
        require_writable(&w.layers, &master.calendar_id)?;
        let rule_text = master.rrule.clone().ok_or_else(|| {
            CoreError::InvalidCommand(format!("{master_id} is not a repeating item"))
        })?;
        let rule = parse_rrule(&rule_text)?;
        let view = TimeZone::get(view_tz)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let (tz, follows_viewer) = rule_zone(&master, &rule, &view)?;
        let timing = build_master_timing(&master, &tz)?;
        let date = key_date(original_start, &tz)
            .ok_or_else(|| CoreError::InvalidDateTime(original_start.to_string()))?;
        let mut earlier = series_dates(&rule, &timing, &tz, Some(date))?;
        if earlier.pop() != Some(date) {
            return Err(CoreError::ItemNotFound(format!("{master_id}::{original_start}")));
        }
        Ok(Self { master_pos, master, rule, rule_text, tz, follows_viewer, timing, date, earlier })
    }

    /// `UNTIL=` value that keeps `last` as the final occurrence.
    fn until(&self, timing: &MasterTiming, last: Date) -> Result<String, CoreError> {
        let compact = |dt: DateTime| dt.strftime("%Y%m%dT%H%M%S").to_string();
        let occ = build_occurrence(timing, last, &self.tz)?;
        Ok(match (occ.occ_ts, occ.occ_dt) {
            (Some(ts), _) if !self.follows_viewer => {
                format!("{}Z", compact(ts.to_zoned(TimeZone::UTC).datetime()))
            }
            (_, Some(dt)) => compact(dt),
            _ => last.strftime("%Y%m%d").to_string(),
        })
    }

    /// The series' rule, ending with the occurrence before this one.
    fn truncated_rule(&self) -> Result<Option<String>, CoreError> {
        let Some(last) = self.earlier.last() else { return Ok(None) };
        let until = self.until(&self.timing, *last)?;
        Ok(Some(with_bound(&self.rule_text, Some(("UNTIL", until)))))
    }
}

/// Rule text with its `COUNT`/`UNTIL` replaced by `bound`; every other part is kept verbatim.
fn with_bound(text: &str, bound: Option<(&str, String)>) -> String {
    let mut parts: Vec<String> = rule_parts(text)
        .filter(|(k, _)| k != "COUNT" && k != "UNTIL")
        .map(|(k, v)| format!("{k}={v}"))
        .collect();
    parts.extend(bound.map(|(k, v)| format!("{k}={v}")));
    parts.join(";")
}

fn rule_parts(text: &str) -> impl Iterator<Item = (String, String)> + '_ {
    let text = text.trim();
    let body = match text.get(..6) {
        Some(p) if p.eq_ignore_ascii_case("RRULE:") => &text[6..],
        _ => text,
    };
    body.split(';').filter_map(|part| {
        let (k, v) = part.split_once('=')?;
        Some((k.trim().to_ascii_uppercase(), v.trim().to_string()))
    })
}

/// The civil date an exception's original start falls on in the series' zone.
fn key_date(key: &str, tz: &TimeZone) -> Option<Date> {
    let key = key.trim();
    if let Ok(ts) = key.parse::<Timestamp>() {
        return Some(ts.to_zoned(tz.clone()).date());
    }
    key.parse::<DateTime>().map(|dt| dt.date()).or_else(|_| key.parse()).ok()
}

fn start_date(mode: &TimeMode, tz: &TimeZone) -> Result<Date, CoreError> {
    let text = match mode {
        TimeMode::FixedUtc { start_utc, .. } => start_utc,
        TimeMode::FloatingLocal { start_local, .. } => start_local,
        TimeMode::AllDay { start_date, .. } => start_date,
        TimeMode::Unscheduled => {
            return Err(CoreError::InvalidRecurrenceRule(
                "a repeating item needs a date".to_string(),
            ))
        }
    };
    key_date(text, tz).ok_or_else(|| CoreError::InvalidDateTime(text.clone()))
}

fn plus_days(date: Date, days: i64) -> Result<Date, CoreError> {
    date.checked_add(SignedDuration::from_hours(days * 24))
        .map_err(|e| CoreError::InvalidDate(format!("{date} {days:+}d: {e}")))
}

/// Moves the days a rule names along with an occurrence dragged from `from` to `to`.
fn move_rule_days(text: &str, rule: &ParsedRRule, from: Date, to: Date) -> Result<String, CoreError> {
    let stuck = || CoreError::SeriesDaysFixed(text.to_string());
    if !rule.by_set_pos.is_empty() || rule.by_month.len() > 1 || rule.by_month_day.len() > 1 {
        return Err(stuck());
    }
    let weekly = matches!(rule.freq, Freq::Daily | Freq::Weekly);
    if weekly && !(rule.by_month.is_empty() && rule.by_month_day.is_empty()) {
        return Err(stuck());
    }
    let shift = days_between(from, to)?;
    let from_end = |d: Date| d.days_in_month() - d.day();
    let mut parts = Vec::new();
    for (key, value) in rule_parts(text) {
        let value = match key.as_str() {
            "BYDAY" if weekly => rule
                .by_day
                .iter()
                .map(|s| {
                    let moved = s.weekday.wrapping_add(shift);
                    weekday_code(moved).to_string()
                })
                .collect::<Vec<_>>()
                .join(","),
            "BYDAY" => {
                let ord = match rule.by_day.as_slice() {
                    [only] if rule.by_month_day.is_empty() => only.ord,
                    _ => None,
                }
                .ok_or_else(stuck)?;
                if rule.freq == Freq::Yearly && rule.by_month.is_empty() {
                    return Err(stuck());
                }
                let nth = if ord > 0 { (to.day() - 1) / 7 + 1 } else { -(from_end(to) / 7 + 1) };
                // A fifth weekday exists only in some months; people mean "the last one".
                let nth = if nth == 5 { -1 } else { nth };
                format!("{nth}{}", weekday_code(to.weekday()))
            }
            "BYMONTHDAY" if rule.by_month_day[0] < 0 => (-from_end(to) - 1).to_string(),
            "BYMONTHDAY" => to.day().to_string(),
            "BYMONTH" => to.month().to_string(),
            _ => value,
        };
        parts.push(format!("{key}={value}"));
    }
    Ok(parts.join(";"))
}

/// Copies onto `target` only what the person changed, so a series never picks up what belongs to
/// one occurrence (or what the projection added, like a calendar's colour or estimated travel).
fn apply_changes(base: &CalendarItem, edited: &CalendarItem, target: &mut CalendarItem) {
    macro_rules! copy {
        ($($($field:ident).+),+ $(,)?) => {$(
            if base.$($field).+ != edited.$($field).+ {
                target.$($field).+ = edited.$($field).+.clone();
            }
        )+};
    }
    copy!(
        calendar_id,
        kind,
        title,
        notes,
        location,
        buffers.prep_min,
        buffers.travel_min,
        buffers.recovery_min,
        checklist,
        color_hex,
        alert_lead_min,
        countdown,
        is_tentative,
        is_flexible,
        is_urgent,
        start_year,
        trip_id,
        trip_role,
        zones,
    );
}

/// The same moment or wall-clock time, however it is written.
fn same_time(a: &TimeMode, b: &TimeMode) -> bool {
    let moment = |s: &str| s.trim().parse::<Timestamp>().ok();
    let clock = |s: &str| s.trim().parse::<DateTime>().ok();
    match (a, b) {
        (
            TimeMode::FixedUtc { start_utc: a0, end_utc: a1 },
            TimeMode::FixedUtc { start_utc: b0, end_utc: b1 },
        ) => moment(a0) == moment(b0) && moment(a1) == moment(b1),
        (
            TimeMode::FloatingLocal { start_local: a0, end_local: a1, origin_tz: az },
            TimeMode::FloatingLocal { start_local: b0, end_local: b1, origin_tz: bz },
        ) => clock(a0) == clock(b0) && clock(a1) == clock(b1) && az == bz,
        _ => a == b,
    }
}

/// Where the exception for the slot's occurrence is stored, if it has one.
fn stored_exception(w: &Working, slot: &Slot) -> Option<usize> {
    w.items.iter().position(|i| {
        i.recurrence_master_id.as_ref() == Some(&slot.master.id)
            && i.original_start_utc.as_deref().and_then(|k| key_date(k, &slot.tz)) == Some(slot.date)
    })
}

/// Stores `item`, one occurrence of a series as the person sees it with their change on it, as
/// that occurrence's exception: the stored exception is replaced, or a new one is made. Used to
/// save, nudge, complete or cancel one occurrence without the host building the exception.
pub(crate) fn put_exception(
    w: &mut Working,
    item: CalendarItem,
    view_tz: &str,
) -> Result<(String, Vec<String>), CoreError> {
    let (Some(master_id), Some(original)) =
        (item.recurrence_master_id.clone(), item.original_start_utc.clone())
    else {
        return Err(CoreError::InvalidCommand(format!("{} is not part of a series", item.id)));
    };
    let slot = Slot::find(w, &master_id, &original, view_tz)?;
    let existing = stored_exception(w, &slot);
    let mut one = item.without_shown_parts();
    one.rrule = None;
    match existing {
        Some(pos) => {
            let stored = &w.items[pos];
            require_writable(&w.layers, &stored.calendar_id)?;
            one.id = stored.id.clone();
            one.external_id = stored.external_id.clone();
            one.original_start_utc = stored.original_start_utc.clone();
        }
        None => {
            let occ = build_occurrence(&slot.timing, slot.date, &slot.tz)?;
            one.id = format!("{master_id}::{}", occ.canonical_key);
            // The series' provider id belongs to the series, not to one of its days.
            one.external_id = None;
            one.original_start_utc = Some(occ.canonical_key);
        }
    }
    require_writable(&w.layers, &one.calendar_id)?;
    one.sync_state = dirty_sync_state(one.sync_state);
    validate_item(&one)?;
    let verb = if one.is_cancelled { "Delete" } else { "Update" };
    let done = (format!("{verb} \"{}\"", one.title), vec![one.id.clone()]);
    match existing {
        Some(pos) => w.items[pos] = one,
        None => w.items.push(one),
    }
    Ok(done)
}

/// Stores the edit as an exception: the series with only this occurrence's own changes on top.
fn edit_one(
    w: &mut Working,
    slot: &Slot,
    base: &CalendarItem,
    item: &CalendarItem,
) -> Result<(String, Vec<String>), CoreError> {
    let occ = build_occurrence(&slot.timing, slot.date, &slot.tz)?;
    let existing = stored_exception(w, slot);
    let mut one = match existing {
        Some(pos) => w.items[pos].clone(),
        None => CalendarItem {
            id: format!("{}::{}", slot.master.id, occ.canonical_key),
            external_id: None,
            time_mode: occ.time_mode,
            rrule: None,
            recurrence_master_id: Some(slot.master.id.clone()),
            original_start_utc: Some(occ.canonical_key),
            ..slot.master.clone()
        },
    };
    require_writable(&w.layers, &one.calendar_id)?;
    apply_changes(base, item, &mut one);
    if !same_time(&base.time_mode, &item.time_mode) {
        one.time_mode = item.time_mode.clone();
    }
    one.is_completed = item.is_completed;
    one.is_cancelled = item.is_cancelled;
    one.sync_state = dirty_sync_state(one.sync_state);
    validate_item(&one)?;
    let verb = if one.is_cancelled { "Delete" } else { "Update" };
    let done = (format!("{verb} \"{}\"", one.title), vec![one.id.clone()]);
    match existing {
        Some(pos) => w.items[pos] = one,
        None => w.items.push(one),
    }
    Ok(done)
}

/// Applies an edit of one occurrence (`base` as it was shown, `item` as changed) to that occurrence,
/// the whole series, or this and the following occurrences. `new_id` names the second half of a split.
pub(crate) fn edit_series(
    w: &mut Working,
    base: &CalendarItem,
    item: &CalendarItem,
    scope: SeriesScope,
    new_id: &str,
    view_tz: &str,
) -> Result<(String, Vec<String>), CoreError> {
    let (Some(master_id), Some(original)) = (&item.recurrence_master_id, &item.original_start_utc)
    else {
        return Err(CoreError::InvalidCommand(format!("{} is not part of a series", item.id)));
    };
    let slot = Slot::find(w, master_id, original, view_tz)?;
    require_writable(&w.layers, &item.calendar_id)?;
    if scope == SeriesScope::One {
        return edit_one(w, &slot, base, item);
    }

    let whole = scope == SeriesScope::All || slot.earlier.is_empty();
    let first_date = if whole {
        start_date(&slot.master.time_mode, &slot.tz)?
    } else {
        slot.date
    };
    let moved = !same_time(&base.time_mode, &item.time_mode);
    let shift = if moved {
        days_between(slot.date, start_date(&item.time_mode, &slot.tz)?)?
    } else {
        0
    };

    let mut next = slot.master.clone();
    apply_changes(base, item, &mut next);
    if moved {
        next.time_mode = item.time_mode.clone();
        if matches!(next.time_mode, TimeMode::FixedUtc { .. }) && next.origin_tz.is_none()
            && !matches!(slot.master.time_mode, TimeMode::FixedUtc { .. })
        {
            next.origin_tz = Some(view_tz.to_string());
        }
    }
    let timing = build_master_timing(&next, &slot.tz)?;
    if moved || !whole {
        next.time_mode = build_occurrence(&timing, plus_days(first_date, shift)?, &slot.tz)?.time_mode;
    }

    let rule_changed = base.rrule != item.rrule;
    next.rrule = if rule_changed {
        if item.rrule.is_none() && scope == SeriesScope::All {
            return Err(CoreError::InvalidCommand(
                "a series can stop repeating only from one occurrence on".to_string(),
            ));
        }
        item.rrule.clone()
    } else {
        let text = if shift == 0 {
            slot.rule_text.clone()
        } else {
            move_rule_days(&slot.rule_text, &slot.rule, slot.date, plus_days(slot.date, shift)?)?
        };
        Some(match slot.rule.count {
            Some(count) if !whole => {
                with_bound(&text, Some(("COUNT", (count - slot.earlier.len()).to_string())))
            }
            None if moved && slot.rule.until.is_some() => {
                let dates = series_dates(&slot.rule, &slot.timing, &slot.tz, None)?;
                let last = plus_days(*dates.last().unwrap_or(&slot.date), shift)?;
                with_bound(&text, Some(("UNTIL", slot.until(&timing, last)?)))
            }
            _ => text,
        })
    };

    let mut affected = vec![master_id.clone()];
    if !whole {
        let new_id = new_id.trim();
        if new_id.is_empty() || w.items.iter().any(|i| i.id == new_id) {
            return Err(CoreError::InvalidCommand("a split needs a new item id".to_string()));
        }
        next.id = new_id.to_string();
        // The second half is a new series to every provider and importer.
        next.external_id = None;
        next.ical_uid = None;
        next.import_source = None;
        affected.push(next.id.clone());
    }
    stamp_recurrence_mode(&mut next, w.prefs.default_recurrence_tz_mode);
    next.sync_state = dirty_sync_state(next.sync_state);
    validate_item(&next)?;

    // Exceptions from here on move with the series.
    let key_at = |date: Date| -> Result<String, CoreError> {
        Ok(build_occurrence(&timing, plus_days(date, shift)?, &slot.tz)?.canonical_key)
    };
    let mut kept = Vec::with_capacity(w.items.len() + 1);
    let mut own: Option<CalendarItem> = None;
    for mut ov in std::mem::take(&mut w.items) {
        let date = (ov.recurrence_master_id.as_ref() == Some(master_id))
            .then(|| ov.original_start_utc.as_deref().and_then(|k| key_date(k, &slot.tz)))
            .flatten();
        let Some(date) = date.filter(|d| whole || *d >= slot.date) else {
            kept.push(ov);
            continue;
        };
        if date == slot.date {
            affected.push(ov.id.clone());
            own = Some(ov);
            continue;
        }
        if next.rrule.is_none() {
            affected.push(ov.id);
            continue;
        }
        let key = key_at(date)?;
        if next.id == *master_id && ov.original_start_utc.as_deref() == Some(&key)
            && ov.calendar_id == next.calendar_id
        {
            kept.push(ov);
            continue;
        }
        affected.push(ov.id.clone());
        retie(&mut ov, master_id, &next, key);
        affected.push(ov.id.clone());
        kept.push(ov);
    }
    w.items = kept;

    // This occurrence needs its own exception only for what the series cannot say: that it is done,
    // or that it already sat at a time of its own.
    let own_time = !moved && own.as_ref().is_some_and(|o| !same_slot(o, &slot));
    if next.rrule.is_some() && (item.is_completed || own_time) {
        let key = key_at(slot.date)?;
        let mut exception = own.unwrap_or_else(|| CalendarItem {
            id: format!("{}::{key}", next.id),
            external_id: None,
            ..next.clone()
        });
        apply_changes(base, item, &mut exception);
        if !own_time {
            exception.time_mode =
                build_occurrence(&timing, plus_days(slot.date, shift)?, &slot.tz)?.time_mode;
        }
        exception.rrule = None;
        exception.is_completed = item.is_completed;
        exception.is_cancelled = false;
        retie(&mut exception, master_id, &next, key);
        affected.push(exception.id.clone());
        w.items.push(exception);
    } else if next.rrule.is_none() {
        next.is_completed = item.is_completed;
    }

    let label = if whole {
        format!("Update all \"{}\"", next.title)
    } else {
        format!("Update \"{}\" from here on", next.title)
    };
    let pos = w.items.iter().position(|i| i.id == *master_id).unwrap_or(slot.master_pos);
    if whole {
        w.items[pos] = next;
    } else {
        let old = &mut w.items[pos];
        old.rrule = slot.truncated_rule()?;
        old.sync_state = dirty_sync_state(old.sync_state);
        if let Some(plan) = w.travel_plans.get(master_id).cloned() {
            w.travel_plans.insert(next.id.clone(), plan);
        }
        w.items.push(next);
    }
    affected.sort();
    affected.dedup();
    Ok((label, affected))
}

fn retie(ov: &mut CalendarItem, old_master: &str, next: &CalendarItem, key: String) {
    // Ids built from the series and start must follow, or another occurrence could claim them.
    if ov.id.strip_prefix(old_master).is_some_and(|rest| rest.starts_with("::")) {
        ov.id = format!("{}::{key}", next.id);
    }
    ov.recurrence_master_id = Some(next.id.clone());
    ov.original_start_utc = Some(key);
    ov.calendar_id = next.calendar_id.clone();
    ov.sync_state = dirty_sync_state(ov.sync_state);
}

fn same_slot(ov: &CalendarItem, slot: &Slot) -> bool {
    build_occurrence(&slot.timing, slot.date, &slot.tz).is_ok_and(|o| same_time(&o.time_mode, &ov.time_mode))
}

/// Re-ties the exceptions of a series whose own start was edited directly (the series form).
pub(crate) fn retie_exceptions(
    items: &mut [CalendarItem],
    before: &CalendarItem,
    after: &CalendarItem,
    affected: &mut Vec<String>,
) -> Result<(), CoreError> {
    let (Some(old_rule), Some(_)) = (&before.rrule, &after.rrule) else { return Ok(()) };
    if before.time_mode == after.time_mode || after.is_cancelled {
        return Ok(());
    }
    let is_exception = |i: &CalendarItem| i.recurrence_master_id.as_ref() == Some(&before.id);
    if !items.iter().any(is_exception) {
        return Ok(());
    }
    // Without a zone of its own a series is read in the viewer's, which this edit does not name;
    // only the difference between old and new start matters, so the zone it was made in will do.
    let home = before.origin_tz.as_deref().and_then(|z| TimeZone::get(z).ok());
    let (tz, _) = rule_zone(before, &parse_rrule(old_rule)?, &home.unwrap_or(TimeZone::UTC))?;
    let shift = days_between(start_date(&before.time_mode, &tz)?, start_date(&after.time_mode, &tz)?)?;
    let timing = build_master_timing(after, &tz)?;
    for ov in items.iter_mut().filter(|i| is_exception(i)) {
        let Some(date) = ov.original_start_utc.as_deref().and_then(|k| key_date(k, &tz)) else {
            continue;
        };
        let key = build_occurrence(&timing, plus_days(date, shift)?, &tz)?.canonical_key;
        affected.push(ov.id.clone());
        retie(ov, &before.id, after, key);
        affected.push(ov.id.clone());
    }
    affected.sort();
    affected.dedup();
    Ok(())
}

/// Ends a series just before one occurrence. `None` means that occurrence is the first, so the whole
/// series should be deleted instead.
pub(crate) fn delete_following(
    w: &mut Working,
    master_id: &str,
    original_start: &str,
    view_tz: &str,
) -> Result<Option<(String, Vec<String>)>, CoreError> {
    let slot = Slot::find(w, master_id, original_start, view_tz)?;
    let Some(rule) = slot.truncated_rule()? else { return Ok(None) };
    let mut affected = vec![master_id.to_string()];
    w.items.retain(|i| {
        let gone = i.recurrence_master_id.as_deref() == Some(master_id)
            && i.original_start_utc
                .as_deref()
                .and_then(|k| key_date(k, &slot.tz))
                .is_some_and(|d| d >= slot.date);
        if gone {
            affected.push(i.id.clone());
        }
        !gone
    });
    if let Some(master) = w.items.iter_mut().find(|i| i.id == master_id) {
        master.rrule = Some(rule);
        master.sync_state = dirty_sync_state(master.sync_state);
    }
    Ok(Some((format!("Delete \"{}\" from here on", slot.master.title), affected)))
}

/// A time moved by whole days and minutes on the clock of `view_tz`, then made longer or shorter.
/// Moving keeps the length, also across a daylight-saving change.
pub fn adjust_time(
    mode: &TimeMode,
    view_tz: &str,
    days: i32,
    minutes: i32,
    length_delta_min: i32,
) -> Result<TimeMode, CoreError> {
    let step = SignedDuration::from_mins(i64::from(days) * 1440 + i64::from(minutes));
    let longer = SignedDuration::from_mins(i64::from(length_delta_min));
    let overflow = |e: jiff::Error| CoreError::InvalidDateTime(format!("time overflow: {e}"));
    let shortest = SignedDuration::from_mins(5);
    match mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let parse = |s: &str| {
                s.trim()
                    .parse::<Timestamp>()
                    .map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
            };
            let (start, end) = (parse(start_utc)?, parse(end_utc)?);
            let tz = TimeZone::get(view_tz)
                .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
            let next = if step.is_zero() {
                start
            } else {
                let clock = start.to_zoned(tz.clone()).datetime().checked_add(step).map_err(overflow)?;
                clock.to_zoned(tz).map_err(overflow)?.timestamp()
            };
            let length = longer_by(end.duration_since(start), longer, shortest);
            Ok(TimeMode::FixedUtc {
                start_utc: next.to_string(),
                end_utc: next.checked_add(length).map_err(overflow)?.to_string(),
            })
        }
        TimeMode::FloatingLocal { start_local, end_local, origin_tz } => {
            let parse = |s: &str| {
                s.trim()
                    .parse::<DateTime>()
                    .map_err(|e| CoreError::InvalidDateTime(format!("{s}: {e}")))
            };
            let (start, end) = (parse(start_local)?, parse(end_local)?);
            let next = start.checked_add(step).map_err(overflow)?;
            let length = longer_by(end.duration_since(start), longer, shortest);
            Ok(TimeMode::FloatingLocal {
                start_local: next.to_string(),
                end_local: next.checked_add(length).map_err(overflow)?.to_string(),
                origin_tz: origin_tz.clone(),
            })
        }
        TimeMode::AllDay { .. } | TimeMode::Unscheduled => Err(CoreError::InvalidCommand(
            "only timed items can be moved on the grid".to_string(),
        )),
    }
}

fn longer_by(length: SignedDuration, by: SignedDuration, min: SignedDuration) -> SignedDuration {
    if by.is_zero() { length } else { (length + by).max(min) }
}
