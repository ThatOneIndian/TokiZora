use std::sync::{Arc, Mutex};

use tokizora_core::{
    parse_quick_add, Buffers, CalendarItem, ChecklistItem, Command, ImportIcsOptions, ItemKind,
    PendingSyncOperation, SyncOperationKind, SyncState, TimeMode, TokizoraEngine,
};
use tokizora_desktop_lib::db::{self, UserPreferencesPatch};
use tokizora_desktop_lib::debounce::SyncSink;
use tokizora_desktop_lib::state::DesktopState;

#[derive(Default)]
struct RecordingSink {
    dispatched: Mutex<Vec<PendingSyncOperation>>,
}

impl SyncSink for RecordingSink {
    fn dispatch(&self, ops: Vec<PendingSyncOperation>) {
        self.dispatched.lock().unwrap().extend(ops);
    }
}

fn sample_floating_dinner() -> CalendarItem {
    CalendarItem {
        id: "dinner-tokyo-1".into(),
        calendar_id: "local".into(),
        external_id: None,
        ical_uid: Some("dinner-tokyo-1@tokizora.app".into()),
        kind: ItemKind::Event,
        title: "Shibuya Ramen Dinner".into(),
        notes: "Counter seats".into(),
        location: "Shibuya, Tokyo".into(),
        time_mode: TimeMode::FloatingLocal {
            start_local: "2026-12-10T19:00:00".into(),
            end_local: "2026-12-10T20:30:00".into(),
            origin_tz: Some("Asia/Tokyo".into()),
        },
        buffers: Buffers {
            prep_min: 10,
            travel_min: 25,
            recovery_min: 15,
        },
        rrule: None,
        recurrence_master_id: None,
        original_start_utc: None,
        is_cancelled: false,
        is_completed: false,
        checklist: vec![ChecklistItem {
            id: "chk-1".into(),
            label: "Bring cash".into(),
            done: false,
        }],
        color_hex: Some("#64D2C5".into()),
        sync_state: SyncState::LocalOnly,
        import_source: None,
        origin_tz: None,
        recurrence_tz_mode: None,
        alert_lead_min: Some(1440),
        ..Default::default()
    }
}

fn sample_synced_meeting() -> CalendarItem {
    CalendarItem {
        id: "sync-meeting-1".into(),
        calendar_id: "work".into(),
        external_id: Some("gcal-evt-99".into()),
        ical_uid: Some("sync-meeting-1@work.test".into()),
        kind: ItemKind::Event,
        title: "Architecture Review".into(),
        notes: "".into(),
        location: "Zoom".into(),
        time_mode: TimeMode::FixedUtc {
            start_utc: "2026-12-10T18:00:00Z".into(),
            end_utc: "2026-12-10T19:00:00Z".into(),
        },
        buffers: Buffers::default(),
        rrule: None,
        recurrence_master_id: None,
        original_start_utc: None,
        is_cancelled: false,
        is_completed: false,
        checklist: vec![],
        color_hex: Some("#7C9EF8".into()),
        sync_state: SyncState::Clean,
        import_source: None,
        origin_tz: None,
        recurrence_tz_mode: None,
        alert_lead_min: None,
        ..Default::default()
    }
}

#[test]
fn sqlite_persist_reload_and_undo_are_byte_identical() {
    let dir = std::env::temp_dir().join(format!(
        "tokizora-desktop-test-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let db_path = dir.join("tokizora.db");

    {
        let conn = db::open_db(&db_path).expect("open db");
        let state = DesktopState::from_connection_default(conn).expect("hydrate");

        state
            .apply_command_inner(
                Command::CreateItem {
                    item: sample_floating_dinner(),
                },
                10_000,
            )
            .expect("create dinner");
        state
            .apply_command_inner(
                Command::CreateItem {
                    item: sample_synced_meeting(),
                },
                11_000,
            )
            .expect("create meeting");

        let expected_json = state
            .engine
            .read()
            .unwrap()
            .calendar_snapshot_json()
            .unwrap();

        // Reload from disk into a fresh DesktopState and compare snapshot JSON byte-for-byte.
        let conn2 = db::open_db(&db_path).expect("reopen db");
        let reloaded = DesktopState::from_connection_default(conn2).expect("rehydrate");
        let reloaded_json = reloaded
            .engine
            .read()
            .unwrap()
            .calendar_snapshot_json()
            .unwrap();
        assert_eq!(reloaded_json, expected_json);

        // Undo the second create and verify SQLite reflects exact remaining row.
        let (undone, _) = state.undo_inner(12_000).expect("undo");
        assert!(undone.is_some());
        let expected_after_undo = state
            .engine
            .read()
            .unwrap()
            .calendar_snapshot_json()
            .unwrap();

        let conn3 = db::open_db(&db_path).expect("reopen after undo");
        let reloaded_after_undo = DesktopState::from_connection_default(conn3).expect("rehydrate");
        assert_eq!(
            reloaded_after_undo
                .engine
                .read()
                .unwrap()
                .calendar_snapshot_json()
                .unwrap(),
            expected_after_undo
        );
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn debounce_acceptance_undo_cancels_outbox_and_5s_flush_dispatches_once() {
    let conn = db::open_in_memory().expect("in-memory db");
    let sink = Arc::new(RecordingSink::default());
    let state = DesktopState::from_connection(conn, sink.clone()).expect("hydrate");

    // Seed clean synced item directly (simulating hydrated synced item)
    state
        .reset_engine_inner(Some(vec![sample_synced_meeting()]), 1_000)
        .expect("seed");

    // 1. Apply an update -> pending_sync_count == 1 and active outbox row exists
    let mut edited = sample_synced_meeting();
    edited.title = "Architecture Review (Updated)".into();
    let (res, next_deadline) = state
        .apply_command_inner(Command::UpdateItem { item: edited.clone() }, 10_000)
        .expect("update");
    assert_eq!(res.pending_sync_count, 1);
    assert_eq!(next_deadline, Some(15_000));

    let active_outbox_count: i64 = state
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT count(*) FROM sync_outbox WHERE processed_at_ms IS NULL AND cancelled_at_ms IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(active_outbox_count, 1);

    // 2. Undo inside the 5s window -> pending_sync_count == 0 and outbox row cancelled_at_ms set
    let (undo_res, undo_deadline) = state.undo_inner(12_000).expect("undo");
    assert_eq!(undo_res.unwrap().pending_sync_count, 0);
    assert_eq!(undo_deadline, None);

    let cancelled_count: i64 = state
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT count(*) FROM sync_outbox WHERE cancelled_at_ms IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cancelled_count, 1);
    assert!(sink.dispatched.lock().unwrap().is_empty());

    // 3. Apply again, advance clock by 5s, flush -> exactly one Upsert dispatches and item is Clean
    state
        .apply_command_inner(Command::UpdateItem { item: edited }, 20_000)
        .expect("update again");
    let (early_flushed, _) = state.flush_due_sync_inner(24_999).expect("early flush");
    assert!(early_flushed.is_empty());

    let (flushed, next_after_flush) = state.flush_due_sync_inner(25_000).expect("due flush");
    assert_eq!(flushed.len(), 1);
    assert_eq!(flushed[0].kind, SyncOperationKind::Upsert);
    assert_eq!(next_after_flush, None);
    assert_eq!(
        state
            .engine
            .read()
            .unwrap()
            .get_item("sync-meeting-1")
            .unwrap()
            .sync_state,
        SyncState::Clean
    );
    assert_eq!(sink.dispatched.lock().unwrap().len(), 1);

    let processed_count: i64 = state
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT count(*) FROM sync_outbox WHERE processed_at_ms IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(processed_count, 1);
}

#[test]
fn preferences_persist_sanitize_and_swap_primary_with_secondary() {
    let conn = db::open_in_memory().expect("in-memory db");
    let state = DesktopState::from_connection_default(conn).expect("hydrate");

    let defaults = state.get_preferences_inner().expect("defaults");
    assert_eq!(defaults.theme, "yozora");
    assert_eq!(defaults.view_tz, db::default_view_tz());
    assert!(defaults.secondary_time_zones.is_empty());

    let start = state
        .update_preferences_inner(UserPreferencesPatch {
            view_tz: Some("America/Los_Angeles".into()),
            secondary_time_zones: Some(vec!["Asia/Tokyo".into()]),
            ..Default::default()
        })
        .expect("start");
    assert_eq!(start.view_tz, "America/Los_Angeles");
    assert_eq!(start.secondary_time_zones, vec!["Asia/Tokyo"]);

    // Switching viewTz to Asia/Tokyo auto-swaps America/Los_Angeles into secondary
    let swapped = state
        .update_preferences_inner(UserPreferencesPatch {
            view_tz: Some("Asia/Tokyo".into()),
            theme: Some("asazora".into()),
            ..Default::default()
        })
        .expect("swap");
    assert_eq!(swapped.view_tz, "Asia/Tokyo");
    assert_eq!(swapped.secondary_time_zones, vec!["America/Los_Angeles"]);
    assert_eq!(swapped.theme, "asazora");

    // Invalid TZ, duplicates, and >3 companion zones are sanitized cleanly
    let sanitized = state
        .update_preferences_inner(UserPreferencesPatch {
            view_tz: Some("Mars/Olympus".into()),
            secondary_time_zones: Some(vec![
                "Asia/Tokyo".into(),
                "America/Los_Angeles".into(),
                "Europe/London".into(),
                "UTC".into(),
                "Australia/Sydney".into(),
                "Not/Real".into(),
            ]),
            ..Default::default()
        })
        .expect("sanitize");
    assert_eq!(sanitized.view_tz, "Asia/Tokyo");
    assert_eq!(
        sanitized.secondary_time_zones,
        vec!["America/Los_Angeles", "Europe/London", "UTC"]
    );
}

#[test]
fn view_switches_merge_by_key_keep_only_booleans_and_survive_a_restart() {
    let dir = std::env::temp_dir().join(format!("tokizora-switches-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("dir");
    let path = dir.join("switches.sqlite");
    let _ = std::fs::remove_file(&path);
    let patch = |json: serde_json::Value| UserPreferencesPatch {
        switches: Some(serde_json::from_value(json).expect("map")),
        ..Default::default()
    };
    {
        let mut conn = db::open_db(&path).expect("open");
        assert!(db::get_preferences(&conn).unwrap().switches.is_empty(), "an old database has none");
        db::update_preferences(&mut conn, patch(serde_json::json!({ "busyShading": false }))).unwrap();
        // Any name is kept if it is a boolean; text, numbers and null are dropped; the other keys stay.
        let next = db::update_preferences(
            &mut conn,
            patch(serde_json::json!({ "goldenHour": true, "bad": "yes", "num": 1, "none": null, "busyShading": "no" })),
        )
        .unwrap();
        assert_eq!(next.switches.get("busyShading"), Some(&false));
        assert_eq!(next.switches.get("goldenHour"), Some(&true));
        assert_eq!(next.switches.len(), 2);
        // Another kind of patch leaves them alone.
        let themed = db::update_preferences(
            &mut conn,
            UserPreferencesPatch { theme: Some("asazora".into()), ..Default::default() },
        )
        .unwrap();
        assert_eq!(themed.switches, next.switches);
    }
    let conn = db::open_db(&path).expect("reopen");
    let again = db::get_preferences(&conn).unwrap();
    assert_eq!(again.switches.get("busyShading"), Some(&false));
    assert_eq!(again.switches.get("goldenHour"), Some(&true));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_dynamic_sky_theme_is_kept_and_unknown_names_are_not() {
    let mut conn = db::open_in_memory().expect("db");
    let set = |conn: &mut rusqlite::Connection, name: &str| {
        db::update_preferences(conn, UserPreferencesPatch { theme: Some(name.into()), ..Default::default() }).unwrap().theme
    };
    assert_eq!(set(&mut conn, "dynamic"), "dynamic");
    assert_eq!(db::get_preferences(&conn).unwrap().theme, "dynamic");
    assert_eq!(set(&mut conn, "sepia"), "dynamic");
    assert_eq!(set(&mut conn, "asazora"), "asazora");
}

#[test]
fn the_year_view_is_kept_and_unknown_views_are_not() {
    let mut conn = db::open_in_memory().expect("db");
    let set = |conn: &mut rusqlite::Connection, name: &str| {
        db::update_preferences(conn, UserPreferencesPatch { view_mode: Some(name.into()), ..Default::default() }).unwrap().view_mode
    };
    assert_eq!(set(&mut conn, "year"), "year");
    assert_eq!(db::get_preferences(&conn).unwrap().view_mode, "year");
    assert_eq!(set(&mut conn, "decade"), "year");
    assert_eq!(set(&mut conn, "rolling4w"), "month");
}

#[test]
fn contract_parity_sequence_matches_direct_tokizora_core() {
    let conn = db::open_in_memory().expect("in-memory db");
    let desktop = DesktopState::from_connection_default(conn).expect("desktop");
    let mut direct = TokizoraEngine::new();

    // 1. Parse and create floating event
    let parsed = parse_quick_add(
        "Dentist Thu 2pm 1h +25m drive floating",
        "2026-12-08T09:00:00",
        "America/Los_Angeles",
    )
    .expect("parse quick add");
    let (d1, _) = desktop
        .apply_command_inner(
            Command::CreateItem {
                item: parsed.draft.clone(),
            },
            1_000,
        )
        .expect("desktop create");
    let c1 = direct
        .apply(
            Command::CreateItem {
                item: parsed.draft,
            },
            1_000,
        )
        .expect("direct create");
    assert_eq!(
        serde_json::to_value(&d1).unwrap(),
        serde_json::to_value(&c1).unwrap()
    );

    // 2. Bulk shift +30m on Thu 2026-12-10
    let (d2, _) = desktop
        .bulk_shift_remaining_inner("2026-12-10", 0, 30, "America/Los_Angeles", 2_000)
        .expect("desktop bulk shift");
    let c2 = direct
        .bulk_shift_remaining("2026-12-10", 0, 30, "America/Los_Angeles", 2_000)
        .expect("direct bulk shift");
    assert_eq!(
        serde_json::to_value(&d2).unwrap(),
        serde_json::to_value(&c2).unwrap()
    );

    // 3. Undo + Redo + Flush
    let (d3, _) = desktop.undo_inner(3_000).expect("desktop undo");
    let c3 = direct.undo(3_000);
    assert_eq!(
        serde_json::to_value(&d3).unwrap(),
        serde_json::to_value(&c3).unwrap()
    );

    let (d4, _) = desktop.redo_inner(4_000).expect("desktop redo");
    let c4 = direct.redo(4_000);
    assert_eq!(
        serde_json::to_value(&d4).unwrap(),
        serde_json::to_value(&c4).unwrap()
    );

    let (d5, _) = desktop
        .flush_due_sync_inner(20_000)
        .expect("desktop flush");
    let c5 = direct.flush_due_sync(20_000);
    assert_eq!(
        serde_json::to_value(&d5).unwrap(),
        serde_json::to_value(&c5).unwrap()
    );

    // 4. Offline ICS import parity
    let sample_ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:JP Trip\r\nBEGIN:VEVENT\r\nUID:shinkansen-1\r\nSUMMARY:Nozomi to Kyoto\r\nDTSTART;TZID=Asia/Tokyo:20261215T093000\r\nDTEND;TZID=Asia/Tokyo:20261215T114500\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let (di, _) = desktop
        .import_ics_inner(sample_ics, &ImportIcsOptions::default(), 30_000)
        .expect("desktop ics");
    let ci = direct
        .import_ics(sample_ics, &ImportIcsOptions::default(), 30_000)
        .expect("direct ics");
    assert_eq!(
        serde_json::to_value(&di).unwrap(),
        serde_json::to_value(&ci).unwrap()
    );

    // Final snapshot JSON must match byte-for-byte
    assert_eq!(
        desktop
            .engine
            .read()
            .unwrap()
            .calendar_snapshot_json()
            .unwrap(),
        direct.calendar_snapshot_json().unwrap()
    );
}

#[test]
fn load_snapshot_roundtrips_and_sqlite_failure_rolls_back_engine() {
    let conn = db::open_in_memory().expect("in-memory db");
    let state = DesktopState::from_connection_default(conn).expect("hydrate");

    state
        .apply_command_inner(
            Command::CreateItem {
                item: sample_floating_dinner(),
            },
            1_000,
        )
        .expect("create dinner");
    let snap = state.engine.read().unwrap().export_snapshot();

    // Load into a fresh state via load_snapshot_inner and verify persistence
    let conn2 = db::open_in_memory().expect("second db");
    let state2 = DesktopState::from_connection_default(conn2).expect("hydrate 2");
    state2.load_snapshot_inner(snap, 2_000).expect("load snapshot");
    assert_eq!(state2.engine.read().unwrap().list_items().len(), 1);
    assert_eq!(
        state2
            .engine
            .read()
            .unwrap()
            .get_item("dinner-tokyo-1")
            .unwrap()
            .title,
        "Shibuya Ramen Dinner"
    );

    // Force a SQLite write error via a FAIL trigger and verify in-memory engine is untouched
    state2
        .db
        .lock()
        .unwrap()
        .execute_batch(
            "CREATE TRIGGER fail_item_insert BEFORE INSERT ON calendar_items
             BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;",
        )
        .expect("install trigger");

    let err = state2
        .apply_command_inner(
            Command::CreateItem {
                item: sample_synced_meeting(),
            },
            3_000,
        )
        .expect_err("sqlite failure should return error");
    assert_eq!(err.kind, "serializationError");
    assert!(err.message.contains("storage:"));
    // In-memory engine must NOT contain the failed item
    assert!(state2
        .engine
        .read()
        .unwrap()
        .get_item("sync-meeting-1")
        .is_none());
    assert_eq!(state2.engine.read().unwrap().list_items().len(), 1);
}

/// Desktop keeps its sync queue in the SQLite outbox, not the engine snapshot, so reload
/// comparisons look at persisted calendar data only.
trait CalendarSnapshotJson {
    fn calendar_snapshot_json(&self) -> Result<String, serde_json::Error>;
}

impl CalendarSnapshotJson for tokizora_core::TokizoraEngine {
    fn calendar_snapshot_json(&self) -> Result<String, serde_json::Error> {
        let mut snapshot = self.export_snapshot();
        snapshot.pending_sync.clear();
        serde_json::to_string(&snapshot)
    }
}

#[test]
fn running_late_moves_what_can_move_from_now_and_undoes_in_one_step() {
    let state = DesktopState::from_connection_default(db::open_in_memory().unwrap()).unwrap();
    let mut ids = Vec::new();
    for (id, start, end) in [
        ("earlier", "2026-12-14T16:00:00Z", "2026-12-14T17:00:00Z"),
        ("late", "2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z"),
        ("after", "2026-12-14T21:00:00Z", "2026-12-14T22:00:00Z"),
        ("tomorrow", "2026-12-15T18:00:00Z", "2026-12-15T19:00:00Z"),
    ] {
        let mut item = sample_synced_meeting();
        item.id = id.into();
        item.is_flexible = Some(true);
        item.time_mode = TimeMode::FixedUtc { start_utc: start.into(), end_utc: end.into() };
        state.apply_command_inner(Command::CreateItem { item }, 1_000).unwrap();
        ids.push(id);
    }
    let ms = |t: &str| t.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    let start_of = |id: &str| match state.engine.read().unwrap().get_item(id).unwrap().time_mode.clone() {
        TimeMode::FixedUtc { start_utc, .. } => start_utc[..16].to_string(),
        other => panic!("{other:?}"),
    };
    let (late, _) = state.running_late_inner(15, "America/Los_Angeles", ms("2026-12-14T17:40:00Z")).unwrap();
    assert_eq!(late.moved.len(), 2);
    assert!(late.result.is_some());
    assert_eq!(
        ids.iter().map(|id| start_of(id)).collect::<Vec<_>>(),
        ["2026-12-14T16:00", "2026-12-14T18:15", "2026-12-14T21:15", "2026-12-15T18:00"]
    );
    state.undo_inner(ms("2026-12-14T17:41:00Z")).unwrap();
    assert_eq!(start_of("late"), "2026-12-14T18:00");
    assert_eq!(start_of("after"), "2026-12-14T21:00");

    // What was moved is saved like every change: a restart finds it where it went.
    state.running_late_inner(30, "America/Los_Angeles", ms("2026-12-14T17:42:00Z")).unwrap();
    let json = state.engine.read().unwrap().calendar_snapshot_json().unwrap();
    let reopened = tokizora_core::TokizoraEngine::from_snapshot(serde_json::from_str(&json).unwrap());
    assert!(matches!(
        reopened.get_item("late").unwrap().time_mode,
        TimeMode::FixedUtc { ref start_utc, .. } if start_utc.starts_with("2026-12-14T18:30")
    ));
}
