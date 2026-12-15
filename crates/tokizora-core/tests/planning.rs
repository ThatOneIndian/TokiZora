//! Trips with stays and journeys, the year, insights, copies, "duplicate to" and the sky's light.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "America/Los_Angeles";

struct App(TokizoraEngine, i64);

impl App {
    /// Sunday 13 December 2026, noon in Los Angeles.
    fn new() -> Self {
        App(TokizoraEngine::new(), "2026-12-13T20:00:00Z".parse::<jiff::Timestamp>().unwrap().as_millisecond())
    }

    fn call(&mut self, request: Value) -> Value {
        let text = self.0.dispatch_json(&request.to_string(), self.1).unwrap_or_else(|e| panic!("{request}: {e}"));
        serde_json::from_str(&text).unwrap()
    }

    fn fails(&mut self, request: Value) -> bool {
        self.0.dispatch_json(&request.to_string(), self.1).is_err()
    }

    fn add(&mut self, item: Value) {
        self.call(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    }

    fn layer(&mut self, id: &str, extra: Value) {
        let layer = with(json!({"id": id, "name": id.to_uppercase(), "colorHex": "#7C9EF8"}), extra);
        self.call(json!({"method": "applyCommand", "command": {"kind": "upsertLayer", "layer": layer}}));
    }

    fn prefs(&mut self, preferences: Value) {
        self.call(json!({"method": "applyCommand", "command": {"kind": "setPreferences", "preferences": preferences}}));
    }

    fn day(&mut self, date: &str) -> Value {
        self.call(json!({"method": "projectDay", "date": date, "viewTz": TZ}))
    }
}

fn with(mut item: Value, extra: Value) -> Value {
    item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    item
}

fn all_day(id: &str, from: &str, to: &str, extra: Value) -> Value {
    with(json!({"id": id, "kind": "event", "title": id, "timeMode": {"kind": "allDay", "startDate": from, "endDate": to}}), extra)
}

fn at(id: &str, from: &str, to: &str, extra: Value) -> Value {
    with(json!({"id": id, "kind": "event", "title": id, "timeMode": {"kind": "fixedUtc", "startUtc": from, "endUtc": to}}), extra)
}

fn titles(items: &Value) -> Vec<String> {
    let shown = |i: &Value| i.get("displayTitle").unwrap_or(&i["title"]).as_str().unwrap().to_string();
    items.as_array().unwrap().iter().map(|i| shown(i.get("item").unwrap_or(i))).collect()
}

fn japan() -> App {
    let mut app = App::new();
    app.add(all_day("japan", "2026-12-20", "2026-12-23", json!({"kind": "context", "title": "Japan", "location": "Tokyo"})));
    app.add(at("flight", "2026-12-20T18:30:00Z", "2026-12-21T06:20:00Z", json!({"title": "NH 105", "tripId": "japan", "tripRole": "transit", "zones": [TZ, "Asia/Tokyo"]})));
    app.add(all_day("hotel", "2026-12-21", "2026-12-23", json!({"title": "Hotel Gracery", "location": "Kabukicho 1-19-1", "tripId": "japan", "tripRole": "lodging"})));
    app.add(at("early", "2026-12-18T20:00:00Z", "2026-12-18T21:00:00Z", json!({"title": "Pick up *rail* pass", "tripId": "japan"})));
    app.add(all_day("ski", "2026-12-22", "2026-12-28", json!({"kind": "context", "title": "Ski trip"})));
    app.add(all_day("pass", "2026-12-22", "2026-12-22", json!({"title": "Lift pass", "tripId": "ski"})));
    app.add(at("museum", "2026-12-22T20:00:00Z", "2026-12-22T22:00:00Z", json!({"title": "Museum"})));
    app
}

#[test]
fn a_stay_is_on_every_day_and_a_journey_has_two_zones() {
    let mut app = japan();
    app.add(all_day("birthday", "2026-12-22", "2026-12-22", json!({"title": "Birthday"})));
    assert_eq!(titles(&app.day("2026-12-21")["allDayItems"]), ["Check in · Hotel Gracery"]);
    assert_eq!(titles(&app.day("2026-12-22")["allDayItems"])[0], "Hotel Gracery", "before the day's own");
    assert_eq!(titles(&app.day("2026-12-23")["allDayItems"]), ["Check out · Hotel Gracery"]);
    let flight = app.day("2026-12-20")["timedItems"][0].clone();
    assert_eq!(flight["zoneLabel"], "10:30 PST → 15:20 JST (+1)");
    app.call(json!({"method": "setDeviceLocale", "hour12": true, "weekStart": "sunday"}));
    assert_eq!(app.day("2026-12-20")["timedItems"][0]["zoneLabel"], "10:30 AM PST → 3:20 PM JST (+1)");
    app.add(at("train", "2026-12-28T03:00:00Z", "2026-12-28T05:00:00Z", json!({"tripRole": "transit", "zones": ["Asia/Kolkata", "Asia/Dubai"]})));
    let label = app.day("2026-12-27")["timedItems"][0]["zoneLabel"].clone();
    assert!(label.as_str().unwrap().ends_with("9:00 AM GMT+4"), "{label}");
    assert!(app.fails(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": at("x", "2026-12-28T03:00:00Z", "2026-12-28T05:00:00Z", json!({"zones": ["Mars"]}))}})));
}

#[test]
fn a_stay_with_times_leaves_the_hours_free() {
    let mut app = App::new();
    app.add(at("inn", "2026-12-21T23:00:00Z", "2026-12-23T19:00:00Z", json!({"title": "Inn", "tripRole": "lodging"})));
    let days = ["2026-12-21", "2026-12-22", "2026-12-23"].map(|d| app.day(d));
    assert_eq!(days.clone().map(|d| titles(&d["allDayItems"]).join("")), ["Check in 15:00 · Inn", "Inn", "Check out 11:00 · Inn"]);
    assert!(days.iter().all(|d| d["timedItems"] == json!([]) && d["busyMin"] == 0));
    let alerts = app.call(json!({"method": "upcomingAlerts", "viewTz": TZ, "leadMin": 10, "days": 10}));
    assert_eq!((alerts.as_array().unwrap().len(), &alerts[0]["occurrenceId"]), (1, &json!("inn")));
}

#[test]
fn the_plan_of_a_trip() {
    let mut app = japan();
    let plan = app.call(json!({"method": "tripPlan", "id": "japan", "viewTz": TZ}));
    let day = |i: usize, key: &str| plan["days"][i].get(key).map_or(vec![], titles);
    assert_eq!([0, 1, 2, 3].map(|i| day(i, "entries").join(",")), ["NH 105", "", "Museum", ""], "nothing from the ski trip");
    assert_eq!([0, 1, 2, 3].map(|i| day(i, "stays").join(",")), ["", "Check in · Hotel Gracery", "Hotel Gracery", "Check out · Hotel Gracery"]);
    assert_eq!((&plan["openDays"], titles(&plan["outside"])), (&json!(2), vec!["Pick up *rail* pass".to_string()]));

    let text = app.call(json!({"method": "tripText", "id": "japan", "viewTz": TZ}));
    assert_eq!(text["fileName"], "Japan.txt");
    assert_eq!(text["text"], "Japan\nDec 20 – Dec 23, 2026 · 4 days\nTokyo\n\
        \nDay 1 · Sunday, December 20\n- 10:30 PST → 15:20 JST (+1)  NH 105\n\
        \nDay 2 · Monday, December 21\n- Check in · Hotel Gracery — Kabukicho 1-19-1\n\
        \nDay 3 · Tuesday, December 22\n- Hotel Gracery\n- 12:00–14:00  Museum\n\
        \nDay 4 · Wednesday, December 23\n- Check out · Hotel Gracery\n\
        \nBefore and after\n- Fri, Dec 18, 12:00–13:00  Pick up *rail* pass\n\
        \nTimes are local to Los Angeles unless marked otherwise.\n");
    let md = app.call(json!({"method": "tripText", "id": "japan", "viewTz": TZ, "format": "markdown"}));
    let md = md["text"].as_str().unwrap();
    assert!(md.starts_with("# Japan\n") && md.contains("## Day 3 · Tuesday, December 22\n\n- Hotel Gracery\n- **12:00–14:00** Museum\n"));
    assert!(md.contains("Pick up \\*rail\\* pass"));
}

#[test]
fn the_same_invitation_in_two_calendars_is_shown_once() {
    let mut app = App::new();
    for id in ["work", "home"] {
        app.layer(id, json!({}));
    }
    app.layer("boss", json!({"localMemberId": "me", "members": [{"memberId": "me", "displayName": "Me", "role": "viewer"}]}));
    let (from, to) = ("2026-12-21T18:00:00Z", "2026-12-21T19:00:00Z");
    app.add(at("a", from, to, json!({"calendarId": "work", "icalUid": "u1", "title": "Planning"})));
    app.add(at("b", from, "2026-12-21T19:30:00Z", json!({"calendarId": "home", "icalUid": "u1", "title": "FW: Planning"})));
    app.add(at("c", from, to, json!({"calendarId": "home", "title": "Lunch"})));
    app.add(at("d", from, to, json!({"calendarId": "work", "title": " lunch! "})));
    app.add(at("e", from, to, json!({"calendarId": "work", "title": "Lunch"})));
    app.add(all_day("f", "2026-12-21", "2026-12-21", json!({"calendarId": "work", "title": "Offsite"})));
    app.add(all_day("g", "2026-12-21", "2026-12-21", json!({"calendarId": "home", "title": "Offsite"})));
    let day = app.day("2026-12-21");
    let ids = |v: &Value| v.as_array().unwrap().iter().map(|t| t.get("item").unwrap_or(t)["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(ids(&day["timedItems"]), ["a", "d", "e"], "two in one calendar are two events");
    assert_eq!(day["timedItems"][0]["item"]["copies"], json!([{"itemId": "b", "calendarId": "home", "calendarName": "HOME", "colorHex": "#7C9EF8"}]));
    assert_eq!((day["timedItems"][0]["columnCount"].as_u64(), ids(&day["allDayItems"])), (Some(3), vec!["f".to_string()]));
    let alerts = app.call(json!({"method": "upcomingAlerts", "viewTz": TZ, "leadMin": 10, "days": 10}));
    assert_eq!(alerts.as_array().unwrap().len(), 3);
    // Saving what was shown does not store the copies.
    app.call(json!({"method": "applyCommand", "command": {"kind": "updateItem", "item": day["timedItems"][0]["item"]}}));
    assert!(!app.0.export_snapshot_json().unwrap().contains("copies"));
    app.prefs(json!({"showEveryCopy": true}));
    assert_eq!(ids(&app.day("2026-12-21")["timedItems"]).len(), 5);
}

#[test]
fn copies_and_insights_name_calendars_as_the_calendar_list_does() {
    let mut app = App::new();
    let (from, to) = ("2026-12-21T18:00:00Z", "2026-12-21T19:00:00Z");
    let source = json!({"uid": "u1", "calendarName": "Team rota", "importId": "i1"});
    app.add(at("a", from, to, json!({"title": "Standup"})));
    app.add(at("b", from, to, json!({"calendarId": "ics-1", "title": "Standup", "importSource": source})));
    let names = |copies: &Value| copies.as_array().unwrap().iter().map(|c| c["calendarName"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(names(&app.day("2026-12-21")["timedItems"][0]["item"]["copies"]), ["Team rota"], "never the raw id");
    app.add(at("c", "2026-12-22T18:00:00Z", "2026-12-22T19:00:00Z", json!({"calendarId": "ics-1", "title": "Review", "importSource": source})));
    let week = app.call(json!({"method": "insights", "startDate": "2026-12-21", "endDate": "2026-12-27", "viewTz": TZ}));
    let mut shown: Vec<_> = week["calendars"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
    shown.sort_unstable();
    let mut listed: Vec<Value> = app.call(json!({"method": "listLayers"})).as_array().unwrap().iter().map(|l| l["name"].clone()).collect();
    listed.sort_by_key(|v| v.to_string());
    assert_eq!(shown, ["Personal", "Team rota"]);
    assert_eq!(listed, [json!("Personal"), json!("Team rota")]);
}

#[test]
fn an_own_calendar_is_shown_before_the_device_and_others() {
    let mut app = App::new();
    let (from, to) = ("2026-12-21T18:00:00Z", "2026-12-21T19:00:00Z");
    app.call(json!({"method": "setDeviceCalendars",
        "calendars": [{"id": "device:1", "name": "Google Work", "colorHex": "#112233"}],
        "events": [at("device:1:x", from, to, json!({"calendarId": "device:1", "title": "Sync"}))]}));
    let shown = |app: &mut App| app.day("2026-12-21")["timedItems"].as_array().unwrap().iter().map(|t| t["item"]["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(shown(&mut app), ["device:1:x"]);
    app.add(at("own", from, to, json!({"title": "Sync"})));
    assert_eq!(shown(&mut app), ["own"]);
}

#[test]
fn a_copy_for_another_day() {
    let mut app = App::new();
    let mut copy = |item: Value, start: Value| {
        let c = app.call(json!({"method": "duplicateTo", "item": item, "newId": "n", "date": "2027-07-01", "startMin": start, "viewTz": TZ}));
        assert_eq!((&c["id"], c.get("completedAt"), c.get("bucket")), (&json!("n"), None, None));
        c["timeMode"].clone()
    };
    // 10:00 stays 10:00 across the change of clocks.
    let visit = at("v", "2026-12-21T18:00:00Z", "2026-12-21T19:30:00Z", json!({"isCompleted": true, "completedAt": "2026-12-21T19:30:00Z"}));
    assert_eq!(copy(visit.clone(), Value::Null), json!({"kind": "fixedUtc", "startUtc": "2027-07-01T17:00:00Z", "endUtc": "2027-07-01T18:30:00Z"}));
    assert_eq!(copy(visit, json!(480)), json!({"kind": "fixedUtc", "startUtc": "2027-07-01T15:00:00Z", "endUtc": "2027-07-01T16:30:00Z"}));
    assert_eq!(copy(all_day("t", "2026-12-20", "2026-12-22", json!({})), json!(480)), json!({"kind": "allDay", "startDate": "2027-07-01", "endDate": "2027-07-03"}));
    let floating = json!({"id": "f", "kind": "event", "title": "f", "timeMode": {"kind": "floatingLocal", "startLocal": "2026-12-20T23:00:00", "endLocal": "2026-12-21T01:00:00"}});
    let moved = copy(floating, Value::Null);
    assert_eq!((&moved["startLocal"], &moved["endLocal"]), (&json!("2027-07-01T23:00:00"), &json!("2027-07-02T01:00:00")));
    let loose = json!({"id": "l", "kind": "task", "title": "l", "bucket": {"span": "week", "from": "2026-12-13"}});
    assert_eq!(copy(loose.clone(), Value::Null)["kind"], "allDay");
    assert_eq!(copy(loose, json!(600))["endUtc"], "2027-07-01T18:00:00Z");
    assert!(app.fails(json!({"method": "duplicateTo", "item": all_day("t", "2026-12-20", "2026-12-22", json!({})), "newId": "n", "date": "soon", "viewTz": TZ})));
}

#[test]
fn a_year_at_once() {
    let mut app = japan();
    app.prefs(json!({"holidays": ["us"]}));
    app.layer("work", json!({}));
    app.add(all_day("fair", "2026-12-19", "2026-12-21", json!({"calendarId": "work", "title": "Book fair"})));
    app.add(all_day("tax", "2026-04-15", "2026-04-15", json!({"title": "Taxes", "isUrgent": true})));
    app.add(all_day("show", "2026-12-30", "2027-01-04", json!({"title": "Exhibition", "countdown": true})));
    app.call(json!({"method": "applyCommand", "command": {"kind": "upsertDayNote", "note": {"id": "n", "date": "2026-03-03", "text": "Rain"}}}));
    let year = app.call(json!({"method": "projectYear", "year": 2026, "viewTz": TZ}));
    let days = year["days"].as_array().unwrap();
    assert_eq!((days.len(), &days[0]["date"], &days[0]["holiday"], &days[61]["hasNote"]), (365, &json!("2026-01-01"), &json!("New Year's Day"), &json!(true)));
    assert_eq!(days[353]["busyLevel"], 3, "the flight on 20 December");
    let bar = |b: &Value| format!("{} {} {} {}", b["title"].as_str().unwrap(), b["startDate"].as_str().unwrap(), b["endDate"].as_str().unwrap(), b["lane"]);
    assert_eq!(year["bars"].as_array().unwrap().iter().map(bar).collect::<Vec<_>>(), [
        "Book fair 2026-12-19 2026-12-21 2", "Japan 2026-12-20 2026-12-23 0", "Hotel Gracery 2026-12-21 2026-12-23 3",
        "Ski trip 2026-12-22 2026-12-28 1", "Exhibition 2026-12-30 2026-12-31 0",
    ]);
    assert_eq!(year["laneCount"], 4);
    let marks: Vec<&str> = year["marks"].as_array().unwrap().iter().map(|m| m["title"].as_str().unwrap()).collect();
    assert_eq!(marks, ["Taxes", "Exhibition"]);
    let work = app.call(json!({"method": "projectYear", "year": 2026, "viewTz": TZ, "calendarIds": ["work"]}));
    assert_eq!((work["bars"].as_array().unwrap().len(), &work["days"][353]["busyLevel"], &work["days"][0]["holiday"]), (1, &json!(0), &json!("New Year's Day")));
    assert_eq!(app.call(json!({"method": "projectYear", "year": 2028, "viewTz": TZ}))["days"].as_array().unwrap().len(), 366);
}

#[test]
fn where_the_time_goes() {
    let mut app = App::new();
    app.layer("work", json!({}));
    app.add(at("a", "2026-12-14T17:00:00Z", "2026-12-14T19:00:00Z", json!({"calendarId": "work", "buffers": {"prepMin": 0, "travelMin": 30, "recoveryMin": 0}})));
    app.add(at("b", "2026-12-14T18:00:00Z", "2026-12-14T19:30:00Z", json!({})));
    app.add(at("c", "2026-12-16T06:00:00Z", "2026-12-16T10:00:00Z", json!({"calendarId": "work"})));
    app.add(at("before", "2026-12-08T18:00:00Z", "2026-12-08T19:00:00Z", json!({"calendarId": "work"})));
    app.add(all_day("d", "2026-12-14", "2026-12-18", json!({})));
    app.add(json!({"id": "t", "kind": "task", "title": "t", "isCompleted": true, "completedAt": "2026-12-15T08:30:00Z"}));
    app.add(json!({"id": "u", "kind": "task", "title": "u", "isCompleted": true, "completedAt": "2026-12-14T07:30:00Z"}));
    let week = app.call(json!({"method": "insights", "startDate": "2026-12-14", "endDate": "2026-12-20", "viewTz": TZ}));
    assert_eq!((&week["totalMin"], &week["totalLabel"], &week["travelLabel"], &week["tasksDone"]), (&json!(390), &json!("6 h 30 min"), &json!("30 min"), &json!(1)));
    assert_eq!((&week["previousMin"], &week["changeLabel"]), (&json!(60), &json!("5 h 30 min more than before")));
    let days: Vec<u64> = week["days"].as_array().unwrap().iter().map(|d| d["minutes"].as_u64().unwrap()).collect();
    assert_eq!(days, [150, 120, 120, 0, 0, 0, 0], "split at midnight");
    let calendars: Vec<_> = week["calendars"].as_array().unwrap().iter().map(|c| (c["calendarId"].as_str().unwrap(), c["minutes"].as_u64().unwrap(), c["share"].as_f64().unwrap())).collect();
    assert_eq!(calendars, [("work", 360, 0.8), ("local", 90, 0.2)]);
    let empty = app.call(json!({"method": "insights", "startDate": "2026-01-01", "endDate": "2026-01-07", "viewTz": TZ}));
    assert_eq!((&empty["totalMin"], &empty["changeLabel"], &empty["calendars"]), (&json!(0), &json!(""), &json!([])));
    assert!(app.fails(json!({"method": "insights", "startDate": "2026-12-14", "endDate": "2026-12-13", "viewTz": TZ})));
}

#[test]
fn golden_and_blue_hours() {
    let mut app = App::new();
    app.prefs(json!({"skyCity": "los-angeles"}));
    let mut bands = |date: &str, city: &str| app.call(json!({"method": "sky", "startDate": date, "endDate": date, "cityId": city}))[0].clone();
    let line = |b: &Value| format!("{} {}-{}", b["kind"].as_str().unwrap(), b["startLabel"].as_str().unwrap(), b["endLabel"].as_str().unwrap());
    let day = bands("2026-12-13", "los-angeles");
    let all: Vec<String> = day["bands"].as_array().unwrap().iter().map(line).collect();
    assert_eq!(all.len(), 6, "{all:?}");
    let kinds: Vec<&str> = all.iter().map(|l| l.split(' ').next().unwrap()).collect();
    assert_eq!(kinds, ["astronomical", "blue", "golden", "golden", "blue", "astronomical"]);
    // Each ends where the next begins, around sunrise and sunset.
    let label = |i: usize, key: &str| day["bands"][i][key].as_str().unwrap().to_string();
    assert_eq!((label(1, "endLabel"), label(3, "endLabel")), (label(2, "startLabel"), label(4, "startLabel")));
    assert!(label(2, "startLabel").as_str() < day["sunriseLabel"].as_str().unwrap() && label(2, "endLabel").as_str() > day["sunriseLabel"].as_str().unwrap());
    // Tromsø in December: the sun never reaches the horizon.
    let north = bands("2026-12-21", "tromso");
    assert_eq!(north["polar"], "Down all day");
    assert!(north["bands"].as_array().unwrap().iter().filter(|b| b["kind"] == "golden").count() <= 1);
    app.prefs(json!({"skyCity": "los-angeles", "goldenAboveHorizon": true}));
    let short = app.call(json!({"method": "sky", "startDate": "2026-12-13", "endDate": "2026-12-13"}))[0]["bands"][2].clone();
    assert!(short["startLabel"].as_str().unwrap() > label(2, "startLabel").as_str());
}

#[test]
fn light_follows_the_sun() {
    let mut app = App::new();
    let mut light = |request: Value| -> Vec<f64> {
        let stops = app.call(with(json!({"method": "skyLight", "date": "2026-12-13"}), request));
        let stops = stops.as_array().unwrap();
        assert_eq!((stops.len(), &stops[96]["min"]), (97, &json!(1440)));
        stops.iter().map(|s| s["light"].as_f64().unwrap()).collect()
    };
    let la = light(json!({"viewTz": TZ}));
    assert_eq!((la[0], la[48], la[96]), (0.0, 1.0, 0.0));
    assert!(la[27] > 0.0 && la[27] < 1.0, "dawn around 6:45");
    assert!(la[..48].windows(2).all(|w| w[0] <= w[1]) && la[48..].windows(2).all(|w| w[0] >= w[1]), "one day, one night");
    let somewhere = light(json!({"viewTz": "Etc/GMT+3"}));
    assert_eq!((somewhere[0], somewhere[48]), (0.0, 1.0));
    assert!(light(json!({"viewTz": "Asia/Tokyo", "cityId": "tokyo"})) != la);
}
