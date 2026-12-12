//! Tokizora Desktop (`時空`) — Tauri v2 host linking `tokizora-core` in-process.

pub mod clock;
pub mod commands;
pub mod db;
pub mod debounce;
pub mod error;
pub mod state;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("unable to resolve app_data_dir: {e}"))?;
            let db_path = app_data.join("tokizora.db");
            let conn = db::open_db(&db_path)?;
            let desktop_state = state::DesktopState::from_connection_default(conn)?;
            app.manage(desktop_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::tokizora_version,
            commands::tokizora_project_day,
            commands::tokizora_project_range,
            commands::tokizora_list_items,
            commands::tokizora_list_unscheduled,
            commands::tokizora_list_layers,
            commands::tokizora_get_engine_preferences,
            commands::tokizora_get_travel_state,
            commands::tokizora_plan_travel_requests,
            commands::tokizora_apply_travel_estimates,
            commands::tokizora_get_item,
            commands::tokizora_parse_quick_add,
            commands::tokizora_apply_command,
            commands::tokizora_bulk_shift_remaining,
            commands::tokizora_undo,
            commands::tokizora_redo,
            commands::tokizora_flush_due_sync,
            commands::tokizora_pending_sync_operations,
            commands::tokizora_can_undo,
            commands::tokizora_can_redo,
            commands::tokizora_pending_sync_count,
            commands::tokizora_next_sync_deadline_ms,
            commands::tokizora_export_snapshot,
            commands::tokizora_export_snapshot_json,
            commands::tokizora_load_snapshot,
            commands::tokizora_reset_engine,
            commands::tokizora_get_preferences,
            commands::tokizora_update_preferences,
            commands::tokizora_import_ics,
            commands::tokizora_dispatch_json,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tokizora desktop application");
}
