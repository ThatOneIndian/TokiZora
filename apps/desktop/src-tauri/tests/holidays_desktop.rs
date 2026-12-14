//! Holidays on the Mac host: the choice is a preference stored with the calendar, the days
//! themselves are worked out each time and never written, and they are read-only.

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::{json, Value};
use tokizora_core::{Command, EnginePreferences, HolidayCountry};
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

const NOW: i64 = 1_797_148_800_000;

fn folder(tag: &str) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("tokizora-holidays-{}-{}-{tag}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(dir: &std::path::Path) -> DesktopState {
    DesktopState::from_connection_default(db::open_db(&dir.join("tokizora.db")).unwrap()).unwrap()
}

fn ask(state: &DesktopState, request: Value) -> Result<Value, tokizora_desktop_lib::error::IpcError> {
    state.dispatch_json_inner(&request.to_string(), NOW).map(|text| serde_json::from_str(&text.0).unwrap())
}

fn day(range: &Value, date: &str) -> Value {
    range["days"].as_array().unwrap().iter().find(|d| d["date"] == date).unwrap().clone()
}

#[test]
fn the_choice_survives_a_restart_and_the_days_are_never_stored() {
    let dir = folder("restart");
    let state = open(&dir);
    let calendars = ask(&state, json!({"method": "listHolidayCalendars"})).unwrap();
    assert!(calendars.as_array().unwrap().iter().all(|c| c["isOn"] == false));

    let prefs = EnginePreferences { holidays: vec![HolidayCountry::Japan], ..Default::default() };
    state.apply_command_inner(Command::SetPreferences { preferences: prefs }, NOW).unwrap();
    let month = ask(&state, json!({"method": "projectMonth", "month": "2027-01", "viewTz": "UTC"})).unwrap();
    let jan1 = day(&month, "2027-01-01");
    assert_eq!(jan1["allDayItems"][0]["title"], "New Year's Day");
    assert_eq!(jan1["allDayItems"][0]["notes"], "元日");
    let stored: i64 = state.db.lock().unwrap().query_row("SELECT COUNT(*) FROM calendar_items WHERE calendar_id LIKE 'holidays:%'", [], |r| r.get(0)).unwrap();
    assert_eq!(stored, 0, "no holiday is ever a row");
    drop(state);

    let again = open(&dir);
    let calendars = ask(&again, json!({"method": "listHolidayCalendars"})).unwrap();
    let on: Vec<_> = calendars.as_array().unwrap().iter().map(|c| (c["country"].as_str().unwrap().to_string(), c["isOn"] == true)).collect();
    assert_eq!(on, vec![("jp".to_string(), true), ("us".to_string(), false)]);
    let month = ask(&again, json!({"method": "projectMonth", "month": "2027-01", "viewTz": "UTC"})).unwrap();
    assert_eq!(day(&month, "2027-01-01")["allDayItems"][0]["title"], "New Year's Day");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_holiday_cannot_be_changed_through_the_host() {
    let dir = folder("readonly");
    let state = open(&dir);
    let prefs = EnginePreferences { holidays: vec![HolidayCountry::UnitedStates], ..Default::default() };
    state.apply_command_inner(Command::SetPreferences { preferences: prefs }, NOW).unwrap();
    let month = ask(&state, json!({"method": "projectMonth", "month": "2026-12", "viewTz": "UTC"})).unwrap();
    let holiday = day(&month, "2026-12-25")["allDayItems"][0].clone();
    assert_eq!(holiday["title"], "Christmas Day");
    let changes = state.db.lock().unwrap().total_changes();
    let mut edited = holiday.clone();
    edited["title"] = json!("Mine now");
    let attempts = [
        json!({"kind": "updateItem", "item": edited}),
        json!({"kind": "deleteItem", "itemId": holiday["id"]}),
        json!({"kind": "createItem", "item": holiday}),
    ];
    for command in attempts {
        let command: Command = serde_json::from_value(command).unwrap();
        assert!(state.apply_command_inner(command, NOW).is_err());
    }
    assert_eq!(state.db.lock().unwrap().total_changes(), changes, "a refused edit writes nothing");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// First-run setup stores its choices with one command and then loads the engine's own snapshot,
/// so the choices are where the calendar starts: nothing to undo, nothing lost, and no sync queued.
#[test]
fn loading_the_own_snapshot_after_setup_leaves_nothing_to_undo_and_keeps_everything() {
    use tokizora_core::{Layer, LayerSubscription, WeekStart};
    let dir = folder("setup");
    let state = open(&dir);
    let layer = Layer {
        id: "trip".into(),
        name: "Trip".into(),
        color_hex: Some("#7C9EF8".into()),
        sharing: None,
        subscription: LayerSubscription::default(),
    };
    state.apply_command_inner(Command::UpsertLayer { layer }, NOW).unwrap();
    let prefs = EnginePreferences {
        week_start: Some(WeekStart::Saturday),
        holidays: vec![HolidayCountry::Japan, HolidayCountry::UnitedStates],
        ..Default::default()
    };
    state.apply_command_inner(Command::SetPreferences { preferences: prefs.clone() }, NOW).unwrap();
    assert!(state.engine.read().unwrap().can_undo());

    let snapshot = state.engine.read().unwrap().export_snapshot();
    state.load_snapshot_inner(snapshot, NOW).unwrap();
    {
        let engine = state.engine.read().unwrap();
        assert!(!engine.can_undo(), "nothing for Undo to take back");
        assert_eq!(engine.preferences().week_start, prefs.week_start);
        assert_eq!(engine.preferences().holidays, prefs.holidays);
        assert!(engine.list_layers().iter().any(|l| l.id == "trip"));
        assert!(engine.pending_sync_operations().is_empty(), "nothing is queued for sync");
    }
    drop(state);

    let again = open(&dir);
    let engine = again.engine.read().unwrap();
    assert_eq!(engine.preferences().week_start, prefs.week_start);
    assert_eq!(engine.preferences().holidays, prefs.holidays);
    assert!(engine.list_layers().iter().any(|l| l.id == "trip"), "everything is still there after a restart");
    assert!(!engine.can_undo());
    std::fs::remove_dir_all(&dir).unwrap();
}
