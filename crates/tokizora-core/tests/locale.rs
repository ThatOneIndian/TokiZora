//! The first day of the week and the clock: month, "next week" and every label agree.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "America/Los_Angeles";
const NOW: &str = "2026-12-10T16:00:00Z"; // Thursday 08:00

fn call(app: &mut TokizoraEngine, request: Value) -> Value {
    let now = NOW.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    serde_json::from_str(&app.dispatch_json(&request.to_string(), now).unwrap()).unwrap()
}

fn device(app: &mut TokizoraEngine, week_start: &str, hour12: bool) {
    call(app, json!({"method": "setDeviceLocale", "hour12": hour12, "weekStart": week_start}));
}

fn month(app: &mut TokizoraEngine, month: &str) -> (String, String, usize) {
    let range = call(app, json!({"method": "projectMonth", "month": month, "viewTz": TZ}));
    let text = |k: &str| range[k].as_str().unwrap().to_string();
    (text("startDate"), text("endDate"), range["days"].as_array().unwrap().len())
}

fn next_week(app: &mut TokizoraEngine) -> String {
    let parsed = call(app, json!({"method": "parseQuickAdd", "input": "Pottery next week", "referenceLocal": "2026-12-10T08:00:00", "viewTz": TZ}));
    let label = parsed["tokens"].as_array().unwrap().iter().find(|t| t["kind"] == "date").unwrap()["label"].as_str().unwrap().to_string();
    label.trim_start_matches("Next week (").trim_end_matches(')').to_string()
}

#[test]
fn month_and_next_week_start_on_the_same_day() {
    for (start, from, to, days, next) in [
        ("monday", "2026-11-30", "2027-01-03", 35, "2026-12-14"),
        ("sunday", "2026-11-29", "2027-01-02", 35, "2026-12-13"),
        ("saturday", "2026-11-28", "2027-01-01", 35, "2026-12-12"),
    ] {
        let mut app = TokizoraEngine::new();
        device(&mut app, start, false);
        assert_eq!(month(&mut app, "2026-12"), (from.to_string(), to.to_string(), days), "{start}");
        assert_eq!(next_week(&mut app), next, "{start}");
    }
}

#[test]
fn a_month_takes_four_to_six_weeks() {
    let mut app = TokizoraEngine::new();
    device(&mut app, "sunday", false);
    // February 2026 starts on a Sunday and ends on a Saturday.
    assert_eq!(month(&mut app, "2026-02"), ("2026-02-01".into(), "2026-02-28".into(), 28));
    assert_eq!(month(&mut app, "2026-08").2, 42);
}

#[test]
fn the_users_choice_wins_over_the_device_and_can_be_undone() {
    let mut app = TokizoraEngine::new();
    device(&mut app, "sunday", false);
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "setPreferences", "preferences": {"weekStart": "saturday"}}}));
    assert_eq!(month(&mut app, "2026-12").0, "2026-11-28");
    assert_eq!(next_week(&mut app), "2026-12-12");
    // It is kept with the calendar; what the device said is not.
    let mut again = TokizoraEngine::from_snapshot_json(&app.export_snapshot_json().unwrap()).unwrap();
    assert_eq!(month(&mut again, "2026-12").0, "2026-11-28");
    call(&mut app, json!({"method": "undo"}));
    assert_eq!(month(&mut app, "2026-12").0, "2026-11-29");
}

#[test]
fn a_restore_keeps_what_the_device_said() {
    let mut app = TokizoraEngine::new();
    device(&mut app, "sunday", true);
    let backup = call(&mut app, json!({"method": "exportBackup", "viewTz": TZ}));
    call(&mut app, json!({"method": "restoreBackup", "text": backup["text"], "viewTz": TZ}));
    assert_eq!(month(&mut app, "2026-12").0, "2026-11-29");
}

#[test]
fn every_label_follows_the_devices_clock() {
    let mut app = TokizoraEngine::new();
    let event = json!({"id": "a", "kind": "event", "title": "Call at 14:00",
        "timeMode": {"kind": "floatingLocal", "startLocal": "2026-12-10T14:00:00", "endLocal": "2026-12-11T00:00:00"}});
    let trip = json!({"id": "trip", "kind": "context", "title": "Kyoto",
        "timeMode": {"kind": "allDay", "startDate": "2026-12-10", "endDate": "2026-12-11"}});
    for item in [event, trip] {
        call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    }
    for (hour12, start, end, free) in [(false, "14:00", "24:00", "09:00"), (true, "2:00 PM", "12:00 AM", "9:00 AM")] {
        device(&mut app, "monday", hour12);
        for request in [
            json!({"method": "projectDay", "date": "2026-12-10", "viewTz": TZ}),
            json!({"method": "projectRange", "startDate": "2026-12-10", "endDate": "2026-12-10", "viewTz": TZ}),
        ] {
            let day = call(&mut app, request);
            let timed = if day["days"].is_array() { day["days"][0]["timedItems"][0].clone() } else { day["timedItems"][0].clone() };
            assert_eq!((timed["startLabel"].as_str(), timed["endLabel"].as_str()), (Some(start), Some(end)));
            assert_eq!(timed["item"]["title"], "Call at 14:00");
        }
        let alerts = call(&mut app, json!({"method": "upcomingAlerts", "viewTz": TZ, "leadMin": 5, "days": 2}));
        assert_eq!(alerts[0]["startsAt"], start);
        let open = call(&mut app, json!({"method": "findTime", "viewTz": TZ}));
        assert_eq!(open[0]["startLabel"], free);
        let plan = call(&mut app, json!({"method": "tripPlan", "id": "trip", "viewTz": TZ}));
        assert_eq!(plan["days"][0]["entries"][0]["startLabel"], start);
        let parsed = call(&mut app, json!({"method": "parseQuickAdd", "input": "Call Ren tomorrow 9am @ Bar", "referenceLocal": "2026-12-10T08:00:00", "viewTz": TZ}));
        let labels: Vec<&str> = parsed["tokens"].as_array().unwrap().iter().map(|t| t["label"].as_str().unwrap()).collect();
        assert!(labels.iter().any(|l| l.contains(free)), "{labels:?}");
        assert!(parsed["summary"].as_str().unwrap().contains(free), "{parsed}");
    }
}
