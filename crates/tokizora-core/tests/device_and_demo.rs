//! The phone's own calendars, demo travel times and several changes in one step.

use serde_json::{json, Value};
use tokizora_core::engine::TokizoraEngine;
use tokizora_core::travel::{demo_minutes, TravelMode};

const NOW: &str = "2026-12-12T08:00:00Z";

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    let now = NOW.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    app.dispatch_json(&request.to_string(), now).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

fn event(id: &str, calendar: &str, start: &str, end: &str) -> Value {
    json!({"id": id, "calendarId": calendar, "kind": "event", "title": id, "notes": "", "location": "",
        "timeMode": {"kind": "fixedUtc", "startUtc": start, "endUtc": end},
        "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0},
        "isCancelled": false, "isCompleted": false, "checklist": [], "syncState": "localOnly"})
}

fn day(app: &mut TokizoraEngine) -> Value {
    call(app, json!({"method": "projectDay", "date": "2026-12-12", "viewTz": "UTC"})).unwrap()
}

fn with_device_event() -> TokizoraEngine {
    let mut app = TokizoraEngine::new();
    let mine = event("Mine", "local", "2026-12-12T10:00:00Z", "2026-12-12T11:00:00Z");
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": mine}})).unwrap();
    call(&mut app, json!({"method": "setDeviceCalendars",
        "calendars": [{"id": "device:work", "name": "Work", "colorHex": "#123456"}],
        "events": [
            event("device:Dentist", "device:work", "2026-12-12T10:30:00Z", "2026-12-12T11:30:00Z"),
            // Ends before it starts.
            event("device:broken", "device:work", "2026-12-12T15:00:00Z", "2026-12-12T14:00:00Z"),
        ]})).unwrap();
    app
}

#[test]
fn device_events_are_shown_and_counted_but_never_kept() {
    let mut app = with_device_event();
    let shown = day(&mut app);
    let timed = shown["timedItems"].as_array().unwrap();
    assert_eq!(timed.len(), 2);
    let dentist = timed.iter().find(|t| t["occurrenceId"] == "device:Dentist").unwrap();
    assert_eq!((&dentist["readOnly"], &dentist["busyOnly"], &dentist["layerColor"]), (&json!(true), &json!(false), &json!("#123456")));
    assert_eq!(dentist["hasCoreConflict"], true);

    let hits = call(&mut app, json!({"method": "searchItems", "query": "dentist", "viewTz": "UTC"})).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 1);
    let open = call(&mut app, json!({"method": "findTime", "viewTz": "UTC", "options": {}})).unwrap();
    assert!(open.as_array().unwrap().iter().all(|t| {
        let (start, end) = (t["startUtc"].as_str().unwrap(), t["endUtc"].as_str().unwrap());
        end <= "2026-12-12T10:00:00Z" || start >= "2026-12-12T11:30:00Z"
    }), "{open}");
    // The phone's calendar already alerts for its own.
    let alerts = call(&mut app, json!({"method": "upcomingAlerts", "viewTz": "UTC", "leadMin": 5, "days": 2})).unwrap();
    assert_eq!(alerts.as_array().unwrap().len(), 1);

    let saved = call(&mut app, json!({"method": "exportSnapshot"})).unwrap().to_string();
    let file = call(&mut app, json!({"method": "exportIcs", "viewTz": "UTC"})).unwrap().to_string();
    let layers = call(&mut app, json!({"method": "listLayers"})).unwrap().to_string();
    for text in [saved, file, layers] {
        assert!(!text.contains("device:"), "{text}");
    }
    assert!(call(&mut app, json!({"method": "getItem", "itemId": "device:Dentist"})).unwrap().is_null());
    // "Running late" leaves them where they are.
    call(&mut app, json!({"method": "bulkShiftRemaining", "date": "2026-12-12", "afterMinute": 0, "deltaMin": 30, "viewTz": "UTC"})).unwrap();
    let starts: Vec<Value> = day(&mut app)["timedItems"].as_array().unwrap().iter().map(|t| t["startMin"].clone()).collect();
    assert_eq!(starts, [json!(630), json!(630)]);
    call(&mut app, json!({"method": "undo"})).unwrap();
    assert_eq!(day(&mut app)["timedItems"].as_array().unwrap().len(), 2);

    call(&mut app, json!({"method": "setDeviceCalendars", "calendars": [], "events": []})).unwrap();
    assert_eq!(day(&mut app)["timedItems"].as_array().unwrap().len(), 1);
}

#[test]
fn only_device_ids_are_taken_as_device_events() {
    let mut app = TokizoraEngine::new();
    let own = event("Mine", "device:work", "2026-12-12T10:00:00Z", "2026-12-12T11:00:00Z");
    assert!(call(&mut app, json!({"method": "setDeviceCalendars", "calendars": [], "events": [own]})).is_err());
    assert!(call(&mut app, json!({"method": "setDeviceCalendars", "calendars": [{"id": "local", "name": "x"}], "events": []})).is_err());
}

#[test]
fn demo_minutes_match_the_web() {
    let all = [TravelMode::Driving, TravelMode::Cycling, TravelMode::Transit, TravelMode::Walking];
    assert_eq!(all.map(|m| demo_minutes(" Home", "Office ", m)), [9, 18, 28, 68]);
    assert_eq!(all.map(|m| demo_minutes("新宿駅", "Café 😀", m)), [22, 51, 66, 200]);
}

#[test]
fn an_event_and_its_travel_plan_are_saved_and_undone_together() {
    let mut app = TokizoraEngine::new();
    let refresh = json!({"method": "refreshDemoTravel", "startDate": "2026-12-12", "endDate": "2026-12-12", "viewTz": "UTC"});
    let settings = |home: Value| json!({"method": "applyCommand", "command": {"kind": "setTravelSettings",
        "settings": {"enabled": true, "defaultMode": "driving", "homeAddress": home, "workAddress": null}}});
    call(&mut app, settings(Value::Null)).unwrap();
    let mut lunch = event("Lunch", "local", "2026-12-12T12:00:00Z", "2026-12-12T13:00:00Z");
    lunch["location"] = json!("Office");
    let done = call(&mut app, json!({"method": "applyCommand", "command": {"kind": "batch", "commands": [
        {"kind": "createItem", "item": lunch},
        {"kind": "setTravelPlan", "itemId": "Lunch", "plan": {"mode": "walking", "origin": {"kind": "auto"}}},
    ]}})).unwrap();
    assert_eq!((&done["undoLabel"], &done["affectedIds"]), (&json!("Create \"Lunch\""), &json!(["Lunch"])));
    assert_eq!(call(&mut app, refresh.clone()).unwrap(), json!({"noOrigin": ["Lunch"], "updated": false}));

    call(&mut app, settings(json!("Home"))).unwrap();
    assert_eq!(call(&mut app, refresh.clone()).unwrap(), json!({"noOrigin": [], "updated": true}));
    assert_eq!(call(&mut app, refresh).unwrap(), json!({"noOrigin": [], "updated": false}));
    let timed = day(&mut app)["timedItems"][0].clone();
    assert_eq!((&timed["travelAuto"]["minutes"], &timed["item"]["buffers"]["travelMin"]), (&json!(68), &json!(68)));

    call(&mut app, json!({"method": "undo"})).unwrap(); // the address
    call(&mut app, json!({"method": "undo"})).unwrap();
    assert!(day(&mut app)["timedItems"].as_array().unwrap().is_empty());
    let plans = call(&mut app, json!({"method": "getTravelState"})).unwrap()["plans"].clone();
    assert_eq!(plans, json!({}));

    // One bad command and nothing happens.
    let bad = json!({"method": "applyCommand", "command": {"kind": "batch", "commands": [
        {"kind": "createItem", "item": event("Tea", "local", "2026-12-12T12:00:00Z", "2026-12-12T13:00:00Z")},
        {"kind": "deleteItem", "itemId": "nope"},
    ]}});
    assert!(call(&mut app, bad).is_err());
    assert!(day(&mut app)["timedItems"].as_array().unwrap().is_empty());
    assert!(call(&mut app, json!({"method": "applyCommand", "command": {"kind": "batch", "commands": []}})).is_err());
}
