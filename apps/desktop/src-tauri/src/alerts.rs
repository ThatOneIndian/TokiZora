//! "Time to leave" and "starting soon" notifications. Which alerts exist is decided in
//! `tokizora_core::alerts`; this watches the clock and makes the OS notification call.

use std::collections::HashSet;
use std::time::Duration;

#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tokizora_core::Alert;

use crate::clock;
use crate::db;
use crate::error::IpcError;
use crate::settings;
#[cfg(target_os = "macos")]
use crate::shell;
use crate::state::DesktopState;

const TICK: Duration = Duration::from_secs(15);
/// Covers a week's notice plus the longest prep and travel.
const LOOK_AHEAD_DAYS: u16 = 10;

/// How often the time of the last check is stored while nothing is due.
const SAVE_EVERY_MS: i64 = 10 * 60_000;

/// Remembers what was already announced and what was already late when watching began.
#[derive(Debug)]
pub struct AlertTracker {
    last_check_ms: i64,
    fired: HashSet<String>,
}

impl AlertTracker {
    /// Start from the stored time of the last check, so alerts that came due while the app was
    /// closed still show.
    pub fn new(now_ms: i64) -> Self {
        Self { last_check_ms: now_ms, fired: HashSet::new() }
    }

    /// Alerts whose moment fell in `(last check, now]`. After sleep that window is long, so a missed
    /// alert still shows if the event has not started (started events are never in `alerts`).
    pub fn take_due(&mut self, alerts: Vec<Alert>, now_ms: i64) -> Vec<Alert> {
        let since = self.last_check_ms;
        self.last_check_ms = now_ms;
        let live: HashSet<String> = alerts.iter().map(|a| a.key.clone()).collect();
        self.fired.retain(|k| live.contains(k));
        alerts
            .into_iter()
            .filter(|a| a.fire_at_ms > since && a.fire_at_ms <= now_ms)
            .filter(|a| self.fired.insert(a.key.clone()))
            .collect()
    }

    /// Skips ahead while alerts are off, so enabling them does not replay old ones.
    pub fn idle(&mut self, now_ms: i64) {
        self.last_check_ms = now_ms;
    }
}

pub fn notify(app: &AppHandle, title: &str, body: &str) -> Result<(), IpcError> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| IpcError::new("notificationFailed", e.to_string()))
}

pub const LATE_MINUTES: [u16; 2] = [15, 30];

/// The core's summary as a notification: its first sentence, then the rest, then how to undo it
/// when something moved.
pub fn late_text(summary: &str, moved: bool) -> (String, String) {
    let (title, rest) = summary.split_once(". ").unwrap_or((summary, ""));
    let mut body = rest.to_string();
    if moved {
        if !body.is_empty() {
            body.push(' ');
        }
        body.push_str("Undo in Tokizora to put it back.");
    }
    (title.trim_end_matches('.').to_string(), body)
}

/// An alert with a "Running late" button; clicking the alert itself opens its event. The call waits
/// for an answer, so each alert gets a thread, which ends when the alert is cleared.
#[cfg(target_os = "macos")]
fn show(app: &AppHandle, alert: Alert, view_tz: String) {
    use mac_notification_sys::{set_application, MainButton, Notification, NotificationResponse};

    let app = app.clone();
    std::thread::spawn(move || {
        // Fails when the notification plugin already did it, with the same name.
        let _ = set_application(if tauri::is_dev() { "com.apple.Terminal" } else { &app.config().identifier });
        let labels = LATE_MINUTES.map(|m| format!("{m} min late"));
        let labels: Vec<&str> = labels.iter().map(String::as_str).collect();
        let body = alert.body();
        let answer = Notification::new()
            .title(&alert.title)
            .message(&body)
            .main_button(MainButton::DropdownActions("Running late", &labels))
            .wait_for_click(true)
            .send();
        match answer {
            Ok(NotificationResponse::ActionButton(label)) => {
                let picked = LATE_MINUTES.into_iter().zip(&labels).find(|(_, l)| **l == label);
                // The button itself, without a choice from its menu, means the shorter delay.
                running_late(&app, picked.map_or(LATE_MINUTES[0], |(m, _)| m), &view_tz);
            }
            Ok(NotificationResponse::Click) => open(&app, &alert, &view_tz),
            Ok(_) => {}
            Err(err) => eprintln!("tokizora: notification failed: {err}"),
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn show(app: &AppHandle, alert: Alert, _view_tz: String) {
    if let Err(err) = notify(app, &alert.title, &alert.body()) {
        eprintln!("tokizora: notification failed: {err}");
    }
}

#[cfg(target_os = "macos")]
fn running_late(app: &AppHandle, minutes: u16, view_tz: &str) {
    let Some(state) = app.try_state::<DesktopState>() else { return };
    let (title, body) = match state.running_late_inner(minutes, view_tz, clock::now_ms()) {
        Ok((late, deadline)) => {
            state.debounce.rearm(app, deadline);
            let _ = app.emit_to(shell::MAIN, shell::ENGINE_CHANGED_EVENT, ());
            late_text(&late.summary, late.result.is_some())
        }
        Err(err) => {
            eprintln!("tokizora: running late failed: {err}");
            late_text("Nothing was moved. Open Tokizora to change your day.", false)
        }
    };
    let _ = notify(app, &title, &body);
}

#[cfg(target_os = "macos")]
fn open(app: &AppHandle, alert: &Alert, view_tz: &str) {
    shell::show_main(app);
    let start = jiff::Timestamp::from_millisecond(alert.start_ms).and_then(|t| t.in_tz(view_tz));
    if let Ok(start) = start {
        let target = shell::OpenItemTarget { item_id: Some(alert.occurrence_id.clone()), date: start.date().to_string() };
        let _ = app.emit_to(shell::MAIN, shell::OPEN_ITEM_EVENT, target);
    }
}

fn tick(app: &AppHandle, tracker: &mut AlertTracker, saved_ms: &mut i64) -> Result<(), IpcError> {
    let now_ms = clock::now_ms();
    let Some(state) = app.try_state::<DesktopState>() else { return Ok(()) };
    let (settings, view_tz) = {
        let conn = state.db.lock().map_err(IpcError::poisoned)?;
        (settings::load(&conn)?, db::get_preferences(&conn)?.view_tz)
    };
    if !settings.alerts_enabled {
        tracker.idle(now_ms);
        return remember(&state, saved_ms, now_ms, false);
    }
    // The 24-hour switch or the first day of the week may have changed since the last look.
    state.refresh_system_locale()?;
    let alerts = {
        let engine = state.engine.read().map_err(IpcError::poisoned)?;
        engine.upcoming_alerts(&view_tz, settings.alert_lead_min, LOOK_AHEAD_DAYS, now_ms)?
    };
    let due = tracker.take_due(alerts, now_ms);
    // Stored before showing, so a quit right after cannot repeat them.
    remember(&state, saved_ms, now_ms, !due.is_empty())?;
    for alert in due {
        show(app, alert, view_tz.clone());
    }
    Ok(())
}

fn remember(state: &DesktopState, saved_ms: &mut i64, now_ms: i64, must: bool) -> Result<(), IpcError> {
    if must || now_ms - *saved_ms >= SAVE_EVERY_MS {
        settings::save_last_alert_check(&*state.db.lock().map_err(IpcError::poisoned)?, now_ms)?;
        *saved_ms = now_ms;
    }
    Ok(())
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let now_ms = clock::now_ms();
        let stored = app
            .try_state::<DesktopState>()
            .and_then(|s| s.db.lock().ok().and_then(|conn| settings::last_alert_check(&conn).ok().flatten()));
        // A stored time ahead of the clock (it was set back) would silence alerts until then.
        let mut tracker = AlertTracker::new(stored.map_or(now_ms, |at| at.min(now_ms)));
        let mut saved_ms = stored.filter(|at| *at <= now_ms).unwrap_or(0);
        loop {
            tokio::time::sleep(TICK).await;
            if let Err(err) = tick(&app, &mut tracker, &mut saved_ms) {
                eprintln!("tokizora: alert check failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;

    #[test]
    fn late_text_says_the_summary_and_how_to_undo_only_when_something_moved() {
        let (title, body) = late_text("Moved 2 plans 15 min later. Stopped before Dentist at 15:00.", true);
        assert_eq!(title, "Moved 2 plans 15 min later");
        assert_eq!(body, "Stopped before Dentist at 15:00. Undo in Tokizora to put it back.");
        assert_eq!(late_text("Moved Run 30 min later.", true).1, "Undo in Tokizora to put it back.");
        assert_eq!(
            late_text("Nothing can move before Dentist at 15:00.", false),
            ("Nothing can move before Dentist at 15:00".to_string(), String::new())
        );
    }

    #[test]
    fn tracker_fires_once_catches_up_after_sleep_and_rearms_when_moved() {
        let alert = |start: i64| Alert {
            key: format!("a@{start}"), occurrence_id: "a".into(), title: "a".into(), lead_text: None,
            location: String::new(), starts_at: String::new(), is_floating: false,
            fire_at_ms: start - 10 * MIN, start_ms: start, is_urgent: false,
        };
        let mut t = AlertTracker::new(0);
        assert!(t.take_due(vec![alert(60 * MIN)], 49 * MIN).is_empty());
        assert_eq!(t.take_due(vec![alert(60 * MIN)], 55 * MIN).len(), 1, "slept past the moment");
        assert!(t.take_due(vec![alert(60 * MIN)], 56 * MIN).is_empty());
        assert_eq!(t.take_due(vec![alert(90 * MIN)], 80 * MIN).len(), 1, "moved later: alerts again");

        // Enabling alerts does not replay a moment that already passed.
        let mut t = AlertTracker::new(0);
        t.idle(55 * MIN);
        assert!(t.take_due(vec![alert(60 * MIN)], 56 * MIN).is_empty());
    }
}
