use serde_json::{json, Value};
use tokizora_core::engine::TokizoraEngine;

fn engine(items: Value) -> TokizoraEngine {
    TokizoraEngine::from_snapshot_json(&json!({"version": 1, "items": items}).to_string()).unwrap()
}

fn item(id: &str, kind: &str, time_mode: Value) -> Value {
    json!({"id": id, "calendarId": "local", "kind": kind, "title": id, "notes": "", "location": "",
        "timeMode": time_mode, "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0},
        "isCancelled": false, "isCompleted": false, "checklist": [], "syncState": "localOnly"})
}

fn fixed(id: &str, start: &str, end: &str) -> Value {
    item(id, "event", json!({"kind": "fixedUtc", "startUtc": start, "endUtc": end}))
}

fn plan(app: &mut TokizoraEngine, id: &str, tz: &str, now: &str) -> Value {
    let now = now.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    let text = json!({"method": "tripPlan", "id": id, "viewTz": tz}).to_string();
    serde_json::from_str(&app.dispatch_json(&text, now).unwrap()).unwrap()
}

/// "1: Hotel (until 16), 10:00 Museum"
fn lines(plan: &Value) -> Vec<String> {
    plan["days"].as_array().unwrap().iter().map(|day| {
        let entries: Vec<String> = day["entries"].as_array().unwrap().iter().map(|e| {
            let title = e["item"]["title"].as_str().unwrap();
            let start = e["startLabel"].as_str().map(|s| format!("{s} ")).unwrap_or_default();
            let until = e["until"].as_str().map(|u| format!(" (until {})", &u[8..])).unwrap_or_default();
            format!("{start}{title}{until}")
        }).collect();
        format!("{}: {}", day["number"], entries.join(", "))
    }).collect()
}

#[test]
fn a_trip_lists_each_day_with_what_is_on_it() {
    let all_day = |from: &str, to: &str| json!({"kind": "allDay", "startDate": from, "endDate": to});
    let mut walk = fixed("walk", "2026-12-14T22:00:00Z", "2026-12-14T22:30:00Z");
    walk["rrule"] = json!("FREQ=DAILY;COUNT=2");
    let mut cancelled = fixed("cancelled", "2026-12-16T01:00:00Z", "2026-12-16T02:00:00Z");
    cancelled["isCancelled"] = json!(true);
    let mut app = engine(json!([
        item("Japan", "context", all_day("2026-12-14", "2026-12-18")),
        item("Other trip", "context", all_day("2026-12-10", "2026-12-20")),
        item("Hotel", "event", all_day("2026-12-13", "2026-12-16")),
        // 23:30 in Los Angeles on the 13th, so already the 14th in Tokyo.
        fixed("museum", "2026-12-14T01:00:00Z", "2026-12-14T03:00:00Z"),
        item("Breakfast", "event", json!({"kind": "floatingLocal", "startLocal": "2026-12-14T08:00:00", "endLocal": "2026-12-14T09:00:00"})),
        walk,
        fixed("night train", "2026-12-17T13:00:00Z", "2026-12-17T22:00:00Z"),
        fixed("dinner", "2026-12-18T12:00:00Z", "2026-12-18T15:00:00Z"),
        cancelled,
        fixed("after", "2026-12-18T15:00:00Z", "2026-12-18T16:00:00Z"),
        item("someday", "tbdDraft", json!({"kind": "unscheduled"})),
    ]));
    let trip = plan(&mut app, "Japan", "Asia/Tokyo", "2026-12-12T00:00:00Z");
    assert_eq!(lines(&trip), [
        "1: Hotel (until 16), 08:00 Breakfast, 10:00 museum",
        "2: 07:00 walk",
        "3: 07:00 walk",
        "4: 22:00 night train (until 18)",
        "5: 21:00 dinner",
    ]);
    assert_eq!(
        [&trip["startsInDays"], &trip["isOver"], &trip["entryCount"], &trip["openDays"]],
        [&json!(2), &json!(false), &json!(7), &json!(0)]
    );

    // The same trip from Los Angeles: fixed events sit on their own local day there.
    let home = plan(&mut app, "Japan", "America/Los_Angeles", "2026-12-15T20:00:00Z");
    assert_eq!(lines(&home)[0], "1: Hotel (until 16), 08:00 Breakfast, 14:00 walk");
    assert_eq!((&home["startsInDays"], &home["days"][1]["isToday"]), (&json!(-1), &json!(true)));
    assert_eq!(home["openDays"], json!(0));
}

#[test]
fn open_days_are_counted_and_only_dated_items_have_a_plan() {
    let mut app = engine(json!([
        item("Trip", "context", json!({"kind": "allDay", "startDate": "2026-12-14", "endDate": "2026-12-16"})),
        fixed("call", "2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z"),
        item("idea", "tbdDraft", json!({"kind": "unscheduled"})),
    ]));
    let trip = plan(&mut app, "Trip", "UTC", "2027-01-01T00:00:00Z");
    assert_eq!((&trip["openDays"], &trip["isOver"]), (&json!(2), &json!(true)));
    for (id, kind) in [("idea", "InvalidTimeRange"), ("gone", "ItemNotFound")] {
        let request = json!({"method": "tripPlan", "id": id, "viewTz": "UTC"}).to_string();
        let error = app.dispatch_json(&request, 0).unwrap_err();
        assert!(format!("{error:?}").starts_with(kind), "{error:?}");
    }
}
