//! Wording people type in Quick Add. The clock is Monday 2026-04-06 09:00 in UTC.

use tokizora_core::commands::Command;
use tokizora_core::engine::TokizoraEngine;
use tokizora_core::model::{ItemKind, TimeMode};
use tokizora_core::nlp::{parse_quick_add, ParsedQuickAdd};

fn parse(text: &str) -> ParsedQuickAdd {
    let parsed = parse_quick_add(text, "2026-04-06T09:00", "UTC").unwrap();
    for token in &parsed.tokens {
        assert_eq!(&text[token.start_index..token.end_index], token.raw, "{text}");
    }
    parsed
}

/// "title | when | rule", with times as MM-DD HH:MM.
fn read(text: &str) -> String {
    let draft = parse(text).draft;
    let when = match &draft.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            format!("{} {}–{}", &start_utc[..10], &start_utc[11..16], &end_utc[11..16])
        }
        TimeMode::AllDay { start_date, end_date } => format!("{start_date}..{end_date}"),
        other => format!("{other:?}"),
    };
    match draft.rrule {
        Some(rule) => format!("{} | {when} | {rule}", draft.title),
        None => format!("{} | {when}", draft.title),
    }
}

#[test]
fn times_as_people_write_them() {
    for (text, expected) in [
        ("Lunch tomorrow at noon", "Lunch | 2026-04-07 12:00–13:00"),
        ("Dentist Thu 2 pm 90 min", "Dentist | 2026-04-09 14:00–15:30"),
        ("Dentist Thu, 2:30 p.m. for 2 hrs", "Dentist | 2026-04-09 14:30–16:30"),
        ("Call 10:15 AM half an hour", "Call | 2026-04-06 10:15–10:45"),
        ("Workshop 1pm 1 hr 30 min", "Workshop | 2026-04-06 13:00–14:30"),
        ("Sync from 2 to 3pm", "Sync | 2026-04-06 14:00–15:00"),
        ("Sync 11 to 1:30 pm", "Sync | 2026-04-06 11:00–13:30"),
        ("Sync 2-3 pm", "Sync | 2026-04-06 14:00–15:00"),
        ("Gala 9pm to midnight", "Gala | 2026-04-06 21:00–00:00"),
        ("Fireworks Fri midnight 15m", "Fireworks | 2026-04-11 00:00–00:15"),
        ("Dinner tonight", "Dinner | 2026-04-06 19:00–20:00"),
        ("Dinner tonight 8pm", "Dinner | 2026-04-06 20:00–21:00"),
        ("Stretch in 20 min", "Stretch | 2026-04-06 09:20–10:20"),
    ] {
        assert_eq!(read(text), expected, "{text}");
    }
}

#[test]
fn dates_as_people_write_them() {
    for (text, expected) in [
        ("Wedding Jun 5 2027 3pm", "Wedding | 2027-06-05 15:00–16:00"),
        ("Wedding June 5th, 2027 3pm", "Wedding | 2027-06-05 15:00–16:00"),
        ("Wedding 5 Jun 2027 3pm", "Wedding | 2027-06-05 15:00–16:00"),
        ("Wedding 6/5/27 3pm", "Wedding | 2027-06-05 15:00–16:00"),
        ("Leap party Feb 29 8pm", "Leap party | 2028-02-29 20:00–21:00"),
        ("Review in 3 days 10am", "Review | 2026-04-09 10:00–11:00"),
        ("Conference Dec 14-18", "Conference | 2026-12-14..2026-12-18"),
        ("Conference Dec 14 - 18", "Conference | 2026-12-14..2026-12-18"),
        ("Ski week Dec 28 to Jan 3", "Ski week | 2026-12-28..2027-01-03"),
        ("Leave tomorrow until Friday", "Leave | 2026-04-07..2026-04-10"),
        ("Rent due Fri all day", "Rent due | 2026-04-10..2026-04-10"),
    ] {
        assert_eq!(read(text), expected, "{text}");
    }
    assert_eq!(parse("trip: Japan Dec 28 2026 to Jan 3 2027").draft.kind, ItemKind::Context);
}

#[test]
fn repeats_start_on_their_first_day_and_expand() {
    for (text, expected) in [
        ("Standup every weekday 9:30 15m", "Standup | 2026-04-06 09:30–09:45 | FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
        ("Yoga every Wed and Mon 6pm", "Yoga | 2026-04-06 18:00–19:00 | FREQ=WEEKLY;BYDAY=MO,WE"),
        ("Yoga every Tue, Thu 6pm until Apr 30", "Yoga | 2026-04-07 18:00–19:00 | FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20260430"),
        ("Rent every month May 1 all day", "Rent | 2026-05-01..2026-05-01 | FREQ=MONTHLY"),
        ("1:1 every other week Thu 2pm", "1:1 | 2026-04-09 14:00–15:00 | FREQ=WEEKLY;INTERVAL=2"),
        ("Water plants every 3 days 8pm", "Water plants | 2026-04-06 20:00–21:00 | FREQ=DAILY;INTERVAL=3"),
    ] {
        assert_eq!(read(text), expected, "{text}");
        TokizoraEngine::new().apply(Command::CreateItem { item: parse(text).draft }, 0).unwrap();
    }

    let parsed = parse_quick_add("Yoga every Tue, Thu 6pm until Apr 16", "2026-04-06T09:00", "America/New_York").unwrap();
    assert_eq!(parsed.draft.origin_tz.as_deref(), Some("America/New_York"));
    let mut app = TokizoraEngine::new();
    app.apply(Command::CreateItem { item: parsed.draft }, 0).unwrap();
    let on = |day: &str| app.project_day(day, "America/New_York", Default::default()).unwrap().timed_items.len();
    assert_eq!(["2026-04-07", "2026-04-08", "2026-04-09", "2026-04-14", "2026-04-16", "2026-04-21"].map(on), [1, 0, 1, 1, 1, 0]);
}

#[test]
fn ordinary_words_stay_in_the_title() {
    for title in [
        "Weekly review", "Daily standup", "Midnight snack", "Meet at the station", "On call", "Drinks for two",
        "Buy 2 may flowers", "Every little thing", "Dinner for 3", "Check in", "Watch 24/7", "Read 1:1 notes", "Half marathon",
    ] {
        let parsed = parse(title);
        assert_eq!(parsed.draft.title, title);
        assert_eq!(parsed.draft.rrule, None, "{title}");
        assert_eq!(parsed.warnings, Vec::<String>::new(), "{title}");
    }
}

#[test]
fn slips_are_pointed_out() {
    for (text, warning) in [
        ("Meet 2/30 5pm", "2/30 isn’t a real date, so it stays in the title."),
        ("Meet Feb 30 5pm", "There is no Feb 30, so it stays in the title."),
        ("Meet 2026-02-30 5pm", "2026-02-30 isn’t a real date, so it stays in the title."),
        ("Meet tomorrow 25:00", "25:00 isn’t a time, so it stays in the title."),
        ("Meet tomorrow 13pm", "13pm isn’t a time, so it stays in the title."),
        ("Meet 8am", "08:00 has already passed today. Add “tomorrow” to move it."),
    ] {
        assert_eq!(parse(text).warnings, [warning], "{text}");
    }
    assert!(parse("Meet today 8am").warnings.is_empty());
}

#[test]
fn spaced_buffers() {
    let buffers = parse("Dentist tomorrow 2 pm +25 min drive +10 min prep").draft.buffers;
    assert_eq!((buffers.travel_min, buffers.prep_min), (25, 10));
}

#[test]
fn a_named_place_after_at_is_the_location() {
    for (text, title, place) in [
        ("Lunch at Studio 4 tomorrow 1pm", "Lunch", "Studio 4"),
        ("Dinner at 7pm at Nobu with Sam", "Dinner with Sam", "Nobu"),
        ("Tour at the Museum of Modern Art, Friday 10am", "Tour", "the Museum of Modern Art"),
        ("Review at Studio 4 3pm", "Review", "Studio 4"),
        ("Coffee at Blue Bottle for 30 min", "Coffee", "Blue Bottle"),
        ("Coffee at 渋谷 tomorrow 10am", "Coffee", "渋谷"),
        ("Call at Friday 3pm", "Call at", ""),
        ("Meet at the station", "Meet at the station", ""),
        ("Look at Photos", "Look at Photos", ""),
        ("Arrive at", "Arrive at", ""),
        ("Lunch at Studio 4 @Shibuya", "Lunch", "Studio 4 Shibuya"),
    ] {
        let parsed = parse_quick_add(text, "2026-04-06T09:00:00", "America/Los_Angeles").unwrap();
        assert_eq!((parsed.draft.title.as_str(), parsed.draft.location.as_str()), (title, place), "{text}");
    }
}
