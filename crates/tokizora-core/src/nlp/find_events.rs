//! Events in a block of text, such as what a phone reads off a flyer or a screenshot. Every find is a
//! draft for the user to check.

use jiff::civil::{Date, Time};
use jiff::tz::TimeZone;

use super::{
    build_timed_mode, deterministic_draft_id, empty_draft, match_metadata_at, parse_reference_local, parse_weekday,
    place_at, split_words, word, DateChoice, Meaning, Now, Repeat, TimeChoice,
};
use crate::engine::TokizoraEngine;
use crate::model::{CalendarItem, CoreError, ItemKind, TimeMode};

/// A screenshot of a whole month is not a flyer.
const MAX_FOUND: usize = 30;

/// What one line of the text says.
#[derive(Default)]
struct Line {
    text: String,
    date: Option<DateChoice>,
    /// The date is only a weekday, which a full date elsewhere overrules.
    is_weekday_only: bool,
    time: Option<TimeChoice>,
    /// When the doors open, not when it begins.
    is_doors: bool,
    repeat: Option<Repeat>,
    place: Option<String>,
    /// What is left for a title.
    rest: String,
    is_blank: bool,
}

impl Line {
    fn says_when(&self) -> bool {
        self.date.is_some() || self.time.is_some() || self.repeat.is_some()
    }

    fn could_be_title(&self) -> bool {
        self.rest.chars().filter(|c| c.is_alphabetic()).count() >= 2 && !is_small_print(&self.text) && !is_greeting(&self.rest)
    }
}

impl TokizoraEngine {
    /// Drafts for the events in `text`, in the order they stand. Lines kept apart by an empty one
    /// are taken as separate notices when each has a date.
    pub fn find_events_in_text(&self, text: &str, reference_local: &str, view_tz: &str) -> Result<Vec<CalendarItem>, CoreError> {
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let now = Now { at: parse_reference_local(reference_local, &tz)?, week_start: self.week_start() };
        let lines: Vec<Line> = plain(text).lines().map(|l| read_line(l, now)).collect();

        let mut found = Vec::new();
        for (n, group) in groups(&lines).into_iter().take(MAX_FOUND).enumerate() {
            let id = deterministic_draft_id(&format!("{n}\n{text}"), reference_local, view_tz);
            found.extend(draft(id, &group, now, &tz, view_tz)?);
        }
        Ok(found)
    }
}

/// The lines of each event.
fn groups(lines: &[Line]) -> Vec<Vec<&Line>> {
    let dated = |group: &[&Line]| group.iter().any(|l| l.date.is_some() || l.repeat.is_some());
    let blocks: Vec<Vec<&Line>> = lines
        .split(|l| l.is_blank)
        .map(|block| block.iter().collect::<Vec<_>>())
        .filter(|block| !block.is_empty())
        .collect();
    if blocks.iter().filter(|b| dated(b)).count() > 1 {
        // A block without a date is a heading or small print for all of them.
        return blocks.into_iter().filter(|b| dated(b)).flat_map(|b| split_list(&b)).collect();
    }
    split_list(&blocks.concat())
}

/// One notice, or a list with a date for each entry.
fn split_list<'a>(lines: &[&'a Line]) -> Vec<Vec<&'a Line>> {
    let mut starts: Vec<usize> = Vec::new();
    let mut days: Vec<(Date, Date)> = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let Some(date) = line.date else { continue };
        let day = (date.start_date(), date.end_date());
        let is_beside_full_date = line.is_weekday_only && lines.iter().any(|l| l.date.is_some() && !l.is_weekday_only);
        if !is_beside_full_date && !days.contains(&day) {
            starts.push(i);
            days.push(day);
        }
    }
    if starts.len() < 2 {
        return if lines.iter().any(|l| l.says_when()) { vec![lines.to_vec()] } else { Vec::new() };
    }
    // The name stands beside its date, or else on the lines after or before it.
    let has_own_name = starts.iter().all(|&i| lines[i].could_be_title());
    let ends_with_name = lines[starts[starts.len() - 1] + 1..].iter().any(|l| l.could_be_title() && l.place.is_none() && !is_venue(&l.rest));
    if !has_own_name && !ends_with_name {
        let mut from = 0;
        return starts
            .iter()
            .enumerate()
            .map(|(n, &start)| {
                let next = starts.get(n + 1).copied().unwrap_or(lines.len());
                // Times and places below the date are still its own.
                let more = lines[start + 1..next].iter().take_while(|l| l.time.is_some() || l.place.is_some() || is_venue(&l.rest));
                let more = if n + 1 == starts.len() { next - start - 1 } else { more.count() };
                let group = lines[from..(start + 1 + more).min(next)].to_vec();
                from = start + 1 + more;
                group
            })
            .collect();
    }
    (0..starts.len()).map(|n| lines[starts[n]..starts.get(n + 1).copied().unwrap_or(lines.len())].to_vec()).collect()
}

fn draft(id: String, lines: &[&Line], now: Now, tz: &TimeZone, view_tz: &str) -> Result<Option<CalendarItem>, CoreError> {
    let first = |full: bool| lines.iter().filter(|l| !full || !l.is_weekday_only).find_map(|l| l.date);
    let time = lines.iter().filter(|l| !l.is_doors).find_map(|l| l.time).or_else(|| lines.iter().find_map(|l| l.time));
    let repeat = lines.iter().find_map(|l| l.repeat.as_ref());
    let today = now.at.date();
    let date = match (first(true).or_else(|| first(false)), time) {
        (Some(date), _) => date,
        (None, _) if repeat.is_some() => {
            let days = repeat.into_iter().flat_map(|r| &r.days);
            DateChoice::Single(days.filter_map(|&d| super::upcoming_weekday(today, d)).min().unwrap_or(today))
        }
        // Only a time: the next time it is that late.
        (None, Some(TimeChoice::Single(t) | TimeChoice::Range(t, _))) if t < now.at.time() => {
            DateChoice::Single(today.tomorrow().unwrap_or(today))
        }
        (None, Some(_)) => DateChoice::Single(today),
        (None, None) => return Ok(None),
    };

    let mut item = empty_draft(id, ItemKind::Event);
    item.time_mode = match (date, time) {
        (DateChoice::Single(day), Some(time)) => build_timed_mode(day, time, 60, None, tz, view_tz)?,
        _ => TimeMode::AllDay { start_date: date.start_date().to_string(), end_date: date.end_date().to_string() },
    };
    if let Some(repeat) = repeat {
        item.rrule = Some(repeat.rrule.clone());
        item.origin_tz = matches!(item.time_mode, TimeMode::FixedUtc { .. }).then(|| view_tz.to_string());
    }

    // "Lincoln School / Winter Concert": the second is what happens, the first is where.
    let names: Vec<usize> = (0..lines.len()).filter(|&i| lines[i].could_be_title()).collect();
    let title = names.iter().find(|&&i| !is_venue(&lines[i].rest)).or(names.first()).copied();
    let is_address = |i: &usize| Some(*i) != title && lines[*i].place.is_none() && has_address(&lines[*i].rest);
    let venues = || names.iter().copied().filter(|&i| Some(i) != title && lines[i].place.is_none() && is_venue(&lines[i].rest));
    // A school above the title sends the flyer; the hall below it is the place.
    let venue = venues().find(|&i| Some(i) > title).or_else(|| venues().next());
    let named = lines.iter().find_map(|l| l.place.clone()).or_else(|| venue.map(|i| lines[i].rest.clone()));
    let address = (0..lines.len()).find(is_address).map(|i| lines[i].rest.clone());
    item.title = title.map(|i| lines[i].rest.clone()).unwrap_or_default();
    item.location = match (named, address) {
        (Some(name), Some(address)) if !name.contains(&address) && !address.contains(&name) => format!("{name}, {address}"),
        (Some(name), Some(address)) if name.len() > address.len() => name,
        (Some(_), Some(address)) => address,
        (name, address) => name.or(address).unwrap_or_default(),
    };
    let used = [item.title.as_str(), item.location.as_str()];
    let notes: Vec<&str> = lines
        .iter()
        .filter(|l| !l.rest.is_empty() && !is_greeting(&l.rest) && !used.iter().any(|u| u.contains(&l.rest)) && (l.place.is_none() || is_small_print(&l.text)))
        .map(|l| l.text.as_str())
        .collect();
    item.notes = notes.join("\n");
    Ok(Some(item))
}

fn read_line(text: &str, now: Now) -> Line {
    let mut line = Line { text: text.trim().to_string(), is_blank: text.trim().is_empty(), ..Line::default() };
    let (label, text) = split_label(text.trim());
    if label == Label::Place && !text.is_empty() {
        line.place = Some(text.to_string());
        line.rest = text.to_string();
        return line;
    }
    let is_small = is_small_print(&line.text);
    let words = split_words(text);
    let mut rest: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let found = if is_small { None } else { match_metadata_at(&words, i, now) };
        let taken = match found {
            Some(m) => match m.meaning {
                Meaning::Date(date) => {
                    // "Saturday, December 19" and "Dec 19 (Sat)" are one day, and the full date names it.
                    let is_weekday = m.consumed <= 2 && is_weekday_at(&words, i, m.consumed);
                    if line.date.is_none() || (line.is_weekday_only && !is_weekday) {
                        line.date = Some(date);
                        line.is_weekday_only = is_weekday;
                    }
                    m.consumed
                }
                Meaning::Tonight(date) => {
                    line.date = line.date.or(Some(DateChoice::Single(date)));
                    line.time = line.time.or(Some(TimeChoice::Single(Time::constant(19, 0, 0, 0))));
                    m.consumed
                }
                // "The Midnight Owls", but "at noon" and "Dec 19, noon".
                Meaning::Time(_) if m.consumed == 1 && is_word_for_time(words[i].text) && line.date.is_none() && words.len() > 1 => 0,
                Meaning::Time(time) => {
                    let is_doors = rest.last().is_some_and(|w| w.to_lowercase().starts_with("door") || w.to_lowercase().starts_with("open"));
                    if line.time.is_none() || (line.is_doors && !is_doors) {
                        line.time = Some(time);
                        line.is_doors = is_doors;
                    }
                    if is_doors {
                        rest.pop();
                    }
                    m.consumed
                }
                Meaning::Repeat(repeat) => {
                    line.repeat = line.repeat.take().or(Some(repeat));
                    m.consumed
                }
                // Lengths, kinds and buffers are Quick Add's language, not a flyer's.
                _ => 0,
            },
            None => 0,
        };
        if taken > 0 {
            i += taken;
            continue;
        }
        if let Some(end) = place_at(&words, i, now).filter(|_| !is_small && line.place.is_none()) {
            let place: Vec<&str> = words[i + 1..end].iter().map(|w| w.text).collect();
            line.place = Some(place.join(" ").trim_end_matches([',', '.']).to_string());
            i = end;
            continue;
        }
        rest.push(words[i].text);
        i += 1;
    }
    // Joining words are left over between what was taken out.
    let is_joint = |w: &&str| matches!(w.to_lowercase().as_str(), "-" | "–" | "—" | "," | "/" | "&" | "and" | "on" | "at" | "from" | "@" | ":" | "(" | ")");
    let from = rest.iter().position(|w| !is_joint(w)).unwrap_or(rest.len());
    let to = rest.iter().rposition(|w| !is_joint(w)).map_or(from, |n| n + 1);
    line.rest = rest[from..to].join(" ").trim_matches([',', ':', '-', '–', ' ']).to_string();
    line
}

fn is_word_for_time(text: &str) -> bool {
    !text.contains(|c: char| c.is_ascii_digit())
}

fn is_weekday_at(words: &[super::Word<'_>], i: usize, count: usize) -> bool {
    (i..i + count).any(|n| parse_weekday(&word(words, n)).is_some())
}

#[derive(PartialEq)]
enum Label {
    Place,
    Other,
}

/// Takes a printed label ("Where:", "会場：") off the front.
fn split_label(text: &str) -> (Label, &str) {
    let Some((label, rest)) = text.split_once(':').filter(|(_, rest)| !rest.starts_with(|c: char| c.is_ascii_digit())) else {
        return (Label::Other, text.strip_prefix('@').map_or(text, str::trim));
    };
    match label.trim().to_lowercase().as_str() {
        "where" | "location" | "venue" | "place" | "address" | "会場" | "場所" => (Label::Place, rest.trim()),
        "when" | "date" | "time" | "day" | "what" | "event" | "start" | "starts" | "日時" | "日程" | "日付" | "時間" | "開演" => {
            (Label::Other, rest.trim())
        }
        _ => (Label::Other, text),
    }
}

/// Deadlines, prices and contacts: kept as notes, and their dates are not the event's.
fn is_small_print(text: &str) -> bool {
    let lower = text.to_lowercase();
    let words = [
        "rsvp", "deadline", "register by", "sign up", "tickets", "ticket", "admission", "http", "www.", "@gmail", ".com", ".org",
        "copyright", "©", "call ", "tel", "phone", "for more info", "for info", "questions", "contact", "申込", "締切", "料金", "問い合わせ", "問合せ",
    ];
    let digits = lower.chars().filter(char::is_ascii_digit).count();
    let is_phone_number = digits >= 9 && lower.chars().all(|c| c.is_ascii_digit() || " -+().".contains(c));
    lower.contains('$') || lower.contains('¥') || is_phone_number || words.iter().any(|w| lower.contains(w))
}

fn is_greeting(text: &str) -> bool {
    let lower = text.to_lowercase().replace('’', "'");
    let lower = lower.trim_matches(|c: char| !c.is_alphanumeric());
    let whole = ["please", "please join us", "join us", "join us for", "save the date", "you're invited", "you are invited", "presents", "welcome", "announcing", "free", "free entry", "all are welcome"];
    whole.contains(&lower) || lower.ends_with(" presents") || lower.ends_with(" invites you to") || lower.starts_with("you're invited to")
}

fn is_venue(text: &str) -> bool {
    const PLACES: [&str; 29] = [
        "hall", "room", "center", "centre", "theater", "theatre", "church", "school", "library", "park", "gym", "gymnasium", "auditorium",
        "stadium", "museum", "cafe", "café", "restaurant", "studio", "arena", "hotel", "station", "gallery", "university", "college", "temple", "shrine", "square", "plaza",
    ];
    let is_place = |w: &str| PLACES.contains(&w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase().as_str());
    let words: Vec<&str> = text.split_whitespace().collect();
    // "Lincoln Hall", "Room 4", but not "School play" or "Park clean-up day".
    let last = words.iter().rev().find(|w| !w.chars().any(|c| c.is_ascii_digit()));
    last.is_some_and(|w| is_place(w)) || has_address(text) || ["ホール", "会館", "公園", "体育館", "図書館", "センター"].iter().any(|p| text.ends_with(p))
}

/// "2424 N Lincoln Ave", "12 Harbour Street, Suite 4".
fn has_address(text: &str) -> bool {
    const STREETS: [&str; 18] = [
        "st", "street", "ave", "avenue", "rd", "road", "blvd", "boulevard", "dr", "drive", "ln", "lane", "way", "plaza", "square", "sq", "ct", "pkwy",
    ];
    let words: Vec<String> = text.split_whitespace().map(|w| w.trim_matches([',', '.']).to_lowercase()).collect();
    words.iter().enumerate().any(|(i, w)| {
        w.len() <= 5 && w.bytes().all(|b| b.is_ascii_digit()) && !w.is_empty() && words.iter().skip(i + 2).take(4).any(|s| STREETS.contains(&s.as_str()))
    })
}

/// Full-width and Japanese dates and times as the parser knows them, and separators as line breaks.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '０'..='９' | '：' | '／' | '（' | '）' | '－' | '，' => {
                out.push(char::from_u32(c as u32 - 0xFEE0).unwrap_or(c));
            }
            '〜' | '～' | '~' => out.push('–'),
            '|' | '•' | '●' | '・' | '★' | '☆' | '｜' => out.push('\n'),
            '\u{3000}' | '\u{a0}' | '\u{202f}' => out.push(' '),
            '\r' => {}
            _ => out.push(c),
        }
    }
    out.lines().map(japanese_line).collect::<Vec<_>>().join("\n")
}

/// `2026年12月19日(土) 午後6時半–8時` becomes `2026-12-19 18:30–20:00`.
fn japanese_line(line: &str) -> String {
    if !line.contains(['年', '月', '日', '時']) {
        return line.to_string();
    }
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    // 午後 counts for both ends of "午後6時–8時".
    let mut is_afternoon = false;
    let number_at = |i: usize| -> Option<(usize, u32)> {
        let digits: String = chars[i..].iter().take(4).take_while(|c| c.is_ascii_digit()).collect();
        digits.parse().ok().map(|n| (i + digits.len(), n))
    };
    let is = |i: usize, c: char| chars.get(i) == Some(&c);
    while i < chars.len() {
        if is(i, '午') && (is(i + 1, '後') || is(i + 1, '前')) {
            is_afternoon = is(i + 1, '後');
            i += 2;
            continue;
        }
        // The weekday in brackets says nothing more.
        if is(i, '(') && chars.get(i + 1).is_some_and(|c| "月火水木金土日祝".contains(*c)) {
            if let Some(end) = chars[i..].iter().take(8).position(|c| *c == ')') {
                i += end + 1;
                out.push(' ');
                continue;
            }
        }
        let Some((after, n)) = number_at(i) else {
            out.push(chars[i]);
            i += 1;
            continue;
        };
        let month_day = |from: usize| -> Option<(usize, u32, u32)> {
            let (at, month) = number_at(from).filter(|(at, _)| is(*at, '月'))?;
            let (at, day) = number_at(at + 1).filter(|(at, _)| is(*at, '日'))?;
            Some((at + 1, month, day))
        };
        if let Some((end, month, day)) = is(after, '年').then(|| month_day(after + 1)).flatten() {
            out.push_str(&format!(" {n:04}-{month:02}-{day:02} "));
            i = end;
        } else if let Some((end, month, day)) = month_day(i) {
            out.push_str(&format!(" {month}/{day} "));
            i = end;
        } else if is(after, '時') && n <= 24 && !is(after + 1, '間') {
            let (end, minute) = match number_at(after + 1).filter(|(at, _)| is(*at, '分')) {
                Some((at, minute)) => (at + 1, minute),
                None if is(after + 1, '半') => (after + 2, 30),
                None => (after + 1, 0),
            };
            let hour = if is_afternoon && n < 12 { n + 12 } else { n };
            let is_open_end = out.ends_with('–');
            out.push_str(&format!("{}{hour:02}:{minute:02}", if is_open_end { "" } else { " " }));
            i = end;
        } else {
            out.extend(&chars[i..after]);
            i = after;
        }
    }
    out
}
