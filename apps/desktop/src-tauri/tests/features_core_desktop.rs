//! Desktop persistence/IPC-parity tests for engine preferences, layers and origin-anchored
//! recurrence fields, including an upgrade from a pre-migration (schema v1) database.

use std::path::PathBuf;

use rusqlite::{params, Connection};
use serde_json::json;
use tokizora_core::{
    CalendarItem, CoreError, Command, EnginePreferences, Layer, LayerMember, LayerRole,
    LayerSharing, LayerSubscription, QuietHoursConfig, RecurrenceTzMode, TokizoraEngine,
};
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

fn temp_db(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "tokizora-desktop-{tag}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    dir.join("tokizora.db")
}

fn item(v: serde_json::Value) -> CalendarItem {
    serde_json::from_value(v).unwrap()
}

fn ny_weekly() -> CalendarItem {
    item(json!({
        "id": "ny", "calendarId": "local", "kind": "event", "title": "NY standup",
        "timeMode": {"kind":"fixedUtc","startUtc":"2026-03-02T14:00:00Z","endUtc":"2026-03-02T15:00:00Z"},
        "rrule": "FREQ=WEEKLY", "syncState": "clean",
        "originTz": "America/New_York", "recurrenceTzMode": "followCurrent"
    }))
}

fn trip_layer(role: LayerRole) -> Layer {
    Layer {
        id: "trip".into(),
        name: "Japan trip".into(),
        color_hex: Some("#64D2C5".into()),
        sharing: Some(LayerSharing {
            owner_id: "u-owner".into(),
            owner_display_name: "Aiko".into(),
            my_role: role,
            members: vec![LayerMember {
                member_id: "u-owner".into(),
                display_name: "Aiko".into(),
                role: LayerRole::Owner,
                handle: Some("aiko".into()),
            }],
            remote_id: Some("remote-9".into()),
        }),
        subscription: LayerSubscription {
            show_on_home: true,
            color_override: Some("#E684A7".into()),
            muted: true,
            alert_lead_min: None,
        },
    }
}

const V1_ITEM_INSERT: &str = "INSERT INTO calendar_items
    (id, calendar_id, item_kind, title, time_mode, start_utc, end_utc, rrule, sync_state, position, updated_at_ms)
    VALUES ('legacy', 'local', 'event', 'Legacy weekly', 'fixed_utc',
            '2026-03-02T14:00:00Z', '2026-03-02T15:00:00Z', 'FREQ=WEEKLY', 'clean', 0, 1)";

#[test]
fn pre_migration_v1_database_opens_upgrades_in_place_and_keeps_legacy_behaviour() {
    let path = temp_db("v1");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    {
        // A database exactly as shipped before this migration: schema 0001 only, user_version 1.
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_local.sql")).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute_batch(V1_ITEM_INSERT).unwrap();
        conn.execute(
            "INSERT INTO preferences (key, value) VALUES ('theme', ?1)",
            params!["asazora"],
        )
        .unwrap();
    }

    let conn = db::open_db(&path).expect("pre-migration db must open");
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, db::CURRENT_SCHEMA_VERSION);
    assert_eq!(db::CURRENT_SCHEMA_VERSION, 5);
    assert_eq!(db::get_preferences(&conn).unwrap().theme, "asazora", "host prefs untouched");

    let state = DesktopState::from_connection_default(conn).expect("hydrate");
    {
        let engine = state.engine.read().unwrap();
        let legacy = engine.get_item("legacy").expect("legacy row survives the upgrade");
        assert_eq!(legacy.origin_tz, None);
        assert_eq!(legacy.recurrence_tz_mode, None);
        assert_eq!(engine.preferences(), &EnginePreferences::default());
        assert!(engine.stored_layers().is_empty());
        // Legacy master keeps today's view-tz expansion: Tokyo wall clock is constant.
        let range = engine
            .project_range("2026-03-02", "2026-03-16", "Asia/Tokyo", QuietHoursConfig::default())
            .unwrap();
        let labels: Vec<String> = range
            .days
            .iter()
            .flat_map(|d| d.timed_items.iter().map(|t| t.start_label.clone()))
            .collect();
        assert_eq!(labels, vec!["23:00", "23:00", "23:00"]);
    }

    // The upgraded database accepts the new data and a second open is a no-op.
    state
        .apply_command_inner(Command::UpsertLayer { layer: trip_layer(LayerRole::Viewer) }, 1_000)
        .unwrap();
    drop(state);
    let again = db::open_db(&path).expect("reopen upgraded db");
    assert_eq!(db::load_layers(&again).unwrap().len(), 1);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn layers_preferences_and_new_item_fields_persist_across_restart_with_undo_redo() {
    let path = temp_db("persist");
    let (expected_json, after_undo_json);
    {
        let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        state.apply_command_inner(Command::CreateItem { item: ny_weekly() }, 1_000).unwrap();
        state
            .apply_command_inner(Command::UpsertLayer { layer: trip_layer(LayerRole::Viewer) }, 2_000)
            .unwrap();
        state
            .apply_command_inner(
                Command::SetPreferences {
                    preferences: EnginePreferences {
                        sync_local_only_items: true,
                        default_recurrence_tz_mode: RecurrenceTzMode::FollowCurrent,
                        ..Default::default()
                    },
                },
                3_000,
            )
            .unwrap();
        state
            .apply_command_inner(
                Command::SetLayerSubscription {
                    layer_id: "trip".into(),
                    subscription: LayerSubscription {
                        show_on_home: false,
                        color_override: None,
                        muted: false,
                        alert_lead_min: None,
                    },
                },
                4_000,
            )
            .unwrap();
        expected_json = state.engine.read().unwrap().calendar_snapshot_json().unwrap();

        // Restart: everything (layers incl. sharing JSON, subscription, prefs, item fields) is back.
        let reloaded = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        assert_eq!(reloaded.engine.read().unwrap().calendar_snapshot_json().unwrap(), expected_json);
        {
            let engine = reloaded.engine.read().unwrap();
            let ny = engine.get_item("ny").unwrap();
            assert_eq!(ny.origin_tz.as_deref(), Some("America/New_York"));
            assert_eq!(ny.recurrence_tz_mode, Some(RecurrenceTzMode::FollowCurrent));
            assert!(engine.preferences().sync_local_only_items);
            let layer = &engine.stored_layers()[0];
            assert_eq!(layer.sharing.as_ref().unwrap().my_role, LayerRole::Viewer);
            assert_eq!(layer.sharing.as_ref().unwrap().members[0].handle.as_deref(), Some("aiko"));
            assert!(!layer.subscription.show_on_home);
        }

        // Undo (layer subscription) is persisted even though it affects no item rows.
        let (undone, _) = state.undo_inner(5_000).unwrap();
        assert!(undone.is_some());
        after_undo_json = state.engine.read().unwrap().calendar_snapshot_json().unwrap();
        assert_ne!(after_undo_json, expected_json);
        let reloaded = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        assert_eq!(reloaded.engine.read().unwrap().calendar_snapshot_json().unwrap(), after_undo_json);
        // Undo the preference change too: the legacy default is stored again, then redo.
        state.undo_inner(6_000).unwrap();
        let reloaded = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        assert_eq!(reloaded.engine.read().unwrap().preferences(), &EnginePreferences::default());
        state.redo_inner(7_000).unwrap();
        state.redo_inner(8_000).unwrap();
        let reloaded = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        assert_eq!(reloaded.engine.read().unwrap().calendar_snapshot_json().unwrap(), expected_json);

        // Role enforcement survives the restart and a rejected command writes nothing.
        let hidden_item = item(json!({
            "id": "x", "calendarId": "trip", "kind": "event", "title": "x",
            "timeMode": {"kind":"unscheduled"}, "syncState": "clean"
        }));
        let err = reloaded
            .apply_command_inner(Command::CreateItem { item: hidden_item }, 9_000)
            .unwrap_err();
        assert_eq!(err.kind, "layerReadOnly");
        assert_eq!(reloaded.engine.read().unwrap().calendar_snapshot_json().unwrap(), expected_json);
    }
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn local_only_edits_are_not_written_to_the_outbox_unless_opted_in() {
    let conn = db::open_in_memory().unwrap();
    let state = DesktopState::from_connection_default(conn).unwrap();
    let local = item(json!({
        "id": "l", "kind": "event", "title": "private", "syncState": "localOnly",
        "timeMode": {"kind":"fixedUtc","startUtc":"2026-04-10T10:00:00Z","endUtc":"2026-04-10T11:00:00Z"}
    }));
    let (_, deadline) = state.apply_command_inner(Command::CreateItem { item: local }, 1_000).unwrap();
    assert_eq!(deadline, None);
    {
        let db = state.db.lock().unwrap();
        let rows: i64 = db
            .query_row("SELECT COUNT(*) FROM sync_outbox WHERE cancelled_at_ms IS NULL", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }
    // Opt in: new edits enter the outbox; the earlier suppressed edit does not.
    state
        .apply_command_inner(
            Command::SetPreferences {
                preferences: EnginePreferences { sync_local_only_items: true, ..Default::default() },
            },
            2_000,
        )
        .unwrap();
    let (flushed, _) = state.flush_due_sync_inner(1_000_000).unwrap();
    assert!(flushed.is_empty());
    let mut edited = state.engine.read().unwrap().get_item("l").unwrap().clone();
    edited.title = "private 2".into();
    let (_, deadline) = state.apply_command_inner(Command::UpdateItem { item: edited }, 3_000).unwrap();
    assert_eq!(deadline, Some(8_000));
    let db = state.db.lock().unwrap();
    let rows: i64 = db
        .query_row("SELECT COUNT(*) FROM sync_outbox WHERE cancelled_at_ms IS NULL AND processed_at_ms IS NULL", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 1);
}

#[test]
fn ipc_parity_layers_prefs_and_projection_match_direct_core_and_replace_all_persists_them() {
    let conn = db::open_in_memory().unwrap();
    let desktop = DesktopState::from_connection_default(conn).unwrap();
    let mut direct = TokizoraEngine::new();

    let cmds = vec![
        Command::CreateItem { item: ny_weekly() },
        Command::UpsertLayer { layer: trip_layer(LayerRole::FreeBusy) },
        Command::SetPreferences {
            preferences: EnginePreferences { sync_local_only_items: false, default_recurrence_tz_mode: RecurrenceTzMode::Origin, ..Default::default() },
        },
        Command::SetLayerSubscription {
            layer_id: "trip".into(),
            subscription: LayerSubscription { show_on_home: true, color_override: Some("#7C9EF8".into()), muted: false, alert_lead_min: None },
        },
    ];
    for (i, cmd) in cmds.into_iter().enumerate() {
        let now = 1_000 * (i as i64 + 1);
        let (d, _) = desktop.apply_command_inner(cmd.clone(), now).unwrap();
        let c = direct.apply(cmd, now).unwrap();
        assert_eq!(serde_json::to_value(&d).unwrap(), serde_json::to_value(&c).unwrap());
    }

    // Role errors map to the same typed kind on both surfaces.
    let bad = item(json!({"id":"b","calendarId":"trip","kind":"event","title":"b","timeMode":{"kind":"unscheduled"}}));
    let direct_err = direct.apply(Command::CreateItem { item: bad.clone() }, 9_000).unwrap_err();
    assert!(matches!(direct_err, CoreError::LayerReadOnly { .. }));
    let ipc_err = desktop.apply_command_inner(Command::CreateItem { item: bad }, 9_000).unwrap_err();
    assert_eq!(ipc_err.kind, "layerReadOnly");

    // Coarse-grained dispatch (what tokizora_dispatch_json runs) agrees on the new requests.
    for req in [
        r#"{"method":"listLayers"}"#,
        r#"{"method":"getPreferences"}"#,
        r#"{"method":"projectDay","date":"2026-03-09","viewTz":"Asia/Tokyo","includeHiddenLayers":true}"#,
    ] {
        let a = direct.dispatch_json(req, 0).unwrap();
        let b = desktop.engine.write().unwrap().dispatch_json(req, 0).unwrap();
        assert_eq!(a, b, "{req}");
    }
    let layers: serde_json::Value =
        serde_json::from_str(&desktop.engine.write().unwrap().dispatch_json(r#"{"method":"listLayers"}"#, 0).unwrap()).unwrap();
    assert_eq!(layers[0]["sharing"]["myRole"], "free_busy");
    assert_eq!(layers[0]["subscription"]["colorOverride"], "#7C9EF8");

    // load_snapshot (replace_all_items) persists layers and prefs too.
    let snapshot = direct.export_snapshot();
    let fresh = DesktopState::from_connection_default(db::open_in_memory().unwrap()).unwrap();
    fresh.load_snapshot_inner(snapshot.clone(), 10_000).unwrap();
    {
        let db = fresh.db.lock().unwrap();
        assert_eq!(db::load_layers(&db).unwrap(), snapshot.layers);
        assert_eq!(db::load_engine_preferences(&db).unwrap(), snapshot.preferences.clone().unwrap_or_default());
    }
    assert_eq!(fresh.engine.read().unwrap().calendar_snapshot_json().unwrap(), direct.calendar_snapshot_json().unwrap());
}

// ------------------------------------------------------------------ QA adversarial

fn active_outbox_rows(state: &DesktopState) -> i64 {
    let db = state.db.lock().unwrap();
    db.query_row(
        "SELECT COUNT(*) FROM sync_outbox WHERE cancelled_at_ms IS NULL AND processed_at_ms IS NULL",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn qa_opening_a_v2_database_repeatedly_is_idempotent_and_keeps_all_data() {
    let path = temp_db("idem");
    {
        let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        state.apply_command_inner(Command::CreateItem { item: ny_weekly() }, 1_000).unwrap();
        state.apply_command_inner(Command::UpsertLayer { layer: trip_layer(LayerRole::Editor) }, 2_000).unwrap();
    }
    for _ in 0..3 {
        let conn = db::open_db(&path).unwrap();
        let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, db::CURRENT_SCHEMA_VERSION);
        let cols: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_table_info('calendar_items') WHERE name = 'recurrence_tz_mode'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(cols, 1, "column added exactly once");
        assert_eq!(db::load_layers(&conn).unwrap().len(), 1);
        assert_eq!(db::load_items(&conn).unwrap().len(), 1);
    }
    // Two connections opening the same file back-to-back (second sees v2, no re-run).
    let a = db::open_db(&path).unwrap();
    let b = db::open_db(&path).unwrap();
    drop((a, b));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn qa_turning_sync_pref_off_cancels_outbox_rows_and_leaving_read_only_layer_writes_none() {
    let state = DesktopState::from_connection_default(db::open_in_memory().unwrap()).unwrap();
    state
        .apply_command_inner(
            Command::SetPreferences { preferences: EnginePreferences { sync_local_only_items: true, ..Default::default() } },
            0,
        )
        .unwrap();
    let local = item(json!({
        "id": "l", "kind": "event", "title": "private", "syncState": "localOnly",
        "timeMode": {"kind":"fixedUtc","startUtc":"2026-04-10T10:00:00Z","endUtc":"2026-04-10T11:00:00Z"}
    }));
    state.apply_command_inner(Command::CreateItem { item: local }, 1_000).unwrap();
    assert_eq!(active_outbox_rows(&state), 1);
    state.apply_command_inner(Command::SetPreferences { preferences: EnginePreferences::default() }, 2_000).unwrap();
    assert_eq!(active_outbox_rows(&state), 0, "stale local-only outbox row must be cancelled");
    // Undo within the window re-queues it (row comes back), never lost.
    state.undo_inner(3_000).unwrap();
    assert_eq!(active_outbox_rows(&state), 1);

    // Leaving a viewer layer: item rows removed, nothing queued for the server.
    let t = trip_layer(LayerRole::Viewer);
    state.apply_command_inner(Command::UpsertLayer { layer: t }, 4_000).unwrap();
    let theirs = item(json!({
        "id": "theirs", "calendarId": "trip", "kind": "event", "title": "t", "syncState": "clean",
        "timeMode": {"kind":"unscheduled"}
    }));
    {
        // Seed via snapshot load (host pull path) so the viewer layer already holds the item.
        let mut snap = state.engine.read().unwrap().export_snapshot();
        snap.items.push(theirs);
        state.load_snapshot_inner(snap, 5_000).unwrap();
    }
    let before = active_outbox_rows(&state);
    state.apply_command_inner(Command::DeleteLayer { layer_id: "trip".into(), cascade: true }, 6_000).unwrap();
    assert_eq!(active_outbox_rows(&state), before);
    let db = state.db.lock().unwrap();
    let n: i64 = db.query_row("SELECT COUNT(*) FROM calendar_items WHERE id = 'theirs'", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 0);
    assert!(db::load_layers(&db).unwrap().is_empty());
}

#[test]
fn qa_stamped_recurrence_mode_persists_and_pref_flip_after_restart_moves_nothing() {
    let path = temp_db("stamp");
    let before;
    {
        let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        let mut m = ny_weekly();
        m.recurrence_tz_mode = None;
        state.apply_command_inner(Command::CreateItem { item: m }, 1_000).unwrap();
        assert_eq!(state.engine.read().unwrap().get_item("ny").unwrap().recurrence_tz_mode, Some(RecurrenceTzMode::Origin));
        before = state
            .engine
            .read()
            .unwrap()
            .project_range("2026-03-02", "2026-04-27", "Asia/Tokyo", QuietHoursConfig::default())
            .unwrap();
    }
    let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
    state
        .apply_command_inner(
            Command::SetPreferences {
                preferences: EnginePreferences { sync_local_only_items: false, default_recurrence_tz_mode: RecurrenceTzMode::FollowCurrent, ..Default::default() },
            },
            2_000,
        )
        .unwrap();
    let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
    let after = state
        .engine
        .read()
        .unwrap()
        .project_range("2026-03-02", "2026-04-27", "Asia/Tokyo", QuietHoursConfig::default())
        .unwrap();
    assert_eq!(before, after);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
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

/// Splitting a series adds, rewrites and removes rows in one step; the database has to follow.
#[test]
fn splitting_and_ending_a_series_survives_a_restart_and_undo() {
    let path = temp_db("series");
    let state = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
    let check = |step: &str| {
        let fresh = DesktopState::from_connection_default(db::open_db(&path).unwrap()).unwrap();
        let shown = |s: &DesktopState| s.engine.read().unwrap().calendar_snapshot_json().unwrap();
        assert_eq!(shown(&fresh), shown(&state), "{step}");
    };
    let run = |command: serde_json::Value| {
        state.apply_command_inner(serde_json::from_value(command).unwrap(), 1_000).unwrap();
    };
    let on = |date: &str| {
        let engine = state.engine.read().unwrap();
        let day = engine.project_day(date, "America/New_York", QuietHoursConfig::default()).unwrap();
        serde_json::to_value(&day.timed_items[0].item).unwrap()
    };
    run(json!({"kind": "createItem", "item": ny_weekly()}));
    run(json!({"kind": "setTravelPlan", "itemId": "ny", "plan": {"enabled": true, "mode": "walking"}}));
    for (date, scope) in [("2026-03-30", "one"), ("2026-03-16", "following")] {
        let base = on(date);
        let mut item = base.clone();
        item["title"] = json!(format!("Changed {scope}"));
        run(json!({"kind": "editSeries", "base": base, "item": item, "scope": scope,
            "newId": "ny2", "viewTz": "America/New_York"}));
        check(scope);
    }
    assert_eq!(state.engine.read().unwrap().travel_plans().len(), 2);
    let cut = on("2026-03-23");
    run(json!({"kind": "deleteFollowing", "itemId": "ny2", "originalStart": cut["originalStartUtc"],
        "viewTz": "America/New_York"}));
    check("ended");
    state.undo_inner(2_000).unwrap();
    check("undo end");
    state.undo_inner(2_000).unwrap();
    check("undo split");
}
