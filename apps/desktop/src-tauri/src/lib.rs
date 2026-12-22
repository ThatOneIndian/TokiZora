//! Tokizora Desktop (`時空`) — Tauri v2 host linking `tokizora-core` in-process.

pub mod alerts;
pub mod backup;
pub mod clock;
pub mod commands;
pub mod db;
pub mod debounce;
pub mod error;
pub mod files;
pub mod locale;
pub mod login_item;
pub mod settings;
pub mod shell;
pub mod sign_in;
pub mod state;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(shell::shortcut_plugin())
        .manage(files::OpenedFiles::default())
        .on_window_event(shell::on_window_event)
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("unable to resolve app_data_dir: {e}"))?;
            let db_path = app_data.join("tokizora.db");
            let conn = db::open_db(&db_path)?;
            let desktop_state = state::DesktopState::from_connection_default(conn)?;
            let quick_add_shortcut = desktop_state.desktop_settings_inner()?.quick_add_shortcut;
            app.manage(desktop_state);
            let handle = app.handle();
            shell::install(handle)?;
            if quick_add_shortcut {
                // Another app may own the combination; the calendar must still open.
                if let Err(err) = shell::set_quick_add_shortcut(handle, true) {
                    eprintln!("tokizora: Quick Add shortcut unavailable: {err}");
                }
            }
            if login_item::launched_at_login() {
                // Started for its alerts and menu bar icon; the window waits until it is asked for.
                if let Some(window) = app.get_webview_window(shell::MAIN) {
                    let _ = window.hide();
                }
            }
            alerts::spawn(handle.clone());
            backup::spawn(handle.clone());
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
            commands::tokizora_save_ics,
            commands::tokizora_get_desktop_settings,
            commands::tokizora_update_desktop_settings,
            commands::tokizora_backup_status,
            commands::tokizora_backup_now,
            commands::tokizora_backup_choose_folder,
            commands::tokizora_backup_stop_folder,
            commands::tokizora_backup_list,
            commands::tokizora_backup_read,
            commands::tokizora_restore_backup,
            commands::tokizora_replaced_backup,
            commands::tokizora_is_new_database,
            commands::tokizora_sync_device_locale,
            commands::tokizora_get_open_at_login,
            commands::tokizora_set_open_at_login,
            shell::tokizora_panel_mode,
            shell::tokizora_dismiss_panel,
            shell::tokizora_open_main,
            files::tokizora_take_opened_files,
            sign_in::tokizora_open_sign_in,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Tokizora desktop application");

    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        match _event {
            // Clicking the Dock icon brings the calendar back after its window was closed.
            tauri::RunEvent::Reopen { .. } => shell::show_main(_app),
            tauri::RunEvent::Opened { urls } => {
                if let Some(answer) = urls.iter().find(|url| sign_in::is_answer(url)) {
                    shell::show_main(_app);
                    let _ = tauri::Emitter::emit_to(_app, shell::MAIN, sign_in::SIGN_IN_EVENT, answer.as_str());
                }
                let files = _app.state::<files::OpenedFiles>();
                // Every file counts, so no short-circuiting here.
                let added = urls.iter().filter_map(|url| url.to_file_path().ok()).filter(|path| files.add(path)).count();
                if added > 0 {
                    shell::show_opened_files(_app);
                }
            }
            _ => {}
        }
    });
}
