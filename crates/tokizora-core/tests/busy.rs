//! Busy minutes and levels behind the month's shading.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

fn call(app: &mut TokizoraEngine, request: Value) -> Value {
    serde_json::from_str(&app.dispatch_json(&request.to_string(), 0).unwrap()).unwrap()
}

fn on(id: &str, from: &str, to: &str, extra: Value) -> Value {
    let mut item = json!({"id": id, "kind": "event", "title": id, "timeMode": {"kind": "floatingLocal",
        "startLocal": format!("2026-12-14T{from}:00"), "endLocal": format!("2026-12-{to}:00")}});
    item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    item
}

/// `(busyMin, busyLevel)` of 14 December.
fn busy(items: Vec<Value>) -> (u64, u64) {
    let mut app = TokizoraEngine::new();
    for item in items {
        call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    }
    let month = call(&mut app, json!({"method": "projectMonth", "month": "2026-12", "viewTz": "UTC"}));
    let day = month["days"].as_array().unwrap().iter().find(|d| d["date"] == "2026-12-14").unwrap().clone();
    (day["busyMin"].as_u64().unwrap(), day["busyLevel"].as_u64().unwrap())
}

#[test]
fn levels_begin_at_one_three_and_six_hours() {
    for (to, expected) in [("09:59", (59, 0)), ("10:00", (60, 1)), ("11:59", (179, 1)), ("12:00", (180, 2)), ("14:59", (359, 2)), ("15:00", (360, 3))] {
        assert_eq!(busy(vec![on("a", "09:00", &format!("14T{to}"), json!({}))]), expected, "{to}");
    }
    assert_eq!(busy(vec![]), (0, 0));
}

#[test]
fn overlaps_count_once_and_buffers_count() {
    let items = vec![
        on("a", "09:00", "14T11:00", json!({"buffers": {"prepMin": 10, "travelMin": 20, "recoveryMin": 0}})),
        on("inside", "09:30", "14T10:00", json!({})),
        on("touching", "11:00", "14T12:00", json!({})),
        on("apart", "20:00", "14T20:30", json!({})),
    ];
    assert_eq!(busy(items), (30 + 180 + 30, 2));
}

#[test]
fn the_night_and_finished_things_leave_a_day_open() {
    assert_eq!(busy(vec![on("flight", "00:30", "14T07:00", json!({}))]), (60, 1), "only from six on");
    assert_eq!(busy(vec![on("late", "23:00", "15T03:00", json!({}))]), (60, 1), "the rest is tomorrow's");
    assert_eq!(busy(vec![on("done", "09:00", "14T18:00", json!({"kind": "task", "isCompleted": true}))]), (0, 0));
    let off = json!({"id": "off", "kind": "event", "title": "Day off", "timeMode": {"kind": "allDay", "startDate": "2026-12-14", "endDate": "2026-12-14"}});
    assert_eq!(busy(vec![off]), (0, 0));
}

#[test]
fn quiet_hours_in_the_middle_of_the_day_are_left_out_too() {
    let mut app = TokizoraEngine::new();
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": on("a", "09:00", "14T15:00", json!({}))}}));
    let day = call(&mut app, json!({"method": "projectDay", "date": "2026-12-14", "viewTz": "UTC", "quietHours": {"startMin": 720, "endMin": 780}}));
    assert_eq!(day["busyMin"], 300);
}
