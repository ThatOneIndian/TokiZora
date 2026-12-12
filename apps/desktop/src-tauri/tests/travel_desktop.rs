//! Desktop persistence/IPC-parity tests for auto travel time (docs/TRAVEL.md): SQLite round-trip,
//! migration 0003 upgrade, and "travel never touches the sync outbox".

use rusqlite::Connection;
use serde_json::json;
use tokizora_core::{
    CalendarItem, Command, TravelEstimate, TravelMode, TravelOrigin, TravelPlan, TravelSettings,
};
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

const TZ: &str = "America/Los_Angeles";
const DAY: &str = "2026-04-10";
const NOW: i64 = 1_775_736_000_000; // 2026-04-09T12:00:00Z

fn temp_db(tag: &str) -> std::path::PathBuf {
    std::env::temp_dir()
        .join(format!(
            "tokizora-travel-{tag}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
        .join("tokizora.db")
}

fn meeting() -> CalendarItem {
    serde_json::from_value(json!({
        "id": "b", "calendarId": "work", "kind": "event", "title": "Lunch", "location": "Cafe",
        "buffers": {"prepMin": 0, "travelMin": 10, "recoveryMin": 0},
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-04-10T19:00:00Z", "endUtc": "2026-04-10T20:00:00Z"},
        "syncState": "clean"
    }))
    .unwrap()
}

fn outbox_rows(path: &std::path::Path) -> i64 {
    let conn = Connection::open(path).unwrap();
    conn.query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0)).unwrap()
}

fn state_at(path: &std::path::Path) -> DesktopState {
    DesktopState::from_connection_default(db::open_db(path).unwrap()).unwrap()
}

fn setup(state: &DesktopState) {
    state.apply_command_inner(Command::CreateItem { item: meeting() }, 1_000).unwrap();
    // Let the create flush so the outbox is quiet before travel work starts.
    state.flush_due_sync_inner(100_000).unwrap();
}

fn travel_cmds(state: &DesktopState) {
    state
        .apply_command_inner(
            Command::SetTravelSettings {
                settings: TravelSettings {
                    enabled: true,
                    default_mode: TravelMode::Transit,
                    home_address: Some("1 Home St".into()),
                    work_address: None,
                },
            },
            200_000,
        )
        .unwrap();
    state
        .apply_command_inner(
            Command::SetTravelPlan {
                item_id: "b".into(),
                plan: Some(TravelPlan {
                    mode: TravelMode::Transit,
                    origin: TravelOrigin::Home,
                    estimate: None,
                }),
            },
            200_100,
        )
        .unwrap();
}

#[test]
fn travel_state_round_trips_through_sqlite_and_never_enqueues_sync() {
    let path = temp_db("roundtrip");
    let state = state_at(&path);
    setup(&state);
    let outbox_before = outbox_rows(&path);

    travel_cmds(&state);
    let reqs = state.plan_travel_requests_inner(DAY, DAY, TZ, NOW).unwrap();
    assert_eq!(reqs.len(), 1);
    let r = &reqs[0];
    let res = state
        .apply_travel_estimates_inner(
            vec![TravelEstimate {
                item_id: r.item_id.clone(),
                minutes: 31,
                provider: "mock".into(),
                origin_label: r.origin_label.clone(),
                input_fingerprint: r.input_fingerprint.clone(),
                computed_at_ms: NOW,
            }],
            false,
            NOW,
        )
        .unwrap();
    assert_eq!(res.accepted, vec!["b"]);

    {
        let engine = state.engine.read().unwrap();
        assert_eq!(engine.pending_sync_count(), 0);
        assert!(engine.pending_sync_operations().is_empty());
    }
    assert_eq!(outbox_rows(&path), outbox_before, "travel writes never enqueue sync");

    // Reload from disk restores settings, plans and the estimate; effective buffer applies.
    let reloaded = state_at(&path);
    let engine = reloaded.engine.read().unwrap();
    assert!(engine.travel_settings().enabled);
    assert_eq!(engine.travel_settings().home_address.as_deref(), Some("1 Home St"));
    let est = engine.travel_plans()["b"].estimate.clone().expect("estimate persisted");
    assert_eq!((est.minutes, est.provider.as_str()), (31, "mock"));
    let day = engine.project_day(DAY, TZ, Default::default()).unwrap();
    let b = day.timed_items.iter().find(|t| t.item.id == "b").unwrap();
    assert_eq!(b.item.buffers.travel_min, 31);
    assert_eq!(b.travel_auto.as_ref().unwrap().minutes, 31);
    // The stored item row is untouched (manual 10).
    assert_eq!(engine.get_item("b").unwrap().buffers.travel_min, 10);
    drop(engine);
    // And the item row in SQLite itself still says 10.
    let conn = Connection::open(&path).unwrap();
    let stored: i64 = conn
        .query_row("SELECT travel_min FROM calendar_items WHERE id = 'b'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(stored, 10);
}

#[test]
fn undo_delete_and_dispatch_persist_the_sidecar() {
    let path = temp_db("undo");
    let state = state_at(&path);
    setup(&state);
    travel_cmds(&state);

    // Dispatch path (travel-only) persists and leaves the outbox alone.
    let outbox_before = outbox_rows(&path);
    let (out, _) = state
        .dispatch_json_inner(
            &json!({"method":"planTravelRequests","startDate":DAY,"endDate":DAY,"viewTz":TZ}).to_string(),
            NOW,
        )
        .unwrap();
    let req: serde_json::Value = serde_json::from_str(&out).unwrap();
    let est = json!({"method":"applyTravelEstimates","recordHistory":true,"estimates":[{
        "itemId":"b","minutes":44,"provider":"mock","originLabel":req[0]["originLabel"],
        "inputFingerprint":req[0]["inputFingerprint"],"computedAtMs":NOW}]});
    state.dispatch_json_inner(&est.to_string(), NOW).unwrap();
    assert_eq!(outbox_rows(&path), outbox_before);
    assert_eq!(
        state_at(&path).engine.read().unwrap().travel_plans()["b"].estimate.as_ref().unwrap().minutes,
        44
    );

    // Recorded refresh is undoable and the undo is persisted.
    state.undo_inner(NOW).unwrap().0.expect("undo");
    assert!(state_at(&path).engine.read().unwrap().travel_plans()["b"].estimate.is_none());

    // Deleting the item drops the plan row; undo brings it back.
    state.apply_command_inner(Command::DeleteItem { item_id: "b".into() }, 300_000).unwrap();
    assert!(state_at(&path).engine.read().unwrap().travel_plans().is_empty());
    let conn = Connection::open(&path).unwrap();
    let rows: i64 = conn.query_row("SELECT COUNT(*) FROM travel_plans", [], |r| r.get(0)).unwrap();
    assert_eq!(rows, 0);
    drop(conn);
    state.undo_inner(300_100).unwrap().0.expect("undo delete");
    assert!(state_at(&path).engine.read().unwrap().travel_plans().contains_key("b"));
}

#[test]
fn migration_0003_upgrades_a_v2_database_in_place() {
    let path = temp_db("migrate");
    {
        let conn = db::open_db(&path).unwrap();
        conn.execute("DROP TABLE travel_plans", []).unwrap();
        conn.execute("DELETE FROM meta WHERE key = 'travel_settings_version'", []).unwrap();
        conn.pragma_update(None, "user_version", 2).unwrap();
    }
    let state = state_at(&path);
    let conn = Connection::open(&path).unwrap();
    let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(v, db::CURRENT_SCHEMA_VERSION);
    assert_eq!(db::CURRENT_SCHEMA_VERSION, 3);
    assert!(state.engine.read().unwrap().travel_settings().is_default());
}
