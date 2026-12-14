//! Backups: every field comes back, the user is told what is in one, and nothing is lost on the way.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

const NOW: i64 = 1_797_154_200_000; // 2026-12-13T09:30:00Z
const TZ: &str = "Asia/Tokyo";

fn call(app: &mut TokizoraEngine, request: Value) -> Result<Value, String> {
    app.dispatch_json(&request.to_string(), NOW).map(|s| serde_json::from_str(&s).unwrap()).map_err(|e| e.to_string())
}

/// Every field of every stored type, set to something that is not its default.
fn full() -> Value {
    json!({
        "version": 1,
        "items": [
            {"id": "series", "calendarId": "work", "externalId": "x-1", "icalUid": "uid-1", "kind": "event",
             "title": "Standup ☕", "notes": "line 1\nline 2", "location": "Studio 4",
             "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T16:00:00Z", "endUtc": "2026-12-14T16:30:00Z"},
             "buffers": {"prepMin": 5, "travelMin": 20, "recoveryMin": 10},
             "rrule": "FREQ=DAILY;COUNT=9", "recurrenceMasterId": null, "originalStartUtc": null,
             "isCancelled": false, "isCompleted": false, "checklist": [{"id": "c1", "label": "Notes", "done": true}],
             "colorHex": "#7C9EF8", "syncState": "clean",
             "importSource": {"uid": "uid-1", "calendarName": "Work", "importId": "i-1"},
             "originTz": "America/Los_Angeles", "recurrenceTzMode": "followCurrent", "alertLeadMin": 45, "countdown": true},
            {"id": "moved", "calendarId": "work", "externalId": null, "icalUid": null, "kind": "event",
             "title": "Standup, later", "notes": "", "location": "",
             "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-15T18:00:00Z", "endUtc": "2026-12-15T18:30:00Z"},
             "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0}, "rrule": null,
             "recurrenceMasterId": "series", "originalStartUtc": "2026-12-15T16:00:00Z",
             "isCancelled": false, "isCompleted": false, "checklist": [], "colorHex": null, "syncState": "localOnly"},
            {"id": "dinner", "calendarId": "local", "externalId": null, "icalUid": null, "kind": "event",
             "title": "Dinner", "notes": "", "location": "Ginza",
             "timeMode": {"kind": "floatingLocal", "startLocal": "2027-04-10T19:00:00", "endLocal": "2027-04-10T21:00:00", "originTz": "Asia/Tokyo"},
             "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0}, "rrule": null, "recurrenceMasterId": null,
             "originalStartUtc": null, "isCancelled": false, "isCompleted": false, "checklist": [], "colorHex": null, "syncState": "localOnly"},
            {"id": "pack", "calendarId": "local", "externalId": null, "icalUid": null, "kind": "task", "title": "Pack",
             "notes": "", "location": "", "timeMode": {"kind": "unscheduled"},
             "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0}, "rrule": null, "recurrenceMasterId": null,
             "originalStartUtc": null, "isCancelled": false, "isCompleted": true, "checklist": [], "colorHex": null, "syncState": "localOnly"}
        ],
        "layers": [{"id": "work", "name": "Work", "colorHex": "#64D2C5",
            "sharing": {"ownerId": "o", "ownerDisplayName": "Aoi", "myRole": "editor", "members": [{"memberId": "m", "displayName": "Ren", "role": "viewer", "handle": "@ren"}], "remoteId": "r-1"},
            "subscription": {"showOnHome": false, "colorOverride": "#E684A7", "muted": true, "alertLeadMin": 30}}],
        "preferences": {"syncLocalOnlyItems": true, "defaultRecurrenceTzMode": "followCurrent"},
        "travelSettings": {"enabled": true, "defaultMode": "walking", "homeAddress": "1 Main St", "workAddress": "2 High St"},
        "travelPlans": {"dinner": {"mode": "transit", "origin": {"kind": "custom", "address": "Hotel"},
            "estimate": {"minutes": 25, "provider": "mock", "computedAtMs": 1, "originLabel": "Hotel", "inputFingerprint": "f"}}}
    })
}

fn engine(snapshot: &Value) -> TokizoraEngine {
    TokizoraEngine::from_snapshot_json(&snapshot.to_string()).unwrap()
}

#[test]
fn every_field_comes_back_on_another_device() {
    let mut phone = engine(&full());
    let before = phone.export_snapshot();
    let backup = call(&mut phone, json!({"method": "exportBackup", "viewTz": TZ})).unwrap();
    assert_eq!(backup["fileName"], "Tokizora 2026-12-13 1830.json");

    let mut mac = TokizoraEngine::new();
    let restored = call(&mut mac, json!({"method": "restoreBackup", "text": backup["text"], "viewTz": TZ})).unwrap();
    assert_eq!(mac.export_snapshot(), before);
    assert_eq!(restored["replaced"], Value::Null, "nothing was there");
    assert_eq!(restored["summary"], backup["summary"]);
    // The fixture itself is complete: nothing above was dropped when it was read.
    assert_eq!(serde_json::to_value(&before).unwrap(), full());
}

#[test]
fn the_summary_says_what_is_inside() {
    let mut app = engine(&full());
    let text = call(&mut app, json!({"method": "exportBackup", "viewTz": TZ})).unwrap()["text"].clone();
    let before = app.export_snapshot();
    let summary = call(&mut app, json!({"method": "inspectBackup", "text": text, "viewTz": TZ})).unwrap();
    // 16:00 UTC is the next day in Tokyo; the changed day belongs to its series.
    assert_eq!(summary, json!({"createdMs": NOW, "eventCount": 2, "taskCount": 1, "calendarCount": 2,
        "firstDate": "2026-12-15", "lastDate": "2027-04-10"}));
    assert_eq!(app.export_snapshot(), before, "looking changes nothing");
}

#[test]
fn a_restore_hands_back_what_it_replaced() {
    let mut app = engine(&full());
    let old = app.export_snapshot();
    call(&mut app, json!({"method": "setDeviceCalendars", "calendars": [{"id": "device:w", "name": "W"}], "events": []})).unwrap();
    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap();
    let restored = call(&mut app, json!({"method": "restoreBackup", "text": empty.text, "viewTz": TZ})).unwrap();
    assert!(app.list_items().is_empty());
    assert!(!app.can_undo(), "undo does not mix two calendars");

    call(&mut app, json!({"method": "restoreBackup", "text": restored["replaced"]["text"], "viewTz": TZ})).unwrap();
    assert_eq!(app.export_snapshot(), old);
}

#[test]
fn a_file_put_aside_by_the_web_app_can_be_restored_too() {
    let mut app = TokizoraEngine::new();
    let restored = call(&mut app, json!({"method": "restoreBackup", "text": full().to_string(), "viewTz": TZ})).unwrap();
    assert_eq!(app.list_items().len(), 4);
    assert_eq!(restored["summary"]["createdMs"], Value::Null);
}

#[test]
fn a_file_that_cannot_be_trusted_changes_nothing() {
    let mut app = engine(&full());
    let before = app.export_snapshot();
    let item = full()["items"][3].clone();
    for (text, why) in [
        ("".to_string(), "not a Tokizora backup"),
        ("BEGIN:VCALENDAR".to_string(), "not a Tokizora backup"),
        ("{}".to_string(), "not a Tokizora backup"),
        (json!({"format": "tokizora-backup", "version": 2, "createdMs": 1, "snapshot": {"items": []}}).to_string(), "newer version"),
        (json!({"format": "tokizora-backup", "version": 1, "createdMs": 1}).to_string(), "damaged"),
        (json!({"format": "tokizora-backup", "version": 1, "createdMs": 1, "snapshot": {"items": [{"id": 4}]}}).to_string(), "damaged"),
        (json!({"version": 1, "items": [item, item]}).to_string(), "share an id"),
    ] {
        let err = call(&mut app, json!({"method": "restoreBackup", "text": text, "viewTz": TZ})).unwrap_err();
        assert!(err.contains(why), "{text}: {err}");
    }
    assert_eq!(app.export_snapshot(), before);
}
