//! Sun and moon against the tables of the US Naval Observatory.

use serde_json::{json, Value};
use std::collections::HashSet;
use tokizora_core::sky::CITIES;
use tokizora_core::TokizoraEngine;

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    app.dispatch_json(&request.to_string(), 0).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

fn day(city: &str, date: &str) -> Value {
    call(&mut TokizoraEngine::new(), json!({"method": "sky", "startDate": date, "endDate": date, "cityId": city})).unwrap()[0].clone()
}

fn minutes(label: &Value) -> i32 {
    let (h, m) = label.as_str().unwrap().split_once(':').unwrap();
    h.parse::<i32>().unwrap() * 60 + m.parse::<i32>().unwrap()
}

#[test]
fn sunrise_and_sunset_are_within_a_minute_of_published_times() {
    for (city, date, rise, set) in [
        ("tokyo", "2026-03-20", "05:46", "17:53"),
        ("tokyo", "2026-06-21", "04:26", "19:00"),
        ("tokyo", "2026-12-22", "06:47", "16:32"),
        ("los-angeles", "2026-01-15", "06:58", "17:07"),
        ("los-angeles", "2026-12-22", "06:55", "16:48"),
        ("los-angeles", "2026-07-04", "05:47", "20:08"),
        ("london", "2026-12-21", "08:04", "15:53"),
        ("london", "2026-06-21", "04:43", "21:22"),
        ("sydney", "2026-12-21", "05:41", "20:05"),
        ("sydney", "2026-06-21", "07:00", "16:54"),
        ("new-york", "2026-11-15", "06:43", "16:38"),
    ] {
        let sky = day(city, date);
        for (label, published) in [(&sky["sunriseLabel"], rise), (&sky["sunsetLabel"], set)] {
            let off = minutes(label) - minutes(&json!(published));
            assert!(off.abs() <= 1, "{city} {date}: {label} for {published}");
        }
    }
}

/// `YYYY-MM-DD HH:MM` in UTC; new, first quarter, full, last quarter.
const PHASES: [(&str, &[&str]); 4] = [
    ("new", &["01-18 19:52", "02-17 12:01", "03-19 01:23", "04-17 11:52", "05-16 20:01", "06-15 02:54", "07-14 09:43", "08-12 17:37", "09-11 03:27", "10-10 15:50", "11-09 07:02", "12-09 00:52"]),
    ("firstQuarter", &["01-26 04:47", "02-24 12:27", "03-25 19:18", "04-24 02:32", "05-23 11:11", "06-21 21:55", "07-21 11:05", "08-20 02:46", "09-18 20:44", "10-18 16:12", "11-17 11:48", "12-17 05:42"]),
    ("full", &["01-03 10:03", "02-01 22:09", "03-03 11:38", "04-02 02:12", "05-01 17:23", "05-31 08:45", "06-29 23:56", "07-29 14:36", "08-28 04:18", "09-26 16:49", "10-26 04:12", "11-24 14:53", "12-24 01:28"]),
    ("lastQuarter", &["01-10 15:48", "02-09 12:43", "03-11 09:38", "04-10 04:51", "05-09 21:10", "06-08 10:00", "07-07 19:29", "08-06 02:21", "09-04 07:51", "10-03 13:25", "11-01 20:28", "12-01 06:08", "12-30 18:59"]),
];

#[test]
fn named_phases_fall_on_their_day_everywhere() {
    for (city, hours) in [("reykjavik", 0), ("tokyo", 9), ("honolulu", -10)] {
        let year = call(&mut TokizoraEngine::new(), json!({"method": "sky", "startDate": "2026-01-01", "endDate": "2026-12-31", "cityId": city})).unwrap();
        for (phase, published) in PHASES {
            let found: Vec<String> =
                year.as_array().unwrap().iter().filter(|d| d["moon"]["phase"] == phase).map(|d| d["date"].as_str().unwrap().to_string()).collect();
            let mut expected: Vec<String> = published
                .iter()
                .map(|p| {
                    let at: jiff::civil::DateTime = format!("2026-{}:00", p.replace(' ', "T")).parse().unwrap();
                    (at + jiff::SignedDuration::from_hours(hours)).date().to_string()
                })
                .collect();
            expected.retain(|d| d.starts_with("2026"));
            if city == "honolulu" && phase == "full" {
                // Shifted back across the new year and forward into it.
                assert_eq!(found.len(), expected.len(), "{found:?}");
            }
            assert_eq!(found, expected, "{city} {phase}");
        }
    }
}

#[test]
fn the_disc_grows_and_shrinks() {
    let moon = |date: &str| day("reykjavik", date)["moon"].clone();
    let (new, half, full, waning) = (moon("2026-12-09"), moon("2026-12-17"), moon("2026-12-24"), moon("2026-12-28"));
    assert!(new["lit"].as_f64().unwrap() < 0.02 && full["lit"].as_f64().unwrap() > 0.98);
    assert!((half["lit"].as_f64().unwrap() - 0.5).abs() < 0.06);
    assert_eq!((&half["isWaxing"], &waning["isWaxing"], &waning["name"]), (&json!(true), &json!(false), &json!("Waning gibbous")));
    assert_eq!((&half["name"], &full["name"]), (&json!("First quarter"), &json!("Full moon")));
}

#[test]
fn the_far_north_has_days_without_sunrise() {
    assert_eq!((&day("tromso", "2026-12-21")["polar"], &day("tromso", "2026-12-21")["sunriseLabel"]), (&json!("Down all day"), &Value::Null));
    assert_eq!(day("tromso", "2026-06-21")["polar"], "Up all day");
    assert_eq!(day("tromso", "2026-03-20")["polar"], Value::Null);
}

#[test]
fn off_until_a_city_is_chosen() {
    let mut app = TokizoraEngine::new();
    let ask = json!({"method": "sky", "startDate": "2026-12-22", "endDate": "2026-12-22"});
    assert_eq!(call(&mut app, ask.clone()).unwrap(), json!([]));
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "setPreferences", "preferences": {"skyCity": "tokyo"}}})).unwrap();
    call(&mut app, json!({"method": "setDeviceLocale", "hour12": true, "weekStart": "sunday"})).unwrap();
    let sky = call(&mut app, ask).unwrap();
    assert_eq!(sky[0]["sunsetLabel"], "4:32 PM");
    assert!(app.export_snapshot_json().unwrap().contains("\"skyCity\":\"tokyo\""));
    for bad in [("2026-12-22", "2026-12-21", "tokyo"), ("2026-01-01", "2028-01-01", "tokyo"), ("2026-12-22", "2026-12-22", "atlantis")] {
        assert!(call(&mut app, json!({"method": "sky", "startDate": bad.0, "endDate": bad.1, "cityId": bad.2})).is_err(), "{bad:?}");
    }
}

#[test]
fn every_city_is_usable() {
    let list = call(&mut TokizoraEngine::new(), json!({"method": "listCities"})).unwrap();
    assert_eq!(list.as_array().unwrap().len(), CITIES.len());
    assert_eq!(list[8], json!({"id": "tokyo", "name": "Tokyo", "country": "Japan", "tz": "Asia/Tokyo", "lat": 35.6895, "lon": 139.6917}));
    let ids: HashSet<&str> = CITIES.iter().map(|c| c.id).collect();
    assert_eq!(ids.len(), CITIES.len());
    for city in CITIES {
        // In March the sun rises near six everywhere, so a wrong zone or sign shows.
        let sky = day(city.id, "2026-03-20");
        let noon = (minutes(&sky["sunriseLabel"]) + minutes(&sky["sunsetLabel"])) / 2;
        assert!((11 * 60 - 10..=14 * 60 + 10).contains(&noon), "{}: {sky}", city.name);
    }
}
