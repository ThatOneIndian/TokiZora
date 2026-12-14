//! Templates: saved from an item, applied with `/name`, and one undo step.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const TZ: &str = "Asia/Tokyo";
const NOW: i64 = 1_797_130_800_000; // 2026-12-13 12:00 in Tokyo, a Sunday

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    app.dispatch_json(&request.to_string(), NOW).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

fn command(app: &mut TokizoraEngine, command: Value) -> Value {
    call(app, json!({"method": "applyCommand", "command": command})).unwrap()
}

fn gym() -> Value {
    json!({
        "id": "t1", "name": "Gym", "title": "Gym", "kind": "event", "calendarId": "health", "time": "floating",
        "durationMin": 75, "buffers": {"prepMin": 10, "travelMin": 15, "recoveryMin": 0}, "alertLeadMin": 20,
        "checklist": ["Shoes", "Towel"], "location": "Shibuya", "notes": "Locker 12", "colorHex": "#64D2C5",
    })
}

fn app(templates: &[Value]) -> TokizoraEngine {
    let mut app = TokizoraEngine::new();
    command(&mut app, json!({"kind": "upsertLayer", "layer": {"id": "health", "name": "Health"}}));
    for template in templates {
        command(&mut app, json!({"kind": "upsertTemplate", "template": template}));
    }
    app
}

fn parse(app: &mut TokizoraEngine, input: &str) -> Value {
    call(app, json!({"method": "parseQuickAdd", "input": input, "referenceLocal": "2026-12-13T12:00:00", "viewTz": TZ})).unwrap()
}

fn token(parsed: &Value, kind: &str) -> Option<String> {
    parsed["tokens"].as_array().unwrap().iter().find(|t| t["kind"] == kind).map(|t| t["raw"].as_str().unwrap().to_string())
}

#[test]
fn a_template_fills_in_what_was_not_typed() {
    let mut app = app(&[gym()]);
    let parsed = parse(&mut app, "/gym tomorrow 6pm");
    let draft = &parsed["draft"];
    assert_eq!(draft["timeMode"], json!({"kind": "floatingLocal", "startLocal": "2026-12-14T18:00:00", "endLocal": "2026-12-14T19:15:00", "originTz": TZ}));
    assert_eq!((&draft["title"], &draft["calendarId"], &draft["location"]), (&json!("Gym"), &json!("health"), &json!("Shibuya")));
    assert_eq!((&draft["notes"], &draft["alertLeadMin"], &draft["colorHex"]), (&json!("Locker 12"), &json!(20), &json!("#64D2C5")));
    assert_eq!(draft["buffers"], json!({"prepMin": 10, "travelMin": 15, "recoveryMin": 0}));
    let labels: Vec<_> = draft["checklist"].as_array().unwrap().iter().map(|c| (c["label"].clone(), c["done"].clone())).collect();
    assert_eq!(labels, [(json!("Shoes"), json!(false)), (json!("Towel"), json!(false))]);
    assert_ne!(draft["checklist"][0]["id"], draft["checklist"][1]["id"]);
    assert_eq!((token(&parsed, "template"), token(&parsed, "date")), (Some("/gym".into()), Some("tomorrow".into())));
}

#[test]
fn typed_words_win_wherever_the_name_stands() {
    let mut app = app(&[gym()]);
    let parsed = parse(&mut app, "Leg day /GYM heavy tomorrow 6pm 2h +5m drive @Ueno fixed");
    let draft = &parsed["draft"];
    assert_eq!((&draft["title"], &draft["location"]), (&json!("Leg day heavy"), &json!("Ueno")));
    assert_eq!(draft["timeMode"], json!({"kind": "fixedUtc", "startUtc": "2026-12-14T09:00:00Z", "endUtc": "2026-12-14T11:00:00Z"}));
    assert_eq!(draft["buffers"], json!({"prepMin": 10, "travelMin": 5, "recoveryMin": 0}));
    // The hosts colour the text by these, so none may overlap.
    let tokens = parsed["tokens"].as_array().unwrap();
    assert!(tokens.windows(2).all(|w| w[0]["endIndex"].as_u64() <= w[1]["startIndex"].as_u64()), "{tokens:#?}");
}

#[test]
fn names_of_several_words_and_names_that_begin_alike() {
    let named = |id: &str, name: &str| json!({"id": id, "name": name, "title": name, "kind": "event"});
    let mut app = app(&[named("a", "Team"), named("b", "Team sync"), named("c", "朝 ヨガ")]);
    for (input, title) in [
        ("/team sync tomorrow", "Team sync"),
        ("/team-sync tomorrow", "Team sync"),
        ("/teamsync tomorrow", "Team sync"),
        ("/team tomorrow", "Team"),
        ("/朝　ヨガ tomorrow", "朝 ヨガ"),
        ("/tea tomorrow", "/tea"),
        ("and/team tomorrow", "and/team"),
        ("/ team tomorrow", "/ team"),
    ] {
        assert_eq!(parse(&mut app, input)["draft"]["title"], title, "{input}");
    }
}

#[test]
fn all_day_and_unscheduled_templates_follow_what_is_typed() {
    let mut app = app(&[
        json!({"id": "a", "name": "Off", "title": "Day off", "kind": "event", "time": "allDay"}),
        json!({"id": "b", "name": "Idea", "title": "Idea", "kind": "event", "time": "unscheduled"}),
    ]);
    let time = |app: &mut TokizoraEngine, input: &str| parse(app, input)["draft"]["timeMode"].clone();
    assert_eq!(time(&mut app, "/off friday"), json!({"kind": "allDay", "startDate": "2026-12-18", "endDate": "2026-12-18"}));
    assert_eq!(time(&mut app, "/off friday 2pm")["kind"], "fixedUtc");
    assert_eq!(time(&mut app, "/idea")["kind"], "unscheduled");
    assert_eq!(time(&mut app, "/idea friday 2pm")["kind"], "fixedUtc");
}

#[test]
fn saved_from_an_item_and_back() {
    let mut app = app(&[gym()]);
    let item = parse(&mut app, "/gym tomorrow 6pm")["draft"].clone();
    let mut template = call(&mut app, json!({"method": "templateFromItem", "item": item})).unwrap();
    assert_eq!(template["id"], "");
    template["id"] = json!("t1");
    assert_eq!(template, gym());
    let all_day = json!({"id": "x", "kind": "event", "title": "Off", "timeMode": {"kind": "allDay", "startDate": "2026-12-14", "endDate": "2026-12-15"}});
    let template = call(&mut app, json!({"method": "templateFromItem", "item": all_day})).unwrap();
    assert_eq!((&template["time"], &template["durationMin"]), (&json!("allDay"), &Value::Null));
}

#[test]
fn saving_deleting_and_undo() {
    let mut app = app(&[gym()]);
    let names = |app: &mut TokizoraEngine| -> Vec<String> {
        let list = call(app, json!({"method": "listTemplates"})).unwrap();
        list.as_array().unwrap().iter().map(|t| format!("{} {}", t["id"].as_str().unwrap(), t["name"].as_str().unwrap())).collect()
    };
    command(&mut app, json!({"kind": "upsertTemplate", "template": {"id": "t0", "name": "/Class ", "title": "Class", "kind": "event"}}));
    assert_eq!(names(&mut app), ["t0 Class", "t1 Gym"]);
    // The same name again replaces the old one.
    command(&mut app, json!({"kind": "upsertTemplate", "template": {"id": "t2", "name": "GYM", "title": "Gym", "kind": "event"}}));
    assert_eq!(names(&mut app), ["t0 Class", "t2 GYM"]);
    let done = command(&mut app, json!({"kind": "deleteTemplate", "templateId": "t2"}));
    assert_eq!(done["undoLabel"], "Delete template \"GYM\"");
    call(&mut app, json!({"method": "undo"})).unwrap();
    call(&mut app, json!({"method": "undo"})).unwrap();
    assert_eq!(names(&mut app), ["t0 Class", "t1 Gym"]);
    call(&mut app, json!({"method": "redo"})).unwrap();
    assert_eq!(names(&mut app), ["t0 Class", "t2 GYM"]);
    for bad in [json!({"id": "", "name": "A", "title": "", "kind": "event"}), json!({"id": "a", "name": " / ", "title": "", "kind": "event"})] {
        assert!(call(&mut app, json!({"method": "applyCommand", "command": {"kind": "upsertTemplate", "template": bad}})).is_err());
    }
    // A template and the text around it make one step.
    let item = parse(&mut app, "/gym tomorrow 6pm")["draft"].clone();
    command(&mut app, json!({"kind": "createItem", "item": item}));
    call(&mut app, json!({"method": "undo"})).unwrap();
    assert!(app.list_items().is_empty());
    assert_eq!(names(&mut app), ["t0 Class", "t2 GYM"]);
}

#[test]
fn a_calendar_that_is_gone_falls_back_to_the_local_one() {
    let mut app = app(&[gym()]);
    command(&mut app, json!({"kind": "deleteLayer", "layerId": "health"}));
    assert_eq!(parse(&mut app, "/gym")["draft"]["calendarId"], "local");
}

#[test]
fn templates_survive_snapshots_and_backups() {
    let mut first = app(&[gym()]);
    let again = TokizoraEngine::from_snapshot_json(&first.export_snapshot_json().unwrap()).unwrap();
    assert_eq!(again.templates(), first.templates());
    let backup = call(&mut first, json!({"method": "exportBackup", "viewTz": TZ})).unwrap();
    let mut second = TokizoraEngine::new();
    command(&mut second, json!({"kind": "upsertTemplate", "template": {"id": "z", "name": "Mine", "title": "Mine", "kind": "event"}}));
    let restored = call(&mut second, json!({"method": "restoreBackup", "text": backup["text"], "viewTz": TZ})).unwrap();
    assert_eq!(second.templates(), first.templates());
    assert!(restored["replaced"]["text"].as_str().unwrap().contains("Mine"), "templates alone are worth keeping");
}
