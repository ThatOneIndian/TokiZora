//! Writing calendars out as iCalendar (`.ics`) text that Google, Apple, Outlook and Tokizora can open.
//!
//! - `FixedUtc` -> UTC times; a repeating one uses `TZID` (with its `VTIMEZONE`), because its rule is
//!   about local days. `FloatingLocal` -> times without a zone. `AllDay` -> dates. `Unscheduled` ->
//!   `VTODO`.
//! - One series is one `UID`: cancelled occurrences become `EXDATE`, changed ones `RECURRENCE-ID`.
//! - What other calendars have no field for travels in [`EXTRAS_PROP`], which they ignore and our
//!   importer reads back. It never goes into the description.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write;

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::model::{
    Bucket, Buffers, CalendarItem, ChecklistItem, CoreError, ItemKind, LayerRole, RecurrenceTzMode, TimeMode, TripRole,
};
use crate::recurrence::{check_readable, parse_rrule, rule_zone};

pub(crate) const EXTRAS_PROP: &str = "X-TOKIZORA-ITEM";

/// Zone changes are written out this far past today.
const ZONE_YEARS_AHEAD: i32 = 10;

/// The text of an `.ics` file and what to call it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcsExport {
    pub file_name: String,
    pub text: String,
    /// Events and tasks written; a repeating one counts once.
    pub count: usize,
}

/// What to export. Nothing set: every calendar.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ExportIcsOptions {
    pub calendar_id: Option<String>,
    /// One item. An occurrence or its series both give the whole series. Buffers and checklists are
    /// left out: they are the sender's own.
    pub item_id: Option<String>,
}

/// Tokizora fields without an iCalendar counterpart.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Extras {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<ItemKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub buffers: Option<Buffers>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub checklist: Vec<ChecklistItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_completed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recurrence_tz_mode: Option<RecurrenceTzMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alert_lead_min: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub countdown: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_flexible: Option<bool>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_urgent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket: Option<Bucket>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_after_days: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_year: Option<i16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trip_role: Option<TripRole>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub zones: Vec<String>,
}

impl Extras {
    fn of(item: &CalendarItem) -> Self {
        Extras {
            kind: Some(item.kind).filter(|k| *k != ItemKind::Event),
            buffers: Some(item.buffers).filter(|b| *b != Buffers::default()),
            checklist: item.checklist.clone(),
            color_hex: item.color_hex.clone(),
            is_completed: item.is_completed,
            recurrence_tz_mode: item.recurrence_tz_mode,
            alert_lead_min: item.alert_lead_min,
            countdown: item.countdown,
            is_flexible: item.is_flexible,
            is_urgent: item.is_urgent,
            bucket: item.bucket.clone(),
            completed_at: item.completed_at.clone(),
            repeat_after_days: item.repeat_after_days,
            start_year: item.start_year,
            trip_role: item.trip_role,
            zones: item.zones.clone(),
        }
    }
}

impl TokizoraEngine {
    /// Calendars where others only show busy times are never exported.
    pub fn export_ics(
        &self,
        options: &ExportIcsOptions,
        view_tz: &str,
        now_ms: i64,
    ) -> Result<IcsExport, CoreError> {
        let tz = TimeZone::get(view_tz)
            .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let now = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?;
        let is_open = |i: &CalendarItem| self.role_of(&i.calendar_id) != Some(LayerRole::FreeBusy);
        let (items, name, stem) = if let Some(id) = &options.item_id {
            let asked = self.get_item(id).filter(|i| is_open(i));
            let root = match asked.and_then(|i| i.recurrence_master_id.as_deref()) {
                Some(master) => self.get_item(master).or(asked),
                None => asked,
            }
            .ok_or_else(|| CoreError::ItemNotFound(id.clone()))?;
            let family = self
                .list_items()
                .iter()
                .filter(|i| i.id == root.id || i.recurrence_master_id.as_ref() == Some(&root.id))
                .collect::<Vec<_>>();
            (family, None, root.title.clone())
        } else {
            let chosen = options.calendar_id.as_deref();
            let items = self
                .list_items()
                .iter()
                .filter(|i| is_open(i) && chosen.is_none_or(|c| c == i.calendar_id))
                .collect();
            let name = match chosen {
                None => "Tokizora".to_string(),
                Some(id) => self
                    .list_layers()
                    .into_iter()
                    .find(|l| l.id == id && l.my_role() != Some(LayerRole::FreeBusy))
                    .map(|l| l.name)
                    .ok_or_else(|| CoreError::LayerNotFound(id.to_string()))?,
            };
            let stem = format!("{name} {}", now.to_zoned(tz.clone()).date());
            (items, Some(name), stem)
        };
        let mut writer = Writer { tz, now, extras: options.item_id.is_none(), zones: BTreeMap::new(), body: String::new() };
        let count = writer.items(&items)?;
        Ok(IcsExport { file_name: file_name(&stem), text: writer.finish(name.as_deref()), count })
    }
}

struct Writer {
    tz: TimeZone,
    now: Timestamp,
    extras: bool,
    /// Zones used, with the earliest moment each is needed for.
    zones: BTreeMap<String, (TimeZone, Timestamp)>,
    body: String,
}

impl Writer {
    fn items(&mut self, items: &[&CalendarItem]) -> Result<usize, CoreError> {
        let ids: HashSet<&str> = items.iter().map(|i| i.id.as_str()).collect();
        let mut exceptions: HashMap<&str, Vec<&CalendarItem>> = HashMap::new();
        let mut roots: Vec<&CalendarItem> = Vec::new();
        for item in items {
            match item.recurrence_master_id.as_deref().filter(|m| ids.contains(m)) {
                Some(master) => exceptions.entry(master).or_default().push(item),
                None if !item.is_cancelled => roots.push(item),
                None => {}
            }
        }
        // One damaged item must not keep the rest from being exported; asked for alone, it says why.
        if self.extras {
            roots.retain(|i| check_readable(i).is_ok());
        }
        let mut used: HashSet<String> = HashSet::new();
        for item in &roots {
            let own = format!("{}@tokizora", item.id);
            // Imported copies can share a UID; only one may keep it.
            let uid = match item.ical_uid.as_deref().map(str::trim) {
                Some(u) if !u.is_empty() && item.recurrence_master_id.is_none() && used.insert(u.to_string()) => u.to_string(),
                _ => own,
            };
            let family = exceptions.remove(item.id.as_str()).unwrap_or_default();
            self.item(item, &uid, &family)?;
        }
        Ok(roots.len())
    }

    fn item(&mut self, item: &CalendarItem, uid: &str, family: &[&CalendarItem]) -> Result<(), CoreError> {
        if item.time_mode == TimeMode::Unscheduled {
            self.todo(item, uid);
            return Ok(());
        }
        let Some(rule) = item.rrule.as_deref() else {
            return self.event(item, uid, None, &[]);
        };
        let (zone, _) = rule_zone(item, &parse_rrule(rule)?, &self.tz)?;
        let mut skipped = Vec::new();
        let mut changed = Vec::new();
        for exception in family {
            let Some(key) = exception.original_start_utc.as_deref() else { continue };
            // What the calendar can't show is left out here too, with its changed or skipped day.
            if self.key(key, &item.time_mode, &zone).is_err() {
                continue;
            }
            if exception.is_cancelled || exception.time_mode == TimeMode::Unscheduled || check_readable(exception).is_err() {
                skipped.push(key);
                if !exception.is_cancelled && exception.time_mode == TimeMode::Unscheduled {
                    self.todo(exception, &format!("{}@tokizora", exception.id));
                }
            } else {
                changed.push((*exception, key));
            }
        }
        let until = rule_body(rule, &item.time_mode, &zone)?;
        let mut lines = vec![("RRULE".to_string(), until)];
        for key in skipped {
            let (params, value) = self.key(key, &item.time_mode, &zone)?;
            lines.push((format!("EXDATE{params}"), value));
        }
        self.event(item, uid, Some(&zone), &lines)?;
        for (exception, key) in changed {
            let (params, value) = self.key(key, &item.time_mode, &zone)?;
            self.event(exception, uid, Some(&zone), &[(format!("RECURRENCE-ID{params}"), value)])?;
        }
        Ok(())
    }

    fn event(
        &mut self,
        item: &CalendarItem,
        uid: &str,
        zone: Option<&TimeZone>,
        extra_lines: &[(String, String)],
    ) -> Result<(), CoreError> {
        let (start, end) = match &item.time_mode {
            TimeMode::FixedUtc { start_utc, end_utc } => {
                let (start, end) = (instant(start_utc)?, instant(end_utc)?);
                (self.moment(start, zone), (end > start).then(|| self.moment(end, zone)))
            }
            TimeMode::FloatingLocal { start_local, end_local, .. } => {
                let (start, end) = (clock(start_local)?, clock(end_local)?);
                ((String::new(), compact(start)), (end > start).then(|| (String::new(), compact(end))))
            }
            TimeMode::AllDay { start_date, end_date } => {
                let date = ";VALUE=DATE".to_string();
                let last = day(end_date)?.tomorrow().unwrap_or(Date::MAX);
                ((date.clone(), compact_date(day(start_date)?)), Some((date, compact_date(last))))
            }
            TimeMode::Unscheduled => return Ok(()),
        };
        self.line("BEGIN", "VEVENT");
        self.common(item, uid);
        self.line(&format!("DTSTART{}", start.0), &start.1);
        if let Some((params, value)) = end {
            self.line(&format!("DTEND{params}"), &value);
        }
        for (name, value) in extra_lines {
            self.line(name, value);
        }
        if item.is_tentative {
            self.line("STATUS", "TENTATIVE");
        }
        if item.kind == ItemKind::Context {
            // A trip or theme says where you are, not that you are busy.
            self.line("TRANSP", "TRANSPARENT");
        }
        self.line("END", "VEVENT");
        Ok(())
    }

    fn todo(&mut self, item: &CalendarItem, uid: &str) {
        self.line("BEGIN", "VTODO");
        self.common(item, uid);
        self.line("STATUS", if item.is_completed { "COMPLETED" } else { "NEEDS-ACTION" });
        self.line("END", "VTODO");
    }

    fn common(&mut self, item: &CalendarItem, uid: &str) {
        let stamp = utc(self.now);
        self.line("UID", uid);
        self.line("DTSTAMP", &stamp);
        self.line("SUMMARY", &escape(if item.title.is_empty() { "Untitled" } else { &item.title }));
        if !item.location.is_empty() {
            self.line("LOCATION", &escape(&item.location));
        }
        if !item.notes.is_empty() {
            self.line("DESCRIPTION", &escape(&item.notes));
        }
        let extras = Extras::of(item);
        if self.extras && extras != Extras::default() {
            if let Ok(json) = serde_json::to_string(&extras) {
                self.line(EXTRAS_PROP, &escape(&json));
            }
        }
    }

    /// Parameters and value for an instant: UTC, or local time in a repeating item's zone.
    fn moment(&mut self, at: Timestamp, zone: Option<&TimeZone>) -> (String, String) {
        let named = zone.and_then(|z| z.iana_name().map(|n| (z, n))).filter(|(_, n)| *n != "UTC");
        let Some((zone, name)) = named else { return (String::new(), utc(at)) };
        let first = self.zones.entry(name.to_string()).or_insert_with(|| (zone.clone(), at));
        first.1 = first.1.min(at);
        (format!(";TZID={name}"), compact(at.to_zoned(zone.clone()).datetime()))
    }

    /// An occurrence's original start, in the form its series uses.
    fn key(&mut self, key: &str, master: &TimeMode, zone: &TimeZone) -> Result<(String, String), CoreError> {
        Ok(match master {
            TimeMode::FixedUtc { .. } => self.moment(instant(key)?, Some(zone)),
            TimeMode::AllDay { .. } => (";VALUE=DATE".to_string(), compact_date(day(key)?)),
            _ => (String::new(), compact(clock(key)?)),
        })
    }

    /// Adds a line, folded at 75 bytes as the format asks.
    fn line(&mut self, name: &str, value: &str) {
        let mut used = 0;
        for c in name.chars().chain([':']).chain(value.chars()) {
            if used + c.len_utf8() > 75 {
                self.body.push_str("\r\n ");
                used = 1;
            }
            self.body.push(c);
            used += c.len_utf8();
        }
        self.body.push_str("\r\n");
    }

    fn finish(mut self, name: Option<&str>) -> String {
        let events = std::mem::take(&mut self.body);
        self.line("BEGIN", "VCALENDAR");
        self.line("VERSION", "2.0");
        self.line("PRODID", "-//Hoshizora//Tokizora//EN");
        self.line("CALSCALE", "GREGORIAN");
        if let Some(name) = name {
            self.line("X-WR-CALNAME", &escape(name));
        }
        for (name, (zone, first)) in std::mem::take(&mut self.zones) {
            self.zone(&name, &zone, first);
        }
        self.body.push_str(&events);
        self.line("END", "VCALENDAR");
        self.body
    }

    /// Every clock change from just before the first event until some years from now.
    fn zone(&mut self, name: &str, zone: &TimeZone, first: Timestamp) {
        self.line("BEGIN", "VTIMEZONE");
        self.line("TZID", name);
        let last = first.max(self.now).to_zoned(TimeZone::UTC).saturating_add(ZONE_YEARS_AHEAD.years()).timestamp();
        let before = zone.preceding(first).next();
        let mut offset = zone.to_offset_info(first);
        let start = before.as_ref().map_or(first, |t| t.timestamp());
        let mut from = match &before {
            Some(t) => zone.to_offset(t.timestamp().checked_sub(1.second()).unwrap_or(first)),
            None => offset.offset(),
        };
        let mut at = start;
        let mut next = zone.following(first);
        loop {
            let kind = if offset.dst().is_dst() { "DAYLIGHT" } else { "STANDARD" };
            self.line("BEGIN", kind);
            // Local time as the clock showed just before the change.
            self.line("DTSTART", &compact(from.to_datetime(at)));
            self.line("TZOFFSETFROM", &offset_text(from.seconds()));
            self.line("TZOFFSETTO", &offset_text(offset.offset().seconds()));
            self.line("TZNAME", offset.abbreviation());
            self.line("END", kind);
            let Some(change) = next.next().filter(|t| t.timestamp() <= last) else { break };
            from = offset.offset();
            at = change.timestamp();
            offset = zone.to_offset_info(at);
        }
        self.line("END", "VTIMEZONE");
    }
}

/// The rule without our `TZID=` prefix, its `UNTIL` in the form that fits the start.
fn rule_body(rule: &str, mode: &TimeMode, zone: &TimeZone) -> Result<String, CoreError> {
    let rule = rule.trim();
    let rule = rule.get(..6).filter(|p| p.eq_ignore_ascii_case("RRULE:")).map_or(rule, |_| &rule[6..]);
    let mut parts = Vec::new();
    for part in rule.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        let (key, value) = part.split_once('=').unwrap_or((part, ""));
        match key.trim().to_ascii_uppercase().as_str() {
            "TZID" => {}
            "UNTIL" => parts.push(format!("UNTIL={}", until(value.trim(), mode, zone)?)),
            key => parts.push(format!("{key}={}", value.trim())),
        }
    }
    Ok(parts.join(";"))
}

fn until(value: &str, mode: &TimeMode, zone: &TimeZone) -> Result<String, CoreError> {
    // Both `20261209T170000Z` and `2026-12-09T17:00:00Z` are accepted by the engine.
    let compact_value: String = value.chars().filter(|c| !matches!(c, '-' | ':')).collect();
    let (local, is_utc) = match compact_value.strip_suffix(['Z', 'z']) {
        Some(v) => (v.to_string(), true),
        None => (compact_value, false),
    };
    let local = if local.len() == 8 { format!("{local}T235959") } else { local };
    let bad = |e: jiff::Error| CoreError::InvalidRecurrenceRule(format!("UNTIL={value}: {e}"));
    let at = DateTime::strptime("%Y%m%dT%H%M%S", &local).map_err(bad)?;
    let source = if is_utc { TimeZone::UTC } else { zone.clone() };
    let instant = at.to_zoned(source).map_err(bad)?.timestamp();
    Ok(match mode {
        TimeMode::AllDay { .. } => compact_date(at.date()),
        TimeMode::FixedUtc { .. } => utc(instant),
        _ => compact(at),
    })
}

fn instant(s: &str) -> Result<Timestamp, CoreError> {
    s.trim().parse().map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
}

fn clock(s: &str) -> Result<DateTime, CoreError> {
    s.trim().parse().map_err(|e| CoreError::InvalidDateTime(format!("{s}: {e}")))
}

fn day(s: &str) -> Result<Date, CoreError> {
    s.trim().parse().map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")))
}

fn compact(at: DateTime) -> String {
    at.strftime("%Y%m%dT%H%M%S").to_string()
}

fn compact_date(date: Date) -> String {
    date.strftime("%Y%m%d").to_string()
}

fn utc(at: Timestamp) -> String {
    compact(at.to_zoned(TimeZone::UTC).datetime()) + "Z"
}

fn offset_text(seconds: i32) -> String {
    let (sign, s) = (if seconds < 0 { '-' } else { '+' }, seconds.abs());
    let mut text = format!("{sign}{:02}{:02}", s / 3600, s / 60 % 60);
    if s % 60 != 0 {
        let _ = write!(text, "{:02}", s % 60);
    }
    text
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.replace("\r\n", "\n").chars() {
        match c {
            '\\' | ';' | ',' => out.extend(['\\', c]),
            '\n' | '\r' => out.push_str("\\n"),
            '\t' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// A name every file system takes; letters of any script are kept.
fn file_name(stem: &str) -> String {
    let clean: String = stem.chars().map(|c| if c.is_alphanumeric() || c == '-' { c } else { ' ' }).collect();
    let name: String = clean.split_whitespace().collect::<Vec<_>>().join("-").chars().take(60).collect();
    format!("{}.ics", if name.is_empty() { "event" } else { &name })
}
