//! Exporting to `.ics`, checked by reading the result back in.

use serde_json::json;
use tokizora_core::*;

const TZ: &str = "America/Los_Angeles";
const NOW: i64 = 1_797_100_000_000; // 2026-12-12

fn item(value: serde_json::Value) -> CalendarItem {
    serde_json::from_value(value).unwrap()
}

fn engine(items: Vec<serde_json::Value>) -> TokizoraEngine {
    let mut engine = TokizoraEngine::new();
    for value in items {
        engine.apply(Command::CreateItem { item: item(value) }, NOW).unwrap();
    }
    engine
}

fn shown(engine: &TokizoraEngine, from: &str, to: &str, tz: &str) -> Vec<String> {
    let range = engine.project_range(from, to, tz, QuietHoursConfig::default()).unwrap();
    let mut out = Vec::new();
    for day in range.days {
        for t in day.timed_items {
            let b = t.item.buffers;
            out.push(format!("{} {}-{} {} {}/{}/{}", day.date, t.start_label, t.end_label, t.item.title, b.prep_min, b.travel_min, b.recovery_min));
        }
        for i in day.all_day_items.iter().chain(&day.context_ribbons) {
            out.push(format!("{} all day {} {:?}", day.date, i.title, i.kind));
        }
    }
    out
}

fn everything() -> TokizoraEngine {
    let mut engine = engine(vec![
        json!({"id":"a","kind":"event","title":"Lunch; with, Mei \\ 🍜","notes":"Line one\nLine two","location":"Café, 2nd floor",
               "timeMode":{"kind":"fixedUtc","startUtc":"2026-12-12T20:00:00Z","endUtc":"2026-12-12T21:00:00Z"},
               "buffers":{"prepMin":5,"travelMin":25,"recoveryMin":0},"colorHex":"#E684A7"}),
        json!({"id":"s","kind":"event","title":"Standup","rrule":"FREQ=DAILY;UNTIL=20261220T170000Z","originTz":TZ,
               "timeMode":{"kind":"fixedUtc","startUtc":"2026-12-07T17:00:00Z","endUtc":"2026-12-07T17:15:00Z"}}),
        json!({"id":"f","kind":"event","title":"Shrine walk","rrule":"FREQ=WEEKLY;BYDAY=MO,WE",
               "timeMode":{"kind":"floatingLocal","startLocal":"2026-12-07T08:00:00","endLocal":"2026-12-07T09:30:00"}}),
        json!({"id":"k","kind":"context","title":"Kyoto","timeMode":{"kind":"allDay","startDate":"2026-12-11","endDate":"2026-12-15"}}),
        json!({"id":"b","kind":"event","title":"Birthday","rrule":"FREQ=YEARLY","timeMode":{"kind":"allDay","startDate":"2026-12-12","endDate":"2026-12-12"}}),
        json!({"id":"t","kind":"task","title":"Book tickets","isCompleted":true,"checklist":[{"id":"c","label":"Seats, window","done":true}],"timeMode":{"kind":"unscheduled"}}),
        json!({"id":"d","kind":"tbdDraft","title":"Dinner with Sam","timeMode":{"kind":"unscheduled"}}),
    ]);
    // One standup moved, one cancelled.
    for (key, time, cancelled) in [
        ("2026-12-09T17:00:00Z", json!({"kind":"fixedUtc","startUtc":"2026-12-09T19:00:00Z","endUtc":"2026-12-09T19:15:00Z"}), false),
        ("2026-12-10T17:00:00Z", json!({"kind":"fixedUtc","startUtc":"2026-12-10T17:00:00Z","endUtc":"2026-12-10T17:15:00Z"}), true),
    ] {
        engine.apply(Command::CreateItem { item: item(json!({
            "id": format!("s::{key}"), "kind":"event","title":"Standup","recurrenceMasterId":"s","originalStartUtc":key,"isCancelled":cancelled,"timeMode":time,
        })) }, NOW).unwrap();
    }
    engine
}

fn export(engine: &TokizoraEngine, options: ExportIcsOptions) -> IcsExport {
    engine.export_ics(&options, TZ, NOW).unwrap()
}

#[test]
fn a_backup_read_back_shows_the_same_calendar() {
    let before = everything();
    let file = export(&before, ExportIcsOptions::default());
    assert_eq!((file.file_name.as_str(), file.count), ("Tokizora-2026-12-12.ics", 7));
    let mut after = TokizoraEngine::new();
    let summary = after.import_ics(&file.text, &ImportIcsOptions::default(), NOW).unwrap();
    assert_eq!((summary.failed, summary.warnings.len()), (0, 0), "{:?}", summary.warnings);
    for tz in [TZ, "Asia/Tokyo"] {
        let (a, b) = (shown(&before, "2026-12-05", "2026-12-24", tz), shown(&after, "2026-12-05", "2026-12-24", tz));
        assert!(a.len() > 20);
        assert_eq!(a, b, "{tz}");
    }
    let todo = |e: &TokizoraEngine| {
        let mut v: Vec<_> = e.list_unscheduled().into_iter().map(|i| (i.title, i.kind, i.is_completed, i.checklist)).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    };
    assert_eq!(todo(&before), todo(&after));
    let lunch = after.list_items().iter().find(|i| i.title.starts_with("Lunch")).unwrap();
    assert_eq!((lunch.title.as_str(), lunch.notes.as_str(), lunch.location.as_str()), ("Lunch; with, Mei \\ 🍜", "Line one\nLine two", "Café, 2nd floor"));
    assert_eq!(lunch.color_hex.as_deref(), Some("#E684A7"));
    // A second import of the same file changes nothing.
    let again = after.import_ics(&file.text, &ImportIcsOptions::default(), NOW).unwrap();
    assert_eq!((again.imported, again.updated), (0, 0));
}

#[test]
fn the_text_follows_the_format() {
    let file = export(&everything(), ExportIcsOptions::default());
    assert!(file.text.starts_with("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && file.text.ends_with("END:VCALENDAR\r\n"));
    assert!(file.text.split("\r\n").all(|l| l.len() <= 75 && !l.contains('\n')));
    for expected in [
        "DTSTART;TZID=America/Los_Angeles:20261207T090000\r\n",
        "EXDATE;TZID=America/Los_Angeles:20261210T090000\r\n",
        "RECURRENCE-ID;TZID=America/Los_Angeles:20261209T090000\r\n",
        "RRULE:FREQ=DAILY;UNTIL=20261220T170000Z\r\n",
        "DTSTART:20261212T200000Z\r\n",
        "DTSTART:20261207T080000\r\n",
        "DTSTART;VALUE=DATE:20261211\r\nDTEND;VALUE=DATE:20261216\r\n",
        "BEGIN:STANDARD\r\nDTSTART:20261101T020000\r\nTZOFFSETFROM:-0700\r\nTZOFFSETTO:-0800\r\nTZNAME:PST\r\n",
        "BEGIN:DAYLIGHT\r\nDTSTART:20270314T020000\r\nTZOFFSETFROM:-0800\r\nTZOFFSETTO:-0700\r\nTZNAME:PDT\r\n",
    ] {
        assert!(file.text.contains(expected), "missing {expected:?} in\n{}", file.text);
    }
}

#[test]
fn sharing_one_event_keeps_private_details_out() {
    let engine = everything();
    let lunch = export(&engine, ExportIcsOptions { item_id: Some("a".into()), ..Default::default() });
    assert_eq!((lunch.file_name.as_str(), lunch.count), ("Lunch-with-Mei.ics", 1));
    assert!(!lunch.text.contains("X-TOKIZORA") && !lunch.text.contains("Standup"));
    // Any part of a series gives the series with its exceptions.
    for id in ["s", "s::2026-12-09T17:00:00Z"] {
        let series = export(&engine, ExportIcsOptions { item_id: Some(id.into()), ..Default::default() });
        assert_eq!((series.count, series.text.matches("BEGIN:VEVENT").count()), (1, 2));
    }
    assert!(matches!(
        engine.export_ics(&ExportIcsOptions { item_id: Some("nope".into()), ..Default::default() }, TZ, NOW),
        Err(CoreError::ItemNotFound(_))
    ));
}

#[test]
fn busy_only_calendars_stay_out() {
    let layer = |id: &str, role: &str| json!({"id":id,"name":id,"sharing":{"ownerId":"o","ownerDisplayName":"Aoi","myRole":role,"members":[]}});
    let snapshot = json!({"version":1,"layers":[layer("busy","free_busy"), layer("open","viewer")],"items":[
        {"id":"x","calendarId":"busy","kind":"event","title":"Secret","timeMode":{"kind":"unscheduled"}},
        {"id":"y","calendarId":"open","kind":"event","title":"Trip plan","timeMode":{"kind":"unscheduled"}},
    ]});
    let engine = TokizoraEngine::from_snapshot_json(&snapshot.to_string()).unwrap();
    let all = export(&engine, ExportIcsOptions::default());
    assert!(all.text.contains("Trip plan") && !all.text.contains("Secret"));
    for options in [
        ExportIcsOptions { calendar_id: Some("busy".into()), ..Default::default() },
        ExportIcsOptions { item_id: Some("x".into()), ..Default::default() },
    ] {
        assert!(engine.export_ics(&options, TZ, NOW).is_err());
    }
    assert_eq!(export(&engine, ExportIcsOptions { calendar_id: Some("open".into()), ..Default::default() }).count, 1);
}

#[test]
fn hosts_reach_it_as_json() {
    let mut engine = everything();
    let out = engine.dispatch_json(r#"{"method":"exportIcs","viewTz":"America/Los_Angeles","options":{"itemId":"t"}}"#, NOW).unwrap();
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(value["fileName"], "Book-tickets.ics");
    assert!(value["text"].as_str().unwrap().contains("STATUS:COMPLETED"));
}

#[test]
fn files_from_other_calendars_survive_the_round_trip() {
    for name in ["google", "apple", "outlook", "dst", "misc"] {
        let text = std::fs::read_to_string(format!("{}/tests/fixtures/{name}.ics", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut first = TokizoraEngine::new();
        first.import_ics(&text, &ImportIcsOptions::default(), NOW).unwrap();
        let file = export(&first, ExportIcsOptions::default());
        let mut second = TokizoraEngine::new();
        let summary = second.import_ics(&file.text, &ImportIcsOptions::default(), NOW).unwrap();
        assert_eq!(summary.failed, 0, "{name}: {:?}", summary.warnings);
        let mut seen = 0;
        for year in 2024..2028 {
            for tz in [TZ, "Asia/Tokyo"] {
                let (from, to) = (format!("{year}-01-01"), format!("{year}-12-31"));
                let (mut a, mut b) = (shown(&first, &from, &to, tz), shown(&second, &from, &to, tz));
                a.sort();
                b.sort();
                seen += a.len();
                assert_eq!(a, b, "{name} {year} {tz}");
            }
        }
        assert!(seen > 0, "{name}");
    }
}
