//! One day of an all-day series, taken out or changed.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

fn call(engine: &mut TokizoraEngine, request: Value) -> Value {
    serde_json::from_str(&engine.dispatch_json(&request.to_string(), 0).unwrap()).unwrap()
}

#[test]
fn one_day_can_be_deleted_or_changed() {
    let mut engine = TokizoraEngine::new();
    let mut create = |item: Value| call(&mut engine, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    let day = |date: &str| json!({"kind": "allDay", "startDate": date, "endDate": date});
    create(json!({"id": "camp", "kind": "event", "title": "Camp", "rrule": "FREQ=DAILY;COUNT=4", "timeMode": day("2026-12-14")}));
    create(json!({"id": "camp::2026-12-15", "kind": "event", "title": "Camp", "recurrenceMasterId": "camp", "originalStartUtc": "2026-12-15", "isCancelled": true, "timeMode": day("2026-12-15")}));
    create(json!({"id": "camp::2026-12-16", "kind": "event", "title": "Camp, at the lake", "recurrenceMasterId": "camp", "originalStartUtc": "2026-12-16", "timeMode": day("2026-12-16")}));
    let range = call(&mut engine, json!({"method": "projectRange", "startDate": "2026-12-14", "endDate": "2026-12-17", "viewTz": "UTC"}));
    let titles: Vec<Vec<&str>> = range["days"].as_array().unwrap().iter()
        .map(|d| d["allDayItems"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap()).collect())
        .collect();
    assert_eq!(titles, [vec!["Camp"], vec![], vec!["Camp, at the lake"], vec!["Camp"]]);
}
