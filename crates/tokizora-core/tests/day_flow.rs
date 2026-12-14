//! Tentative plans, running late, tasks without a time and alarms.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "America/Los_Angeles";
/// Sunday 13 December 2026, 08:00 in Los Angeles.
const NOW: &str = "2026-12-13T16:00:00Z";

struct App(TokizoraEngine, i64);

impl App {
    fn new() -> Self {
        let mut app = App(TokizoraEngine::new(), 0);
        app.at(NOW);
        app.call(json!({"method": "setDeviceLocale", "hour12": false, "weekStart": "monday", "timeZone": TZ})).unwrap();
        app
    }

    fn at(&mut self, now: &str) {
        self.1 = now.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    }

    fn call(&mut self, request: Value) -> Result<Value, String> {
        self.0.dispatch_json(&request.to_string(), self.1).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
    }

    fn run(&mut self, command: Value) -> Result<Value, String> {
        self.call(json!({"method": "applyCommand", "command": command}))
    }

    fn add(&mut self, item: Value) {
        self.run(json!({"kind": "createItem", "item": item})).unwrap();
    }

    fn done(&mut self, id: &str, is_done: bool) {
        let mut item = serde_json::to_value(self.0.get_item(id).unwrap()).unwrap();
        item["isCompleted"] = json!(is_done);
        self.run(json!({"kind": "updateItem", "item": item})).unwrap();
    }
}

fn plan(id: &str, from: &str, to: &str, extra: Value) -> Value {
    let mut item = json!({"id": id, "kind": "event", "title": id, "timeMode": {"kind": "floatingLocal",
        "startLocal": format!("2026-12-13T{from}:00"), "endLocal": format!("2026-12-13T{to}:00")}});
    item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    item
}

#[test]
fn a_tentative_plan_still_holds_its_time() {
    let mut app = App::new();
    app.add(plan("Maybe", "10:00", "11:00", json!({"isTentative": true})));
    app.add(plan("Sure", "10:30", "11:30", json!({})));
    let day = app.call(json!({"method": "projectDay", "date": "2026-12-13", "viewTz": TZ})).unwrap();
    let maybe = &day["timedItems"][0];
    assert_eq!((&maybe["item"]["isTentative"], &maybe["hasCoreConflict"], &day["busyMin"]), (&json!(true), &json!(true), &json!(90)));
    // Through a file and back.
    let ics = app.call(json!({"method": "exportIcs", "viewTz": TZ})).unwrap();
    assert!(ics["text"].as_str().unwrap().contains("STATUS:TENTATIVE"));
    let mut other = App::new();
    other.call(json!({"method": "importIcs", "text": ics["text"]})).unwrap();
    let flags: Vec<bool> = other.0.list_items().iter().map(|i| i.is_tentative).collect();
    assert_eq!(flags.iter().filter(|f| **f).count(), 1);
}

#[test]
fn late_moves_what_can_move_up_to_a_fixed_plan() {
    let mut app = App::new();
    app.add(plan("Breakfast", "08:00", "08:30", json!({"isFlexible": true})));
    app.add(plan("Gym", "09:00", "10:00", json!({"isFlexible": true})));
    app.add(plan("Groceries", "10:00", "10:30", json!({"kind": "task"})));
    app.add(plan("Dentist", "11:15", "12:00", json!({"buffers": {"prepMin": 0, "travelMin": 20, "recoveryMin": 0}})));
    app.add(plan("Laundry", "13:00", "14:00", json!({"isFlexible": true})));
    let late = |app: &mut App, min: u16, preview: bool| app.call(json!({"method": "runLate", "date": "2026-12-13", "afterMinute": 500, "deltaMin": min, "viewTz": TZ, "preview": preview})).unwrap();

    let seen = late(&mut app, 15, true);
    assert_eq!(seen["summary"], "Moved 2 plans 15 min later. Stopped before Dentist at 11:15.");
    assert_eq!(seen["moved"][0], json!({"itemId": "Gym", "title": "Gym", "fromLabel": "09:00", "toLabel": "09:15"}));
    assert_eq!((&seen["left"], seen.get("result")), (&json!(1), None));
    let before = app.0.export_snapshot_json().unwrap();

    // Half an hour would run groceries into the drive to the dentist.
    let done = late(&mut app, 30, false);
    assert_eq!(done["summary"], "Moved Gym 30 min later. Stopped before Dentist at 11:15.");
    assert_eq!((&done["left"], &done["stoppedBy"]["startLabel"]), (&json!(2), &json!("11:15")));
    let start = |app: &App, id: &str| serde_json::to_value(&app.0.get_item(id).unwrap().time_mode).unwrap()["startLocal"].as_str().unwrap()[11..16].to_string();
    assert_eq!(["Breakfast", "Gym", "Groceries", "Dentist", "Laundry"].map(|id| start(&app, id)), ["08:00", "09:30", "10:00", "11:15", "13:00"]);
    app.call(json!({"method": "undo"})).unwrap();
    assert_eq!(app.0.export_snapshot_json().unwrap(), before, "one step back");
}

#[test]
fn late_at_the_edges() {
    let mut app = App::new();
    let late = |app: &mut App, after: u16, min: u16| app.call(json!({"method": "runLate", "date": "2026-12-13", "afterMinute": after, "deltaMin": min, "viewTz": TZ})).map(|r| r["summary"].as_str().unwrap().to_string());
    assert_eq!(late(&mut app, 0, 15).unwrap(), "Nothing left to move today.");
    app.add(plan("Call", "10:00", "11:00", json!({})));
    assert_eq!(late(&mut app, 0, 15).unwrap(), "Nothing can move before Call at 10:00.");
    app.add(plan("Read", "23:00", "23:50", json!({"isFlexible": true})));
    assert_eq!(late(&mut app, 1300, 15).unwrap(), "Nothing left to move today.", "not into tomorrow");
    assert_eq!(late(&mut app, 1300, 10).unwrap(), "Moved Read 10 min later.");
    assert!(late(&mut app, 0, 0).is_err() && late(&mut app, 0, 800).is_err());
    // One day of a series moves on its own.
    let mut walk = plan("Walk", "07:00", "07:30", json!({"isFlexible": true}));
    walk["rrule"] = json!("FREQ=DAILY");
    app.add(walk);
    assert_eq!(late(&mut app, 400, 20).unwrap(), "Moved Walk 20 min later. Stopped before Call at 10:00.");
    let at = |app: &mut App, date: &str| {
        let day = app.call(json!({"method": "projectDay", "date": date, "viewTz": TZ})).unwrap();
        day["timedItems"].as_array().unwrap().iter().find(|t| t["item"]["title"] == "Walk").unwrap()["startLabel"].clone()
    };
    assert_eq!((at(&mut app, "2026-12-13"), at(&mut app, "2026-12-14")), (json!("07:20"), json!("07:00")));
}

#[test]
fn a_task_comes_back_some_days_after_it_is_done() {
    let mut app = App::new();
    let mut water = plan("water", "18:00", "18:15", json!({"kind": "task", "repeatAfterDays": 14, "checklist": [{"id": "c", "label": "Fern", "done": true}]}));
    water["timeMode"] = json!({"kind": "fixedUtc", "startUtc": "2026-12-11T02:00:00Z", "endUtc": "2026-12-11T02:15:00Z"});
    app.add(water);
    // Done at 23:00 on the 13th in Los Angeles, already the 14th in UTC.
    app.at("2026-12-14T07:00:00Z");
    app.done("water", true);
    let item = |app: &App, id: &str| app.0.get_item(id).map(|i| serde_json::to_value(i).unwrap());
    assert_eq!(item(&app, "water").unwrap()["completedAt"], "2026-12-14T07:00:00Z");
    let next = item(&app, "water~2").unwrap();
    assert_eq!(next["timeMode"], json!({"kind": "fixedUtc", "startUtc": "2026-12-28T02:00:00Z", "endUtc": "2026-12-28T02:15:00Z"}), "27 December, 18:00 there");
    assert_eq!((&next["isCompleted"], &next["checklist"][0]["done"], next.get("completedAt")), (&json!(false), &json!(false), None));
    // Unticking takes the next one away again; undo does both as well.
    app.done("water", false);
    assert!(item(&app, "water~2").is_none() && item(&app, "water").unwrap().get("completedAt").is_none());
    app.call(json!({"method": "undo"})).unwrap();
    app.done("water~2", true);
    assert!(item(&app, "water~3").is_some());
    app.call(json!({"method": "undo"})).unwrap();
    app.call(json!({"method": "undo"})).unwrap();
    assert!(item(&app, "water~2").is_none() && !app.0.get_item("water").unwrap().is_completed);
    let mut both = plan("both", "09:00", "10:00", json!({"repeatAfterDays": 3}));
    both["rrule"] = json!("FREQ=DAILY");
    assert!(app.run(json!({"kind": "createItem", "item": both})).is_err());
}

#[test]
fn weeks_and_months_for_tasks() {
    let mut app = App::new();
    let task = |id: &str, bucket: Value| json!({"id": id, "kind": "task", "title": id, "bucket": bucket});
    for (id, span, from) in [("old", "week", "2026-11-30"), ("week", "week", "2026-12-07"), ("month", "month", "2026-12-31"), ("next", "week", "2026-12-14"), ("jan", "month", "2027-01-01")] {
        app.add(task(id, json!({"span": span, "from": from})));
    }
    app.add(task("some day", Value::Null));
    let lists = |app: &mut App| {
        let b = app.call(json!({"method": "taskBuckets", "viewTz": TZ})).unwrap();
        ["thisWeek", "thisMonth", "later", "someday"].map(|k| b[k].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap().to_string()).collect::<Vec<_>>().join(","))
    };
    assert_eq!(lists(&mut app), ["old,week", "month", "next,jan", "some day"]);
    app.done("old", true);
    assert_eq!(lists(&mut app)[0], "week,old", "done ones stay to the end of the week");
    // Monday: a new week, with what was left over.
    app.at("2026-12-14T16:00:00Z");
    assert_eq!(lists(&mut app), ["week,next", "month", "jan", "some day"]);

    let done = app.run(json!({"kind": "setBucket", "itemId": "some day", "span": "month", "viewTz": TZ})).unwrap();
    assert_eq!(done["undoLabel"], "Move \"some day\" to this month");
    assert_eq!(lists(&mut app)[1], "month,some day");
    // With a time it leaves the tray, and back in it loses the time.
    app.run(json!({"kind": "scheduleItem", "itemId": "some day", "timeMode": {"kind": "allDay", "startDate": "2026-12-20", "endDate": "2026-12-20"}})).unwrap();
    assert_eq!((lists(&mut app)[1].as_str(), app.0.get_item("some day").unwrap().bucket.is_none()), ("month", true));
    app.run(json!({"kind": "setBucket", "itemId": "some day", "span": "week", "viewTz": TZ})).unwrap();
    assert_eq!(lists(&mut app)[0], "week,next,some day");
    app.run(json!({"kind": "setBucket", "itemId": "some day", "viewTz": TZ})).unwrap();
    assert_eq!(lists(&mut app)[3], "some day");
}

#[test]
fn a_flexible_chore_returns_to_a_week() {
    let mut app = App::new();
    app.add(json!({"id": "filter", "kind": "task", "title": "Clean filter", "repeatAfterDays": 30, "bucket": {"span": "week", "from": "2026-12-13"}}));
    app.done("filter", true);
    assert_eq!(serde_json::to_value(app.0.get_item("filter~2").unwrap().bucket.as_ref().unwrap()).unwrap(), json!({"span": "week", "from": "2027-01-12"}));
}

#[test]
fn years_are_counted() {
    let mut app = App::new();
    let yearly = |id: &str, title: &str, since: i32| json!({"id": id, "kind": "event", "title": title, "startYear": since, "rrule": "FREQ=YEARLY",
        "timeMode": {"kind": "allDay", "startDate": "2020-12-20", "endDate": "2020-12-20"}});
    for (i, (title, since)) in [("Mom's Birthday", 1966), ("Birthday party", 2025), ("Ana and Tom's Wedding Anniversary", 2023), ("Started at Acme", 2025), ("Anniversary", 2015), ("Birth", 2026)].iter().enumerate() {
        app.add(yearly(&i.to_string(), title, *since));
    }
    let shown = |app: &mut App, date: &str| -> Vec<String> {
        let day = app.call(json!({"method": "projectDay", "date": date, "viewTz": TZ})).unwrap();
        let mut all: Vec<_> = day["allDayItems"].as_array().unwrap().iter().map(|i| (i["id"].as_str().unwrap().to_string(), i.get("displayTitle").unwrap_or(&i["title"]).as_str().unwrap().to_string())).collect();
        all.sort();
        all.into_iter().map(|(_, t)| t).collect()
    };
    assert_eq!(shown(&mut app, "2026-12-20"), ["Mom's 60th Birthday", "1st Birthday party", "Ana and Tom's 3rd Wedding Anniversary", "Started at Acme · 1 year", "11th Anniversary", "Birth"]);
    assert_eq!(shown(&mut app, "2027-12-20")[1], "2nd Birthday party");
    // What is shown is never saved.
    let day = app.call(json!({"method": "projectDay", "date": "2026-12-20", "viewTz": TZ})).unwrap();
    let base = day["allDayItems"].as_array().unwrap().iter().find(|i| i["title"] == "Mom's Birthday").unwrap().clone();
    let mut item = base.clone();
    item["notes"] = json!("Cake");
    app.run(json!({"kind": "editSeries", "base": base, "item": item, "scope": "one", "viewTz": TZ})).unwrap();
    assert!(!app.0.export_snapshot_json().unwrap().contains("60th"));
}

#[test]
fn an_urgent_alert_says_so() {
    let mut app = App::new();
    app.add(plan("Flight", "12:00", "15:00", json!({"isUrgent": true})));
    app.add(plan("Lunch", "16:00", "17:00", json!({})));
    let alerts = app.call(json!({"method": "upcomingAlerts", "viewTz": TZ, "leadMin": 10, "days": 1})).unwrap();
    assert_eq!((&alerts[0]["isUrgent"], &alerts[1]["isUrgent"]), (&json!(true), &json!(false)));
}

#[test]
fn quick_add_knows_weeks_months_and_tentative() {
    let mut app = App::new();
    let mut draft = |input: &str| app.call(json!({"method": "parseQuickAdd", "input": input, "referenceLocal": "2026-12-13T08:00:00", "viewTz": TZ})).unwrap();
    let parsed = draft("Call the bank this week");
    let d = &parsed["draft"];
    assert_eq!((&d["title"], &d["kind"], &d["timeMode"]["kind"]), (&json!("Call the bank"), &json!("task"), &json!("unscheduled")));
    assert_eq!(d["bucket"], json!({"span": "week", "from": "2026-12-13"}));
    assert_eq!(draft("Renew passport this month")["draft"]["bucket"]["span"], "month");
    // A day says more than a week.
    let dinner = draft("tentative Dinner this week friday 7pm")["draft"].clone();
    assert_eq!((&dinner["title"], &dinner["isTentative"], dinner.get("bucket"), &dinner["timeMode"]["kind"]), (&json!("Dinner"), &json!(true), None, &json!("fixedUtc")));
}
