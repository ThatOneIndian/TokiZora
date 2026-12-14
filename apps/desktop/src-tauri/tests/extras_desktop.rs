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
