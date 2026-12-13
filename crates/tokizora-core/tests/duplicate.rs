use serde_json::{json, Value};
use tokizora_core::engine::TokizoraEngine;

#[test]
fn a_copy_keeps_the_contents_and_drops_every_tie() {
    let item = json!({"id": "gym::2026-12-14T17:00:00Z", "calendarId": "team", "kind": "task", "title": "Gym", "notes": "Shoes",
        "location": "Studio 4", "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T17:00:00Z", "endUtc": "2026-12-14T18:00:00Z"},
        "buffers": {"prepMin": 5, "travelMin": 20, "recoveryMin": 0}, "rrule": "FREQ=WEEKLY", "recurrenceMasterId": "gym",
        "originalStartUtc": "2026-12-14T17:00:00Z", "isCancelled": false, "isCompleted": true, "externalId": "g-1", "icalUid": "u-1",
        "checklist": [{"id": "a", "label": "Towel", "done": true}], "colorHex": "#E684A7", "syncState": "clean",
        "originTz": "Asia/Tokyo", "recurrenceTzMode": "followCurrent"});
    let copy = |role: &str| -> Value {
        let mut app = TokizoraEngine::from_snapshot_json(&json!({"version": 1, "items": [], "layers": [
            {"id": "team", "name": "Team", "colorHex": "#7C9EF8", "sharing": {"ownerId": "aoi", "ownerDisplayName": "Aoi", "myRole": role}}
        ]}).to_string()).unwrap();
        let text = json!({"method": "duplicateItem", "item": item, "newId": "copy"}).to_string();
        let copy = serde_json::from_str(&app.dispatch_json(&text, 0).unwrap()).unwrap();
        assert!(app.undo(0).is_none(), "asking for a copy changes nothing");
        copy
    };
    let mine = copy("editor");
    for key in ["title", "notes", "location", "timeMode", "buffers", "colorHex", "kind", "calendarId"] {
        assert_eq!(mine[key], item[key], "{key}");
    }
    assert_eq!(mine["id"], "copy");
    assert_eq!(mine["checklist"], json!([{"id": "a", "label": "Towel", "done": false}]));
    assert_eq!(mine["isCompleted"], false);
    assert_eq!(mine["syncState"], "localOnly");
    for key in ["rrule", "recurrenceMasterId", "originalStartUtc", "externalId", "icalUid", "originTz", "recurrenceTzMode"] {
        assert!(mine[key].is_null(), "{key}");
    }
    assert_eq!(copy("viewer")["calendarId"], "local");
}
