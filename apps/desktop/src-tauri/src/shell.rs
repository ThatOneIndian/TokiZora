//! Native shell: macOS menu bar, tray icon, the floating agenda / Quick Add panel, the system-wide
//! shortcut, and window show/hide behaviour. No calendar logic lives here.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewUrl, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::error::IpcError;

pub const MAIN: &str = "main";
pub const PANEL: &str = "panel";
pub const MENU_EVENT: &str = "tokizora://menu";
pub const PANEL_SHOWN_EVENT: &str = "tokizora://panel-shown";
pub const OPEN_ITEM_EVENT: &str = "tokizora://open-item";
/// The engine changed outside the main window; it refreshes.
pub const ENGINE_CHANGED_EVENT: &str = "tokizora://engine-changed";
#[cfg(target_os = "macos")]
const FILES_OPENED_EVENT: &str = "tokizora://files-opened";
/// Cmd+Option+K on macOS, Ctrl+Alt+K elsewhere. (Cmd+Shift+K is taken by many editors and chat apps.)
pub const QUICK_ADD_SHORTCUT: &str = "CmdOrCtrl+Alt+K";

const PANEL_WIDTH: f64 = 380.0;
const PANEL_HEIGHT: f64 = 520.0;
/// A tray click first blurs (hides) the open panel; do not treat that same click as "open again".
const REOPEN_GUARD: Duration = Duration::from_millis(300);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PanelMode {
    #[default]
    Agenda,
    QuickAdd,
}

#[derive(Default)]
pub struct ShellState {
    mode: Mutex<PanelMode>,
    hidden_at: Mutex<Option<Instant>>,
    tray_rect: Mutex<Option<Rect>>,
}

impl ShellState {
    pub fn mode(&self) -> PanelMode {
        self.mode.lock().map(|m| *m).unwrap_or_default()
    }
}

// --- Window helpers ---------------------------------------------------------------------------

pub fn show_main(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Tells the page that calendar files are waiting (see `files.rs`).
#[cfg(target_os = "macos")]
pub fn show_opened_files(app: &AppHandle) {
    show_main(app);
    let _ = app.emit_to(MAIN, FILES_OPENED_EVENT, ());
}

fn panel(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(existing) = app.get_webview_window(PANEL) {
        return Ok(existing);
    }
    tauri::WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
        .title("Tokizora Quick Panel")
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .build()
}

/// Top-left corner for a panel centred on a tray icon, kept inside the monitor. Opens below an icon
/// in the top half of the screen (macOS menu bar) and above one in the bottom half (Windows taskbar).
pub fn panel_origin_for_tray(
    icon: (f64, f64, f64, f64),
    panel: (f64, f64),
    monitor: (f64, f64, f64, f64),
    gap: f64,
) -> (f64, f64) {
    let (ix, iy, iw, ih) = icon;
    let (pw, ph) = panel;
    let (mx, my, mw, mh) = monitor;
    let x = (ix + iw / 2.0 - pw / 2.0).clamp(mx + gap, (mx + mw - pw - gap).max(mx + gap));
    let y = if iy + ih / 2.0 < my + mh / 2.0 { iy + ih + gap } else { iy - ph - gap };
    (x, y.clamp(my, (my + mh - ph).max(my)))
}

fn place_panel(app: &AppHandle, window: &WebviewWindow, mode: PanelMode) -> tauri::Result<()> {
    let tray_rect = app.state::<ShellState>().tray_rect.lock().ok().and_then(|r| *r);
    let tray_point = tray_rect.filter(|_| mode == PanelMode::Agenda).map(|r| {
        let p: PhysicalPosition<f64> = r.position.to_physical(1.0);
        let s: PhysicalSize<f64> = r.size.to_physical(1.0);
        (p.x, p.y, s.width, s.height)
    });
    let monitor = match tray_point {
        Some((x, y, ..)) => app.monitor_from_point(x, y)?,
        None => {
            let cursor = app.cursor_position()?;
            app.monitor_from_point(cursor.x, cursor.y)?
        }
    };
    let Some(monitor) = monitor.or(app.primary_monitor()?) else {
        return window.center();
    };
    let scale = monitor.scale_factor();
    let size = (PANEL_WIDTH * scale, PANEL_HEIGHT * scale);
    let (mp, ms) = (monitor.position(), monitor.size());
    let bounds = (f64::from(mp.x), f64::from(mp.y), f64::from(ms.width), f64::from(ms.height));
    let (x, y) = match tray_point {
        Some(icon) => panel_origin_for_tray(icon, size, bounds, 6.0 * scale),
        // Quick Add: upper middle of the screen the pointer is on, like a launcher.
        None => (bounds.0 + (bounds.2 - size.0) / 2.0, bounds.1 + bounds.3 * 0.18),
    };
    window.set_position(PhysicalPosition::new(x, y))
}

pub fn show_panel(app: &AppHandle, mode: PanelMode) -> tauri::Result<()> {
    if let Ok(mut slot) = app.state::<ShellState>().mode.lock() {
        *slot = mode;
    }
    let window = panel(app)?;
    place_panel(app, &window, mode)?;
    window.show()?;
    window.set_focus()?;
    app.emit_to(PANEL, PANEL_SHOWN_EVENT, mode)
}

pub fn hide_panel(app: &AppHandle) {
    let Some(window) = app.get_webview_window(PANEL) else { return };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let _ = window.hide();
    if let Ok(mut at) = app.state::<ShellState>().hidden_at.lock() {
        *at = Some(Instant::now());
    }
}

/// Closes the panel after Esc or a commit and hands focus back to the app the user came from. When
/// the main window is open, hiding the whole app would take it away too, so it is left alone.
fn dismiss_panel(app: &AppHandle) {
    hide_panel(app);
    #[cfg(target_os = "macos")]
    if !app.get_webview_window(MAIN).is_some_and(|w| w.is_visible().unwrap_or(false)) {
        let _ = app.hide();
    }
}

fn toggle_panel(app: &AppHandle, mode: PanelMode) {
    let visible = app
        .get_webview_window(PANEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    let state = app.state::<ShellState>();
    let just_hidden = state
        .hidden_at
        .lock()
        .ok()
        .and_then(|at| *at)
        .is_some_and(|at| at.elapsed() < REOPEN_GUARD);
    if visible && state.mode() == mode {
        dismiss_panel(app);
    } else if !just_hidden || mode == PanelMode::QuickAdd {
        if let Err(err) = show_panel(app, mode) {
            eprintln!("tokizora: could not open the panel: {err}");
        }
    }
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    match (window.label(), event) {
        // Closing the calendar keeps alerts, the tray and the shortcut alive; Quit ends the app.
        (MAIN, tauri::WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.hide();
        }
        (PANEL, tauri::WindowEvent::Focused(false)) => hide_panel(window.app_handle()),
        (PANEL, tauri::WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            hide_panel(window.app_handle());
        }
        _ => {}
    }
}

// --- System-wide shortcut ---------------------------------------------------------------------

pub fn shortcut_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_panel(app, PanelMode::QuickAdd);
            }
        })
        .build()
}

/// Registers or releases the shortcut. Fails when another app already owns the combination.
pub fn set_quick_add_shortcut(app: &AppHandle, enabled: bool) -> Result<(), IpcError> {
    let shortcuts = app.global_shortcut();
    let registered = shortcuts.is_registered(QUICK_ADD_SHORTCUT);
    let result = match (enabled, registered) {
        (true, false) => shortcuts.register(QUICK_ADD_SHORTCUT),
        (false, true) => shortcuts.unregister(QUICK_ADD_SHORTCUT),
        _ => Ok(()),
    };
    result.map_err(|e| IpcError::new("shortcutUnavailable", e.to_string()))
}

// --- Menus and tray ---------------------------------------------------------------------------

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "tray:agenda" => toggle_panel(app, PanelMode::Agenda),
        "tray:quickAdd" => toggle_panel(app, PanelMode::QuickAdd),
        "tray:open" => show_main(app),
        "tray:quit" => app.exit(0),
        _ => {
            let Some(action) = id.strip_prefix("menu:") else { return };
            // Text editing in the panel must not undo a calendar change in the main window.
            let in_panel = app
                .get_webview_window(PANEL)
                .is_some_and(|w| w.is_focused().unwrap_or(false));
            if in_panel && matches!(action, "undo" | "redo") {
                let _ = app.emit_to(PANEL, MENU_EVENT, action);
                return;
            }
            show_main(app);
            let _ = app.emit_to(MAIN, MENU_EVENT, action);
        }
    }
}

#[cfg(target_os = "macos")]
fn install_app_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{AboutMetadata, Submenu};

    let item = |id: &str, text: &str, keys: Option<&str>| MenuItem::with_id(app, id, text, true, keys);
    let sep = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(app, &[
        &Submenu::with_items(app, "Tokizora", true, &[
            &PredefinedMenuItem::about(app, Some("About Tokizora"), Some(AboutMetadata::default()))?,
            &sep()?,
            &item("menu:settings", "Settings…", Some("Cmd+,"))?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, None)?,
        ])?,
        &Submenu::with_items(app, "File", true, &[
            &item("menu:quickAdd", "Quick Add…", Some("Cmd+K"))?,
            &item("menu:findTime", "Find a Time…", Some("Cmd+Shift+F"))?,
            &item("menu:importIcs", "Import .ics…", Some("Cmd+O"))?,
            &item("menu:exportIcs", "Export All as .ics", Some("Cmd+Shift+E"))?,
            &item("menu:calendars", "Calendars…", None)?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, None)?,
        ])?,
        &Submenu::with_items(app, "Edit", true, &[
            &item("menu:undo", "Undo", Some("Cmd+Z"))?,
            &item("menu:redo", "Redo", Some("Cmd+Shift+Z"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &sep()?,
            &item("menu:search", "Find…", Some("Cmd+F"))?,
        ])?,
        &Submenu::with_items(app, "View", true, &[
            &item("menu:viewDay", "Day", Some("Cmd+1"))?,
            &item("menu:viewWeek", "Week", Some("Cmd+2"))?,
            &item("menu:viewMonth", "Month", Some("Cmd+3"))?,
            &item("menu:viewYear", "Year", Some("Cmd+4"))?,
            &sep()?,
            &item("menu:today", "Go to Today", Some("Cmd+T"))?,
            &item("menu:toggleDrawer", "Show or Hide TBD & Tasks", None)?,
            &item("menu:toggleTheme", "Switch Theme", None)?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ])?,
        &Submenu::with_items(app, "Window", true, &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ])?,
    ])?;
    app.set_menu(menu)?;
    Ok(())
}

fn install_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "tray:agenda", "Today’s Agenda", true, None::<&str>)?,
        &MenuItem::with_id(app, "tray:quickAdd", "Quick Add…", true, None::<&str>)?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "tray:open", "Open Tokizora", true, None::<&str>)?,
        &MenuItem::with_id(app, "tray:quit", "Quit Tokizora", true, None::<&str>)?,
    ])?;
    TrayIconBuilder::with_id("tokizora")
        .icon_templated(tauri::include_image!("icons/tray-template.png"))
        .tooltip("Tokizora")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Ok(mut slot) = app.state::<ShellState>().tray_rect.lock() {
                    *slot = Some(rect);
                }
                toggle_panel(app, PanelMode::Agenda);
            }
        })
        .build(app)?;
    Ok(())
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.manage(ShellState::default());
    #[cfg(target_os = "macos")]
    install_app_menu(app)?;
    app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    install_tray(app)
}

// --- IPC --------------------------------------------------------------------------------------

#[tauri::command]
pub fn tokizora_panel_mode(state: tauri::State<'_, ShellState>) -> PanelMode {
    state.mode()
}

#[tauri::command]
pub fn tokizora_dismiss_panel(app: AppHandle) {
    dismiss_panel(&app);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenItemTarget {
    pub item_id: Option<String>,
    pub date: String,
}

/// Opens the main window from the panel, on a day and optionally on one event.
#[tauri::command]
pub fn tokizora_open_main(app: AppHandle, target: Option<OpenItemTarget>) -> Result<(), IpcError> {
    hide_panel(&app);
    show_main(&app);
    if let Some(target) = target {
        app.emit_to(MAIN, OPEN_ITEM_EVENT, target)
            .map_err(|e| IpcError::new("serializationError", e.to_string()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::panel_origin_for_tray;

    const SCREEN: (f64, f64, f64, f64) = (0.0, 0.0, 1440.0, 900.0);

    #[test]
    fn opens_below_a_menu_bar_icon_and_stays_on_screen() {
        assert_eq!(panel_origin_for_tray((700.0, 0.0, 20.0, 24.0), (380.0, 520.0), SCREEN, 6.0), (520.0, 30.0));
        let (x, _) = panel_origin_for_tray((1410.0, 0.0, 20.0, 24.0), (380.0, 520.0), SCREEN, 6.0);
        assert_eq!(x, 1440.0 - 380.0 - 6.0);
    }

    #[test]
    fn opens_above_a_taskbar_icon_and_on_a_second_monitor() {
        assert_eq!(panel_origin_for_tray((700.0, 860.0, 20.0, 40.0), (380.0, 520.0), SCREEN, 6.0).1, 334.0);
        let left = (-1440.0, 0.0, 1440.0, 900.0);
        let (x, _) = panel_origin_for_tray((-30.0, 0.0, 20.0, 24.0), (380.0, 520.0), left, 6.0);
        assert_eq!(x, -386.0);
    }
}
