//! One damaged item must not take the rest of the calendar with it.

use serde_json::{json, Value};
use tokizora_core::{CalendarItem, Command, EngineSnapshot, ExportIcsOptions, FindTimeOptions, QuietHoursConfig, TokizoraEngine};

const NOW: i64 = 1_775_822_400_000; // 2026-04-10T12:00:00Z

fn item(id: &str, time: Value, extra: Value) -> Value {
    let mut item = json!({"id": id, "kind": "event", "title": format!("Item {id}"), "timeMode": time, "syncState": "localOnly"});
    item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    item
}

fn local(start: &str, end: &str) -> Value {
    json!({"kind": "floatingLocal", "startLocal": start, "endLocal": end})
}

fn fixed(start: &str, end: &str) -> Value {
    json!({"kind": "fixedUtc", "startUtc": start, "endUtc": end})
}

fn engine(items: Vec<Value>) -> TokizoraEngine {
    let snapshot: EngineSnapshot = serde_json::from_value(json!({"version": 1, "items": items})).unwrap();
    TokizoraEngine::from_snapshot(snapshot)
}

fn damaged() -> Vec<Value> {
    let day = "2026-04-10T10:00:00";
    vec![
        item("local-text", local("next Tuesday", day), json!({"countdown": true})),
        item("local-swapped", local("2026-04-10T12:00:00", day), json!({})),
        item("utc-text", fixed("", "2026-04-10T10:00:00Z"), json!({})),
        item("utc-swapped", fixed("2026-04-10T12:00:00Z", "2026-04-10T10:00:00Z"), json!({})),
        item("day-text", json!({"kind": "allDay", "startDate": "2026-02-30", "endDate": "2026-04-10"}), json!({})),
        item("day-swapped", json!({"kind": "allDay", "startDate": "2026-04-11", "endDate": "2026-04-10"}), json!({"kind": "context"})),
        item("rule", local("2026-04-10T09:00:00", day), json!({"rrule": "FREQ=SOMETIMES", "countdown": true})),
        item("rule-start", local("soon", day), json!({"rrule": "FREQ=DAILY"})),
        item("rule-zone", fixed("2026-04-10T09:00:00Z", "2026-04-10T10:00:00Z"), json!({"rrule": "FREQ=DAILY", "originTz": "Mars/Olympus"})),
        item("rule-unscheduled", json!({"kind": "unscheduled"}), json!({"rrule": "FREQ=DAILY"})),
        item("daily::2026-04-10T15:00:00", local("??", "??"), json!({"recurrenceMasterId": "daily", "originalStartUtc": "2026-04-10T15:00:00"})),
    ]
}

fn sound() -> Vec<Value> {
    vec![
        item("lunch", local("2026-04-10T12:30:00", "2026-04-10T13:30:00"), json!({"countdown": true})),
        item("call", fixed("2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z"), json!({})),
        item("daily", local("2026-04-08T15:00:00", "2026-04-08T15:30:00"), json!({"rrule": "FREQ=DAILY"})),
        item("holiday", json!({"kind": "allDay", "startDate": "2026-04-10", "endDate": "2026-04-10"}), json!({})),
    ]
}

/// Both together, the damaged ones first and in between.
fn mixed() -> TokizoraEngine {
    let (mut bad, good) = (damaged(), sound());
    let rest = bad.split_off(5);
    engine(bad.into_iter().chain(good).chain(rest).collect())
}

#[test]
fn a_day_and_a_week_show_everything_but_the_damaged_items() {
    let app = mixed();
    let day = app.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    let titles: Vec<&str> = day.timed_items.iter().map(|t| t.item.title.as_str()).collect();
    // The damaged change to today's "daily" is left out alone; the other days of the series stay.
    assert_eq!(titles, ["Item lunch", "Item call"]);
    assert_eq!(day.all_day_items.len(), 1);
    assert!(day.context_ribbons.is_empty());

    let week = app.project_range("2026-04-06", "2026-04-12", "Asia/Tokyo", QuietHoursConfig::default()).unwrap();
    let dailies = week.days.iter().flat_map(|d| &d.timed_items).filter(|t| t.item.title == "Item daily").count();
    assert_eq!(dailies, 4, "8, 9, 11 and 12 April");
}

#[test]
fn a_day_without_repeating_items_is_as_forgiving() {
    let app = engine(vec![damaged().remove(0), sound().remove(0)]);
    let day = app.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(day.timed_items.len(), 1);
}

#[test]
fn damaged_items_are_listed_with_the_reason() {
    let mut app = mixed();
    let mut ids: Vec<String> = app.unreadable_items().into_iter().map(|u| u.id).collect();
    ids.sort();
    let mut expected: Vec<String> = damaged().iter().map(|i| i["id"].as_str().unwrap().to_string()).collect();
    expected.sort();
    assert_eq!(ids, expected);

    let answer: Value = serde_json::from_str(&app.dispatch_json(r#"{"method":"listUnreadable"}"#, NOW).unwrap()).unwrap();
    assert_eq!(answer[0]["title"], "Item local-text");
    assert!(answer[0]["reason"].as_str().unwrap().contains("next Tuesday"));
    assert!(engine(sound()).unreadable_items().is_empty());
}

#[test]
fn a_damaged_item_can_be_repaired_or_deleted_and_that_undone() {
    let mut app = mixed();
    let count = app.unreadable_items().len();
    let mut item: CalendarItem = app.get_item("local-text").unwrap().clone();
    item.time_mode = serde_json::from_value(local("2026-04-10T08:00:00", "2026-04-10T09:00:00")).unwrap();
    app.apply(Command::UpdateItem { item }, NOW).unwrap();
    for id in ["rule", "daily::2026-04-10T15:00:00"] {
        app.apply(Command::RemoveItem { item_id: id.to_string(), occurrence: None, view_tz: "UTC".into() }, NOW).unwrap();
    }
    assert_eq!(app.unreadable_items().len(), count - 3);
    for _ in 0..3 {
        app.undo(NOW).unwrap();
    }
    assert_eq!(app.export_snapshot().items, mixed().export_snapshot().items);
}

#[test]
fn everything_else_that_reads_the_calendar_carries_on() {
    let mut app = mixed();
    assert_eq!(app.countdowns("UTC", 10, NOW).unwrap().len(), 1);
    assert!(app.search("item", "UTC", 50, NOW).unwrap().iter().any(|h| h.item.id == "call"));
    assert!(app.search("local-text", "UTC", 50, NOW).unwrap()[0].date.is_none());
    assert!(!app.life_log("item", "UTC", 50, NOW).unwrap().last.is_empty());
    assert!(!app.find_time(&FindTimeOptions::default(), "UTC", NOW).unwrap().is_empty());
    app.upcoming_alerts("UTC", 10, 2, NOW).unwrap();
    app.project_year(2026, "UTC", None).unwrap();
    app.insights("2026-04-06", "2026-04-12", "UTC").unwrap();
    app.export_backup("UTC", NOW).unwrap();

    let ics = app.export_ics(&ExportIcsOptions::default(), "UTC", NOW).unwrap();
    assert_eq!(ics.count, 4);
    assert_eq!(ics.text.matches("BEGIN:VEVENT").count(), 4);
    assert_eq!(ics.text.matches("EXDATE").count(), 1);

    let moved = app.bulk_shift_remaining("2026-04-10", 0, 15, "UTC", NOW).unwrap();
    assert_eq!(moved.affected_ids, ["lunch", "call"]);
}

#[test]
fn a_date_or_zone_asked_for_that_makes_no_sense_is_still_an_error() {
    let app = mixed();
    assert!(app.project_day("2026-02-30", "UTC", QuietHoursConfig::default()).is_err());
    assert!(app.project_day("2026-04-10", "Mars/Olympus", QuietHoursConfig::default()).is_err());
}
