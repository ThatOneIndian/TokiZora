use jiff::civil::{Date, DateTime, Time, Weekday};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Span, Timestamp};
use serde::{Deserialize, Serialize};

use crate::model::{Buffers, CalendarItem, CoreError, ItemKind, SyncState, TimeMode};

/// Semantic category of a token highlighted in the Quick-Add (`Cmd+K`) input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ParsedTokenKind {
    Kind,
    Title,
    Date,
    Time,
    Duration,
    Buffer,
    TimeMode,
    Location,
}

/// Byte-bounded token extracted from Quick-Add natural language input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedToken {
    pub kind: ParsedTokenKind,
    pub raw: String,
    pub label: String,
    pub start_index: usize,
    pub end_index: usize,
}

/// Result of deterministic Quick-Add NLP parsing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedQuickAdd {
    pub draft: CalendarItem,
    pub tokens: Vec<ParsedToken>,
    pub summary: String,
}

#[derive(Debug, Clone, Copy)]
struct Word<'a> {
    start: usize,
    end: usize,
    text: &'a str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TimeModeChoice {
    Fixed,
    Floating,
}

#[derive(Debug, Clone, Copy)]
enum DateChoice {
    Single(Date),
    Range(Date, Date),
    NextWeek(Date, Date),
}

impl DateChoice {
    fn start_date(self) -> Date {
        match self {
            Self::Single(d) | Self::Range(d, _) | Self::NextWeek(d, _) => d,
        }
    }

    fn end_date(self) -> Date {
        match self {
            Self::Single(d) => d,
            Self::Range(_, e) | Self::NextWeek(_, e) => e,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum TimeChoice {
    Single(Time),
    Range(Time, Time),
}

#[derive(Debug, Clone, Copy)]
enum BufferSlot {
    Travel(u16),
    Prep(u16),
    Recovery(u16),
}

enum MetadataMatch {
    Kind {
        consumed: usize,
        kind: ItemKind,
        label: String,
    },
    Date {
        consumed: usize,
        date: DateChoice,
        label: String,
    },
    Time {
        consumed: usize,
        time: TimeChoice,
        label: String,
    },
    Duration {
        consumed: usize,
        minutes: u32,
        label: String,
    },
    Buffer {
        consumed: usize,
        slot: BufferSlot,
        label: String,
    },
    TimeMode {
        consumed: usize,
        mode: TimeModeChoice,
        label: String,
    },
}

/// Deterministically parses a natural-language quick-add string into a `CalendarItem` draft,
/// live highlight `ParsedToken` chips, and a human-readable summary.
pub fn parse_quick_add(
    input: &str,
    reference_local: &str,
    view_tz: &str,
) -> Result<ParsedQuickAdd, CoreError> {
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let ref_dt = parse_reference_local(reference_local, &tz)?;
    let ref_date = ref_dt.date();
    let draft_id = deterministic_draft_id(input, reference_local, view_tz);

    if input.trim().is_empty() {
        return Ok(ParsedQuickAdd {
            draft: empty_draft(draft_id, ItemKind::Event),
            tokens: Vec::new(),
            summary: "Type an event, task, or TBD draft".to_string(),
        });
    }

    let words = split_words(input);
    let mut is_title_word = vec![false; words.len()];
    let mut tokens: Vec<ParsedToken> = Vec::new();

    let mut kind: Option<ItemKind> = None;
    let mut date_choice: Option<DateChoice> = None;
    let mut time_choice: Option<TimeChoice> = None;
    let mut duration_min: Option<u32> = None;
    let mut buffers = Buffers::default();
    let mut time_mode_choice: Option<TimeModeChoice> = None;
    let mut location = String::new();

    let mut idx = 0usize;
    while idx < words.len() {
        // Location: `@<place>` or `@ <place words...>`
        if words[idx].text.starts_with('@') {
            let start_byte = words[idx].start;
            if words[idx].text.len() > 1 {
                let loc_text = &words[idx].text[1..];
                if !loc_text.is_empty() {
                    if !location.is_empty() {
                        location.push(' ');
                    }
                    location.push_str(loc_text);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Location,
                        raw: words[idx].text.to_string(),
                        label: format!("@ {loc_text}"),
                        start_index: start_byte,
                        end_index: words[idx].end,
                    });
                    idx += 1;
                    continue;
                }
            } else {
                // Standalone "@" followed by non-metadata words until next metadata token
                let mut end_idx = idx + 1;
                while end_idx < words.len() {
                    if words[end_idx].text.starts_with('@')
                        || match_metadata_at(&words, end_idx, ref_date).is_some()
                    {
                        break;
                    }
                    end_idx += 1;
                }
                if end_idx > idx + 1 {
                    let loc_slice = &input[words[idx + 1].start..words[end_idx - 1].end];
                    location = loc_slice.trim().to_string();
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Location,
                        raw: input[start_byte..words[end_idx - 1].end].to_string(),
                        label: format!("@ {location}"),
                        start_index: start_byte,
                        end_index: words[end_idx - 1].end,
                    });
                    idx = end_idx;
                    continue;
                } else {
                    // Partial "@" at end of input while typing: skip cleanly without panicking.
                    idx += 1;
                    continue;
                }
            }
        }

        if let Some(matched) = match_metadata_at(&words, idx, ref_date) {
            let consumed = match &matched {
                MetadataMatch::Kind { consumed, .. }
                | MetadataMatch::Date { consumed, .. }
                | MetadataMatch::Time { consumed, .. }
                | MetadataMatch::Duration { consumed, .. }
                | MetadataMatch::Buffer { consumed, .. }
                | MetadataMatch::TimeMode { consumed, .. } => *consumed,
            };
            let start_byte = words[idx].start;
            let end_byte = words[idx + consumed - 1].end;
            let raw = input[start_byte..end_byte].to_string();

            match matched {
                MetadataMatch::Kind {
                    kind: k, label, ..
                } => {
                    kind = Some(k);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Kind,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
                MetadataMatch::Date { date, label, .. } => {
                    date_choice = Some(date);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Date,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
                MetadataMatch::Time { time, label, .. } => {
                    time_choice = Some(time);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Time,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
                MetadataMatch::Duration { minutes, label, .. } => {
                    duration_min = Some(minutes);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Duration,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
                MetadataMatch::Buffer { slot, label, .. } => {
                    match slot {
                        BufferSlot::Travel(m) => {
                            buffers.travel_min = buffers.travel_min.saturating_add(m);
                        }
                        BufferSlot::Prep(m) => {
                            buffers.prep_min = buffers.prep_min.saturating_add(m);
                        }
                        BufferSlot::Recovery(m) => {
                            buffers.recovery_min = buffers.recovery_min.saturating_add(m);
                        }
                    }
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::Buffer,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
                MetadataMatch::TimeMode { mode, label, .. } => {
                    time_mode_choice = Some(mode);
                    tokens.push(ParsedToken {
                        kind: ParsedTokenKind::TimeMode,
                        raw,
                        label,
                        start_index: start_byte,
                        end_index: end_byte,
                    });
                }
            }
            idx += consumed;
        } else {
            is_title_word[idx] = true;
            idx += 1;
        }
    }

    // Build title and contiguous Title tokens.
    let mut title_parts: Vec<&str> = Vec::new();
    let mut run_start: Option<usize> = None;
    for (i, w) in words.iter().enumerate() {
        if is_title_word[i] {
            title_parts.push(w.text);
            if run_start.is_none() {
                run_start = Some(i);
            }
        } else if let Some(rs) = run_start.take() {
            let start_byte = words[rs].start;
            let end_byte = words[i - 1].end;
            let raw = input[start_byte..end_byte].to_string();
            tokens.push(ParsedToken {
                kind: ParsedTokenKind::Title,
                label: raw.clone(),
                raw,
                start_index: start_byte,
                end_index: end_byte,
            });
        }
    }
    if let Some(rs) = run_start {
        let start_byte = words[rs].start;
        let end_byte = words[words.len() - 1].end;
        let raw = input[start_byte..end_byte].to_string();
        tokens.push(ParsedToken {
            kind: ParsedTokenKind::Title,
            label: raw.clone(),
            raw,
            start_index: start_byte,
            end_index: end_byte,
        });
    }

    tokens.sort_by_key(|t| t.start_index);
    let title = title_parts.join(" ");
    let resolved_kind = kind.unwrap_or(ItemKind::Event);

    let time_mode = resolve_time_mode(
        resolved_kind,
        date_choice,
        time_choice,
        duration_min,
        time_mode_choice,
        ref_dt,
        &tz,
        view_tz,
    )?;

    let mut draft = empty_draft(draft_id, resolved_kind);
    draft.title = title;
    draft.location = location;
    draft.time_mode = time_mode;
    draft.buffers = buffers;

    let summary = build_summary(&draft, view_tz);

    Ok(ParsedQuickAdd {
        draft,
        tokens,
        summary,
    })
}

#[allow(clippy::too_many_arguments)]
fn resolve_time_mode(
    kind: ItemKind,
    date_choice: Option<DateChoice>,
    time_choice: Option<TimeChoice>,
    duration_min: Option<u32>,
    time_mode_choice: Option<TimeModeChoice>,
    ref_dt: DateTime,
    tz: &TimeZone,
    view_tz: &str,
) -> Result<TimeMode, CoreError> {
    let ref_date = ref_dt.date();

    match kind {
        ItemKind::TbdDraft => {
            let Some(tc) = time_choice else {
                return Ok(TimeMode::Unscheduled);
            };
            let target_date = date_choice.map(DateChoice::start_date).unwrap_or(ref_date);
            build_timed_mode(
                target_date,
                tc,
                duration_min.unwrap_or(60),
                time_mode_choice,
                tz,
                view_tz,
            )
        }
        ItemKind::Task => {
            if date_choice.is_none() && time_choice.is_none() {
                return Ok(TimeMode::Unscheduled);
            }
            let target_date = date_choice.map(DateChoice::start_date).unwrap_or(ref_date);
            let tc = time_choice.unwrap_or(TimeChoice::Single(Time::constant(9, 0, 0, 0)));
            build_timed_mode(
                target_date,
                tc,
                duration_min.unwrap_or(30),
                time_mode_choice,
                tz,
                view_tz,
            )
        }
        ItemKind::Context => {
            let (start_date, end_date) = match date_choice {
                Some(dc) => (dc.start_date(), dc.end_date()),
                None => (ref_date, ref_date),
            };
            Ok(TimeMode::AllDay {
                start_date: start_date.to_string(),
                end_date: end_date.to_string(),
            })
        }
        ItemKind::Event => {
            let dur = duration_min.unwrap_or(60);
            match (date_choice, time_choice) {
                (Some(dc), Some(tc)) => {
                    build_timed_mode(dc.start_date(), tc, dur, time_mode_choice, tz, view_tz)
                }
                (Some(dc), None) => build_timed_mode(
                    dc.start_date(),
                    TimeChoice::Single(Time::constant(9, 0, 0, 0)),
                    dur,
                    time_mode_choice,
                    tz,
                    view_tz,
                ),
                (None, Some(tc)) => {
                    build_timed_mode(ref_date, tc, dur, time_mode_choice, tz, view_tz)
                }
                (None, None) => {
                    let base_hour = ref_date.at(ref_dt.hour(), 0, 0, 0);
                    let start_dt = base_hour
                        .checked_add(SignedDuration::from_hours(1))
                        .map_err(|e| CoreError::InvalidDateTime(format!("next hour overflow: {e}")))?;
                    materialize_start_and_duration(start_dt, dur, time_mode_choice, tz, view_tz)
                }
            }
        }
    }
}

fn build_timed_mode(
    date: Date,
    time_choice: TimeChoice,
    duration_min: u32,
    mode_choice: Option<TimeModeChoice>,
    tz: &TimeZone,
    view_tz: &str,
) -> Result<TimeMode, CoreError> {
    match time_choice {
        TimeChoice::Single(t) => {
            let start_dt = date.to_datetime(t);
            materialize_start_and_duration(start_dt, duration_min, mode_choice, tz, view_tz)
        }
        TimeChoice::Range(start_t, end_t) => {
            let start_dt = date.to_datetime(start_t);
            let mut end_date = date;
            if end_t <= start_t {
                end_date = date
                    .tomorrow()
                    .map_err(|e| CoreError::InvalidDate(format!("date overflow: {e}")))?;
            }
            let end_dt = end_date.to_datetime(end_t);
            materialize_timed_pair(start_dt, end_dt, mode_choice, tz, view_tz)
        }
    }
}

fn materialize_start_and_duration(
    start_dt: DateTime,
    duration_min: u32,
    mode_choice: Option<TimeModeChoice>,
    tz: &TimeZone,
    view_tz: &str,
) -> Result<TimeMode, CoreError> {
    let dur = SignedDuration::from_mins(duration_min as i64);
    match mode_choice.unwrap_or(TimeModeChoice::Fixed) {
        TimeModeChoice::Floating => {
            let end_dt = start_dt
                .checked_add(dur)
                .map_err(|e| CoreError::InvalidDateTime(format!("duration overflow: {e}")))?;
            Ok(TimeMode::FloatingLocal {
                start_local: format_local_dt(start_dt),
                end_local: format_local_dt(end_dt),
                origin_tz: Some(view_tz.to_string()),
            })
        }
        TimeModeChoice::Fixed => {
            let start_z = start_dt
                .to_zoned(tz.clone())
                .map_err(|e| CoreError::InvalidDateTime(format!("{start_dt} in {view_tz}: {e}")))?;
            let end_ts = start_z
                .timestamp()
                .checked_add(dur)
                .map_err(|e| CoreError::InvalidTimestamp(format!("duration overflow: {e}")))?;
            Ok(TimeMode::FixedUtc {
                start_utc: start_z.timestamp().to_string(),
                end_utc: end_ts.to_string(),
            })
        }
    }
}

fn materialize_timed_pair(
    start_dt: DateTime,
    end_dt: DateTime,
    mode_choice: Option<TimeModeChoice>,
    tz: &TimeZone,
    view_tz: &str,
) -> Result<TimeMode, CoreError> {
    match mode_choice.unwrap_or(TimeModeChoice::Fixed) {
        TimeModeChoice::Floating => Ok(TimeMode::FloatingLocal {
            start_local: format_local_dt(start_dt),
            end_local: format_local_dt(end_dt),
            origin_tz: Some(view_tz.to_string()),
        }),
        TimeModeChoice::Fixed => {
            let start_z = start_dt
                .to_zoned(tz.clone())
                .map_err(|e| CoreError::InvalidDateTime(format!("{start_dt} in {view_tz}: {e}")))?;
            let end_z = end_dt
                .to_zoned(tz.clone())
                .map_err(|e| CoreError::InvalidDateTime(format!("{end_dt} in {view_tz}: {e}")))?;
            let start_ts = start_z.timestamp();
            let end_ts = end_z.timestamp().max(start_ts);
            Ok(TimeMode::FixedUtc {
                start_utc: start_ts.to_string(),
                end_utc: end_ts.to_string(),
            })
        }
    }
}

fn format_local_dt(dt: DateTime) -> String {
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
        dt.year(),
        dt.month(),
        dt.day(),
        dt.hour(),
        dt.minute(),
        dt.second()
    )
}

fn empty_draft(id: String, kind: ItemKind) -> CalendarItem {
    CalendarItem {
        id,
        calendar_id: "local".to_string(),
        external_id: None,
        ical_uid: None,
        kind,
        title: String::new(),
        notes: String::new(),
        location: String::new(),
        time_mode: TimeMode::Unscheduled,
        buffers: Buffers::default(),
        rrule: None,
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
    }
}

fn split_words(input: &str) -> Vec<Word<'_>> {
    let mut words = Vec::new();
    let mut start: Option<usize> = None;

    for (idx, ch) in input.char_indices() {
        if ch.is_whitespace() {
            if let Some(s) = start.take() {
                words.push(Word {
                    start: s,
                    end: idx,
                    text: &input[s..idx],
                });
            }
        } else if start.is_none() {
            start = Some(idx);
        }
    }

    if let Some(s) = start {
        words.push(Word {
            start: s,
            end: input.len(),
            text: &input[s..],
        });
    }

    words
}

fn match_metadata_at(words: &[Word<'_>], idx: usize, ref_date: Date) -> Option<MetadataMatch> {
    let w0 = words[idx].text;
    let w0_lower = w0.to_ascii_lowercase();

    // 1. Kind keywords/prefixes
    if let Some((kind, label)) = parse_kind_token(&w0_lower, idx == 0) {
        return Some(MetadataMatch::Kind {
            consumed: 1,
            kind,
            label,
        });
    }

    // 2. Buffer pairs: (+|-)duration + keyword
    if idx + 1 < words.len() {
        if let Some(slot_match) = parse_buffer_pair(w0, words[idx + 1].text) {
            return Some(slot_match);
        }
    }

    // 3. TimeMode keywords
    match w0_lower.as_str() {
        "floating" | "local" => {
            return Some(MetadataMatch::TimeMode {
                consumed: 1,
                mode: TimeModeChoice::Floating,
                label: "Floating Local".to_string(),
            });
        }
        "fixed" | "utc" => {
            return Some(MetadataMatch::TimeMode {
                consumed: 1,
                mode: TimeModeChoice::Fixed,
                label: "Fixed UTC".to_string(),
            });
        }
        _ => {}
    }

    // 4. Multi-word dates: "next week", "next <weekday>", "<Month> <Day[-Day]>"
    if w0_lower == "next" && idx + 1 < words.len() {
        let w1_lower = words[idx + 1].text.to_ascii_lowercase();
        if w1_lower == "week" {
            let start = next_week_monday(ref_date);
            let end = start.checked_add(Span::new().days(6)).ok()?;
            return Some(MetadataMatch::Date {
                consumed: 2,
                date: DateChoice::NextWeek(start, end),
                label: format!("Next week ({start})"),
            });
        }
        if let Some(wd) = parse_weekday(&w1_lower) {
            let d = next_strict_weekday(ref_date, wd)?;
            return Some(MetadataMatch::Date {
                consumed: 2,
                date: DateChoice::Single(d),
                label: format!("Next {} ({d})", weekday_short(wd)),
            });
        }
    }

    if let Some(month) = parse_month(&w0_lower) {
        if idx + 1 < words.len() {
            if let Some((d1, d2_opt)) = parse_day_or_range(words[idx + 1].text) {
                let start = resolve_month_day(ref_date, month, d1)?;
                if let Some(d2) = d2_opt {
                    let end = resolve_day_after(start, month, d2)?;
                    return Some(MetadataMatch::Date {
                        consumed: 2,
                        date: DateChoice::Range(start, end),
                        label: format!("{start}..{end}"),
                    });
                }
                return Some(MetadataMatch::Date {
                    consumed: 2,
                    date: DateChoice::Single(start),
                    label: start.to_string(),
                });
            }
        }
    }

    // 5. Single-word dates
    match w0_lower.as_str() {
        "today" => {
            return Some(MetadataMatch::Date {
                consumed: 1,
                date: DateChoice::Single(ref_date),
                label: format!("Today ({ref_date})"),
            });
        }
        "tomorrow" | "tmrw" => {
            let d = ref_date.tomorrow().ok()?;
            return Some(MetadataMatch::Date {
                consumed: 1,
                date: DateChoice::Single(d),
                label: format!("Tomorrow ({d})"),
            });
        }
        _ => {}
    }

    if let Some(wd) = parse_weekday(&w0_lower) {
        let d = upcoming_weekday(ref_date, wd)?;
        return Some(MetadataMatch::Date {
            consumed: 1,
            date: DateChoice::Single(d),
            label: format!("{} ({d})", weekday_short(wd)),
        });
    }

    if let Some(d) = parse_iso_or_slash_date(w0, ref_date) {
        return Some(MetadataMatch::Date {
            consumed: 1,
            date: DateChoice::Single(d),
            label: d.to_string(),
        });
    }

    // 6. Time ranges and single times
    if let Some((t1, t2)) = parse_time_range(w0) {
        return Some(MetadataMatch::Time {
            consumed: 1,
            time: TimeChoice::Range(t1, t2),
            label: format!("{}–{}", format_hhmm(t1), format_hhmm(t2)),
        });
    }

    if idx + 2 < words.len() && (words[idx + 1].text == "-" || words[idx + 1].text == "–") {
        if let (Some(t1), Some(t2)) = (parse_single_time(w0), parse_single_time(words[idx + 2].text))
        {
            return Some(MetadataMatch::Time {
                consumed: 3,
                time: TimeChoice::Range(t1, t2),
                label: format!("{}–{}", format_hhmm(t1), format_hhmm(t2)),
            });
        }
    }

    if let Some(t) = parse_single_time(w0) {
        return Some(MetadataMatch::Time {
            consumed: 1,
            time: TimeChoice::Single(t),
            label: format_hhmm(t),
        });
    }

    // 7. Durations
    if let Some(minutes) = parse_duration_minutes(w0) {
        return Some(MetadataMatch::Duration {
            consumed: 1,
            minutes,
            label: format_duration_label(minutes),
        });
    }

    None
}

fn parse_kind_token(lower: &str, at_start: bool) -> Option<(ItemKind, String)> {
    match lower {
        "tbd" | "tbd:" | "draft:" => Some((ItemKind::TbdDraft, "TBD Draft".to_string())),
        "task:" | "todo:" => Some((ItemKind::Task, "Task".to_string())),
        "trip:" | "context:" => Some((ItemKind::Context, "Context".to_string())),
        "draft" if at_start => Some((ItemKind::TbdDraft, "TBD Draft".to_string())),
        "task" | "todo" if at_start => Some((ItemKind::Task, "Task".to_string())),
        "trip" | "context" if at_start => Some((ItemKind::Context, "Context".to_string())),
        _ => None,
    }
}

fn parse_buffer_pair(raw_dur: &str, raw_kw: &str) -> Option<MetadataMatch> {
    let first = raw_dur.chars().next()?;
    if first != '+' && first != '-' {
        return None;
    }
    let minutes = parse_duration_minutes(&raw_dur[1..])?;
    let clamped = minutes.min(u16::MAX as u32) as u16;
    if clamped == 0 {
        return None;
    }

    let kw = raw_kw.to_ascii_lowercase();
    match (first, kw.as_str()) {
        ('+', "drive" | "travel" | "commute" | "transit" | "walk" | "train" | "bike") => {
            Some(MetadataMatch::Buffer {
                consumed: 2,
                slot: BufferSlot::Travel(clamped),
                label: format!("+{clamped}m {kw}"),
            })
        }
        ('+', "prep" | "prepare") => Some(MetadataMatch::Buffer {
            consumed: 2,
            slot: BufferSlot::Prep(clamped),
            label: format!("+{clamped}m prep"),
        }),
        ('+' | '-', "recovery" | "decompress" | "after" | "buffer") => {
            Some(MetadataMatch::Buffer {
                consumed: 2,
                slot: BufferSlot::Recovery(clamped),
                label: format!("{first}{clamped}m recovery"),
            })
        }
        _ => None,
    }
}

fn parse_duration_minutes(raw: &str) -> Option<u32> {
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with('+') || lower.starts_with('-') {
        return None;
    }

    // Compound `1h30m`
    if let Some(h_pos) = lower.find('h') {
        let rest = &lower[h_pos + 1..];
        if let Some(m_num) = rest.strip_suffix('m') {
            if !m_num.is_empty() && m_num.bytes().all(|b| b.is_ascii_digit()) {
                let hours: u32 = lower[..h_pos].parse().ok()?;
                let mins: u32 = m_num.parse().ok()?;
                let total = hours.saturating_mul(60).saturating_add(mins);
                return (total > 0).then_some(total);
            }
        }
    }

    for suffix in ["mins", "min", "m"] {
        if let Some(num_str) = lower.strip_suffix(suffix) {
            if !num_str.is_empty() && num_str.bytes().all(|b| b.is_ascii_digit()) {
                let val: u32 = num_str.parse().ok()?;
                return (val > 0).then_some(val);
            }
        }
    }

    for suffix in ["hrs", "hr", "h"] {
        if let Some(num_str) = lower.strip_suffix(suffix) {
            if is_positive_decimal(num_str) {
                let hours: f64 = num_str.parse().ok()?;
                if hours.is_finite() && hours > 0.0 {
                    let mins = (hours * 60.0).round();
                    if (1.0..=10_080.0).contains(&mins) {
                        return Some(mins as u32);
                    }
                }
            }
        }
    }

    None
}

fn is_positive_decimal(s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    let mut dots = 0usize;
    let mut digits = 0usize;
    for b in s.bytes() {
        if b == b'.' {
            dots += 1;
            if dots > 1 {
                return false;
            }
        } else if b.is_ascii_digit() {
            digits += 1;
        } else {
            return false;
        }
    }
    digits > 0
}

fn parse_time_range(raw: &str) -> Option<(Time, Time)> {
    let sep = if raw.contains('-') {
        '-'
    } else if raw.contains('–') {
        '–'
    } else {
        return None;
    };
    let (left, right) = raw.split_once(sep)?;
    if left.is_empty() || right.is_empty() {
        return None;
    }

    let right_lower = right.to_ascii_lowercase();
    let left_lower = left.to_ascii_lowercase();

    // Direct parse if both sides specify their own time format (24h or explicit am/pm).
    if let (Some(t1), Some(t2)) = (parse_single_time(left), parse_single_time(right)) {
        return Some((t1, t2));
    }

    // Handle `2-3:30pm` or `10-11:30am` where only the end side has am/pm.
    let end_is_pm = right_lower.ends_with("pm");
    let end_is_am = right_lower.ends_with("am");
    if (end_is_pm || end_is_am) && !left_lower.ends_with("am") && !left_lower.ends_with("pm") {
        let end_t = parse_single_time(right)?;
        let (lh, lm) = parse_hm_parts(left)?;
        if !(1..=12).contains(&lh) {
            return None;
        }
        let same_meridiem_t = to_12h_time(lh, lm, end_is_pm)?;
        let start_t = if same_meridiem_t < end_t {
            same_meridiem_t
        } else {
            to_12h_time(lh, lm, !end_is_pm)?
        };
        return Some((start_t, end_t));
    }

    None
}

fn parse_single_time(raw: &str) -> Option<Time> {
    let lower = raw.to_ascii_lowercase();
    if let Some(body) = lower.strip_suffix("am") {
        let (h, m) = parse_hm_parts(body)?;
        return to_12h_time(h, m, false);
    }
    if let Some(body) = lower.strip_suffix("pm") {
        let (h, m) = parse_hm_parts(body)?;
        return to_12h_time(h, m, true);
    }

    // 24-hour time strictly requires `:MM` (two minute digits) so titles like `1:1` or `2026` stay untouched.
    let (h_str, m_str) = lower.split_once(':')?;
    if !(1..=2).contains(&h_str.len()) || m_str.len() != 2 {
        return None;
    }
    if !h_str.bytes().all(|b| b.is_ascii_digit()) || !m_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let h: i8 = h_str.parse().ok()?;
    let m: i8 = m_str.parse().ok()?;
    Time::new(h, m, 0, 0).ok()
}

fn parse_hm_parts(s: &str) -> Option<(i8, i8)> {
    if let Some((h_str, m_str)) = s.split_once(':') {
        if !(1..=2).contains(&h_str.len()) || m_str.len() != 2 {
            return None;
        }
        if !h_str.bytes().all(|b| b.is_ascii_digit()) || !m_str.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let h: i8 = h_str.parse().ok()?;
        let m: i8 = m_str.parse().ok()?;
        (0..=59).contains(&m).then_some((h, m))
    } else {
        if !(1..=2).contains(&s.len()) || !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let h: i8 = s.parse().ok()?;
        Some((h, 0))
    }
}

fn to_12h_time(hour12: i8, minute: i8, is_pm: bool) -> Option<Time> {
    if !(1..=12).contains(&hour12) || !(0..=59).contains(&minute) {
        return None;
    }
    let hour24 = match (hour12, is_pm) {
        (12, false) => 0,
        (12, true) => 12,
        (h, false) => h,
        (h, true) => h + 12,
    };
    Time::new(hour24, minute, 0, 0).ok()
}

fn parse_weekday(lower: &str) -> Option<Weekday> {
    match lower {
        "mon" | "monday" => Some(Weekday::Monday),
        "tue" | "tues" | "tuesday" => Some(Weekday::Tuesday),
        "wed" | "wednesday" => Some(Weekday::Wednesday),
        "thu" | "thur" | "thurs" | "thursday" => Some(Weekday::Thursday),
        "fri" | "friday" => Some(Weekday::Friday),
        "sat" | "saturday" => Some(Weekday::Saturday),
        "sun" | "sunday" => Some(Weekday::Sunday),
        _ => None,
    }
}

fn weekday_short(wd: Weekday) -> &'static str {
    match wd {
        Weekday::Monday => "Mon",
        Weekday::Tuesday => "Tue",
        Weekday::Wednesday => "Wed",
        Weekday::Thursday => "Thu",
        Weekday::Friday => "Fri",
        Weekday::Saturday => "Sat",
        Weekday::Sunday => "Sun",
    }
}

fn upcoming_weekday(from: Date, target: Weekday) -> Option<Date> {
    let from_num = from.weekday().to_monday_zero_offset();
    let target_num = target.to_monday_zero_offset();
    let diff = (target_num - from_num).rem_euclid(7) as i64;
    from.checked_add(Span::new().days(diff)).ok()
}

fn next_strict_weekday(from: Date, target: Weekday) -> Option<Date> {
    let from_num = from.weekday().to_monday_zero_offset();
    let target_num = target.to_monday_zero_offset();
    let mut diff = (target_num - from_num).rem_euclid(7) as i64;
    if diff == 0 {
        diff = 7;
    }
    from.checked_add(Span::new().days(diff)).ok()
}

fn next_week_monday(from: Date) -> Date {
    let from_num = from.weekday().to_monday_zero_offset();
    let mut diff = (7 - from_num).rem_euclid(7) as i64;
    if diff == 0 {
        diff = 7;
    }
    from.checked_add(Span::new().days(diff)).unwrap_or(from)
}

fn parse_month(lower: &str) -> Option<i8> {
    match lower {
        "jan" | "january" => Some(1),
        "feb" | "february" => Some(2),
        "mar" | "march" => Some(3),
        "apr" | "april" => Some(4),
        "may" => Some(5),
        "jun" | "june" => Some(6),
        "jul" | "july" => Some(7),
        "aug" | "august" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" => Some(12),
        _ => None,
    }
}

fn parse_day_or_range(raw: &str) -> Option<(i8, Option<i8>)> {
    let sep = if raw.contains('-') {
        Some('-')
    } else if raw.contains('–') {
        Some('–')
    } else {
        None
    };

    if let Some(s) = sep {
        let (left, right) = raw.split_once(s)?;
        let d1 = parse_day_number(left)?;
        let d2 = parse_day_number(right)?;
        Some((d1, Some(d2)))
    } else {
        let d1 = parse_day_number(raw)?;
        Some((d1, None))
    }
}

fn parse_day_number(raw: &str) -> Option<i8> {
    let lower = raw.trim_end_matches(',').to_ascii_lowercase();
    let digits = lower
        .strip_suffix("st")
        .or_else(|| lower.strip_suffix("nd"))
        .or_else(|| lower.strip_suffix("rd"))
        .or_else(|| lower.strip_suffix("th"))
        .unwrap_or(&lower);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let day: i8 = digits.parse().ok()?;
    (1..=31).contains(&day).then_some(day)
}

fn resolve_month_day(ref_date: Date, month: i8, day: i8) -> Option<Date> {
    let y = ref_date.year();
    if let Ok(d) = Date::new(y, month, day) {
        if d >= ref_date {
            return Some(d);
        }
    }
    if let Ok(next_d) = Date::new(y + 1, month, day) {
        return Some(next_d);
    }
    None
}

fn resolve_day_after(start: Date, month: i8, end_day: i8) -> Option<Date> {
    if let Ok(d) = Date::new(start.year(), month, end_day) {
        if d >= start {
            return Some(d);
        }
    }
    Date::new(start.year() + 1, month, end_day).ok()
}

fn parse_iso_or_slash_date(raw: &str, ref_date: Date) -> Option<Date> {
    if raw.len() == 10 && raw.as_bytes()[4] == b'-' && raw.as_bytes()[7] == b'-' {
        return raw.parse::<Date>().ok();
    }
    if raw.contains('/') {
        let parts: Vec<&str> = raw.split('/').collect();
        if parts.len() == 2 {
            let m: i8 = parts[0].parse().ok()?;
            let d: i8 = parts[1].parse().ok()?;
            if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
                return None;
            }
            return resolve_month_day(ref_date, m, d);
        } else if parts.len() == 3 {
            let m: i8 = parts[0].parse().ok()?;
            let d: i8 = parts[1].parse().ok()?;
            let y: i16 = parts[2].parse().ok()?;
            return Date::new(y, m, d).ok();
        }
    }
    None
}

fn parse_reference_local(raw: &str, tz: &TimeZone) -> Result<DateTime, CoreError> {
    let trimmed = raw.trim();
    if let Ok(dt) = trimmed.parse::<DateTime>() {
        return Ok(dt);
    }
    if let Ok(d) = trimmed.parse::<Date>() {
        return Ok(d.at(9, 0, 0, 0));
    }
    if let Ok(ts) = trimmed.parse::<Timestamp>() {
        return Ok(ts.to_zoned(tz.clone()).datetime());
    }
    Err(CoreError::InvalidDateTime(format!(
        "invalid reference_local: {raw}"
    )))
}

fn deterministic_draft_id(input: &str, reference_local: &str, view_tz: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let prime: u64 = 0x0100_0000_01b3;
    for chunk in [input.as_bytes(), b"\xff", reference_local.as_bytes(), b"\xff", view_tz.as_bytes()] {
        for &b in chunk {
            hash ^= b as u64;
            hash = hash.wrapping_mul(prime);
        }
    }
    format!("draft-{hash:016x}")
}

fn format_hhmm(t: Time) -> String {
    format!("{:02}:{:02}", t.hour(), t.minute())
}

fn format_duration_label(mins: u32) -> String {
    if mins.is_multiple_of(60) {
        format!("{}h", mins / 60)
    } else {
        format!("{mins}m")
    }
}

fn build_summary(draft: &CalendarItem, view_tz: &str) -> String {
    let kind_label = match draft.kind {
        ItemKind::Event => "Event",
        ItemKind::Task => "Task",
        ItemKind::TbdDraft => "TBD Draft",
        ItemKind::Context => "Context",
    };

    let time_part = match &draft.time_mode {
        TimeMode::Unscheduled => "Unscheduled".to_string(),
        TimeMode::AllDay {
            start_date,
            end_date,
        } => {
            if start_date == end_date {
                format!("All day · {start_date}")
            } else {
                format!("{start_date} – {end_date}")
            }
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            ..
        } => {
            let s = start_local.get(..16).unwrap_or(start_local);
            let e = end_local.get(11..16).unwrap_or(end_local);
            format!("{s}–{e} (Floating)")
        }
        TimeMode::FixedUtc { start_utc, end_utc } => {
            if let (Ok(st), Ok(et), Ok(tz)) = (
                start_utc.parse::<Timestamp>(),
                end_utc.parse::<Timestamp>(),
                TimeZone::get(view_tz),
            ) {
                let sz = st.to_zoned(tz.clone());
                let ez = et.to_zoned(tz);
                format!(
                    "{} {:02}:{:02}–{:02}:{:02}",
                    sz.date(),
                    sz.hour(),
                    sz.minute(),
                    ez.hour(),
                    ez.minute()
                )
            } else {
                format!("{start_utc}–{end_utc}")
            }
        }
    };

    let mut buffer_parts = Vec::new();
    if draft.buffers.prep_min > 0 {
        buffer_parts.push(format!("+{}m prep", draft.buffers.prep_min));
    }
    if draft.buffers.travel_min > 0 {
        buffer_parts.push(format!("+{}m travel", draft.buffers.travel_min));
    }
    if draft.buffers.recovery_min > 0 {
        buffer_parts.push(format!("+{}m recovery", draft.buffers.recovery_min));
    }

    if buffer_parts.is_empty() {
        format!("{kind_label} · {time_part}")
    } else {
        format!("{kind_label} · {time_part} ({})", buffer_parts.join(", "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_test_5_required_quick_add_cases() {
        // Reference: Monday 2026-04-06T09:00:00 in America/Los_Angeles
        let ref_local = "2026-04-06T09:00:00";
        let tz = "America/Los_Angeles";

        // 1. "Dentist Thu 2pm 1h +25m drive floating"
        let dentist = parse_quick_add("Dentist Thu 2pm 1h +25m drive floating", ref_local, tz).unwrap();
        assert_eq!(dentist.draft.title, "Dentist");
        assert_eq!(dentist.draft.kind, ItemKind::Event);
        assert_eq!(dentist.draft.buffers.travel_min, 25);
        assert_eq!(dentist.draft.buffers.prep_min, 0);
        assert_eq!(dentist.draft.buffers.recovery_min, 0);
        assert_eq!(
            dentist.draft.time_mode,
            TimeMode::FloatingLocal {
                start_local: "2026-04-09T14:00:00".to_string(),
                end_local: "2026-04-09T15:00:00".to_string(),
                origin_tz: Some("America/Los_Angeles".to_string()),
            }
        );

        // 2. "tbd Dinner with Sam next week"
        let tbd = parse_quick_add("tbd Dinner with Sam next week", ref_local, tz).unwrap();
        assert_eq!(tbd.draft.title, "Dinner with Sam");
        assert_eq!(tbd.draft.kind, ItemKind::TbdDraft);
        assert_eq!(tbd.draft.time_mode, TimeMode::Unscheduled);
        assert!(tbd
            .tokens
            .iter()
            .any(|t| t.kind == ParsedTokenKind::Date && t.raw == "next week"));

        // 3. "task Finish lab report 45m tomorrow 10am"
        let task =
            parse_quick_add("task Finish lab report 45m tomorrow 10am", ref_local, tz).unwrap();
        assert_eq!(task.draft.title, "Finish lab report");
        assert_eq!(task.draft.kind, ItemKind::Task);
        // 2026-04-07 10:00..10:45 America/Los_Angeles (PDT, UTC-7) => 17:00..17:45Z
        assert_eq!(
            task.draft.time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-04-07T17:00:00Z".to_string(),
                end_utc: "2026-04-07T17:45:00Z".to_string(),
            }
        );
    }

    #[test]
    fn nlp_ranges_dates_buffers_context_and_location() {
        let ref_local = "2026-04-06T09:00:00";
        let tz = "UTC";

        // Time range + Dec 18 + recovery + prep + location
        let r1 = parse_quick_add(
            "Board Sync Dec 18 2pm-3:30pm +15m prep -15m recovery @ Tokyo Office",
            ref_local,
            tz,
        )
        .unwrap();
        assert_eq!(r1.draft.title, "Board Sync");
        assert_eq!(r1.draft.location, "Tokyo Office");
        assert_eq!(r1.draft.buffers.prep_min, 15);
        assert_eq!(r1.draft.buffers.recovery_min, 15);
        assert_eq!(
            r1.draft.time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-12-18T14:00:00Z".to_string(),
                end_utc: "2026-12-18T15:30:00Z".to_string(),
            }
        );

        // MM/DD + short range 2-3:30pm + 1.5h fallback
        let r2 = parse_quick_add("Coffee 12/18 2-3:30pm @BlueBottle", ref_local, tz).unwrap();
        assert_eq!(r2.draft.title, "Coffee");
        assert_eq!(r2.draft.location, "BlueBottle");
        assert_eq!(
            r2.draft.time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-12-18T14:00:00Z".to_string(),
                end_utc: "2026-12-18T15:30:00Z".to_string(),
            }
        );

        // Context ribbon: trip: Kyoto Sprint May 10-14
        let ctx = parse_quick_add("trip: Kyoto Sprint May 10-14", ref_local, tz).unwrap();
        assert_eq!(ctx.draft.kind, ItemKind::Context);
        assert_eq!(ctx.draft.title, "Kyoto Sprint");
        assert_eq!(
            ctx.draft.time_mode,
            TimeMode::AllDay {
                start_date: "2026-05-10".to_string(),
                end_date: "2026-05-14".to_string(),
            }
        );

        // Unscheduled task without date or time
        let unsched_task = parse_quick_add("task Buy matcha", ref_local, tz).unwrap();
        assert_eq!(unsched_task.draft.kind, ItemKind::Task);
        assert_eq!(unsched_task.draft.title, "Buy matcha");
        assert_eq!(unsched_task.draft.time_mode, TimeMode::Unscheduled);

        // Fractional duration 1.5h
        let dur = parse_quick_add("Deep Work 1.5h 14:30", ref_local, tz).unwrap();
        assert_eq!(
            dur.draft.time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-04-06T14:30:00Z".to_string(),
                end_utc: "2026-04-06T16:00:00Z".to_string(),
            }
        );
    }

    #[test]
    fn nlp_unicode_live_partial_blank_and_camel_case_json() {
        // Blank input does not error
        let blank = parse_quick_add("   ", "2026-04-06T09:00:00", "Asia/Tokyo").unwrap();
        assert_eq!(blank.draft.title, "");
        assert_eq!(blank.draft.time_mode, TimeMode::Unscheduled);
        assert!(blank.tokens.is_empty());
        assert_eq!(blank.summary, "Type an event, task, or TBD draft");

        // Multi-byte Unicode (Kanji + emoji) and partial typing never panics & indices align cleanly
        let unicode_inputs = [
            "時空 ✦ Design Sync tomorrow 10:00 +",
            "🍣 Dinner @東京駅 7pm local",
            "1:1 with Kenji @",
            "tbd",
        ];
        for raw in unicode_inputs {
            let parsed = parse_quick_add(raw, "2026-04-06T09:30:00Z", "Asia/Tokyo").unwrap();
            for tok in &parsed.tokens {
                assert_eq!(&raw[tok.start_index..tok.end_index], tok.raw);
            }
        }

        // Verify deterministic draft ID & camelCase JSON serialization
        let p1 = parse_quick_add("Dentist Thu 2pm 1h +25m drive floating", "2026-04-06", "UTC").unwrap();
        let p2 = parse_quick_add("Dentist Thu 2pm 1h +25m drive floating", "2026-04-06", "UTC").unwrap();
        assert_eq!(p1.draft.id, p2.draft.id);
        assert!(p1.draft.id.starts_with("draft-"));

        let val = serde_json::to_value(&p1).unwrap();
        assert!(val["draft"].is_object());
        assert!(val["tokens"].is_array());
        assert!(val["tokens"][0]["startIndex"].is_number());
        assert!(val["tokens"][0]["endIndex"].is_number());
        assert_eq!(val["tokens"][0]["kind"], "title");
        let roundtrip: ParsedQuickAdd = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip, p1);
    }

    #[test]
    fn qa_nlp_adversarial_edge_cases_and_e2e_engine_projection() {
        use crate::commands::Command;
        use crate::engine::TokizoraEngine;
        use crate::model::QuietHoursConfig;

        // 1. Trailing `tbd` keyword
        let trailing_tbd =
            parse_quick_add("Dinner with Sam tbd", "2026-04-06T09:00", "America/Los_Angeles")
                .unwrap();
        assert_eq!(trailing_tbd.draft.kind, ItemKind::TbdDraft);
        assert_eq!(trailing_tbd.draft.title, "Dinner with Sam");
        assert_eq!(trailing_tbd.draft.time_mode, TimeMode::Unscheduled);

        // 2. `trip` / `context` at start without colon vs `trip` in middle of title
        let trip_no_colon =
            parse_quick_add("trip Kyoto Sprint May 10-14", "2026-04-06T09:00", "UTC").unwrap();
        assert_eq!(trip_no_colon.draft.kind, ItemKind::Context);
        assert_eq!(trip_no_colon.draft.title, "Kyoto Sprint");
        assert_eq!(
            trip_no_colon.draft.time_mode,
            TimeMode::AllDay {
                start_date: "2026-05-10".to_string(),
                end_date: "2026-05-14".to_string(),
            }
        );

        let ctx_no_colon =
            parse_quick_add("context Q2 Launch", "2026-04-06T09:00", "UTC").unwrap();
        assert_eq!(ctx_no_colon.draft.kind, ItemKind::Context);
        assert_eq!(ctx_no_colon.draft.title, "Q2 Launch");

        let mid_trip =
            parse_quick_add("Road trip tomorrow 2pm", "2026-04-06T09:00", "UTC").unwrap();
        assert_eq!(mid_trip.draft.kind, ItemKind::Event);
        assert_eq!(mid_trip.draft.title, "Road trip");

        // 3. Buffer synonyms: -15m buffer, +20m train, +15m bike
        let bufs = parse_quick_add(
            "Summit tomorrow 10am +20m train +15m bike -15m buffer",
            "2026-04-06T09:00",
            "UTC",
        )
        .unwrap();
        assert_eq!(bufs.draft.title, "Summit");
        assert_eq!(bufs.draft.buffers.travel_min, 35);
        assert_eq!(bufs.draft.buffers.recovery_min, 15);

        // 4. DST spring-forward gap in America/Los_Angeles (2026-03-08 02:00 -> 03:00)
        for input in [
            "Flight 2026-03-08 2:30am",
            "Flight 2026-03-08 2:30am 30m",
            "Flight 2026-03-08 2:30am-3:00am",
        ] {
            let parsed = parse_quick_add(input, "2026-03-01T09:00", "America/Los_Angeles")
                .expect("DST gap should not error");
            let mut engine = TokizoraEngine::new();
            engine
                .apply(
                    Command::CreateItem {
                        item: parsed.draft.clone(),
                    },
                    1000,
                )
                .expect("DST gap draft must pass engine validation");
        }
        let gap_30m = parse_quick_add(
            "Flight 2026-03-08 2:30am 30m",
            "2026-03-01T09:00",
            "America/Los_Angeles",
        )
        .unwrap();
        // 02:30 -> 03:30 PDT (10:30Z), +30m -> 04:00 PDT (11:00Z)
        assert_eq!(
            gap_30m.draft.time_mode,
            TimeMode::FixedUtc {
                start_utc: "2026-03-08T10:30:00Z".to_string(),
                end_utc: "2026-03-08T11:00:00Z".to_string(),
            }
        );

        // 5. Invalid time/date tokens stay gracefully as title words
        let invalid_toks = parse_quick_add(
            "Meet 13pm 25:00 Feb 30 13/45 2026-02-30",
            "2026-04-06T09:00",
            "UTC",
        )
        .unwrap();
        assert_eq!(invalid_toks.draft.title, "Meet 13pm 25:00 Feb 30 13/45 2026-02-30");
        assert!(invalid_toks
            .tokens
            .iter()
            .all(|t| t.kind == ParsedTokenKind::Title));

        // 6. End-to-end: parse_quick_add -> engine.apply(CreateItem) -> engine.project_day -> layout & buffer wings
        let parsed = parse_quick_add(
            "Dentist 2026-04-09 2pm 1h +25m drive +10m prep -15m buffer floating",
            "2026-04-06T09:00",
            "America/Los_Angeles",
        )
        .unwrap();
        let mut engine = TokizoraEngine::new();
        engine
            .apply(Command::CreateItem { item: parsed.draft }, 1000)
            .unwrap();
        let day = engine
            .project_day("2026-04-09", "Asia/Tokyo", QuietHoursConfig::default())
            .unwrap();
        assert_eq!(day.timed_items.len(), 1);
        let item = &day.timed_items[0];
        assert_eq!(item.item.title, "Dentist");
        assert!(item.is_floating);
        assert_eq!(item.start_min, 840); // 14:00 pinned in Tokyo
        assert_eq!(item.end_min, 900); // 15:00
        assert_eq!(item.effective_start_min, 805); // 14:00 - 35m
        assert_eq!(item.effective_end_min, 915); // 15:00 + 15m
        assert_eq!(item.prep_wing.unwrap().duration_min, 10);
        assert_eq!(item.travel_wing.unwrap().duration_min, 25);
        assert_eq!(item.recovery_wing.unwrap().duration_min, 15);
    }
}
