//! The trash, day notes and "when did I last".

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "America/Los_Angeles";

struct App(TokizoraEngine, i64);

impl App {
    /// Sunday 13 December 2026, noon in Los Angeles.
    fn new() -> Self {
        let mut app = App(TokizoraEngine::new(), 0);
        app.at("2026-12-13T20:00:00Z");
        app
    }

    fn at(&mut self, now: &str) {
        self.1 = now.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    }

    fn call(&mut self, request: Value) -> Value {
        let text = self.0.dispatch_json(&request.to_string(), self.1).unwrap_or_else(|e| panic!("{request}: {e}"));
        serde_json::from_str(&text).unwrap()
    }

    fn run(&mut self, command: Value) -> Value {
        self.call(json!({"method": "applyCommand", "command": command}))
    }

    fn add(&mut self, item: Value) {
        self.run(json!({"kind": "createItem", "item": item}));
    }

    fn trash(&mut self) -> Vec<String> {
        let lines = self.call(json!({"method": "listTrash"}));
        lines.as_array().unwrap().iter().map(|l| format!("{} {} {}", l["kind"].as_str().unwrap(), l["title"].as_str().unwrap(), l["daysLeft"])).collect()
    }

    fn restore_first(&mut self) -> Value {
        let id = self.call(json!({"method": "listTrash"}))[0]["id"].clone();
        self.run(json!({"kind": "restoreFromTrash", "trashId": id}))
    }

    fn days(&mut self, id: &str, start: &str, end: &str) -> Vec<String> {
        let range = self.call(json!({"method": "projectRange", "startDate": start, "endDate": end, "viewTz": TZ}));
        let has = |d: &Value| d["allDayItems"].as_array().unwrap().iter().any(|i| i["id"].as_str().unwrap().starts_with(id));
        range["days"].as_array().unwrap().iter().filter(|d| has(d)).map(|d| d["date"].as_str().unwrap()[8..].to_string()).collect()
    }

    fn state(&self) -> Value {
        let mut s: Value = serde_json::from_str(&self.0.export_snapshot_json().unwrap()).unwrap();
        s.as_object_mut().unwrap().remove("trash");
        s.as_object_mut().unwrap().remove("pendingSync");
        s
    }
}

fn day(id: &str, title: &str, date: &str) -> Value {
    json!({"id": id, "kind": "event", "title": title, "timeMode": {"kind": "allDay", "startDate": date, "endDate": date}})
}

fn class() -> Value {
    let mut class = day("class", "Class", "2026-12-14");
    class["rrule"] = json!("FREQ=DAILY;COUNT=6");
    class
}

#[test]
fn a_plan_comes_back_as_it_was() {
    let mut app = App::new();
    let mut dentist = day("d", "Dentist", "2026-12-20");
    dentist["checklist"] = json!([{"id": "c", "label": "Card", "done": true}]);
    app.add(dentist);
    app.run(json!({"kind": "setTravelPlan", "itemId": "d", "plan": {"mode": "walking"}}));
    let before = app.state();
    app.run(json!({"kind": "deleteItem", "itemId": "d"}));
    assert_eq!(app.trash(), ["item Dentist 30"]);
    assert_eq!(app.restore_first()["undoLabel"], "Restore \"Dentist\"");
    assert_eq!(app.state(), before);
    assert!(app.trash().is_empty());
    // Undoing the restore deletes it again, and undoing that brings it back.
    app.call(json!({"method": "undo"}));
    assert_eq!((app.trash().len(), app.0.list_items().len()), (1, 0));
    app.call(json!({"method": "undo"}));
    assert_eq!((app.trash().len(), app.0.list_items().len()), (0, 1));
    app.call(json!({"method": "redo"}));
    assert_eq!(app.trash(), ["item Dentist 30"]);
}

#[test]
fn a_series_one_day_of_it_and_the_rest_of_it() {
    let mut app = App::new();
    app.add(class());
    let all = ["14", "15", "16", "17", "18", "19"];
    let shown = |app: &mut App| app.days("class", "2026-12-13", "2026-12-21");
    assert_eq!(shown(&mut app), all);
    let one = app.call(json!({"method": "projectDay", "date": "2026-12-16", "viewTz": TZ}))["allDayItems"][0].clone();

    // One day taken out, as the apps do it.
    let mut off = one.clone();
    off["isCancelled"] = json!(true);
    app.run(json!({"kind": "createItem", "item": off}));
    assert_eq!((shown(&mut app).len(), app.trash()), (5, vec!["occurrence Class 30".to_string()]));
    app.restore_first();
    assert_eq!(shown(&mut app), all);

    app.run(json!({"kind": "deleteFollowing", "itemId": "class", "originalStart": one["originalStartUtc"], "viewTz": TZ}));
    assert_eq!((shown(&mut app), app.trash()), (vec!["14".to_string(), "15".to_string()], vec!["following Class 30".to_string()]));
    app.restore_first();
    assert_eq!(shown(&mut app), all);

    let mut moved = one;
    moved["title"] = json!("Class in room 4");
    app.run(json!({"kind": "createItem", "item": moved}));
    let before = app.state();
    app.run(json!({"kind": "deleteItem", "itemId": "class"}));
    assert_eq!((app.trash(), app.0.list_items().len()), (vec!["series Class 30".to_string()], 0));
    app.restore_first();
    assert_eq!(app.state(), before, "with the changed day");

    // A day taken out before stays out, and is not deleted a second time by coming back.
    let mut off = app.call(json!({"method": "projectDay", "date": "2026-12-18", "viewTz": TZ}))["allDayItems"][0].clone();
    off["isCancelled"] = json!(true);
    app.run(json!({"kind": "createItem", "item": off}));
    app.run(json!({"kind": "deleteItem", "itemId": "class"}));
    app.restore_first();
    assert_eq!((shown(&mut app).len(), app.trash()), (5, vec!["occurrence Class 30".to_string()]));
}

#[test]
fn a_calendar_comes_back_with_its_plans() {
    let mut app = App::new();
    app.run(json!({"kind": "upsertLayer", "layer": {"id": "club", "name": "Club", "colorHex": "#112233"}}));
    for i in 0..3 {
        let mut item = day(&format!("e{i}"), "Match", "2026-12-20");
        item["calendarId"] = json!("club");
        app.add(item);
    }
    let before = app.state();
    app.run(json!({"kind": "deleteLayer", "layerId": "club", "cascade": true}));
    let line = app.call(json!({"method": "listTrash"}))[0].clone();
    assert_eq!((&line["kind"], &line["title"], &line["count"]), (&json!("calendar"), &json!("Club"), &json!(3)));
    app.restore_first();
    assert_eq!(app.state(), before);
}

#[test]
fn thirty_days_and_emptying() {
    let mut app = App::new();
    for (id, title) in [("a", "Old"), ("b", "New"), ("c", "Newer")] {
        app.add(day(id, title, "2026-12-20"));
    }
    app.run(json!({"kind": "deleteItem", "itemId": "a"}));
    app.at("2027-01-01T20:00:00Z");
    app.run(json!({"kind": "deleteItem", "itemId": "b"}));
    assert_eq!(app.trash(), ["item New 30", "item Old 11"]);
    let reloaded = TokizoraEngine::from_snapshot_json(&app.0.export_snapshot_json().unwrap()).unwrap();
    assert_eq!(reloaded.list_trash(app.1), app.0.list_trash(app.1));
    app.at("2027-01-12T20:00:00Z");
    assert_eq!(app.trash(), ["item New 19"], "gone even before the clean-up");
    assert_eq!(app.call(json!({"method": "purgeTrash"})), 1);
    assert_eq!(app.call(json!({"method": "purgeTrash"})), 0);
    app.run(json!({"kind": "deleteItem", "itemId": "c"}));
    let id = app.call(json!({"method": "listTrash"}))[0]["id"].clone();
    assert_eq!(app.call(json!({"method": "purgeTrash", "trashId": id})), 1);
    assert_eq!(app.trash(), ["item New 19"]);
    assert_eq!(app.call(json!({"method": "purgeTrash", "all": true})), 1);
    // Undo still works, and does not fill the trash with what was emptied.
    app.call(json!({"method": "undo"}));
    assert_eq!((app.0.list_items().len(), app.trash().len()), (1, 0));
}

#[test]
fn editing_puts_nothing_in_the_trash() {
    let mut app = App::new();
    app.add(class());
    let base = app.call(json!({"method": "projectDay", "date": "2026-12-16", "viewTz": TZ}))["allDayItems"][0].clone();
    let mut item = base.clone();
    item["title"] = json!("Seminar");
    for scope in ["one", "following", "all"] {
        app.run(json!({"kind": "editSeries", "base": base, "item": item, "scope": scope, "newId": "second", "viewTz": TZ}));
        assert!(app.trash().is_empty(), "{scope}");
        app.call(json!({"method": "undo"}));
    }
}

#[test]
fn notes_for_a_day() {
    let mut app = App::new();
    let note = |id: &str, date: &str, text: &str| json!({"kind": "upsertDayNote", "note": {"id": id, "date": date, "text": text}});
    assert_eq!(app.run(note("n", "2026-12-13", " Started new meds \n"))["undoLabel"], "Note \"Started new meds\"");
    app.run(note("m", "2026-12-13", "Caught a cold"));
    let on = |app: &mut App| app.call(json!({"method": "projectDay", "date": "2026-12-13", "viewTz": TZ}));
    let day = on(&mut app);
    assert_eq!(day["dayNotes"], json!([{"id": "n", "date": "2026-12-13", "text": "Started new meds"}, {"id": "m", "date": "2026-12-13", "text": "Caught a cold"}]));
    assert_eq!((&day["allDayItems"], &day["busyMin"]), (&json!([]), &json!(0)));
    app.run(note("n", "2026-12-12", "Started new meds"));
    assert_eq!(on(&mut app)["dayNotes"].as_array().unwrap().len(), 1);
    app.run(json!({"kind": "deleteDayNote", "noteId": "n"}));
    assert_eq!(app.trash(), ["dayNote Started new meds 30"]);
    app.restore_first();
    assert_eq!(app.0.day_notes().len(), 2);
    app.call(json!({"method": "undo"}));
    app.call(json!({"method": "undo"}));
    assert_eq!(app.0.day_notes().len(), 2);
    let backup = app.call(json!({"method": "exportBackup", "viewTz": TZ}));
    let mut other = App::new();
    other.call(json!({"method": "restoreBackup", "text": backup["text"], "viewTz": TZ}));
    assert_eq!(other.0.day_notes(), app.0.day_notes());
    for bad in [note("", "2026-12-13", "x"), note("x", "2026-12-13", "  "), note("x", "soon", "x")] {
        assert!(app.0.dispatch_json(&json!({"method": "applyCommand", "command": bad}).to_string(), 0).is_err());
    }
}

#[test]
fn when_did_i_last() {
    let mut app = App::new();
    for (id, date) in [("old", "2025-11-02"), ("aug", "2026-08-12"), ("next", "2027-01-04")] {
        app.add(day(id, "Dentist", date));
    }
    let hits = |app: &mut App, query: &str| {
        let log = app.call(json!({"method": "searchLog", "query": query, "viewTz": TZ}));
        ["last", "upcoming", "open"].map(|k| log[k].as_array().unwrap().iter().map(|h| format!("{} · {} · {}", h["title"].as_str().unwrap(), h["when"].as_str().unwrap(), h["dateLabel"].as_str().unwrap())).collect::<Vec<_>>())
    };
    assert_eq!(hits(&mut app, "dentist"), [
        vec!["Dentist · 4 months ago · Aug 12".to_string(), "Dentist · 13 months ago · Nov 2, 2025".to_string()],
        vec!["Dentist · In 3 weeks · Jan 4, 2027".to_string()],
        vec![],
    ]);
    // Day notes, and tasks on the day they were done.
    app.run(json!({"kind": "upsertDayNote", "note": {"id": "n", "date": "2026-12-12", "text": "Oil change, 82,000 km"}}));
    app.add(json!({"id": "t", "kind": "task", "title": "Oil change", "repeatAfterDays": 180}));
    app.at("2026-12-10T20:00:00Z");
    let mut task = serde_json::to_value(app.0.get_item("t").unwrap()).unwrap();
    task["isCompleted"] = json!(true);
    app.run(json!({"kind": "updateItem", "item": task}));
    app.at("2026-12-13T20:00:00Z");
    let [last, upcoming, open] = hits(&mut app, "OIL change");
    assert_eq!(last, ["Oil change, 82,000 km · Yesterday · Dec 12", "Oil change · 3 days ago · Dec 10"]);
    assert_eq!((upcoming.len(), open), (0, vec!["Oil change ·  · ".to_string()]));
    // A series shows both sides of today, and long ones reach back.
    app.add(class());
    let mut walk = day("walk", "Walk", "2026-12-01");
    walk["rrule"] = json!("FREQ=WEEKLY");
    app.add(walk);
    let mut over = day("over", "Pottery course", "2022-03-01");
    over["rrule"] = json!("FREQ=WEEKLY;COUNT=3");
    app.add(over);
    assert_eq!(hits(&mut app, "class")[..2], [vec![], vec!["Class · Tomorrow · Dec 14".to_string()]]);
    assert_eq!(hits(&mut app, "walk")[..2], [vec!["Walk · 5 days ago · Dec 8".to_string()], vec!["Walk · In 2 days · Dec 15".to_string()]]);
    assert_eq!(hits(&mut app, "pottery")[0], ["Pottery course · 4 years ago · Mar 15, 2022"]);
    assert_eq!(hits(&mut app, "  "), [vec![], vec![], vec![]] as [Vec<String>; 3]);
}
