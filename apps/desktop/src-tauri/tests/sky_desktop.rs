//! Moon and sun on the Mac host: the chosen city is an engine preference stored with the calendar,
//! the sky itself is worked out each time, and clearing the choice really clears it.

use std::path::PathBuf;

use serde_json::{json, Value};
use tokizora_core::Command;
use tokizora_desktop_lib::db;
use tokizora_desktop_lib::state::DesktopState;

const NOW: i64 = 1_797_148_800_000;

fn open(dir: &std::path::Path) -> DesktopState {
    DesktopState::from_connection_default(db::open_db(&dir.join("tokizora.db")).unwrap()).unwrap()
}

fn ask(state: &DesktopState, request: Value) -> Value {
    serde_json::from_str(&state.dispatch_json_inner(&request.to_string(), NOW).unwrap().0).unwrap()
}

/// What the web sends: the whole preferences with one key changed.
fn choose(state: &DesktopState, city: Value) {
    let command: Command = serde_json::from_value(json!({
        "kind": "setPreferences",
        "preferences": { "syncLocalOnlyItems": false, "defaultRecurrenceTzMode": "origin", "skyCity": city },
    }))
    .unwrap();
    state.apply_command_inner(command, NOW).unwrap();
}

fn sky(state: &DesktopState) -> Value {
    ask(state, json!({"method": "sky", "startDate": "2026-12-22", "endDate": "2026-12-22"}))
}

#[test]
fn the_city_survives_a_restart_and_clearing_it_survives_too() {
    let dir: PathBuf = std::env::temp_dir().join(format!("tokizora-sky-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let state = open(&dir);
    assert_eq!(sky(&state), json!([]), "off until a city is chosen");
    choose(&state, json!("tokyo"));
    assert_eq!(sky(&state)[0]["sunriseLabel"], "06:47");
    drop(state);

    let again = open(&dir);
    assert_eq!(sky(&again)[0]["date"], "2026-12-22");
    choose(&again, Value::Null);
    assert_eq!(sky(&again), json!([]));
    drop(again);

    let last = open(&dir);
    assert_eq!(sky(&last), json!([]), "still off after another start");
    assert!(db::load_engine_preferences(&last.db.lock().unwrap()).unwrap().sky_city.is_none());
    std::fs::remove_dir_all(&dir).unwrap();
}
