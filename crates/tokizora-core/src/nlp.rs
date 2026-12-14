use jiff::civil::{Date, DateTime, Time, Weekday};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Span, Timestamp};
use serde::{Deserialize, Serialize};

use crate::locale::{clock_text, DeviceLocale};
use crate::model::{Bucket, BucketSpan, Buffers, CalendarItem, ChecklistItem, CoreError, ItemKind, SyncState, TimeMode, WeekStart};
use crate::templates::{Named, TemplateTime};

mod find_events;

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
    Repeat,
    Location,
    /// `/name` of a template.
    Template,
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
    /// What could not be meant as typed ("2/30"), in words for the user.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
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
    /// The midnight that ends the day: "Friday midnight" is the night after Friday.
    Midnight,
}

#[derive(Debug, Clone, Copy)]
enum BufferSlot {
    Travel(u16),
    Prep(u16),
    Recovery(u16),
}

/// When the text is read, and where weeks start.
#[derive(Debug, Clone, Copy)]
struct Now {
    at: DateTime,
    week_start: WeekStart,
}

/// What one or more words mean.
struct MetadataMatch {
    consumed: usize,
    label: String,
    meaning: Meaning,
}

enum Meaning {
    Kind(ItemKind),
    Date(DateChoice),
    /// Today, at 19:00 unless a time is given.
    Tonight(Date),
    /// "in 2 hours": sets the date and the time.
    Moment(DateTime),
    Time(TimeChoice),
    Duration(u32),
    /// "this week", for a task without a day.
    Bucket(BucketSpan),
    Tentative,
    Buffer(BufferSlot),
    TimeMode(TimeModeChoice),
    AllDay,
    Repeat(Repeat),
    Until(Date),
}

struct Repeat {
    rrule: String,
    /// Named days: the first one that comes is where the series starts.
    days: Vec<Weekday>,
}

impl MetadataMatch {
    fn new(consumed: usize, label: impl Into<String>, meaning: Meaning) -> Option<Self> {
        Some(MetadataMatch { consumed, label: label.into(), meaning })
    }
}

/// Deterministically parses a natural-language quick-add string into a `CalendarItem` draft,
/// live highlight `ParsedToken` chips, and a human-readable summary.
pub fn parse_quick_add(
    input: &str,
    reference_local: &str,
    view_tz: &str,
) -> Result<ParsedQuickAdd, CoreError> {
    parse_quick_add_in(input, reference_local, view_tz, DeviceLocale::default(), None)
}

/// [`parse_quick_add`] with the first day of "next week", the clock used in labels, and a template
/// that fills in what was not typed.
pub(crate) fn parse_quick_add_in(
    input: &str,
    reference_local: &str,
    view_tz: &str,
    locale: DeviceLocale,
    template: Option<&Named<'_>>,
) -> Result<ParsedQuickAdd, CoreError> {
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let ref_dt = parse_reference_local(reference_local, &tz)?;
    let ref_date = ref_dt.date();
    let now = Now { at: ref_dt, week_start: locale.week_start };
    let draft_id = deterministic_draft_id(input, reference_local, view_tz);

    if input.trim().is_empty() {
        return Ok(ParsedQuickAdd {
            draft: empty_draft(draft_id, ItemKind::Event),
            tokens: Vec::new(),
            summary: "Type an event, task, or TBD draft".to_string(),
            warnings: Vec::new(),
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
    let mut default_time: Option<Time> = None;
    let mut all_day = false;
    let mut repeat: Option<Repeat> = None;
    let mut until: Option<Date> = None;
    let mut bucket: Option<BucketSpan> = None;
    let mut is_tentative = false;
    let mut warnings: Vec<String> = Vec::new();

    let mut idx = 0usize;
    while idx < words.len() {
        if let Some(named) = template.filter(|t| t.start == words[idx].start) {
            tokens.push(ParsedToken {
                kind: ParsedTokenKind::Template,
                raw: input[named.start..named.end].to_string(),
                label: named.template.name.clone(),
                start_index: named.start,
                end_index: named.end,
            });
            idx += words[idx..].iter().take_while(|w| w.start < named.end).count();
            continue;
        }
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
                        || match_metadata_at(&words, end_idx, now).is_some()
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

        if let Some(end_idx) = place_at(&words, idx, now).filter(|_| location.is_empty() && is_title_word[..idx].contains(&true)) {
            let place = input[words[idx + 1].start..words[end_idx - 1].end].trim_end_matches([',', '.']);
            location = place.to_string();
            tokens.push(ParsedToken {
                kind: ParsedTokenKind::Location,
                raw: input[words[idx].start..words[end_idx - 1].end].to_string(),
                label: format!("@ {place}"),
                start_index: words[idx].start,
                end_index: words[end_idx - 1].end,
            });
            idx = end_idx;
            continue;
        }

        if let Some(MetadataMatch { consumed, label, meaning }) = match_metadata_at(&words, idx, now) {
            let (start_index, end_index) = (words[idx].start, words[idx + consumed - 1].end);
            let token_kind = match meaning {
                Meaning::Kind(k) => {
                    kind = Some(k);
                    ParsedTokenKind::Kind
                }
                Meaning::Date(date) => {
                    date_choice = Some(date);
                    ParsedTokenKind::Date
                }
                Meaning::Tonight(date) => {
                    date_choice = Some(DateChoice::Single(date));
                    default_time = Some(Time::constant(19, 0, 0, 0));
                    ParsedTokenKind::Date
                }
                Meaning::Moment(at) => {
                    date_choice = Some(DateChoice::Single(at.date()));
                    time_choice = Some(TimeChoice::Single(at.time()));
                    ParsedTokenKind::Time
                }
                Meaning::Time(time) => {
                    time_choice = Some(time);
                    ParsedTokenKind::Time
                }
                Meaning::Duration(minutes) => {
                    duration_min = Some(minutes);
                    ParsedTokenKind::Duration
                }
                Meaning::Bucket(span) => {
                    bucket = Some(span);
                    ParsedTokenKind::Date
                }
                Meaning::Tentative => {
                    is_tentative = true;
                    ParsedTokenKind::Kind
                }
                Meaning::Buffer(slot) => {
                    let (total, minutes) = match slot {
                        BufferSlot::Travel(m) => (&mut buffers.travel_min, m),
                        BufferSlot::Prep(m) => (&mut buffers.prep_min, m),
                        BufferSlot::Recovery(m) => (&mut buffers.recovery_min, m),
                    };
                    *total = total.saturating_add(minutes);
                    ParsedTokenKind::Buffer
                }
                Meaning::TimeMode(mode) => {
                    time_mode_choice = Some(mode);
                    ParsedTokenKind::TimeMode
                }
                Meaning::AllDay => {
                    all_day = true;
                    ParsedTokenKind::TimeMode
                }
                Meaning::Repeat(r) => {
                    repeat = Some(r);
                    ParsedTokenKind::Repeat
                }
                Meaning::Until(date) => {
                    until = Some(date);
                    ParsedTokenKind::Date
                }
            };
            tokens.push(ParsedToken {
                kind: token_kind,
                raw: input[start_index..end_index].to_string(),
                label,
                start_index,
                end_index,
            });
            idx += consumed;
        } else {
            warnings.extend(impossible(&words, idx));
            is_title_word[idx] = true;
            idx += 1;
        }
    }

    let mut is_unscheduled = false;
    let has_day = date_choice.is_some() || time_choice.is_some() || default_time.is_some() || all_day || repeat.is_some() || until.is_some();
    let bucket = bucket.filter(|_| !has_day && kind != Some(ItemKind::Context));
    if bucket.is_some() {
        kind = kind.or(Some(ItemKind::Task));
        is_unscheduled = true;
    }
    if let Some(Named { template, .. }) = template {
        kind = kind.or(Some(template.kind));
        duration_min = duration_min.or(template.duration_min);
        for (typed, usual) in [
            (&mut buffers.prep_min, template.buffers.prep_min),
            (&mut buffers.travel_min, template.buffers.travel_min),
            (&mut buffers.recovery_min, template.buffers.recovery_min),
        ] {
            *typed = if *typed == 0 { usual } else { *typed };
        }
        if location.is_empty() {
            location = template.location.clone();
        }
        let has_time = time_choice.is_some() || default_time.is_some();
        match template.time {
            TemplateTime::Fixed => {}
            TemplateTime::Floating => time_mode_choice = time_mode_choice.or(Some(TimeModeChoice::Floating)),
            TemplateTime::AllDay => all_day |= !has_time && bucket.is_none(),
            TemplateTime::Unscheduled => {
                is_unscheduled |= !has_time && !all_day && date_choice.is_none() && repeat.is_none() && until.is_none();
            }
        }
    }
    if time_choice.is_none() && !all_day {
        time_choice = default_time.map(TimeChoice::Single);
    }
    match (&repeat, until) {
        (Some(repeat), _) => {
            // The series starts on the first of its days, or today.
            let first = repeat.days.iter().filter_map(|&d| upcoming_weekday(ref_date, d)).min();
            date_choice = date_choice.or(Some(DateChoice::Single(first.unwrap_or(ref_date))));
        }
        (None, Some(last)) => {
            let first = date_choice.map_or(ref_date, DateChoice::start_date);
            if last >= first {
                date_choice = Some(DateChoice::Range(first, last));
            }
        }
        (None, None) => {}
    }
    if date_choice.is_none() && !all_day {
        if let Some(TimeChoice::Single(t) | TimeChoice::Range(t, _)) = time_choice {
            if t < ref_dt.time() && kind != Some(ItemKind::Context) {
                warnings.push(format!("{} has already passed today. Add “tomorrow” to move it.", format_hhmm(t)));
            }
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
    let mut title = title_parts.join(" ");
    let resolved_kind = kind.unwrap_or(ItemKind::Event);

    let time_mode = resolve_time_mode(
        resolved_kind,
        date_choice,
        time_choice,
        duration_min,
        time_mode_choice,
        all_day,
        ref_dt,
        &tz,
        view_tz,
    )?;

    let mut draft = empty_draft(draft_id, resolved_kind);
    if let Some(Named { template, .. }) = template {
        if title.is_empty() {
            title = template.title.clone();
        }
        draft.notes = template.notes.clone();
        draft.color_hex = template.color_hex.clone();
        draft.alert_lead_min = template.alert_lead_min;
        draft.is_urgent = template.is_urgent;
        draft.checklist = (1..)
            .zip(&template.checklist)
            .map(|(n, label)| ChecklistItem { id: format!("{}-c{n}", draft.id), label: label.clone(), done: false })
            .collect();
    }
    draft.title = title;
    draft.location = location;
    draft.is_tentative = is_tentative;
    draft.bucket = bucket.map(|span| Bucket { span, from: ref_date.to_string() });
    draft.time_mode = if is_unscheduled { TimeMode::Unscheduled } else { time_mode };
    draft.buffers = buffers;
    if let (Some(repeat), true) = (repeat, draft.time_mode != TimeMode::Unscheduled && resolved_kind != ItemKind::Context) {
        let end = until.map(|d| format!(";UNTIL={}", d.strftime("%Y%m%d"))).unwrap_or_default();
        draft.rrule = Some(repeat.rrule + &end);
        if matches!(draft.time_mode, TimeMode::FixedUtc { .. }) {
            draft.origin_tz = Some(view_tz.to_string());
        }
    }

    let summary = clock_text(&build_summary(&draft, view_tz), locale.hour12);
    for token in tokens.iter_mut().filter(|t| !matches!(t.kind, ParsedTokenKind::Title | ParsedTokenKind::Location)) {
        token.label = clock_text(&token.label, locale.hour12);
    }
    for warning in &mut warnings {
        *warning = clock_text(warning, locale.hour12);
    }

    Ok(ParsedQuickAdd {
        draft,
        tokens,
        summary,
        warnings,
    })
}

#[allow(clippy::too_many_arguments)]
fn resolve_time_mode(
    kind: ItemKind,
    date_choice: Option<DateChoice>,
    time_choice: Option<TimeChoice>,
    duration_min: Option<u32>,
    time_mode_choice: Option<TimeModeChoice>,
    all_day: bool,
    ref_dt: DateTime,
    tz: &TimeZone,
    view_tz: &str,
) -> Result<TimeMode, CoreError> {
    let ref_date = ref_dt.date();
    // A span of days without a time covers those days, like "Conference Dec 14-18".
    let spans_days = matches!(date_choice, Some(DateChoice::Range(..))) && time_choice.is_none();
    if (all_day || spans_days) && matches!(kind, ItemKind::Event | ItemKind::Task) {
        return Ok(TimeMode::AllDay {
            start_date: date_choice.map_or(ref_date, DateChoice::start_date).to_string(),
            end_date: date_choice.map_or(ref_date, DateChoice::end_date).to_string(),
        });
    }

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
        TimeChoice::Midnight => {
            let next = date
                .tomorrow()
                .map_err(|e| CoreError::InvalidDate(format!("date overflow: {e}")))?;
            let start_dt = next.to_datetime(Time::midnight());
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
        ..Default::default()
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

/// Lowercase word without the comma people put after it.
fn word(words: &[Word<'_>], idx: usize) -> String {
    words.get(idx).map(|w| w.text.trim_end_matches(',').to_lowercase()).unwrap_or_default()
}

fn is_dash(word: &str) -> bool {
    matches!(word, "-" | "–" | "—")
}

fn match_metadata_at(words: &[Word<'_>], idx: usize, now: Now) -> Option<MetadataMatch> {
    // "at 2pm", "on Friday", "from 2 to 3pm", "for 90 min": the small word belongs to what follows.
    let small = word(words, idx);
    if matches!(small.as_str(), "at" | "on" | "from" | "for") && idx + 1 < words.len() {
        let next = match_core(words, idx + 1, now)?;
        let fits = matches!(
            (small.as_str(), &next.meaning),
            ("at" | "from", Meaning::Time(_)) | ("on" | "from", Meaning::Date(_)) | ("for", Meaning::Duration(_))
        );
        return fits.then_some(MetadataMatch { consumed: next.consumed + 1, ..next });
    }
    match_core(words, idx, now)
}

/// Where the place after "at" ends: "at Studio 4", "at the Museum of Modern Art". Only names count, so
/// "Meet at the station" stays a title; `@` takes any words.
fn place_at(words: &[Word<'_>], idx: usize, now: Now) -> Option<usize> {
    let is_look = idx > 0 && matches!(word(words, idx - 1).as_str(), "look" | "looking");
    if word(words, idx) != "at" || is_look || match_metadata_at(words, idx, now).is_some() {
        return None;
    }
    let mut i = idx + 1;
    // One past the last word that names the place; "of" and "the" only count between names.
    let mut end = None;
    while let Some(w) = words.get(i) {
        let is_name = w.text.starts_with(|c: char| c.is_alphabetic() && !c.is_lowercase());
        let is_number = end.is_some() && w.text.starts_with(|c: char| c.is_ascii_digit());
        let is_link = matches!(w.text, "the" | "of" | "de" | "la" | "&");
        if !(is_name || is_number || is_link) || match_metadata_at(words, i, now).is_some() {
            break;
        }
        i += 1;
        if !is_link {
            end = Some(i);
            if w.text.ends_with(',') {
                break;
            }
        }
    }
    end
}

fn match_core(words: &[Word<'_>], idx: usize, now: Now) -> Option<MetadataMatch> {
    let today = now.at.date();
    let first = word(words, idx);
    let second = word(words, idx + 1);

    // 1. Kind keywords/prefixes
    if let Some((kind, label)) = parse_kind_token(&first, idx == 0) {
        return MetadataMatch::new(1, label, Meaning::Kind(kind));
    }

    // 2. Buffers: (+|-)duration + keyword
    if let Some(found) = buffer_at(words, idx) {
        return Some(found);
    }

    // 3. Time modes
    match (first.as_str(), second.as_str()) {
        ("floating" | "local", _) => {
            return MetadataMatch::new(1, "Floating Local", Meaning::TimeMode(TimeModeChoice::Floating));
        }
        ("fixed" | "utc", _) => {
            return MetadataMatch::new(1, "Fixed UTC", Meaning::TimeMode(TimeModeChoice::Fixed));
        }
        ("tentative", _) => return MetadataMatch::new(1, "Tentative", Meaning::Tentative),
        ("this", "week") => return MetadataMatch::new(2, "This week", Meaning::Bucket(BucketSpan::Week)),
        ("this", "month") => return MetadataMatch::new(2, "This month", Meaning::Bucket(BucketSpan::Month)),
        ("all-day", _) => return MetadataMatch::new(1, "All day", Meaning::AllDay),
        ("all", "day") => return MetadataMatch::new(2, "All day", Meaning::AllDay),
        _ => {}
    }

    // 4. Repeats, and where they end
    if let Some((consumed, label, repeat)) = repeat_at(words, idx) {
        return MetadataMatch::new(consumed, label, Meaning::Repeat(repeat));
    }
    if matches!(first.as_str(), "until" | "till") {
        let (consumed, date, _) = date_at(words, idx + 1, now)?;
        let last = date.end_date();
        return MetadataMatch::new(consumed + 1, format!("Until {last}"), Meaning::Until(last));
    }

    // 5. From now: "in 20 min", "in 3 days"
    if first == "in" {
        if let Some((consumed, minutes)) = duration_at(words, idx + 1) {
            let at = now.at.checked_add(SignedDuration::from_mins(i64::from(minutes))).ok()?;
            let at = at.date().at(at.hour(), at.minute(), 0, 0);
            return MetadataMatch::new(consumed + 1, format!("{} {}", at.date(), format_hhmm(at.time())), Meaning::Moment(at));
        }
        let count: i64 = second.parse().ok().filter(|n| (1..=999).contains(n))?;
        let span = match word(words, idx + 2).as_str() {
            "day" | "days" => Span::new().days(count),
            "week" | "weeks" => Span::new().weeks(count),
            "month" | "months" => Span::new().months(count),
            _ => return None,
        };
        let date = today.checked_add(span).ok()?;
        return MetadataMatch::new(3, date.to_string(), Meaning::Date(DateChoice::Single(date)));
    }

    // 6. Dates
    if first == "tonight" {
        return MetadataMatch::new(1, format!("Tonight ({today})"), Meaning::Tonight(today));
    }
    if let Some((consumed, date, label)) = date_at(words, idx, now) {
        return MetadataMatch::new(consumed, label, Meaning::Date(date));
    }

    // 7. Times and lengths
    if let Some((consumed, time, label)) = time_span_at(words, idx) {
        return MetadataMatch::new(consumed, label, Meaning::Time(time));
    }
    let (consumed, minutes) = duration_at(words, idx)?;
    MetadataMatch::new(consumed, format_duration_label(minutes), Meaning::Duration(minutes))
}

/// A date, or a span of days: "Dec 14-18", "Dec 28 to Jan 3".
fn date_at(words: &[Word<'_>], idx: usize, now: Now) -> Option<(usize, DateChoice, String)> {
    let today = now.at.date();
    let first = word(words, idx);
    let second = word(words, idx + 1);
    if first == "next" {
        if second == "week" {
            let start = now.week_start.week_of(today).checked_add(Span::new().days(7)).ok()?;
            let end = start.checked_add(Span::new().days(6)).ok()?;
            return Some((2, DateChoice::NextWeek(start, end), format!("Next week ({start})")));
        }
        let weekday = parse_weekday(&second)?;
        let date = next_strict_weekday(today, weekday)?;
        return Some((2, DateChoice::Single(date), format!("Next {} ({date})", weekday_short(weekday))));
    }
    if let Some(month) = parse_month(&first) {
        if let Some((day, Some(last))) = parse_day_or_range(&second) {
            let year = year_at(words, idx + 2);
            let start = resolve_month_day(today, month, day, year)?;
            let end = resolve_month_day(start, month, last, year)?;
            let consumed = 2 + usize::from(year.is_some());
            return (end >= start).then(|| (consumed, DateChoice::Range(start, end), format!("{start}..{end}")));
        }
    }

    let (consumed, start, label) = single_date_at(words, idx, today)?;
    // A second date, or only its day: "Dec 14 - 18".
    let joint = word(words, idx + consumed);
    if is_dash(&joint) || joint == "to" {
        let after = idx + consumed + 1;
        let end = single_date_at(words, after, start).map(|(n, date, _)| (n, date)).or_else(|| {
            // "Dec 14 - 18", but not "Dec 14 - 18:00" or "Dec 14 to 3 people".
            parse_month(&first)?;
            let day = parse_day_number(words.get(after)?.text).filter(|_| is_dash(&joint))?;
            let is_count = duration_at(words, after).is_some() || time_span_at(words, after).is_some();
            let date = Date::new(start.year(), start.month(), day).ok().filter(|_| !is_count)?;
            Some((1, date))
        });
        if let Some((n, end)) = end.filter(|(_, end)| *end > start) {
            return Some((consumed + 1 + n, DateChoice::Range(start, end), format!("{start}..{end}")));
        }
    }
    Some((consumed, DateChoice::Single(start), label))
}

fn single_date_at(words: &[Word<'_>], idx: usize, today: Date) -> Option<(usize, Date, String)> {
    let first = word(words, idx);
    match first.as_str() {
        "" => return None,
        "today" => return Some((1, today, format!("Today ({today})"))),
        "tomorrow" | "tmrw" => {
            let date = today.tomorrow().ok()?;
            return Some((1, date, format!("Tomorrow ({date})")));
        }
        _ => {}
    }
    if let Some(weekday) = parse_weekday(&first) {
        let date = upcoming_weekday(today, weekday)?;
        return Some((1, date, format!("{} ({date})", weekday_short(weekday))));
    }
    if let Some((month, day)) = month_and_day(words, idx) {
        let year = year_at(words, idx + 2);
        let date = resolve_month_day(today, month, day, year)?;
        return Some((2 + usize::from(year.is_some()), date, date.to_string()));
    }
    let date = parse_iso_or_slash_date(&first, today)?;
    Some((1, date, date.to_string()))
}

/// "Dec 18" or "18 Dec". Day first needs a capital, since "2 may" can be plain words.
fn month_and_day(words: &[Word<'_>], idx: usize) -> Option<(i8, i8)> {
    let (first, second) = (words.get(idx)?, words.get(idx + 1)?);
    if let Some(month) = parse_month(&word(words, idx)) {
        return Some((month, parse_day_number(second.text)?));
    }
    let day = parse_day_number(first.text)?;
    let month = parse_month(&word(words, idx + 1))?;
    second.text.starts_with(char::is_uppercase).then_some((month, day))
}

fn year_at(words: &[Word<'_>], idx: usize) -> Option<i16> {
    let text = word(words, idx);
    let year: i16 = text.parse().ok().filter(|_| text.len() == 4)?;
    (2000..=2199).contains(&year).then_some(year)
}

/// One time written as one or two words: "2pm", "14:30", "2 pm", "2:30 p.m.", "noon".
fn time_at(words: &[Word<'_>], idx: usize) -> Option<(usize, Time)> {
    let first = word(words, idx);
    let half = match word(words, idx + 1).as_str() {
        "am" | "a.m." | "a.m" => "am",
        "pm" | "p.m." | "p.m" => "pm",
        _ => "",
    };
    if !half.is_empty() {
        if let Some(time) = parse_single_time(&format!("{first}{half}")) {
            return Some((2, time));
        }
    }
    parse_single_time(&first).map(|time| (1, time))
}

fn time_span_at(words: &[Word<'_>], idx: usize) -> Option<(usize, TimeChoice, String)> {
    let range = |consumed: usize, (a, b): (Time, Time)| {
        (consumed, TimeChoice::Range(a, b), format!("{}–{}", format_hhmm(a), format_hhmm(b)))
    };
    let first = word(words, idx);
    let half = word(words, idx + 1).replace('.', "");
    if matches!(half.as_str(), "am" | "pm") {
        // "2-3 pm"
        if let Some(found) = parse_time_range(&format!("{first}{half}")) {
            return Some(range(2, found));
        }
    }
    if let Some(found) = parse_time_range(&first) {
        return Some(range(1, found));
    }

    let start = time_at(words, idx);
    let used = start.map_or(1, |(n, _)| n);
    let joint = word(words, idx + used);
    if is_dash(&joint) || matches!(joint.as_str(), "to" | "until" | "till") {
        if let Some((n, end)) = time_at(words, idx + used + 1) {
            let written: String = (0..n).map(|i| word(words, idx + used + 1 + i).replace('.', "")).collect();
            let pair = match start {
                Some((_, start)) => Some((start, end)),
                // "2 to 3pm": the end says which half of the day.
                None => parse_time_range(&format!("{first}-{written}")),
            };
            if let Some(pair) = pair {
                return Some(range(used + 1 + n, pair));
            }
        }
    }
    let (consumed, time) = start?;
    if first == "midnight" {
        // As a name ("Midnight snack") it stays in the title.
        return (idx > 0).then(|| (1, TimeChoice::Midnight, "00:00, end of the day".to_string()));
    }
    Some((consumed, TimeChoice::Single(time), format_hhmm(time)))
}

/// A length in minutes: "45m", "1.5h", "90 min", "2 hours", "1 hr 30 min", "half an hour".
fn duration_at(words: &[Word<'_>], idx: usize) -> Option<(usize, u32)> {
    let first = word(words, idx);
    let second = word(words, idx + 1);
    match (first.as_str(), second.as_str(), word(words, idx + 2).as_str()) {
        ("half", "an", "hour") => return Some((3, 30)),
        ("an", "hour", _) => return Some((2, 60)),
        _ => {}
    }
    if let Some(minutes) = parse_duration_minutes(&first) {
        return Some((1, minutes));
    }
    let is_hours = matches!(second.as_str(), "h" | "hr" | "hrs" | "hour" | "hours");
    if !is_hours && !matches!(second.as_str(), "min" | "mins" | "minute" | "minutes") {
        return None;
    }
    let minutes = parse_duration_minutes(&format!("{first}{}", if is_hours { "h" } else { "m" }))?;
    if is_hours && matches!(word(words, idx + 3).as_str(), "min" | "mins" | "minute" | "minutes") {
        if let Some(more) = parse_duration_minutes(&format!("{}m", word(words, idx + 2))).filter(|m| *m < 60) {
            return Some((4, minutes.saturating_add(more)));
        }
    }
    Some((2, minutes))
}

fn buffer_at(words: &[Word<'_>], idx: usize) -> Option<MetadataMatch> {
    let text = words[idx].text;
    let pair = parse_buffer_pair(text, &word(words, idx + 1));
    if pair.is_some() {
        return pair;
    }
    // "+25 min drive"
    let (sign, number) = text.split_at_checked(1)?;
    let minutes = parse_duration_minutes(&format!("{number}{}", word(words, idx + 1)))?;
    let found = parse_buffer_pair(&format!("{sign}{minutes}m"), &word(words, idx + 2))?;
    Some(MetadataMatch { consumed: 3, ..found })
}

fn repeat_at(words: &[Word<'_>], idx: usize) -> Option<(usize, String, Repeat)> {
    let simple = |consumed: usize, label: &str, rrule: &str| {
        Some((consumed, label.to_string(), Repeat { rrule: rrule.to_string(), days: Vec::new() }))
    };
    const WORKDAYS: [Weekday; 5] =
        [Weekday::Monday, Weekday::Tuesday, Weekday::Wednesday, Weekday::Thursday, Weekday::Friday];
    let on_days = |consumed: usize, label: String, days: Vec<Weekday>| {
        let codes: Vec<String> = days.iter().map(|&d| weekday_short(d)[..2].to_uppercase()).collect();
        Some((consumed, label, Repeat { rrule: format!("FREQ=WEEKLY;BYDAY={}", codes.join(",")), days }))
    };
    match word(words, idx).as_str() {
        // "Weekly review" is a title; a repeat comes after one.
        "daily" if idx > 0 => return simple(1, "Every day", "FREQ=DAILY"),
        "weekly" if idx > 0 => return simple(1, "Every week", "FREQ=WEEKLY"),
        "monthly" if idx > 0 => return simple(1, "Every month", "FREQ=MONTHLY"),
        "yearly" | "annually" if idx > 0 => return simple(1, "Every year", "FREQ=YEARLY"),
        "weekdays" if idx > 0 => return on_days(1, "Every weekday".to_string(), WORKDAYS.to_vec()),
        "every" => {}
        _ => return None,
    }
    let next = word(words, idx + 1);
    match next.as_str() {
        "day" => return simple(2, "Every day", "FREQ=DAILY"),
        "week" => return simple(2, "Every week", "FREQ=WEEKLY"),
        "month" => return simple(2, "Every month", "FREQ=MONTHLY"),
        "year" => return simple(2, "Every year", "FREQ=YEARLY"),
        "weekday" => return on_days(2, "Every weekday".to_string(), WORKDAYS.to_vec()),
        _ => {}
    }
    let interval = if next == "other" { Some(2) } else { next.parse::<u16>().ok().filter(|n| (2..=99).contains(n)) };
    if let Some(n) = interval {
        let (unit, freq) = match word(words, idx + 2).trim_end_matches('s') {
            "day" => ("days", "DAILY"),
            "week" => ("weeks", "WEEKLY"),
            "month" => ("months", "MONTHLY"),
            "year" => ("years", "YEARLY"),
            _ => return None,
        };
        return simple(3, &format!("Every {n} {unit}"), &format!("FREQ={freq};INTERVAL={n}"));
    }
    // "every Mon, Wed and Fri", "every Mon/Wed"
    let mut days: Vec<Weekday> = Vec::new();
    let mut at = idx + 1;
    loop {
        let found: Option<Vec<Weekday>> = word(words, at).split('/').map(|d| parse_weekday(d.trim_end_matches('s'))).collect();
        let Some(found) = found else { break };
        days.extend(found);
        at += 1;
        if matches!(word(words, at).as_str(), "and" | "&") && parse_weekday(word(words, at + 1).trim_end_matches('s')).is_some() {
            at += 1;
        }
    }
    if days.is_empty() {
        return None;
    }
    days.sort_by_key(|d| d.to_monday_zero_offset());
    days.dedup();
    let names: Vec<&str> = days.iter().map(|&d| weekday_short(d)).collect();
    on_days(at - idx, format!("Every {}", names.join(", ")), days)
}

/// Words that look like a date or time but cannot be one. They stay in the title.
fn impossible(words: &[Word<'_>], idx: usize) -> Option<String> {
    let text = word(words, idx);
    let next = words.get(idx + 1);
    let number = |s: &str| s.parse::<u16>().ok().filter(|_| s.len() <= 2 && s.bytes().all(|b| b.is_ascii_digit()));
    if let (Some(_), Some(day)) = (parse_month(&text), next.and_then(|w| number(w.text.trim_end_matches(',')))) {
        // "Mar 45" may be a name; "Feb 30" is a slip.
        return (29..=31).contains(&day).then(|| format!("There is no {} {day}, so it stays in the title.", capitalized(&text)));
    }
    let is_date = match text.split('/').collect::<Vec<_>>().as_slice() {
        [m, d] | [m, d, _] => number(m).is_some_and(|m| (1..=12).contains(&m)) && number(d).is_some_and(|d| (29..=31).contains(&d)),
        _ => text.len() == 10 && text.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }),
    };
    if is_date {
        return Some(format!("{text} isn’t a real date, so it stays in the title."));
    }
    let clock = text.strip_suffix("am").or_else(|| text.strip_suffix("pm"));
    let is_time = match text.split_once(':') {
        Some((h, m)) => number(h.trim_start_matches('0')).is_some_and(|h| h < 30) && m.len() == 2 && number(m).is_some(),
        None => clock.is_some_and(|h| number(h).is_some()),
    };
    is_time.then(|| format!("{text} isn’t a time, so it stays in the title."))
}

fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default()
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
    let (slot, label) = match (first, kw.as_str()) {
        ('+', "drive" | "travel" | "commute" | "transit" | "walk" | "train" | "bike") => {
            (BufferSlot::Travel(clamped), format!("+{clamped}m {kw}"))
        }
        ('+', "prep" | "prepare") => (BufferSlot::Prep(clamped), format!("+{clamped}m prep")),
        ('+' | '-', "recovery" | "decompress" | "after" | "buffer") => {
            (BufferSlot::Recovery(clamped), format!("{first}{clamped}m recovery"))
        }
        _ => return None,
    };
    MetadataMatch::new(2, label, Meaning::Buffer(slot))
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

    for suffix in ["minutes", "minute", "mins", "min", "m"] {
        if let Some(num_str) = lower.strip_suffix(suffix) {
            if !num_str.is_empty() && num_str.bytes().all(|b| b.is_ascii_digit()) {
                let val: u32 = num_str.parse().ok()?;
                return (val > 0).then_some(val);
            }
        }
    }

    for suffix in ["hours", "hour", "hrs", "hr", "h"] {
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
    match lower.as_str() {
        "noon" => return Some(Time::constant(12, 0, 0, 0)),
        "midnight" => return Some(Time::midnight()),
        _ => {}
    }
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

/// The next time this day comes, from `from` on, or exactly the year that was typed. Looks some
/// years ahead, because 29 February is not in every one.
fn resolve_month_day(from: Date, month: i8, day: i8, year: Option<i16>) -> Option<Date> {
    if let Some(year) = year {
        return Date::new(year, month, day).ok();
    }
    (0..=8).filter_map(|n| Date::new(from.year() + n, month, day).ok()).find(|d| *d >= from)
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
            return resolve_month_day(ref_date, m, d, None);
        } else if parts.len() == 3 {
            let m: i8 = parts[0].parse().ok()?;
            let d: i8 = parts[1].parse().ok()?;
            let y: i16 = parts[2].parse().ok()?;
            let y = if parts[2].len() == 2 { y + 2000 } else { y };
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
        TimeMode::Unscheduled => match draft.bucket.as_ref().map(|b| b.span) {
            Some(BucketSpan::Week) => "This week",
            Some(BucketSpan::Month) => "This month",
            None => "Unscheduled",
        }
        .to_string(),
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

    let repeats = if draft.rrule.is_some() { " · repeats" } else { "" };
    if buffer_parts.is_empty() {
        format!("{kind_label} · {time_part}{repeats}")
    } else {
        format!("{kind_label} · {time_part} ({}){repeats}", buffer_parts.join(", "))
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
