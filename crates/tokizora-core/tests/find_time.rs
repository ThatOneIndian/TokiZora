//! Open times through the same JSON request every app sends.

use serde_json::{json, Value};
use tokizora_core::{CoreError, TokizoraEngine};

const LA: &str = "America/Los_Angeles";
/// Saturday 2026-12-12 10:00 in Los Angeles.
const NOW: i64 = 1_797_098_400_000;

fn engine(items: Value) -> TokizoraEngine {
    TokizoraEngine::from_snapshot_json(&json!({"version": 1, "items": items}).to_string()).unwrap()
}

fn event(id: &str, start: &str, end: &str) -> Value {
    json!({"id": id, "kind": "event", "title": id, "timeMode": {"kind": "fixedUtc", "startUtc": start, "endUtc": end}})
}

fn find(engine: &mut TokizoraEngine, options: Value) -> Result<Vec<Value>, CoreError> {
    let request = json!({"method": "findTime", "viewTz": LA, "options": options});
    let found = engine.dispatch(serde_json::from_value(request).unwrap(), NOW)?;
    Ok(found.as_array().unwrap().clone())
}

/// "14 09:00-10:00" for each open time.
fn lines(engine: &mut TokizoraEngine, options: Value) -> Vec<String> {
    find(engine, options).unwrap().iter()
        .map(|t| format!("{} {}-{}", &t["date"].as_str().unwrap()[8..], t["startLabel"].as_str().unwrap(), t["endLabel"].as_str().unwrap()))
        .collect()
}

#[test]
fn starts_after_now_and_offers_a_few_choices_a_day() {
    let mut app = engine(json!([]));
    assert_eq!(
        lines(&mut app, json!({"days": 2})),
        ["12 10:00-11:00", "12 12:00-13:00", "12 14:00-15:00", "12 16:00-17:00", "13 09:00-10:00", "13 11:00-12:00", "13 13:00-14:00", "13 15:00-16:00"]
    );
    assert_eq!(find(&mut app, json!({"limit": 3})).unwrap().len(), 3);
    assert_eq!(lines(&mut app, json!({"weekdaysOnly": true, "days": 3, "durationMin": 480})), ["14 09:00-17:00"]);
    // Later choices are on the half hour.
    assert_eq!(lines(&mut app, json!({"days": 1, "limit": 2, "buffers": {"prepMin": 10, "travelMin": 0, "recoveryMin": 0}})), ["12 10:15-11:15", "12 12:30-13:30"]);
    // Getting ready starts now at the earliest.
    assert_eq!(lines(&mut app, json!({"days": 1, "limit": 1, "buffers": {"prepMin": 0, "travelMin": 20, "recoveryMin": 0}})), ["12 10:30-11:30"]);
}

#[test]
fn buffers_on_both_sides_are_kept_free() {
    // Monday: busy 09:40–12:15 with its buffers, then 14:00–18:00.
    let mut lunch = event("lunch", "2026-12-14T18:00:00Z", "2026-12-14T20:00:00Z");
    lunch["buffers"] = json!({"prepMin": 0, "travelMin": 20, "recoveryMin": 15});
    let mut app = engine(json!([lunch, event("review", "2026-12-14T22:00:00Z", "2026-12-15T02:00:00Z")]));
    let monday = |extra: Value| {
        let mut options = json!({"from": "2026-12-14", "days": 1, "durationMin": 30});
        options.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        options
    };
    assert_eq!(lines(&mut app, monday(json!({}))), ["14 09:00-09:30", "14 12:15-12:45"]);
    let buffers = json!({"buffers": {"prepMin": 10, "travelMin": 20, "recoveryMin": 15}});
    assert_eq!(lines(&mut app, monday(buffers)), ["14 12:45-13:15"]);
    let exact = json!({"durationMin": 105});
    assert_eq!(lines(&mut app, monday(exact)), ["14 12:15-14:00"]);
}

#[test]
fn repeating_floating_and_moved_events_block_but_context_and_done_ones_do_not() {
    let mut daily = event("standup", "2026-12-07T17:00:00Z", "2026-12-07T19:00:00Z");
    daily["rrule"] = json!("FREQ=DAILY");
    daily["originTz"] = json!(LA);
    let done = json!({"id": "done", "kind": "task", "title": "done", "isCompleted": true,
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T19:00:00Z", "endUtc": "2026-12-14T20:00:00Z"}});
    let app_items = json!([daily, done,
        {"id": "walk", "kind": "event", "title": "walk", "timeMode": {"kind": "floatingLocal", "startLocal": "2026-12-14T13:00:00", "endLocal": "2026-12-14T18:00:00"}},
        {"id": "trip", "kind": "context", "title": "Kyoto", "timeMode": {"kind": "allDay", "startDate": "2026-12-13", "endDate": "2026-12-15"}},
    ]);
    let mut app = engine(app_items);
    let found = find(&mut app, json!({"from": "2026-12-14", "days": 1})).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!((&found[0]["startLabel"], &found[0]["dayNote"]), (&json!("11:00"), &json!("Kyoto")));
}

#[test]
fn both_zones_are_inside_the_hours() {
    let mut app = engine(json!([]));
    let found = find(&mut app, json!({"from": "2026-12-14", "days": 5, "weekdaysOnly": true, "otherTz": "Asia/Tokyo", "durationMin": 60})).unwrap();
    // 16:00 in Los Angeles is 09:00 the next morning in Tokyo; Friday afternoon is their Saturday.
    let days: Vec<_> = found.iter().map(|t| (t["date"].as_str().unwrap(), t["startLabel"].as_str().unwrap())).collect();
    assert_eq!(days, [("2026-12-14", "16:00"), ("2026-12-15", "16:00"), ("2026-12-16", "16:00"), ("2026-12-17", "16:00")]);
    assert_eq!(found[0]["other"], json!({"date": "2026-12-15", "startLabel": "09:00", "endLabel": "10:00", "dayOffset": 1}));
    assert_eq!(found[0]["startUtc"], "2026-12-15T00:00:00Z");
}

#[test]
fn somebody_elses_busy_blocks_count_and_hidden_calendars_do_not() {
    for (role, shown, expected) in [("free_busy", true, "13:00"), ("owner", false, "09:00")] {
        let snapshot = json!({"version": 1,
            "layers": [{"id": "x", "name": "x", "sharing": {"ownerId": "o", "ownerDisplayName": "Aoi", "myRole": role, "members": []}, "subscription": {"showOnHome": shown}}],
            "items": [{"id": "a", "calendarId": "x", "kind": "event", "title": "secret", "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T17:00:00Z", "endUtc": "2026-12-14T21:00:00Z"}}]});
        let mut app = TokizoraEngine::from_snapshot_json(&snapshot.to_string()).unwrap();
        let found = find(&mut app, json!({"from": "2026-12-14", "days": 1})).unwrap();
        assert_eq!(found[0]["startLabel"], expected, "{role}");
        assert!(!serde_json::to_string(&found).unwrap().contains("secret"));
    }
}

#[test]
fn impossible_questions_say_so() {
    let mut app = engine(json!([]));
    for options in [json!({"durationMin": 600}), json!({"durationMin": 0}), json!({"earliestMin": 1200, "latestMin": 600}), json!({"latestMin": 2000})] {
        assert!(matches!(find(&mut app, options), Err(CoreError::InvalidTimeRange(_))));
    }
    assert!(matches!(find(&mut app, json!({"otherTz": "Mars/Base"})), Err(CoreError::InvalidTimeZone(_))));
}
