//! Free times as text for a chat.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const NOW: &str = "2026-12-14T16:00:00Z";

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    let now = NOW.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    app.dispatch_json(&request.to_string(), now).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

fn text(app: &mut TokizoraEngine, start: &str, end: &str, view: &str, other: Option<&str>) -> String {
    let slots = json!([{"startUtc": start, "endUtc": end}]);
    call(app, json!({"method": "formatSlots", "slots": slots, "viewTz": view, "otherTz": other})).unwrap().as_str().unwrap().to_string()
}

fn app(hour12: bool) -> TokizoraEngine {
    let mut app = TokizoraEngine::new();
    call(&mut app, json!({"method": "setDeviceLocale", "hour12": hour12, "weekStart": "monday"})).unwrap();
    app
}

const LA: &str = "America/Los_Angeles";

#[test]
fn one_zone_or_two() {
    let (from, to) = ("2026-12-15T22:00:00Z", "2026-12-15T23:30:00Z");
    let mut app12 = app(true);
    assert_eq!(text(&mut app12, from, to, LA, None), "Tue 15 Dec · 2:00–3:30 pm PT");
    assert_eq!(text(&mut app12, from, to, LA, Some("Asia/Tokyo")), "Tue 15 Dec · 2:00–3:30 pm PT (Wed 7:00–8:30 am JST)");
    assert_eq!(text(&mut app12, from, to, LA, Some("America/New_York")), "Tue 15 Dec · 2:00–3:30 pm PT (5:00–6:30 pm ET)");
    assert_eq!(text(&mut app12, from, to, LA, Some(LA)), "Tue 15 Dec · 2:00–3:30 pm PT", "the same zone says nothing new");
    assert_eq!(text(&mut app(false), from, to, LA, Some("Asia/Tokyo")), "Tue 15 Dec · 14:00–15:30 PT (Wed 07:00–08:30 JST)");
}

#[test]
fn noon_midnight_and_zones_with_unclear_names() {
    let mut app = app(true);
    assert_eq!(text(&mut app, "2026-07-01T18:30:00Z", "2026-07-01T20:00:00Z", LA, None), "Wed 1 Jul · 11:30 am–1:00 pm PT");
    assert_eq!(text(&mut app, "2026-07-02T06:30:00Z", "2026-07-02T07:30:00Z", LA, None), "Wed 1 Jul · 11:30 pm–12:30 am PT");
    let at = ("2026-12-15T02:00:00Z", "2026-12-15T03:00:00Z");
    for (zone, expected) in [
        ("Asia/Shanghai", "Tue 15 Dec · 10:00–11:00 am UTC+8"),
        ("Asia/Kolkata", "Tue 15 Dec · 7:30–8:30 am UTC+5:30"),
        ("Asia/Singapore", "Tue 15 Dec · 10:00–11:00 am UTC+8"),
        ("America/Phoenix", "Mon 14 Dec · 7:00–8:00 pm MST"),
        ("America/Chicago", "Mon 14 Dec · 8:00–9:00 pm CT"),
        ("Europe/London", "Tue 15 Dec · 2:00–3:00 am GMT"),
        ("UTC", "Tue 15 Dec · 2:00–3:00 am UTC"),
    ] {
        assert_eq!(text(&mut app, at.0, at.1, zone, None), expected);
    }
}

#[test]
fn results_of_find_time_go_in_as_they_are() {
    let mut app = app(true);
    let open = call(&mut app, json!({"method": "findTime", "viewTz": LA, "options": {"days": 1, "otherTz": "America/New_York"}})).unwrap();
    let lines = call(&mut app, json!({"method": "formatSlots", "slots": open, "viewTz": LA, "otherTz": "America/New_York"})).unwrap();
    let lines: Vec<&str> = lines.as_str().unwrap().lines().collect();
    assert_eq!(lines.len(), open.as_array().unwrap().len());
    assert_eq!(lines[0], "Mon 14 Dec · 9:00–10:00 am PT (12:00–1:00 pm ET)");
    assert_eq!(call(&mut app, json!({"method": "formatSlots", "slots": [], "viewTz": LA})).unwrap(), "");
    assert!(call(&mut app, json!({"method": "formatSlots", "slots": [{"startUtc": "soon", "endUtc": "later"}], "viewTz": LA})).is_err());
}
