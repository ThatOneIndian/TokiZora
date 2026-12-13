//! "Time to leave" and "starting soon" notifications. Which alerts exist is decided in
//! `tokizora_core::alerts`; this watches the clock and makes the OS notification call.

use std::collections::HashSet;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tokizora_core::Alert;

use crate::clock;
use crate::db;
use crate::error::IpcError;
use crate::settings;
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
    let alerts = {
        let engine = state.engine.read().map_err(IpcError::poisoned)?;
        engine.upcoming_alerts(&view_tz, settings.alert_lead_min, LOOK_AHEAD_DAYS, now_ms)?
    };
    let due = tracker.take_due(alerts, now_ms);
    // Stored before showing, so a quit right after cannot repeat them.
    remember(&state, saved_ms, now_ms, !due.is_empty())?;
    for alert in due {
        if let Err(err) = notify(app, &alert.title, &alert.body()) {
            eprintln!("tokizora: notification failed: {err}");
        }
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
    fn tracker_fires_once_catches_up_after_sleep_and_rearms_when_moved() {
        let alert = |start: i64| Alert {
            key: format!("a@{start}"), occurrence_id: "a".into(), title: "a".into(), lead_text: None,
            location: String::new(), starts_at: String::new(), is_floating: false,
            fire_at_ms: start - 10 * MIN, start_ms: start,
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
