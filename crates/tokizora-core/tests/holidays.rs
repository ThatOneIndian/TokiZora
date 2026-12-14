//! Holiday calendars: shown everywhere a day is shown, and never mistaken for the user's own.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "Asia/Tokyo";
const NOW: &str = "2026-09-01T00:00:00Z";

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    let now = NOW.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    app.dispatch_json(&request.to_string(), now).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

fn switch_on(app: &mut TokizoraEngine, countries: Value) {
    call(app, json!({"method": "applyCommand", "command": {"kind": "setPreferences", "preferences": {"holidays": countries}}})).unwrap();
}

fn all_day(app: &mut TokizoraEngine, date: &str) -> Vec<(String, String)> {
    let day = call(app, json!({"method": "projectDay", "date": date, "viewTz": TZ})).unwrap();
    day["allDayItems"].as_array().unwrap().iter()
        .map(|i| (i["title"].as_str().unwrap().to_string(), i["notes"].as_str().unwrap().to_string())).collect()
}

#[test]
fn off_until_switched_on_and_undoable() {
    let mut app = TokizoraEngine::new();
    assert!(all_day(&mut app, "2026-09-22").is_empty());
    switch_on(&mut app, json!(["jp"]));
    assert_eq!(all_day(&mut app, "2026-09-22"), [("Citizens' Holiday".to_string(), "国民の休日".to_string())]);
    assert!(all_day(&mut app, "2026-07-03").is_empty(), "only the country asked for");
    let calendars = call(&mut app, json!({"method": "listHolidayCalendars"})).unwrap();
    assert_eq!(calendars[0]["name"], "Holidays · Japan");
    assert_eq!((&calendars[0]["isOn"], &calendars[1]["isOn"]), (&json!(true), &json!(false)));
    assert_eq!(call(&mut app, json!({"method": "undo"})).unwrap()["undoLabel"], "Change holidays");
    assert!(all_day(&mut app, "2026-09-22").is_empty());
}

#[test]
fn month_search_and_open_times_know_them() {
    let mut app = TokizoraEngine::new();
    switch_on(&mut app, json!(["jp", "us"]));
    let month = call(&mut app, json!({"method": "projectMonth", "month": "2026-09", "viewTz": TZ})).unwrap();
    let titles: Vec<&str> = month["days"].as_array().unwrap().iter().flat_map(|d| d["allDayItems"].as_array().unwrap()).map(|i| i["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Labor Day", "Respect for the Aged Day", "Citizens' Holiday", "Autumnal Equinox Day"]);

    let hits = call(&mut app, json!({"method": "searchItems", "query": "海の日", "viewTz": TZ})).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 1, "the next one only");
    assert_eq!(hits[0]["date"], "2027-07-19");

    let open = call(&mut app, json!({"method": "findTime", "viewTz": TZ, "options": {"from": "2026-09-22", "days": 1}})).unwrap();
    assert_eq!(open[0]["dayNote"], "Citizens' Holiday");
}

#[test]
fn never_stored_exported_alerted_or_changed() {
    let mut app = TokizoraEngine::new();
    switch_on(&mut app, json!(["jp"]));
    let mine = json!({"id": "a", "kind": "event", "title": "Lunch",
        "timeMode": {"kind": "floatingLocal", "startLocal": "2026-09-22T12:00:00", "endLocal": "2026-09-22T13:00:00"}});
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": mine}})).unwrap();

    let snapshot = call(&mut app, json!({"method": "exportSnapshot"})).unwrap();
    assert_eq!(snapshot["items"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["preferences"]["holidays"], json!(["jp"]), "the choice is kept");
    let ics = call(&mut app, json!({"method": "exportIcs", "viewTz": TZ})).unwrap();
    assert_eq!(ics["count"], 1);
    let alerts = call(&mut app, json!({"method": "upcomingAlerts", "viewTz": TZ, "leadMin": 5, "days": 30})).unwrap();
    assert_eq!(alerts.as_array().unwrap().len(), 1);
    assert_eq!(call(&mut app, json!({"method": "listLayers"})).unwrap().as_array().unwrap().len(), 1);

    let day = call(&mut app, json!({"method": "projectDay", "date": "2026-09-22", "viewTz": TZ})).unwrap();
    let holiday = day["allDayItems"][0].clone();
    for command in [
        json!({"kind": "updateItem", "item": holiday}),
        json!({"kind": "deleteItem", "itemId": holiday["id"]}),
        json!({"kind": "createItem", "item": {"id": "b", "calendarId": "holidays:jp", "kind": "event", "title": "Mine"}}),
    ] {
        assert!(call(&mut app, json!({"method": "applyCommand", "command": command})).is_err());
    }
    // A copy is the user's own.
    let copy = call(&mut app, json!({"method": "duplicateItem", "item": holiday, "newId": "c"})).unwrap();
    assert_eq!(copy["calendarId"], "local");
}

#[test]
fn a_trip_counts_plans_not_holidays() {
    let mut app = TokizoraEngine::new();
    switch_on(&mut app, json!(["jp"]));
    let trip = json!({"id": "trip", "kind": "context", "title": "Kyoto", "timeMode": {"kind": "allDay", "startDate": "2026-09-21", "endDate": "2026-09-23"}});
    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": trip}})).unwrap();
    let plan = call(&mut app, json!({"method": "tripPlan", "id": "trip", "viewTz": TZ})).unwrap();
    assert_eq!((&plan["entryCount"], &plan["openDays"]), (&json!(0), &json!(3)));
}

#[test]
fn a_day_both_countries_keep_is_shown_once_and_behind_the_users_own() {
    let mut app = TokizoraEngine::new();
    switch_on(&mut app, json!(["jp", "us"]));
    let day = |app: &mut TokizoraEngine, date: &str| call(app, json!({"method": "projectDay", "date": date, "viewTz": TZ})).unwrap()["allDayItems"].clone();
    let new_year = day(&mut app, "2027-01-01");
    assert_eq!(new_year.as_array().unwrap().len(), 1);
    assert_eq!((&new_year[0]["notes"], &new_year[0]["copies"][0]["calendarName"]), (&json!("元日"), &json!("Holidays · United States")));

    call(&mut app, json!({"method": "applyCommand", "command": {"kind": "createItem", "item": {
        "id": "mine", "calendarId": "local", "kind": "event", "title": "Christmas Day",
        "timeMode": {"kind": "allDay", "startDate": "2026-12-25", "endDate": "2026-12-25"}}}})).unwrap();
    let christmas = day(&mut app, "2026-12-25");
    assert_eq!((christmas.as_array().unwrap().len(), &christmas[0]["id"]), (1, &json!("mine")));
}
