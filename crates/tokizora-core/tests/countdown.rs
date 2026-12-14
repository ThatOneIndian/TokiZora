//! Countdowns: what counts, what day it is counted to, and when it stops.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "Asia/Tokyo";

fn call(app: &mut TokizoraEngine, now: &str, request: Value) -> Value {
    let now = now.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    serde_json::from_str(&app.dispatch_json(&request.to_string(), now).unwrap()).unwrap()
}

fn app(items: Vec<Value>) -> TokizoraEngine {
    let mut app = TokizoraEngine::new();
    for item in items {
        call(&mut app, NOON, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    }
    app
}

const NOON: &str = "2026-12-13T03:00:00Z"; // Sunday 12:00 in Tokyo

fn all_day(id: &str, kind: &str, from: &str, to: &str, countdown: Value) -> Value {
    json!({"id": id, "kind": kind, "title": id, "countdown": countdown, "timeMode": {"kind": "allDay", "startDate": from, "endDate": to}})
}

fn list(app: &mut TokizoraEngine, now: &str, tz: &str) -> Vec<String> {
    let found = call(app, now, json!({"method": "countdowns", "viewTz": tz}));
    found.as_array().unwrap().iter().map(|c| format!("{} · {}", c["label"].as_str().unwrap(), c["item"]["title"].as_str().unwrap())).collect()
}

#[test]
fn trips_count_unless_told_not_to_and_events_only_when_asked() {
    let mut app = app(vec![
        all_day("Japan trip", "context", "2026-12-25", "2027-01-03", Value::Null),
        all_day("Q4 sprint", "context", "2026-12-20", "2026-12-24", json!(false)),
        all_day("Birthday", "event", "2026-12-14", "2026-12-14", json!(true)),
        all_day("Dentist", "event", "2026-12-15", "2026-12-15", Value::Null),
        all_day("Underway", "context", "2026-12-12", "2026-12-16", Value::Null),
    ]);
    assert_eq!(list(&mut app, NOON, TZ), ["Tomorrow · Birthday", "12 days · Japan trip"]);
    let one = call(&mut app, NOON, json!({"method": "countdowns", "viewTz": TZ, "limit": 1}));
    assert_eq!((one.as_array().unwrap().len(), &one[0]["date"], &one[0]["days"]), (1, &json!("2026-12-14"), &json!(1)));
}

#[test]
fn the_number_changes_at_midnight_where_the_user_is() {
    let mut app = app(vec![
        all_day("Trip", "context", "2026-12-15", "2026-12-16", Value::Null),
        // 01:00 on the 15th in Tokyo, the 14th in Los Angeles.
        json!({"id": "f", "kind": "event", "title": "Launch", "countdown": true,
            "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T16:00:00Z", "endUtc": "2026-12-14T17:00:00Z"}}),
        json!({"id": "l", "kind": "event", "title": "Dinner", "countdown": true,
            "timeMode": {"kind": "floatingLocal", "startLocal": "2026-12-15T19:00:00", "endLocal": "2026-12-15T21:00:00"}}),
    ]);
    assert_eq!(list(&mut app, "2026-12-13T14:59:59Z", TZ), ["2 days · Dinner", "2 days · Launch", "2 days · Trip"]);
    assert_eq!(list(&mut app, "2026-12-13T15:00:00Z", TZ), ["Tomorrow · Dinner", "Tomorrow · Launch", "Tomorrow · Trip"]);
    // Over by the clock, but the day it was waited for is not.
    assert_eq!(list(&mut app, "2026-12-15T14:00:00Z", TZ), ["Today · Dinner", "Today · Launch", "Today · Trip"]);
    assert!(list(&mut app, "2026-12-15T15:00:00Z", TZ).is_empty());
    assert_eq!(list(&mut app, "2026-12-13T14:59:59Z", "America/Los_Angeles"), ["Tomorrow · Launch", "2 days · Dinner", "2 days · Trip"]);
}

#[test]
fn a_repeating_item_counts_to_its_next_time() {
    let mut birthday = all_day("Birthday", "event", "2020-12-16", "2020-12-16", json!(true));
    birthday["rrule"] = json!("FREQ=YEARLY");
    let mut app = app(vec![birthday]);
    assert_eq!(list(&mut app, NOON, TZ), ["3 days · Birthday"]);
    assert_eq!(list(&mut app, "2026-12-17T03:00:00Z", TZ), ["364 days · Birthday"]);
}

#[test]
fn hidden_done_and_unscheduled_things_are_not_counted() {
    let mut done = all_day("Done", "task", "2026-12-20", "2026-12-20", json!(true));
    done["isCompleted"] = json!(true);
    let mut hidden = all_day("Hidden", "context", "2026-12-20", "2026-12-21", Value::Null);
    hidden["calendarId"] = json!("away");
    let mut app = app(vec![done, hidden, json!({"id": "t", "kind": "tbdDraft", "title": "Some day", "countdown": true})]);
    assert_eq!(list(&mut app, NOON, TZ), ["7 days · Hidden"]);
    call(&mut app, NOON, json!({"method": "applyCommand", "command": {"kind": "setLayerSubscription", "layerId": "away", "subscription": {"showOnHome": false}}}));
    assert!(list(&mut app, NOON, TZ).is_empty());
}

#[test]
fn the_choice_survives_export_and_import() {
    let mut first = app(vec![all_day("Birthday", "event", "2026-12-14", "2026-12-14", json!(true)), all_day("Sprint", "context", "2026-12-20", "2026-12-24", json!(false))]);
    let ics = call(&mut first, NOON, json!({"method": "exportIcs", "viewTz": TZ}));
    let mut second = TokizoraEngine::new();
    call(&mut second, NOON, json!({"method": "importIcs", "text": ics["text"]}));
    assert_eq!(list(&mut second, NOON, TZ), ["Tomorrow · Birthday"]);
}
