use serde::Deserialize;
use tauri::{AppHandle, Manager, State};
use tokizora_core::{
    core_version, CalendarItem, Command, DeviceLocale, EngineMutationResult, EngineSnapshot,
    EnginePreferences, IcsImportSummary, ImportIcsOptions, Layer, ParsedQuickAdd,
    PendingSyncOperation, ProjectedDay, ProjectedRange, ProjectionOptions, QuietHoursConfig, Restored,
    TravelApplyResult, TravelEstimate, TravelRequest, TravelState,
};

use crate::login_item;
use crate::clock;
use crate::db::{UserPreferences, UserPreferencesPatch};
use crate::error::IpcError;
use crate::settings::{DesktopSettings, DesktopSettingsPatch};
use crate::state::DesktopState;
use crate::backup::{self, BackupStatus, Copy, Replaced};
use crate::{alerts, shell};

/// Accepts either a JSON string or a structured `EngineSnapshot` object, matching `WasmEngine.fromSnapshot`.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum SnapshotInput {
    Json(String),
    Object(Box<EngineSnapshot>),
}

impl SnapshotInput {
    pub fn into_snapshot(self) -> Result<EngineSnapshot, IpcError> {
        match self {
            SnapshotInput::Json(raw) => serde_json::from_str(&raw).map_err(IpcError::from),
            SnapshotInput::Object(snap) => Ok(*snap),
        }
    }
}

fn resolve_now(now_ms: Option<i64>) -> i64 {
    now_ms.unwrap_or_else(clock::now_ms)
}

fn validate_after_minute(after_minute: i64) -> Result<u16, IpcError> {
    u16::try_from(after_minute).map_err(|_| {
        IpcError::invalid_argument(format!(
            "afterMinute must be an integer in 0..=65535 (got {after_minute})"
        ))
    })
}

// -----------------------------------------------------------------------------
// IPC Commands 1–23 (docs/DESKTOP.md §3) + 24–25 (ICS import & dispatch_json)
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn tokizora_version() -> String {
    core_version().to_string()
}

#[tauri::command]
pub fn tokizora_project_day(
    state: State<'_, DesktopState>,
    date_str: String,
    view_tz: String,
    quiet_hours: Option<QuietHoursConfig>,
    include_hidden_layers: Option<bool>,
) -> Result<ProjectedDay, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.project_day_with(
        &date_str,
        &view_tz,
        quiet_hours.unwrap_or_default(),
        ProjectionOptions {
            include_hidden_layers: include_hidden_layers.unwrap_or(false),
        },
    )?)
}

#[tauri::command]
pub fn tokizora_project_range(
    state: State<'_, DesktopState>,
    start_date: String,
    end_date: String,
    view_tz: String,
    quiet_hours: Option<QuietHoursConfig>,
    include_hidden_layers: Option<bool>,
) -> Result<ProjectedRange, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.project_range_with(
        &start_date,
        &end_date,
        &view_tz,
        quiet_hours.unwrap_or_default(),
        ProjectionOptions {
            include_hidden_layers: include_hidden_layers.unwrap_or(false),
        },
    )?)
}

#[tauri::command]
pub fn tokizora_list_items(state: State<'_, DesktopState>) -> Result<Vec<CalendarItem>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.list_items().to_vec())
}

#[tauri::command]
pub fn tokizora_list_unscheduled(
    state: State<'_, DesktopState>,
) -> Result<Vec<CalendarItem>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.list_unscheduled())
}

/// Stored plus implicit layers (see `TokizoraEngine::list_layers`).
#[tauri::command]
pub fn tokizora_list_layers(state: State<'_, DesktopState>) -> Result<Vec<Layer>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.list_layers())
}

/// Engine preferences (`syncLocalOnlyItems`, `defaultRecurrenceTzMode`); changed via the
/// reversible `setPreferences` command, distinct from host `UserPreferences`.
#[tauri::command]
pub fn tokizora_get_engine_preferences(
    state: State<'_, DesktopState>,
) -> Result<EnginePreferences, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.preferences().clone())
}

/// Personal auto-travel settings and per-item plans (docs/TRAVEL.md).
#[tauri::command]
pub fn tokizora_get_travel_state(state: State<'_, DesktopState>) -> Result<TravelState, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.travel_state())
}

/// Lookups the host should perform for the visible range. Persists nothing.
#[tauri::command]
pub fn tokizora_plan_travel_requests(
    state: State<'_, DesktopState>,
    start_date: String,
    end_date: String,
    view_tz: String,
    now_ms: Option<i64>,
    force_item_id: Option<String>,
) -> Result<Vec<TravelRequest>, IpcError> {
    state.plan_travel_requests_inner(
        &start_date,
        &end_date,
        &view_tz,
        resolve_now(now_ms),
        force_item_id.as_deref(),
    )
}

/// Stores provider answers (fingerprint-validated). Sidecar-only: never touches the sync outbox,
/// so the debounce timer is not re-armed.
#[tauri::command]
pub fn tokizora_apply_travel_estimates(
    state: State<'_, DesktopState>,
    estimates: Vec<TravelEstimate>,
    record_history: Option<bool>,
    now_ms: Option<i64>,
) -> Result<TravelApplyResult, IpcError> {
    state.apply_travel_estimates_inner(
        estimates,
        record_history.unwrap_or(false),
        resolve_now(now_ms),
    )
}

#[tauri::command]
pub fn tokizora_get_item(
    state: State<'_, DesktopState>,
    item_id: String,
) -> Result<Option<CalendarItem>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.get_item(&item_id).cloned())
}

#[tauri::command]
pub fn tokizora_parse_quick_add(
    state: State<'_, DesktopState>,
    input: String,
    reference_local: String,
    view_tz: String,
) -> Result<ParsedQuickAdd, IpcError> {
    // The engine's own, so "next week" and the labels follow the week start and the clock.
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.parse_quick_add(&input, &reference_local, &view_tz)?)
}

/// What the device says about weeks and the clock: the Mac reads macOS, anything else takes the
/// page's answer. Given to the engine at once and kept across engine replacements.
#[tauri::command]
pub fn tokizora_sync_device_locale(
    state: State<'_, DesktopState>,
    page_locale: DeviceLocale,
) -> Result<DeviceLocale, IpcError> {
    state.sync_device_locale_inner(page_locale)
}

#[tauri::command]
pub fn tokizora_apply_command(
    state: State<'_, DesktopState>,
    app: AppHandle,
    command: Command,
    now_ms: Option<i64>,
) -> Result<EngineMutationResult, IpcError> {
    let (res, next_deadline) = state.apply_command_inner(command, resolve_now(now_ms))?;
    state.debounce.rearm(&app, next_deadline);
    Ok(res)
}

#[tauri::command]
pub fn tokizora_bulk_shift_remaining(
    state: State<'_, DesktopState>,
    app: AppHandle,
    date_str: String,
    after_minute: i64,
    delta_min: i32,
    view_tz: String,
    now_ms: Option<i64>,
) -> Result<EngineMutationResult, IpcError> {
    let after = validate_after_minute(after_minute)?;
    let (res, next_deadline) = state.bulk_shift_remaining_inner(
        &date_str,
        after,
        delta_min,
        &view_tz,
        resolve_now(now_ms),
    )?;
    state.debounce.rearm(&app, next_deadline);
    Ok(res)
}

#[tauri::command]
pub fn tokizora_undo(
    state: State<'_, DesktopState>,
    app: AppHandle,
    now_ms: Option<i64>,
) -> Result<Option<EngineMutationResult>, IpcError> {
    let (res, next_deadline) = state.undo_inner(resolve_now(now_ms))?;
    state.debounce.rearm(&app, next_deadline);
    Ok(res)
}

#[tauri::command]
pub fn tokizora_redo(
    state: State<'_, DesktopState>,
    app: AppHandle,
    now_ms: Option<i64>,
) -> Result<Option<EngineMutationResult>, IpcError> {
    let (res, next_deadline) = state.redo_inner(resolve_now(now_ms))?;
    state.debounce.rearm(&app, next_deadline);
    Ok(res)
}

#[tauri::command]
pub fn tokizora_flush_due_sync(
    state: State<'_, DesktopState>,
    app: AppHandle,
    now_ms: Option<i64>,
) -> Result<Vec<PendingSyncOperation>, IpcError> {
    let (flushed, next_deadline) = state.flush_due_sync_inner(resolve_now(now_ms))?;
    state.debounce.rearm(&app, next_deadline);
    Ok(flushed)
}

#[tauri::command]
pub fn tokizora_pending_sync_operations(
    state: State<'_, DesktopState>,
) -> Result<Vec<PendingSyncOperation>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.pending_sync_operations())
}

#[tauri::command]
pub fn tokizora_can_undo(state: State<'_, DesktopState>) -> Result<bool, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.can_undo())
}

#[tauri::command]
pub fn tokizora_can_redo(state: State<'_, DesktopState>) -> Result<bool, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.can_redo())
}

#[tauri::command]
pub fn tokizora_pending_sync_count(state: State<'_, DesktopState>) -> Result<usize, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.pending_sync_count())
}

#[tauri::command]
pub fn tokizora_next_sync_deadline_ms(
    state: State<'_, DesktopState>,
) -> Result<Option<i64>, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.next_sync_deadline_ms())
}

#[tauri::command]
pub fn tokizora_export_snapshot(
    state: State<'_, DesktopState>,
) -> Result<EngineSnapshot, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.export_snapshot())
}

#[tauri::command]
pub fn tokizora_export_snapshot_json(state: State<'_, DesktopState>) -> Result<String, IpcError> {
    let engine = state.engine.read().map_err(IpcError::poisoned)?;
    Ok(engine.export_snapshot_json()?)
}

#[tauri::command]
pub fn tokizora_load_snapshot(
    state: State<'_, DesktopState>,
    app: AppHandle,
    snapshot: SnapshotInput,
    now_ms: Option<i64>,
) -> Result<(), IpcError> {
    let parsed = snapshot.into_snapshot()?;
    state.load_snapshot_inner(parsed, resolve_now(now_ms))?;
    state.debounce.rearm(&app, None);
    Ok(())
}

#[tauri::command]
pub fn tokizora_reset_engine(
    state: State<'_, DesktopState>,
    app: AppHandle,
    initial_items: Option<Vec<CalendarItem>>,
    now_ms: Option<i64>,
) -> Result<Vec<CalendarItem>, IpcError> {
    let items = state.reset_engine_inner(initial_items, resolve_now(now_ms))?;
    state.debounce.rearm(&app, None);
    Ok(items)
}

#[tauri::command]
pub fn tokizora_get_preferences(
    state: State<'_, DesktopState>,
) -> Result<UserPreferences, IpcError> {
    state.get_preferences_inner()
}

#[tauri::command]
pub fn tokizora_update_preferences(
    state: State<'_, DesktopState>,
    patch: UserPreferencesPatch,
) -> Result<UserPreferences, IpcError> {
    state.update_preferences_inner(patch)
}

#[tauri::command]
pub fn tokizora_import_ics(
    state: State<'_, DesktopState>,
    app: AppHandle,
    ics_text: String,
    options: Option<ImportIcsOptions>,
    now_ms: Option<i64>,
) -> Result<IcsImportSummary, IpcError> {
    let (summary, next_deadline) = state.import_ics_inner(
        &ics_text,
        &options.unwrap_or_default(),
        resolve_now(now_ms),
    )?;
    state.debounce.rearm(&app, next_deadline);
    Ok(summary)
}

#[tauri::command]
pub fn tokizora_dispatch_json(
    state: State<'_, DesktopState>,
    app: AppHandle,
    request_json: String,
    now_ms: Option<i64>,
) -> Result<String, IpcError> {
    let (out, next_deadline) = state.dispatch_json_inner(&request_json, resolve_now(now_ms))?;
    state.debounce.rearm(&app, next_deadline);
    Ok(out)
}

#[tauri::command]
pub fn tokizora_get_desktop_settings(
    state: State<'_, DesktopState>,
) -> Result<DesktopSettings, IpcError> {
    state.desktop_settings_inner()
}

/// Applies the OS side first (shortcut registration, the first notification, which is what makes
/// macOS ask for permission) and saves only what actually worked.
#[tauri::command]
pub fn tokizora_update_desktop_settings(
    app: AppHandle,
    state: State<'_, DesktopState>,
    patch: DesktopSettingsPatch,
) -> Result<DesktopSettings, IpcError> {
    let before = state.desktop_settings_inner()?;
    let next = before.merged(&patch);
    if next.quick_add_shortcut != before.quick_add_shortcut {
        shell::set_quick_add_shortcut(&app, next.quick_add_shortcut)?;
    }
    if next.alerts_enabled && !before.alerts_enabled {
        alerts::notify(&app, "Event alerts are on", "Tokizora will tell you when it’s time to leave.")?;
    }
    state.save_desktop_settings_inner(&next)?;
    Ok(next)
}

/// Backups (see `backup.rs`). File work runs on the async pool, never on the window's thread.
#[tauri::command]
pub fn tokizora_backup_status(state: State<'_, DesktopState>) -> Result<BackupStatus, IpcError> {
    state.backup_status_inner()
}

#[tauri::command(async)]
pub fn tokizora_backup_now(state: State<'_, DesktopState>, now_ms: Option<i64>) -> Result<BackupStatus, IpcError> {
    state.backup_now_inner(resolve_now(now_ms))
}

/// Opens the system's folder window, then makes a copy there at once. `None` when cancelled.
#[tauri::command]
pub async fn tokizora_backup_choose_folder(app: AppHandle) -> Result<Option<BackupStatus>, IpcError> {
    let Some(folder) = backup::pick_folder(&app).await? else { return Ok(None) };
    let state = app.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        state.state::<DesktopState>().set_backup_folder_inner(&folder, clock::now_ms())
    })
    .await
    .map_err(|e| IpcError::storage(e.to_string()))??;
    Ok(Some(status))
}

#[tauri::command(async)]
pub fn tokizora_backup_stop_folder(state: State<'_, DesktopState>) -> Result<BackupStatus, IpcError> {
    state.stop_backup_folder_inner()
}

#[tauri::command(async)]
pub fn tokizora_backup_list(state: State<'_, DesktopState>) -> Result<Vec<Copy>, IpcError> {
    state.list_backups_inner()
}

/// One of the daily copies by name; the page never passes a path.
#[tauri::command(async)]
pub fn tokizora_backup_read(state: State<'_, DesktopState>, name: String) -> Result<String, IpcError> {
    state.read_backup_inner(&name)
}

/// Replaces the whole calendar with a backup, keeping what it replaces first. Nothing waits to sync
/// afterwards, so the debounce is rearmed with no deadline.
#[tauri::command(async)]
pub fn tokizora_restore_backup(
    state: State<'_, DesktopState>,
    app: AppHandle,
    text: String,
    view_tz: String,
    now_ms: Option<i64>,
) -> Result<Restored, IpcError> {
    let restored = state.restore_backup_inner(&text, &view_tz, resolve_now(now_ms))?;
    state.debounce.rearm(&app, None);
    // The quick panel may be open on the old calendar.
    let _ = tauri::Emitter::emit_to(&app, shell::PANEL, shell::ENGINE_CHANGED_EVENT, ());
    Ok(restored)
}

#[tauri::command]
pub fn tokizora_replaced_backup(state: State<'_, DesktopState>) -> Result<Option<Replaced>, IpcError> {
    state.replaced_backup_inner()
}

/// True for a database nothing was ever saved to; the page offers first-run setup only then.
#[tauri::command]
pub fn tokizora_is_new_database(state: State<'_, DesktopState>) -> Result<bool, IpcError> {
    state.is_new_database_inner()
}

/// Whether macOS opens Tokizora at login; null where that is not offered.
#[tauri::command]
pub fn tokizora_get_open_at_login() -> Option<bool> {
    login_item::is_on()
}

#[tauri::command]
pub fn tokizora_set_open_at_login(on: bool) -> Result<Option<bool>, IpcError> {
    login_item::set(on)?;
    Ok(login_item::is_on())
}

/// Writes exported text to the Downloads folder and returns the name used. The page picks neither
/// the folder nor an extension beyond `.ics`, `.txt` and `.md`, and nothing is overwritten.
#[tauri::command]
pub fn tokizora_save_ics(app: AppHandle, file_name: String, text: String) -> Result<String, IpcError> {
    let folder = app
        .path()
        .download_dir()
        .map_err(|e| IpcError::storage(format!("no Downloads folder: {e}")))?;
    save_ics(&folder, &file_name, &text)
}

fn save_ics(folder: &std::path::Path, file_name: &str, text: &str) -> Result<String, IpcError> {
    use std::io::Write;

    let extension = [".txt", ".md"].into_iter().find(|e| file_name.ends_with(e)).unwrap_or(".ics");
    let stem: String = file_name
        .trim_end_matches(extension)
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | ' '))
        .take(80)
        .collect();
    let stem = if stem.trim().is_empty() { "Tokizora" } else { stem.trim() };
    for n in 1..1000 {
        let name = if n == 1 { format!("{stem}{extension}") } else { format!("{stem} {n}{extension}") };
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(folder.join(&name));
        match file {
            Ok(mut file) => {
                file.write_all(text.as_bytes())
                    .map_err(|e| IpcError::storage(format!("{name}: {e}")))?;
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(IpcError::storage(format!("{name}: {e}"))),
        }
    }
    Err(IpcError::storage("too many files with this name"))
}

#[cfg(test)]
mod tests {
    use super::save_ics;

    #[test]
    fn exports_stay_in_the_folder_and_never_overwrite() {
        let folder = std::env::temp_dir().join(format!("tokizora-ics-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let names: Vec<_> = ["Trip.ics", "Trip.ics", "../../Trip.sh", "/.ics", "Japan.txt", "Japan.md", "Japan.txt"]
            .iter()
            .enumerate()
            .map(|(i, name)| save_ics(&folder, name, &i.to_string()).unwrap())
            .collect();
        assert_eq!(
            names,
            ["Trip.ics", "Trip 2.ics", "Tripsh.ics", "Tokizora.ics", "Japan.txt", "Japan.md", "Japan 2.txt"]
        );
        assert_eq!(std::fs::read_to_string(folder.join("Trip.ics")).unwrap(), "0");
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
