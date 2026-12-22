//! Everything the core keeps comes back after the Mac app is closed and opened again.

use std::path::PathBuf;

use serde_json::{json, Value};
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

const NOW: i64 = 1_797_148_800_000;

fn file(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("tokizora-extras-{}-{tag}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("tokizora.db")
}

fn open(path: &std::path::Path) -> DesktopState {
    DesktopState::from_connection_default(db::open_db(path).unwrap()).unwrap()
}

fn ask(state: &DesktopState, request: Value) -> Value {
    serde_json::from_str(&state.dispatch_json_inner(&request.to_string(), NOW).unwrap().0).unwrap()
}

fn command(state: &DesktopState, command: Value) {
    state.apply_command_inner(serde_json::from_value(command).unwrap(), NOW).unwrap();
}

fn stored(state: &DesktopState) -> Value {
    serde_json::to_value(state.engine.read().unwrap().export_snapshot()).unwrap()
}

/// Every item field, layer setting and list, through both ways of saving.
#[test]
fn nothing_is_lost_over_a_restart() {
    let path = file("all");
    let state = open(&path);
    command(&state, json!({"kind": "createItem", "item": {
        "id": "flight", "calendarId": "local", "kind": "event", "title": "NH 7", "alertLeadMin": 120,
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-20T18:30:00Z", "endUtc": "2026-12-21T06:20:00Z"},
        "countdown": true, "isTentative": true, "isFlexible": false, "isUrgent": true, "tripRole": "transit",
        "zones": ["America/Los_Angeles", "Asia/Tokyo"]}}));
    command(&state, json!({"kind": "createItem", "item": {
        "id": "filter", "calendarId": "local", "kind": "task", "title": "Change the filter", "repeatAfterDays": 90,
        "timeMode": {"kind": "unscheduled"}, "bucket": {"span": "month", "from": "2026-12-01"}}}));
    command(&state, json!({"kind": "createItem", "item": {
        "id": "gone", "calendarId": "local", "kind": "task", "title": "Old", "timeMode": {"kind": "unscheduled"}}}));
    command(&state, json!({"kind": "upsertLayer", "layer": {"id": "work", "name": "Work", "subscription": {"alertLeadMin": 30}}}));
    command(&state, json!({"kind": "upsertDayNote", "note": {"id": "n1", "date": "2026-12-20", "text": "Passport"}}));
    command(&state, json!({"kind": "deleteItem", "itemId": "gone"}));
    let before = stored(&state);
    assert_eq!(before["trash"].as_array().unwrap().len(), 1);
    assert_eq!(before["dayNotes"][0]["text"], "Passport");
    drop(state);

    let state = open(&path);
    assert_eq!(stored(&state), before);

    // The page's way: one request that changes only the trash is saved too.
    ask(&state, json!({"method": "purgeTrash", "all": true}));
    drop(state);
    let state = open(&path);
    assert!(state.engine.read().unwrap().trash().is_empty());
    assert_eq!(stored(&state)["items"], before["items"]);
    state.undo_inner(NOW).unwrap();
}

/// An event without a lead of its own is alerted at its calendar's, also after a restart; clearing
/// the calendar's value (null, as the page sends it) brings back the app's setting.
#[test]
fn a_calendars_alert_lead_applies_and_survives_a_restart() {
    let path = file("calendar-alert");
    let state = open(&path);
    command(&state, json!({"kind": "upsertLayer", "layer": {"id": "work", "name": "Work", "subscription": {"alertLeadMin": 30}}}));
    for (id, calendar) in [("standup", "work"), ("lunch", "local")] {
        command(&state, json!({"kind": "createItem", "item": {
            "id": id, "calendarId": calendar, "kind": "event", "title": id,
            "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T10:00:00Z", "endUtc": "2026-12-14T11:00:00Z"}}}));
    }
    let lead_of = |state: &DesktopState, id: &str| {
        let alerts = state.engine.read().unwrap().upcoming_alerts("UTC", 10, 3, NOW).unwrap();
        let alert = alerts.iter().find(|a| a.occurrence_id == id).unwrap();
        (alert.start_ms - alert.fire_at_ms) / 60_000
    };
    assert_eq!(lead_of(&state, "standup"), 30);
    assert_eq!(lead_of(&state, "lunch"), 10);
    drop(state);

    let state = open(&path);
    assert_eq!(lead_of(&state, "standup"), 30);
    command(&state, json!({"kind": "setLayerSubscription", "layerId": "work",
        "subscription": {"showOnHome": true, "muted": false, "alertLeadMin": null}}));
    assert_eq!(lead_of(&state, "standup"), 10);
    drop(state);
    let state = open(&path);
    assert_eq!(lead_of(&state, "standup"), 10);
}

/// What was deleted waits in the trash across a restart, comes back with restoreFromTrash and is
/// gone for good after purgeTrash, each also across a restart.
#[test]
fn the_trash_keeps_restores_and_purges_across_restarts() {
    let path = file("trash-lines");
    let state = open(&path);
    command(&state, json!({"kind": "createItem", "item": {
        "id": "dentist", "calendarId": "local", "kind": "event", "title": "Dentist",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-20T10:00:00Z", "endUtc": "2026-12-20T11:00:00Z"}}}));
    command(&state, json!({"kind": "deleteItem", "itemId": "dentist"}));
    drop(state);

    let state = open(&path);
    let lines = ask(&state, json!({"method": "listTrash"}));
    assert_eq!(lines[0]["title"], "Dentist");
    assert_eq!(lines[0]["daysLeft"], 30);
    let id = lines[0]["id"].clone();
    command(&state, json!({"kind": "restoreFromTrash", "trashId": id}));
    drop(state);

    let state = open(&path);
    assert_eq!(ask(&state, json!({"method": "listTrash"})), json!([]));
    assert!(state.engine.read().unwrap().get_item("dentist").is_some());
    command(&state, json!({"kind": "deleteItem", "itemId": "dentist"}));
    let id = ask(&state, json!({"method": "listTrash"}))[0]["id"].clone();
    ask(&state, json!({"method": "purgeTrash", "trashId": id}));
    drop(state);

    let state = open(&path);
    assert_eq!(ask(&state, json!({"method": "listTrash"})), json!([]));
    assert!(state.engine.read().unwrap().get_item("dentist").is_none());
}

/// What is in common with the account is saved together with the calendar: after a restart nothing
/// looks changed, and an edit or deletion made before it is still to be sent.
#[test]
fn sync_state_survives_a_restart() {
    let path = file("cloud");
    let state = open(&path);
    ask(&state, json!({"method": "cloudLink", "userId": "u"}));
    let body = |id: &str| json!({"id": id, "kind": "event", "title": id});
    let records = json!([
        {"kind": "item", "id": "a", "revision": 1, "body": body("a")},
        {"kind": "item", "id": "b", "revision": 2, "body": body("b")},
        {"kind": "item", "id": "c", "revision": 3, "body": body("c")},
    ]);
    ask(&state, json!({"method": "cloudApply", "records": records, "cursor": 3}));
    drop(state);

    let state = open(&path);
    let status = ask(&state, json!({"method": "cloudStatus"}));
    assert_eq!((&status["userId"], &status["cursor"], &status["pendingCount"]), (&json!("u"), &json!(3), &json!(0)));
    let mut item = ask(&state, json!({"method": "getItem", "itemId": "a"}));
    item["title"] = json!("changed");
    command(&state, json!({"kind": "updateItem", "item": item}));
    command(&state, json!({"kind": "deleteItem", "itemId": "b"}));
    drop(state);

    let state = open(&path);
    let sent = ask(&state, json!({"method": "cloudPush"}))["changes"].clone();
    // "a" changed, "b" deleted, and its entry in the trash.
    assert_eq!(sent.as_array().unwrap().len(), 3, "{sent}");
    let taken: Vec<_> = sent.as_array().unwrap().iter().zip(4..).map(|(c, r)| json!({"kind": c["kind"], "id": c["id"], "revision": r})).collect();
    ask(&state, json!({"method": "cloudPushed", "sent": sent, "taken": taken}));
    drop(state);
    assert_eq!(ask(&open(&path), json!({"method": "cloudStatus"}))["pendingCount"], 0);
}
