//! Offline RFC 5545 (iCalendar / `.ics`) importer.
//!
//! Pure parsing: no network, filesystem or clock. [`parse_ics`] turns the text of an `.ics` export
//! (Google, Apple/iCloud, Outlook, Proton, Fastmail, ...) into [`CalendarItem`]s plus warnings.
//! [`TokizoraEngine::import_ics`](crate::TokizoraEngine::import_ics) applies them as one undoable,
//! idempotent step.
//!
//! Design notes:
//! - Recurring events are stored as a master `rrule` plus exception overrides only (never expanded
//!   here). `EXDATE` becomes a cancelled override and `RECURRENCE-ID` a modified override, using
//!   the engine's convention: id `"{master}::{originalStart}"`, `recurrenceMasterId`,
//!   `originalStartUtc` (canonical occurrence key).
//! - Time zones: `Z` -> `FixedUtc`; `TZID=` -> `FixedUtc` (instant resolved via IANA/jiff, with
//!   Windows/Outlook names mapped; recurring masters get a `TZID=...;` rrule prefix so expansion
//!   stays in that zone); no zone -> `FloatingLocal`; `VALUE=DATE` -> `AllDay`.
//! - An unresolvable `TZID` produces a warning and the value is treated as **floating** (the
//!   wall-clock is preserved rather than guessing an offset).
//! - Wall-clock times in a DST gap/overlap use jiff's "compatible" disambiguation (gap: later
//!   instant; overlap: earlier instant).

use std::collections::{BTreeSet, HashMap, HashSet};

use jiff::civil::{Date, DateTime, Time};
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp};
use serde::{Deserialize, Serialize};

use crate::commands::EngineMutationResult;
use crate::ics_export::{Extras, EXTRAS_PROP};
use crate::model::{
    Buffers, CalendarItem, CoreError, ImportSource, ItemKind, SyncState, TimeMode,
};
use crate::recurrence::validate_rrule;

/// Caller-supplied options for an `.ics` import. All fields are optional.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ImportIcsOptions {
    /// Layer name used when the file has no `X-WR-CALNAME`/`NAME`.
    pub calendar_name: Option<String>,
    /// Explicit import id; otherwise derived from a stable hash of the layer id.
    pub import_id: Option<String>,
    /// Explicit layer (`calendarId`) for the imported items; otherwise derived from the name.
    pub layer_id: Option<String>,
    /// Color applied to newly imported items.
    pub color_hex: Option<String>,
}

/// A recoverable per-item (or per-file, with empty `uid`) problem found during import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportWarning {
    pub uid: String,
    pub message: String,
}

/// Result of parsing an `.ics` text, before it is applied to an engine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedIcs {
    pub layer_id: String,
    pub layer_name: String,
    pub import_id: String,
    pub items: Vec<CalendarItem>,
    pub warnings: Vec<ImportWarning>,
}

/// Summary returned by `TokizoraEngine::import_ics`.
///
/// Counts include recurrence exception overrides (cancelled `EXDATE`s and `RECURRENCE-ID`
/// modifications), which are stored as separate items.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IcsImportSummary {
    pub imported: usize,
    pub updated: usize,
    /// Unchanged items found again (idempotent re-import).
    pub skipped: usize,
    /// Items dropped because they could not be represented (details in `warnings`).
    pub failed: usize,
    pub layer_id: String,
    pub layer_name: String,
    pub import_id: String,
    pub warnings: Vec<ImportWarning>,
    pub mutation: EngineMutationResult,
}

// ---------------------------------------------------------------------------------------------
// Low-level content-line parsing
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Prop {
    name: String,
    params: Vec<(String, String)>,
    value: String,
}

impl Prop {
    fn param(&self, key: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }
}

#[derive(Debug, Default)]
struct Comp {
    name: String,
    props: Vec<Prop>,
    children: Vec<Comp>,
}

impl Comp {
    fn prop(&self, name: &str) -> Option<&Prop> {
        self.props.iter().find(|p| p.name == name)
    }
    fn props<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Prop> {
        self.props.iter().filter(move |p| p.name == name)
    }
    fn text(&self, name: &str) -> Option<String> {
        self.prop(name).map(|p| unescape_text(&p.value))
    }
}

/// Unfolds RFC 5545 lines (CRLF/LF/CR, continuation = leading space or tab).
fn unfold(text: &str) -> Vec<String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines: Vec<String> = Vec::new();
    for raw in text.split(['\n', '\r']) {
        if raw.is_empty() {
            // Blank line (also the artifact of "\r\n" splitting) ends nothing; skip.
            continue;
        }
        if (raw.starts_with(' ') || raw.starts_with('\t')) && !lines.is_empty() {
            if let Some(last) = lines.last_mut() {
                last.push_str(&raw[1..]);
            }
        } else {
            lines.push(raw.to_string());
        }
    }
    lines
}

fn split_outside_quotes(s: &str, sep: char) -> Vec<&str> {
    let mut out = Vec::new();
    let mut in_q = false;
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if c == '"' {
            in_q = !in_q;
        } else if c == sep && !in_q {
            out.push(&s[start..i]);
            start = i + c.len_utf8();
        }
    }
    out.push(&s[start..]);
    out
}

fn parse_line(line: &str) -> Option<Prop> {
    let mut in_q = false;
    let mut colon = None;
    for (i, c) in line.char_indices() {
        if c == '"' {
            in_q = !in_q;
        } else if c == ':' && !in_q {
            colon = Some(i);
            break;
        }
    }
    let colon = colon?;
    let head = &line[..colon];
    let value = &line[colon + 1..];
    let mut parts = split_outside_quotes(head, ';').into_iter();
    let raw_name = parts.next()?.trim();
    let name = raw_name
        .rsplit_once('.')
        .map_or(raw_name, |(_, n)| n)
        .to_ascii_uppercase();
    if name.is_empty() {
        return None;
    }
    let params = parts
        .filter_map(|p| {
            let (k, v) = p.split_once('=')?;
            let v = v.trim();
            let v = v
                .strip_prefix('"')
                .and_then(|x| x.strip_suffix('"'))
                .unwrap_or(v);
            Some((k.trim().to_ascii_uppercase(), v.to_string()))
        })
        .collect();
    Some(Prop {
        name,
        params,
        value: value.to_string(),
    })
}

/// TEXT unescaping: `\n`/`\N` newline, `\,` `\;` `\\` literal.
fn unescape_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Builds the component tree. Unterminated components are closed at end of input.
fn parse_components(text: &str, warnings: &mut Vec<ImportWarning>) -> Vec<Comp> {
    let mut roots: Vec<Comp> = Vec::new();
    let mut stack: Vec<Comp> = Vec::new();

    fn close_top(stack: &mut Vec<Comp>, roots: &mut Vec<Comp>) {
        if let Some(done) = stack.pop() {
            match stack.last_mut() {
                Some(parent) => parent.children.push(done),
                None => roots.push(done),
            }
        }
    }

    for line in unfold(text) {
        let Some(prop) = parse_line(&line) else {
            continue;
        };
        match prop.name.as_str() {
            "BEGIN" => stack.push(Comp {
                name: prop.value.trim().to_ascii_uppercase(),
                ..Comp::default()
            }),
            "END" => {
                let target = prop.value.trim().to_ascii_uppercase();
                if let Some(pos) = stack.iter().rposition(|c| c.name == target) {
                    while stack.len() > pos + 1 {
                        let name = stack.last().map(|c| c.name.clone()).unwrap_or_default();
                        warnings.push(ImportWarning {
                            uid: String::new(),
                            message: format!("missing END:{name}; component closed implicitly"),
                        });
                        close_top(&mut stack, &mut roots);
                    }
                    close_top(&mut stack, &mut roots);
                }
            }
            _ => {
                if let Some(top) = stack.last_mut() {
                    top.props.push(prop);
                }
            }
        }
    }
    while let Some(top) = stack.last() {
        warnings.push(ImportWarning {
            uid: String::new(),
            message: format!("missing END:{}; component closed implicitly", top.name),
        });
        close_top(&mut stack, &mut roots);
    }
    roots
}

// ---------------------------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------------------------

/// Windows / Outlook time zone names (CLDR `windowsZones`, primary territory) to IANA.
const WINDOWS_ZONES: &[(&str, &str)] = &[
    ("Dateline Standard Time", "Etc/GMT+12"),
    ("UTC-11", "Etc/GMT+11"),
    ("Aleutian Standard Time", "America/Adak"),
    ("Hawaiian Standard Time", "Pacific/Honolulu"),
    ("Marquesas Standard Time", "Pacific/Marquesas"),
    ("Alaskan Standard Time", "America/Anchorage"),
    ("UTC-09", "Etc/GMT+9"),
    ("Pacific Standard Time (Mexico)", "America/Tijuana"),
    ("UTC-08", "Etc/GMT+8"),
    ("Pacific Standard Time", "America/Los_Angeles"),
    ("US Mountain Standard Time", "America/Phoenix"),
    ("Mountain Standard Time (Mexico)", "America/Mazatlan"),
    ("Mountain Standard Time", "America/Denver"),
    ("Yukon Standard Time", "America/Whitehorse"),
    ("Central America Standard Time", "America/Guatemala"),
    ("Central Standard Time", "America/Chicago"),
    ("Easter Island Standard Time", "Pacific/Easter"),
    ("Central Standard Time (Mexico)", "America/Mexico_City"),
    ("Mexico Standard Time", "America/Mexico_City"),
    ("Canada Central Standard Time", "America/Regina"),
    ("SA Pacific Standard Time", "America/Bogota"),
    ("Eastern Standard Time (Mexico)", "America/Cancun"),
    ("Eastern Standard Time", "America/New_York"),
    ("Haiti Standard Time", "America/Port-au-Prince"),
    ("Cuba Standard Time", "America/Havana"),
    ("US Eastern Standard Time", "America/Indiana/Indianapolis"),
    ("Turks And Caicos Standard Time", "America/Grand_Turk"),
    ("Paraguay Standard Time", "America/Asuncion"),
    ("Atlantic Standard Time", "America/Halifax"),
    ("Venezuela Standard Time", "America/Caracas"),
    ("Central Brazilian Standard Time", "America/Cuiaba"),
    ("SA Western Standard Time", "America/La_Paz"),
    ("Pacific SA Standard Time", "America/Santiago"),
    ("Newfoundland Standard Time", "America/St_Johns"),
    ("Tocantins Standard Time", "America/Araguaina"),
    ("E. South America Standard Time", "America/Sao_Paulo"),
    ("SA Eastern Standard Time", "America/Cayenne"),
    ("Argentina Standard Time", "America/Argentina/Buenos_Aires"),
    ("Greenland Standard Time", "America/Nuuk"),
    ("Montevideo Standard Time", "America/Montevideo"),
    ("Magallanes Standard Time", "America/Punta_Arenas"),
    ("Saint Pierre Standard Time", "America/Miquelon"),
    ("Bahia Standard Time", "America/Bahia"),
    ("UTC-02", "Etc/GMT+2"),
    ("Azores Standard Time", "Atlantic/Azores"),
    ("Cape Verde Standard Time", "Atlantic/Cape_Verde"),
    ("UTC", "Etc/UTC"),
    ("GMT Standard Time", "Europe/London"),
    ("Greenwich Standard Time", "Atlantic/Reykjavik"),
    ("Sao Tome Standard Time", "Africa/Sao_Tome"),
    ("Morocco Standard Time", "Africa/Casablanca"),
    ("W. Europe Standard Time", "Europe/Berlin"),
    ("Central Europe Standard Time", "Europe/Budapest"),
    ("Romance Standard Time", "Europe/Paris"),
    ("Central European Standard Time", "Europe/Warsaw"),
    ("W. Central Africa Standard Time", "Africa/Lagos"),
    ("Jordan Standard Time", "Asia/Amman"),
    ("GTB Standard Time", "Europe/Bucharest"),
    ("Middle East Standard Time", "Asia/Beirut"),
    ("Egypt Standard Time", "Africa/Cairo"),
    ("E. Europe Standard Time", "Europe/Chisinau"),
    ("Syria Standard Time", "Asia/Damascus"),
    ("West Bank Standard Time", "Asia/Hebron"),
    ("South Africa Standard Time", "Africa/Johannesburg"),
    ("FLE Standard Time", "Europe/Kyiv"),
    ("Israel Standard Time", "Asia/Jerusalem"),
    ("Kaliningrad Standard Time", "Europe/Kaliningrad"),
    ("Sudan Standard Time", "Africa/Khartoum"),
    ("Libya Standard Time", "Africa/Tripoli"),
    ("Namibia Standard Time", "Africa/Windhoek"),
    ("Arabic Standard Time", "Asia/Baghdad"),
    ("Turkey Standard Time", "Europe/Istanbul"),
    ("Arab Standard Time", "Asia/Riyadh"),
    ("Belarus Standard Time", "Europe/Minsk"),
    ("Russian Standard Time", "Europe/Moscow"),
    ("E. Africa Standard Time", "Africa/Nairobi"),
    ("Iran Standard Time", "Asia/Tehran"),
    ("Arabian Standard Time", "Asia/Dubai"),
    ("Astrakhan Standard Time", "Europe/Astrakhan"),
    ("Azerbaijan Standard Time", "Asia/Baku"),
    ("Russia Time Zone 3", "Europe/Samara"),
    ("Mauritius Standard Time", "Indian/Mauritius"),
    ("Saratov Standard Time", "Europe/Saratov"),
    ("Georgian Standard Time", "Asia/Tbilisi"),
    ("Volgograd Standard Time", "Europe/Volgograd"),
    ("Caucasus Standard Time", "Asia/Yerevan"),
    ("Afghanistan Standard Time", "Asia/Kabul"),
    ("West Asia Standard Time", "Asia/Tashkent"),
    ("Ekaterinburg Standard Time", "Asia/Yekaterinburg"),
    ("Pakistan Standard Time", "Asia/Karachi"),
    ("Qyzylorda Standard Time", "Asia/Qyzylorda"),
    ("India Standard Time", "Asia/Kolkata"),
    ("Sri Lanka Standard Time", "Asia/Colombo"),
    ("Nepal Standard Time", "Asia/Kathmandu"),
    ("Central Asia Standard Time", "Asia/Almaty"),
    ("Bangladesh Standard Time", "Asia/Dhaka"),
    ("Omsk Standard Time", "Asia/Omsk"),
    ("Myanmar Standard Time", "Asia/Yangon"),
    ("SE Asia Standard Time", "Asia/Bangkok"),
    ("Altai Standard Time", "Asia/Barnaul"),
    ("W. Mongolia Standard Time", "Asia/Hovd"),
    ("North Asia Standard Time", "Asia/Krasnoyarsk"),
    ("N. Central Asia Standard Time", "Asia/Novosibirsk"),
    ("Tomsk Standard Time", "Asia/Tomsk"),
    ("China Standard Time", "Asia/Shanghai"),
    ("North Asia East Standard Time", "Asia/Irkutsk"),
    ("Singapore Standard Time", "Asia/Singapore"),
    ("W. Australia Standard Time", "Australia/Perth"),
    ("Taipei Standard Time", "Asia/Taipei"),
    ("Ulaanbaatar Standard Time", "Asia/Ulaanbaatar"),
    ("Aus Central W. Standard Time", "Australia/Eucla"),
    ("Transbaikal Standard Time", "Asia/Chita"),
    ("Tokyo Standard Time", "Asia/Tokyo"),
    ("North Korea Standard Time", "Asia/Pyongyang"),
    ("Korea Standard Time", "Asia/Seoul"),
    ("Yakutsk Standard Time", "Asia/Yakutsk"),
    ("Cen. Australia Standard Time", "Australia/Adelaide"),
    ("AUS Central Standard Time", "Australia/Darwin"),
    ("E. Australia Standard Time", "Australia/Brisbane"),
    ("AUS Eastern Standard Time", "Australia/Sydney"),
    ("West Pacific Standard Time", "Pacific/Port_Moresby"),
    ("Tasmania Standard Time", "Australia/Hobart"),
    ("Vladivostok Standard Time", "Asia/Vladivostok"),
    ("Lord Howe Standard Time", "Australia/Lord_Howe"),
    ("Bougainville Standard Time", "Pacific/Bougainville"),
    ("Russia Time Zone 10", "Asia/Srednekolymsk"),
    ("Magadan Standard Time", "Asia/Magadan"),
    ("Norfolk Standard Time", "Pacific/Norfolk"),
    ("Sakhalin Standard Time", "Asia/Sakhalin"),
    ("Central Pacific Standard Time", "Pacific/Guadalcanal"),
    ("Russia Time Zone 11", "Asia/Kamchatka"),
    ("New Zealand Standard Time", "Pacific/Auckland"),
    ("UTC+12", "Etc/GMT-12"),
    ("Fiji Standard Time", "Pacific/Fiji"),
    ("Kamchatka Standard Time", "Asia/Kamchatka"),
    ("Chatham Islands Standard Time", "Pacific/Chatham"),
    ("UTC+13", "Etc/GMT-13"),
    ("Tonga Standard Time", "Pacific/Tongatapu"),
    ("Samoa Standard Time", "Pacific/Apia"),
    ("Line Islands Standard Time", "Pacific/Kiritimati"),
];

/// Maps a Windows/Outlook zone name to an IANA id (case-insensitive).
pub fn windows_zone_to_iana(name: &str) -> Option<&'static str> {
    let name = name.trim();
    WINDOWS_ZONES
        .iter()
        .find(|(w, _)| w.eq_ignore_ascii_case(name))
        .map(|(_, iana)| *iana)
}

/// Resolves an iCalendar `TZID` (IANA id, Windows name, or path-prefixed id such as
/// `/mozilla.org/20050126_1/Europe/Berlin`) to `(iana_name, TimeZone)`.
fn resolve_tzid(raw: &str, vtimezone_locations: &HashMap<String, String>) -> Option<(String, TimeZone)> {
    let name = raw.trim().trim_matches('"').trim();
    if name.is_empty() {
        return None;
    }
    let mut candidates: Vec<String> = vec![name.to_string()];
    if let Some(iana) = windows_zone_to_iana(name) {
        candidates.push(iana.to_string());
    }
    if let Some(loc) = vtimezone_locations.get(name) {
        candidates.push(loc.clone());
    }
    if name.contains('/') {
        let parts: Vec<&str> = name.split('/').filter(|p| !p.is_empty()).collect();
        for take in [3usize, 2, 1] {
            if parts.len() >= take {
                candidates.push(parts[parts.len() - take..].join("/"));
            }
        }
    }
    for cand in candidates {
        if let Ok(tz) = TimeZone::get(&cand) {
            return Some((cand, tz));
        }
    }
    None
}

// ---------------------------------------------------------------------------------------------
// Date/time values
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum When {
    Date(Date),
    Utc(Timestamp),
    Zoned {
        dt: DateTime,
        tz: TimeZone,
        name: String,
    },
    Floating(DateTime),
}

fn digits(s: &str) -> Option<i64> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn parse_compact_date(s: &str) -> Result<Date, String> {
    let err = || format!("invalid DATE value `{s}`");
    if s.len() != 8 || !s.is_ascii() {
        return Err(err());
    }
    let y = digits(&s[0..4]).ok_or_else(err)?;
    let m = digits(&s[4..6]).ok_or_else(err)?;
    let d = digits(&s[6..8]).ok_or_else(err)?;
    Date::new(y as i16, m as i8, d as i8).map_err(|_| err())
}

fn parse_compact_datetime(s: &str) -> Result<DateTime, String> {
    let err = || format!("invalid DATE-TIME value `{s}`");
    if s.len() != 15 || !s.is_ascii() || !s[8..9].eq_ignore_ascii_case("T") {
        return Err(err());
    }
    let date = parse_compact_date(&s[..8]).map_err(|_| err())?;
    let h = digits(&s[9..11]).ok_or_else(err)?;
    let mi = digits(&s[11..13]).ok_or_else(err)?;
    let sec = digits(&s[13..15]).ok_or_else(err)?.min(59); // clamp leap second
    let time = Time::new(h as i8, mi as i8, sec as i8, 0).map_err(|_| err())?;
    Ok(date.to_datetime(time))
}

#[derive(Debug, Clone, Default)]
struct IcsDuration {
    neg: bool,
    weeks: i64,
    days: i64,
    hours: i64,
    mins: i64,
    secs: i64,
}

impl IcsDuration {
    fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        let (neg, s) = match s.as_bytes().first()? {
            b'-' => (true, &s[1..]),
            b'+' => (false, &s[1..]),
            _ => (false, s),
        };
        let s = s.strip_prefix(['P', 'p'])?;
        let mut d = IcsDuration {
            neg,
            ..Default::default()
        };
        let mut in_time = false;
        let mut num = String::new();
        let mut any = false;
        for c in s.chars() {
            match c.to_ascii_uppercase() {
                'T' => in_time = true,
                '0'..='9' => num.push(c),
                unit => {
                    let n: i64 = num.parse().ok()?;
                    num.clear();
                    any = true;
                    match (unit, in_time) {
                        ('W', false) => d.weeks = n,
                        ('D', false) => d.days = n,
                        ('H', true) => d.hours = n,
                        ('M', true) => d.mins = n,
                        ('S', true) => d.secs = n,
                        _ => return None,
                    }
                }
            }
        }
        if !num.is_empty() || !any {
            return None;
        }
        Some(d)
    }

    fn total_days(&self) -> i64 {
        self.weeks.saturating_mul(7).saturating_add(self.days)
    }

    fn span(&self) -> Result<Span, String> {
        let build = || {
            Span::new()
                .try_weeks(self.weeks)?
                .try_days(self.days)?
                .try_hours(self.hours)?
                .try_minutes(self.mins)?
                .try_seconds(self.secs)
        };
        let span = build().map_err(|e| format!("duration out of range: {e}"))?;
        Ok(if self.neg { span.negate() } else { span })
    }
}

fn fnv1a_hex(input: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in input.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn encode_id_part(s: &str) -> String {
    s.replace('%', "%25").replace(':', "%3A")
}

// ---------------------------------------------------------------------------------------------
// Importer
// ---------------------------------------------------------------------------------------------

struct MasterInfo {
    id: String,
    time_mode: TimeMode,
    tz: Option<TimeZone>,
    recurring: bool,
}

struct Importer {
    layer_id: String,
    layer_name: String,
    import_id: String,
    color_hex: Option<String>,
    vtz_locations: HashMap<String, String>,
    warnings: Vec<ImportWarning>,
    seen_warnings: HashSet<(String, String)>,
}

impl Importer {
    fn warn(&mut self, uid: &str, message: impl Into<String>) {
        let message = message.into();
        if self.seen_warnings.insert((uid.to_string(), message.clone())) {
            self.warnings.push(ImportWarning {
                uid: uid.to_string(),
                message,
            });
        }
    }

    fn item_id(&self, uid: &str) -> String {
        format!("{}:{}", self.layer_id, encode_id_part(uid))
    }

    fn source(&self, uid: &str, recurrence_id: Option<String>) -> ImportSource {
        ImportSource {
            uid: uid.to_string(),
            recurrence_id,
            calendar_name: self.layer_name.clone(),
            import_id: self.import_id.clone(),
        }
    }

    fn base_item(&self, id: String, uid: &str, kind: ItemKind, comp: &Comp) -> CalendarItem {
        let title = comp
            .text("SUMMARY")
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "Untitled".to_string());
        // Our own exports carry the fields iCalendar has no place for.
        let extras: Extras = comp.text(EXTRAS_PROP).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let buffers = extras.buffers.unwrap_or_default();
        let is_color = |c: &String| c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit());
        CalendarItem {
            id,
            calendar_id: self.layer_id.clone(),
            external_id: None,
            ical_uid: Some(uid.to_string()),
            kind: extras.kind.unwrap_or(kind),
            title,
            notes: comp.text("DESCRIPTION").unwrap_or_default(),
            location: comp.text("LOCATION").unwrap_or_default(),
            time_mode: TimeMode::Unscheduled,
            buffers: Buffers {
                prep_min: buffers.prep_min.min(1440),
                travel_min: buffers.travel_min.min(1440),
                recovery_min: buffers.recovery_min.min(1440),
            },
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: comp
                .prop("STATUS")
                .is_some_and(|p| p.value.trim().eq_ignore_ascii_case("CANCELLED")),
            is_completed: extras.is_completed,
            checklist: extras.checklist,
            color_hex: extras.color_hex.filter(is_color).or_else(|| self.color_hex.clone()),
            sync_state: SyncState::LocalOnly,
            import_source: Some(self.source(uid, None)),
            origin_tz: None,
            recurrence_tz_mode: extras.recurrence_tz_mode,
            alert_lead_min: extras.alert_lead_min,
            countdown: extras.countdown,
            is_tentative: comp.prop("STATUS").is_some_and(|p| p.value.trim().eq_ignore_ascii_case("TENTATIVE")),
            is_flexible: extras.is_flexible,
            is_urgent: extras.is_urgent,
            bucket: extras.bucket.filter(|b| b.from.parse::<Date>().is_ok()),
            completed_at: extras.completed_at,
            repeat_after_days: extras.repeat_after_days.filter(|d| *d > 0),
            start_year: extras.start_year,
            trip_role: extras.trip_role,
            zones: extras.zones,
            ..Default::default()
        }
    }

    fn parse_when(&mut self, uid: &str, prop: &Prop) -> Result<When, String> {
        let v = prop.value.trim();
        if !v.is_ascii() {
            return Err(format!("{} has a non-ASCII value", prop.name));
        }
        let is_date = prop
            .param("VALUE")
            .is_some_and(|p| p.eq_ignore_ascii_case("DATE"))
            || (v.len() == 8 && v.bytes().all(|b| b.is_ascii_digit()));
        if is_date {
            return parse_compact_date(v)
                .map(When::Date)
                .map_err(|e| format!("{}: {e}", prop.name));
        }
        let (body, utc) = match v.strip_suffix(['Z', 'z']) {
            Some(b) => (b, true),
            None => (v, false),
        };
        let dt = parse_compact_datetime(body).map_err(|e| format!("{}: {e}", prop.name))?;
        if utc {
            let ts = dt
                .to_zoned(TimeZone::UTC)
                .map_err(|e| format!("{}: {e}", prop.name))?
                .timestamp();
            return Ok(When::Utc(ts));
        }
        if let Some(tzid) = prop.param("TZID") {
            return Ok(match resolve_tzid(tzid, &self.vtz_locations) {
                Some((name, tz)) => When::Zoned { dt, tz, name },
                None => {
                    self.warn(
                        uid,
                        format!("unknown TZID `{tzid}`; treated as floating local time"),
                    );
                    When::Floating(dt)
                }
            });
        }
        Ok(When::Floating(dt))
    }

    /// Maps DTSTART (+ DTEND or DURATION) to a `TimeMode`.
    fn time_mode(
        &mut self,
        uid: &str,
        start: &When,
        dtend: Option<&When>,
        duration: Option<&IcsDuration>,
    ) -> Result<TimeMode, String> {
        match start {
            When::Date(sd) => {
                let mut days = 1i64;
                match (dtend, duration) {
                    (Some(When::Date(e)), _) => {
                        let n = sd.until(*e).map_err(|e| e.to_string())?.get_days() as i64;
                        if n >= 1 {
                            days = n;
                        } else {
                            self.warn(uid, "DTEND is not after DTSTART; using a one-day event");
                        }
                    }
                    (Some(_), _) => {
                        self.warn(uid, "DTEND type differs from DTSTART (DATE); using a one-day event");
                    }
                    (None, Some(d)) => {
                        let n = d.total_days();
                        if n >= 1 {
                            days = n;
                        }
                    }
                    (None, None) => {}
                }
                let end = sd
                    .checked_add(Span::new().days(days - 1))
                    .map_err(|e| e.to_string())?;
                Ok(TimeMode::AllDay {
                    start_date: sd.to_string(),
                    end_date: end.to_string(),
                })
            }
            When::Utc(_) | When::Zoned { .. } => {
                let (start_z, tz) = match start {
                    When::Utc(ts) => (ts.to_zoned(TimeZone::UTC), TimeZone::UTC),
                    When::Zoned { dt, tz, .. } => (
                        dt.to_zoned(tz.clone()).map_err(|e| e.to_string())?,
                        tz.clone(),
                    ),
                    _ => unreachable!(),
                };
                let start_ts = start_z.timestamp();
                let mut end_ts = start_ts;
                match (dtend, duration) {
                    (Some(When::Date(_)), _) => {
                        self.warn(uid, "DTEND type differs from DTSTART (DATE-TIME); using zero duration");
                    }
                    (Some(e), _) => {
                        end_ts = match e {
                            When::Utc(ts) => *ts,
                            When::Zoned { dt, tz, .. } => dt
                                .to_zoned(tz.clone())
                                .map_err(|e| e.to_string())?
                                .timestamp(),
                            When::Floating(dt) => {
                                dt.to_zoned(tz.clone()).map_err(|e| e.to_string())?.timestamp()
                            }
                            When::Date(_) => unreachable!(),
                        };
                    }
                    (None, Some(d)) => {
                        end_ts = start_z
                            .checked_add(d.span()?)
                            .map_err(|e| e.to_string())?
                            .timestamp();
                    }
                    (None, None) => {}
                }
                if end_ts < start_ts {
                    self.warn(uid, "end precedes start; using zero duration");
                    end_ts = start_ts;
                }
                Ok(TimeMode::FixedUtc {
                    start_utc: start_ts.to_string(),
                    end_utc: end_ts.to_string(),
                })
            }
            When::Floating(sdt) => {
                let mut end_dt = *sdt;
                match (dtend, duration) {
                    (Some(When::Floating(e)), _) => end_dt = *e,
                    (Some(_), _) => {
                        self.warn(uid, "DTEND type differs from floating DTSTART; using zero duration");
                    }
                    (None, Some(d)) => {
                        end_dt = sdt.checked_add(d.span()?).map_err(|e| e.to_string())?;
                    }
                    (None, None) => {}
                }
                if end_dt < *sdt {
                    self.warn(uid, "end precedes start; using zero duration");
                    end_dt = *sdt;
                }
                Ok(TimeMode::FloatingLocal {
                    start_local: sdt.to_string(),
                    end_local: end_dt.to_string(),
                    origin_tz: None,
                })
            }
        }
    }

    /// Canonical occurrence key (matches the recurrence engine's `originalStartUtc`) for a
    /// `RECURRENCE-ID` / `EXDATE` value relative to the master's time mode and zone.
    fn occurrence_key(when: &When, master: &TimeMode, master_tz: Option<&TimeZone>) -> Option<String> {
        let tz = master_tz.cloned().unwrap_or(TimeZone::UTC);
        match master {
            TimeMode::FixedUtc { start_utc, .. } => {
                let ts = match when {
                    When::Utc(ts) => *ts,
                    When::Zoned { dt, tz, .. } => dt.to_zoned(tz.clone()).ok()?.timestamp(),
                    When::Floating(dt) => dt.to_zoned(tz).ok()?.timestamp(),
                    When::Date(d) => {
                        let mstart: Timestamp = start_utc.parse().ok()?;
                        let time = mstart.to_zoned(tz.clone()).time();
                        d.to_datetime(time).to_zoned(tz).ok()?.timestamp()
                    }
                };
                Some(ts.to_string())
            }
            TimeMode::FloatingLocal { start_local, .. } => {
                let dt = match when {
                    When::Floating(dt) | When::Zoned { dt, .. } => *dt,
                    When::Utc(ts) => ts.to_zoned(TimeZone::UTC).datetime(),
                    When::Date(d) => {
                        let m: DateTime = start_local.parse().ok()?;
                        d.to_datetime(m.time())
                    }
                };
                Some(dt.to_string())
            }
            TimeMode::AllDay { .. } => {
                let d = match when {
                    When::Date(d) => *d,
                    When::Floating(dt) | When::Zoned { dt, .. } => dt.date(),
                    When::Utc(ts) => ts.to_zoned(TimeZone::UTC).date(),
                };
                Some(d.to_string())
            }
            TimeMode::Unscheduled => None,
        }
    }

    fn parse_exdates(&mut self, uid: &str, comp: &Comp) -> Vec<When> {
        let mut out = Vec::new();
        for prop in comp.props("EXDATE") {
            for part in prop.value.split(',') {
                let single = Prop {
                    name: prop.name.clone(),
                    params: prop.params.clone(),
                    value: part.to_string(),
                };
                match self.parse_when(uid, &single) {
                    Ok(w) => out.push(w),
                    Err(e) => self.warn(uid, format!("ignored bad EXDATE: {e}")),
                }
            }
        }
        out
    }

    fn note_unsupported(&mut self, uid: &str, comp: &Comp) {
        if comp.children.iter().any(|c| c.name == "VALARM") {
            self.warn(uid, "VALARM reminders are not imported");
        }
        let attendees = comp.props("ATTENDEE").count();
        if attendees > 0 {
            self.warn(uid, format!("{attendees} ATTENDEE propert(ies) not imported"));
        }
        if comp.prop("RDATE").is_some() {
            self.warn(uid, "RDATE is not supported; extra occurrences were ignored");
        }
        if comp.prop("EXRULE").is_some() {
            self.warn(uid, "EXRULE is not supported and was ignored");
        }
    }

    fn uid_of(&mut self, comp: &Comp, fallback_seed: &str) -> String {
        match comp.prop("UID").map(|p| p.value.trim().to_string()) {
            Some(u) if !u.is_empty() => u,
            _ => {
                let uid = format!("noid-{}", &fnv1a_hex(fallback_seed)[..12]);
                self.warn(&uid, "missing UID; derived a stable id from the event content");
                uid
            }
        }
    }

    fn import_calendar(&mut self, cal: &Comp, items: &mut Vec<CalendarItem>) {
        let mut index: HashMap<String, usize> = HashMap::new();
        fn upsert(
            items: &mut Vec<CalendarItem>,
            index: &mut HashMap<String, usize>,
            item: CalendarItem,
        ) -> bool {
            match index.get(&item.id) {
                Some(&pos) => {
                    items[pos] = item;
                    true
                }
                None => {
                    index.insert(item.id.clone(), items.len());
                    items.push(item);
                    false
                }
            }
        }

        let mut masters: HashMap<String, MasterInfo> = HashMap::new();
        let mut overrides: Vec<(&Comp, String)> = Vec::new();
        let mut todos: Vec<&Comp> = Vec::new();

        // Pass 1: masters / single events (and collect overrides + todos).
        for comp in &cal.children {
            match comp.name.as_str() {
                "VEVENT" => {
                    let seed = format!(
                        "{}|{}",
                        comp.text("SUMMARY").unwrap_or_default(),
                        comp.prop("DTSTART").map(|p| p.value.as_str()).unwrap_or("")
                    );
                    let uid = self.uid_of(comp, &seed);
                    if comp.prop("RECURRENCE-ID").is_some() {
                        overrides.push((comp, uid));
                        continue;
                    }
                    self.import_master(comp, &uid, items, &mut index, &mut masters);
                }
                "VTODO" => todos.push(comp),
                "VTIMEZONE" | "VALARM" => {}
                other => self.warn("", format!("unsupported component {other} ignored")),
            }
        }

        // Pass 2: RECURRENCE-ID overrides.
        for (comp, uid) in overrides {
            self.import_override(comp, &uid, items, &mut index, &masters);
        }

        // Pass 3: tasks.
        for comp in todos {
            let seed = format!("{}|todo", comp.text("SUMMARY").unwrap_or_default());
            let uid = self.uid_of(comp, &seed);
            let id = self.item_id(&uid);
            let mut item = self.base_item(id, &uid, ItemKind::Task, comp);
            let status_done = comp
                .prop("STATUS")
                .is_some_and(|p| p.value.trim().eq_ignore_ascii_case("COMPLETED"));
            let pct_done = comp
                .prop("PERCENT-COMPLETE")
                .is_some_and(|p| p.value.trim() == "100");
            item.is_completed = status_done || pct_done || comp.prop("COMPLETED").is_some();
            if comp.prop("DUE").is_some() || comp.prop("DTSTART").is_some() {
                self.warn(&uid, "task DUE/DTSTART ignored; imported as an unscheduled task");
            }
            if comp.prop("RRULE").is_some() {
                self.warn(&uid, "recurring tasks are not supported; RRULE ignored");
            }
            self.note_unsupported(&uid, comp);
            if upsert(items, &mut index, item) {
                self.warn(&uid, "duplicate UID in file; the later entry replaced the earlier one");
            }
        }
    }

    fn import_master(
        &mut self,
        comp: &Comp,
        uid: &str,
        items: &mut Vec<CalendarItem>,
        index: &mut HashMap<String, usize>,
        masters: &mut HashMap<String, MasterInfo>,
    ) {
        let Some(start_prop) = comp.prop("DTSTART") else {
            self.warn(uid, "event skipped: missing DTSTART");
            return;
        };
        let start = match self.parse_when(uid, start_prop) {
            Ok(w) => w,
            Err(e) => {
                self.warn(uid, format!("event skipped: {e}"));
                return;
            }
        };
        let (time_mode, tz_name, tz) = match self.event_time(uid, comp, &start) {
            Ok(v) => v,
            Err(e) => {
                self.warn(uid, format!("event skipped: {e}"));
                return;
            }
        };
        let id = self.item_id(uid);
        let mut item = self.base_item(id.clone(), uid, ItemKind::Event, comp);
        item.time_mode = time_mode.clone();
        self.note_unsupported(uid, comp);

        let mut recurring = false;
        if let Some(rr) = comp.prop("RRULE") {
            let body = rr.value.trim();
            let full = match &tz_name {
                Some(name) => format!("TZID={name};{body}"),
                None => body.to_string(),
            };
            match validate_rrule(&full) {
                Ok(()) => {
                    item.rrule = Some(full);
                    recurring = true;
                    // Anchor the series to the zone of `DTSTART;TZID=...` (FixedUtc masters only).
                    if matches!(item.time_mode, TimeMode::FixedUtc { .. }) {
                        item.origin_tz = tz_name.clone();
                    }
                }
                Err(e) => self.warn(
                    uid,
                    format!("unsupported RRULE `{body}` ({e}); imported as a single event"),
                ),
            }
        }

        let dup = {
            let existed = index.contains_key(&id);
            if existed {
                self.warn(uid, "duplicate UID in file; the later entry replaced the earlier one");
            }
            existed
        };
        if dup {
            // Drop previously generated exdate overrides of the replaced master.
            let prefix = format!("{id}::");
            items.retain(|i| !i.id.starts_with(&prefix));
            index.clear();
            for (pos, it) in items.iter().enumerate() {
                index.insert(it.id.clone(), pos);
            }
        }
        match index.get(&id) {
            Some(&pos) => items[pos] = item.clone(),
            None => {
                index.insert(id.clone(), items.len());
                items.push(item.clone());
            }
        }

        masters.insert(
            uid.to_string(),
            MasterInfo {
                id: id.clone(),
                time_mode: time_mode.clone(),
                tz: tz.clone(),
                recurring,
            },
        );

        if recurring {
            let mut keys = BTreeSet::new();
            for when in self.parse_exdates(uid, comp) {
                let Some(key) = Self::occurrence_key(&when, &time_mode, tz.as_ref()) else {
                    continue;
                };
                if !keys.insert(key.clone()) {
                    continue;
                }
                let Some(occ_tm) = occurrence_time_mode(&time_mode, &key) else {
                    self.warn(uid, "ignored EXDATE that does not fit the series");
                    continue;
                };
                let mut cancelled = item.clone();
                cancelled.id = format!("{id}::{key}");
                cancelled.rrule = None;
                cancelled.recurrence_master_id = Some(id.clone());
                cancelled.original_start_utc = Some(key.clone());
                cancelled.is_cancelled = true;
                cancelled.time_mode = occ_tm;
                cancelled.import_source = Some(self.source(uid, Some(key)));
                let cid = cancelled.id.clone();
                index.insert(cid, items.len());
                items.push(cancelled);
            }
        } else if comp.prop("EXDATE").is_some() {
            self.warn(uid, "EXDATE ignored: event has no (supported) RRULE");
        }
    }

    fn import_override(
        &mut self,
        comp: &Comp,
        uid: &str,
        items: &mut Vec<CalendarItem>,
        index: &mut HashMap<String, usize>,
        masters: &HashMap<String, MasterInfo>,
    ) {
        let Some(rid_prop) = comp.prop("RECURRENCE-ID") else {
            return;
        };
        if rid_prop
            .param("RANGE")
            .is_some_and(|r| r.eq_ignore_ascii_case("THISANDFUTURE"))
        {
            self.warn(uid, "RECURRENCE-ID;RANGE=THISANDFUTURE is not supported; applied to one occurrence only");
        }
        let Some(start_prop) = comp.prop("DTSTART") else {
            self.warn(uid, "override skipped: missing DTSTART");
            return;
        };
        let rid = match self.parse_when(uid, rid_prop) {
            Ok(w) => w,
            Err(e) => {
                self.warn(uid, format!("override skipped: {e}"));
                return;
            }
        };
        let start = match self.parse_when(uid, start_prop) {
            Ok(w) => w,
            Err(e) => {
                self.warn(uid, format!("override skipped: {e}"));
                return;
            }
        };
        let (time_mode, _name, _tz) = match self.event_time(uid, comp, &start) {
            Ok(v) => v,
            Err(e) => {
                self.warn(uid, format!("override skipped: {e}"));
                return;
            }
        };
        let master_id;
        let key = match masters.get(uid) {
            Some(m) => {
                if !m.recurring {
                    self.warn(uid, "override skipped: its recurring master could not be imported");
                    return;
                }
                master_id = m.id.clone();
                Self::occurrence_key(&rid, &m.time_mode, m.tz.as_ref())
            }
            None => {
                master_id = self.item_id(uid);
                let rid_tz = match &rid {
                    When::Zoned { tz, .. } => Some(tz.clone()),
                    _ => None,
                };
                Self::occurrence_key(&rid, &time_mode, rid_tz.as_ref())
            }
        };
        let Some(key) = key else {
            self.warn(uid, "override skipped: invalid RECURRENCE-ID");
            return;
        };
        self.note_unsupported(uid, comp);
        let id = format!("{master_id}::{key}");
        let mut item = self.base_item(id.clone(), uid, ItemKind::Event, comp);
        item.time_mode = time_mode;
        item.recurrence_master_id = Some(master_id);
        item.original_start_utc = Some(key.clone());
        item.import_source = Some(self.source(uid, Some(key)));
        match index.get(&id) {
            Some(&pos) => items[pos] = item, // overrides replace EXDATE-cancelled placeholders
            None => {
                index.insert(id, items.len());
                items.push(item);
            }
        }
    }

    /// Returns `(time_mode, iana_tz_name_for_rrule, zone)`.
    #[allow(clippy::type_complexity)]
    fn event_time(
        &mut self,
        uid: &str,
        comp: &Comp,
        start: &When,
    ) -> Result<(TimeMode, Option<String>, Option<TimeZone>), String> {
        let dtend = match comp.prop("DTEND") {
            Some(p) => match self.parse_when(uid, p) {
                Ok(w) => Some(w),
                Err(e) => {
                    self.warn(uid, format!("ignored bad DTEND: {e}"));
                    None
                }
            },
            None => None,
        };
        let duration = match comp.prop("DURATION") {
            Some(p) => {
                let d = IcsDuration::parse(&p.value);
                if d.is_none() {
                    self.warn(uid, format!("ignored bad DURATION `{}`", p.value.trim()));
                }
                d
            }
            None => None,
        };
        let tm = self.time_mode(uid, start, dtend.as_ref(), duration.as_ref())?;
        let (name, tz) = match start {
            When::Zoned { name, tz, .. } => (Some(name.clone()), Some(tz.clone())),
            When::Utc(_) => (Some("UTC".to_string()), Some(TimeZone::UTC)),
            _ => (None, None),
        };
        Ok((tm, name, tz))
    }
}

/// Time mode of the occurrence starting at canonical `key`, keeping the master's duration.
fn occurrence_time_mode(master: &TimeMode, key: &str) -> Option<TimeMode> {
    match master {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let s: Timestamp = start_utc.parse().ok()?;
            let e: Timestamp = end_utc.parse().ok()?;
            let k: Timestamp = key.parse().ok()?;
            let end = k.checked_add(e.duration_since(s)).ok()?;
            Some(TimeMode::FixedUtc {
                start_utc: k.to_string(),
                end_utc: end.to_string(),
            })
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            origin_tz,
        } => {
            let s: DateTime = start_local.parse().ok()?;
            let e: DateTime = end_local.parse().ok()?;
            let k: DateTime = key.parse().ok()?;
            let end = k.checked_add(s.until(e).ok()?).ok()?;
            Some(TimeMode::FloatingLocal {
                start_local: k.to_string(),
                end_local: end.to_string(),
                origin_tz: origin_tz.clone(),
            })
        }
        TimeMode::AllDay {
            start_date,
            end_date,
        } => {
            let s: Date = start_date.parse().ok()?;
            let e: Date = end_date.parse().ok()?;
            let k: Date = key.parse().ok()?;
            let end = k.checked_add(s.until(e).ok()?).ok()?;
            Some(TimeMode::AllDay {
                start_date: k.to_string(),
                end_date: end.to_string(),
            })
        }
        TimeMode::Unscheduled => None,
    }
}

/// Parses `.ics` text into calendar items without touching any engine.
///
/// Returns [`CoreError::InvalidIcs`] when the input contains no `VCALENDAR`; every other problem
/// is reported as a warning and only affects the offending event.
pub fn parse_ics(text: &str, options: &ImportIcsOptions) -> Result<ParsedIcs, CoreError> {
    let mut warnings = Vec::new();
    let roots = parse_components(text, &mut warnings);
    let calendars: Vec<&Comp> = roots.iter().filter(|c| c.name == "VCALENDAR").collect();
    if calendars.is_empty() {
        return Err(CoreError::InvalidIcs(
            "no BEGIN:VCALENDAR found; not an iCalendar file".to_string(),
        ));
    }

    let file_name = calendars
        .iter()
        .find_map(|c| c.text("X-WR-CALNAME").or_else(|| c.text("NAME")))
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());
    let layer_name = file_name
        .or_else(|| {
            options
                .calendar_name
                .as_ref()
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
        })
        .unwrap_or_else(|| "Imported calendar".to_string());
    let layer_id = options
        .layer_id
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("ics-{}", &fnv1a_hex(&layer_name.to_lowercase())[..12]));
    let import_id = options
        .import_id
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("imp-{}", &fnv1a_hex(&layer_id)[..12]));

    let mut importer = Importer {
        layer_id: layer_id.clone(),
        layer_name: layer_name.clone(),
        import_id: import_id.clone(),
        color_hex: options.color_hex.clone(),
        vtz_locations: HashMap::new(),
        warnings,
        seen_warnings: HashSet::new(),
    };

    let mut items = Vec::new();
    for cal in calendars {
        for child in cal.children.iter().filter(|c| c.name == "VTIMEZONE") {
            if let (Some(tzid), Some(loc)) = (child.prop("TZID"), child.prop("X-LIC-LOCATION")) {
                importer
                    .vtz_locations
                    .insert(tzid.value.trim().to_string(), loc.value.trim().to_string());
            }
        }
        importer.import_calendar(cal, &mut items);
    }

    Ok(ParsedIcs {
        layer_id,
        layer_name,
        import_id,
        items,
        warnings: importer.warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_table_entries_resolve_to_real_iana_zones() {
        for (win, iana) in WINDOWS_ZONES {
            assert!(
                TimeZone::get(iana).is_ok(),
                "{win} -> {iana} is not a known IANA zone"
            );
        }
    }

    #[test]
    fn unfold_handles_crlf_lf_and_tabs() {
        let lines = unfold("A:1\r\n 2\r\nB:x\n\ty\nC:z");
        assert_eq!(lines, vec!["A:12", "B:xy", "C:z"]);
    }

    #[test]
    fn parse_line_handles_quoted_params() {
        let p = parse_line("DTSTART;TZID=\"Pacific Standard Time\";VALUE=DATE-TIME:20260101T090000")
            .unwrap();
        assert_eq!(p.name, "DTSTART");
        assert_eq!(p.param("TZID"), Some("Pacific Standard Time"));
        assert_eq!(p.value, "20260101T090000");
        let q = parse_line("ATTENDEE;CN=\"A: B\":mailto:a@example.com").unwrap();
        assert_eq!(q.value, "mailto:a@example.com");
    }

    #[test]
    fn unescape_text_rules() {
        assert_eq!(unescape_text(r"a\nb\Nc\,d\;e\\f\x"), "a\nb\nc,d;e\\fx");
    }

    #[test]
    fn durations_parse() {
        let d = IcsDuration::parse("PT1H30M").unwrap();
        assert_eq!((d.hours, d.mins), (1, 30));
        assert_eq!(IcsDuration::parse("P1W").unwrap().total_days(), 7);
        assert_eq!(IcsDuration::parse("P1DT2H").unwrap().hours, 2);
        assert!(IcsDuration::parse("1H").is_none());
        assert!(IcsDuration::parse("P").is_none());
        assert!(IcsDuration::parse("PT5").is_none());
    }
}
