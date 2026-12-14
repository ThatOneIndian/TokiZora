//! The Mac host keeps what the device says about weeks and the clock across everything that
//! replaces the engine, and gives it to alerts and Quick Add.

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::json;
use tokizora_core::{
    Buffers, CalendarItem, Command, DeviceLocale, EnginePreferences, ItemKind, SyncState, TimeMode, WeekStart,
};
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

/// 2026-12-13 08:00 UTC, a Sunday.
const NOW: i64 = 1_797_148_800_000;
const SUNDAY_12H: DeviceLocale = DeviceLocale { hour12: true, week_start: WeekStart::Sunday };
const SATURDAY_24H: DeviceLocale = DeviceLocale { hour12: false, week_start: WeekStart::Saturday };

fn folder(tag: &str) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("tokizora-locale-{}-{}-{tag}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(dir: &std::path::Path) -> DesktopState {
    DesktopState::from_connection_default(db::open_db(&dir.join("tokizora.db")).unwrap()).unwrap()
}

fn call_at(start: &str) -> CalendarItem {
    CalendarItem {
        id: "call".into(),
        calendar_id: "local".into(),
        external_id: None,
        ical_uid: None,
        kind: ItemKind::Event,
        title: "Call".into(),
        notes: String::new(),
        location: String::new(),
        time_mode: TimeMode::FixedUtc { start_utc: format!("{start}:00Z"), end_utc: format!("{start}:00Z").replace(":00:00Z", ":30:00Z") },
        buffers: Buffers::default(),
        rrule: None,
        recurrence_master_id: None,
        original_start_utc: None,
        is_cancelled: false,
        is_completed: false,
        checklist: vec![],
        color_hex: None,
        sync_state: SyncState::LocalOnly,
        import_source: None,
        origin_tz: None,
        recurrence_tz_mode: None,
        alert_lead_min: None,
        ..Default::default()
    }
}

fn starts_at(state: &DesktopState) -> String {
    let engine = state.engine.read().unwrap();
    engine.upcoming_alerts("UTC", 10, 3, NOW).unwrap().remove(0).starts_at
}

fn next_week(state: &DesktopState) -> String {
    let engine = state.engine.read().unwrap();
    let parsed = engine.parse_quick_add("Pottery next week", "2026-12-10T08:00:00", "UTC").unwrap();
    parsed.tokens.iter().find(|t| t.label.starts_with("Next week")).unwrap().label.clone()
}

#[test]
fn the_locale_survives_every_way_the_engine_is_replaced() {
    let dir = folder("replace");
    let state = open(&dir);
    state.apply_command_inner(Command::CreateItem { item: call_at("2026-12-13T14:00") }, NOW).unwrap();
    state.set_device_locale_inner(SUNDAY_12H).unwrap();
    assert!(starts_at(&state).contains("2:00 PM"), "{}", starts_at(&state));
    assert!(next_week(&state).contains("2026-12-13"), "{}", next_week(&state));

    // Loading a snapshot (the page does this after the first-run setup).
    let snapshot = state.engine.read().unwrap().export_snapshot();
    state.load_snapshot_inner(snapshot, NOW).unwrap();
    assert!(starts_at(&state).contains("2:00 PM"));
    assert!(next_week(&state).contains("2026-12-13"));

    // Restoring a backup.
    let backup = state.engine.read().unwrap().export_backup("UTC", NOW).unwrap();
    state.restore_backup_inner(&backup.text, "UTC", NOW).unwrap();
    assert!(starts_at(&state).contains("2:00 PM"));
    assert!(next_week(&state).contains("2026-12-13"));

    // Resetting to the demo.
    state.reset_engine_inner(Some(vec![call_at("2026-12-13T14:00")]), NOW).unwrap();
    assert!(starts_at(&state).contains("2:00 PM"));
    assert!(next_week(&state).contains("2026-12-13"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_changed_locale_reaches_alerts_and_quick_add_without_touching_the_database() {
    let dir = folder("alerts");
    let state = open(&dir);
    state.apply_command_inner(Command::CreateItem { item: call_at("2026-12-13T14:00") }, NOW).unwrap();
    state.set_device_locale_inner(SATURDAY_24H).unwrap();
    assert!(starts_at(&state).contains("14:00"), "{}", starts_at(&state));
    assert!(next_week(&state).contains("2026-12-12"), "{}", next_week(&state));

    let changes = state.db.lock().unwrap().total_changes();
    state.set_device_locale_inner(SUNDAY_12H).unwrap();
    // The page can also send it through the JSON door.
    let request = json!({"method": "setDeviceLocale", "hour12": false, "weekStart": "monday"}).to_string();
    state.dispatch_json_inner(&request, NOW).unwrap();
    assert_eq!(state.db.lock().unwrap().total_changes(), changes, "nothing is written because of it");
    assert!(starts_at(&state).contains("14:00"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_page_on_another_system_decides_and_the_choice_in_settings_survives_a_restart() {
    let dir = folder("restart");
    let state = open(&dir);
    // Off the Mac the host takes what the page says; on it macOS has the last word.
    let answer = state.sync_device_locale_inner(SUNDAY_12H).unwrap();
    if !cfg!(target_os = "macos") {
        assert_eq!(answer, SUNDAY_12H);
    }
    assert_eq!(*state.locale.lock().unwrap(), answer);
    state.set_device_locale_inner(SUNDAY_12H).unwrap();

    let prefs = EnginePreferences { week_start: Some(WeekStart::Saturday), ..Default::default() };
    state.apply_command_inner(Command::SetPreferences { preferences: prefs }, NOW).unwrap();
    drop(state);

    let again = open(&dir);
    let engine = again.engine.read().unwrap();
    assert_eq!(engine.week_start(), WeekStart::Saturday, "the choice is stored with the calendar");
    assert_eq!(engine.preferences().week_start, Some(WeekStart::Saturday));
    drop(engine);
    // The device's answer is not stored: it is asked again.
    assert_eq!(*again.locale.lock().unwrap(), tokizora_desktop_lib::locale::system().unwrap_or_default());
    std::fs::remove_dir_all(&dir).unwrap();
}
