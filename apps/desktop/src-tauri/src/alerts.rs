//! "Time to leave" and "starting soon" notifications. The decision logic is pure and tested; the
//! loop only supplies the clock, the engine and the OS notification call.

use std::collections::HashSet;
use std::time::Duration;

use jiff::{civil, tz::TimeZone, Timestamp, ToSpan};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tokizora_core::{QuietHoursConfig, TimeMode, TokizoraEngine};

use crate::clock;
use crate::db;
use crate::error::IpcError;
use crate::settings;
use crate::state::DesktopState;

const TICK: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Alert {
    /// Occurrence id + start instant, so moving an event re-arms its alert.
    pub key: String,
    pub title: String,
    pub body: String,
    pub fire_at_ms: i64,
    pub start_ms: i64,
}

fn start_instant(mode: &TimeMode, tz: &TimeZone) -> Option<Timestamp> {
    match mode {
        TimeMode::FixedUtc { start_utc, .. } => start_utc.parse().ok(),
        TimeMode::FloatingLocal { start_local, .. } => {
            let local: civil::DateTime = start_local.parse().ok()?;
            tz.to_ambiguous_zoned(local).compatible().ok().map(|z| z.timestamp())
        }
        TimeMode::AllDay { .. } | TimeMode::Unscheduled => None,
    }
}

/// Alerts for events that have not started yet, looking two days ahead.
pub fn upcoming_alerts(
    engine: &TokizoraEngine,
    view_tz: &str,
    lead_min: u16,
    now_ms: i64,
) -> Result<Vec<Alert>, IpcError> {
    let tz = TimeZone::get(view_tz)
        .map_err(|e| IpcError::invalid_argument(format!("view timezone: {e}")))?;
    let today = Timestamp::from_millisecond(now_ms)
        .map_err(|e| IpcError::invalid_argument(format!("clock: {e}")))?
        .to_zoned(tz.clone())
        .date();
    let until = today.saturating_add(2.days());
    let range = engine.project_range(
        &today.to_string(),
        &until.to_string(),
        view_tz,
        QuietHoursConfig::default(),
    )?;
    let muted: HashSet<String> = engine
        .list_layers()
        .into_iter()
        .filter(|l| l.subscription.muted)
        .map(|l| l.id)
        .collect();

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for timed in range.days.iter().flat_map(|d| &d.timed_items) {
        let item = &timed.item;
        // Busy blocks are somebody else's event with its details hidden: nothing to leave for.
        if timed.busy_only || item.is_completed || muted.contains(&item.calendar_id) {
            continue;
        }
        let Some(start) = start_instant(&item.time_mode, &tz) else { continue };
        let start_ms = start.as_millisecond();
        if start_ms <= now_ms {
            continue;
        }
        let key = format!("{}@{start_ms}", timed.occurrence_id);
        // An event crossing midnight is projected on both days.
        if !seen.insert(key.clone()) {
            continue;
        }
        let ready_min = i64::from(item.buffers.prep_min) + i64::from(item.buffers.travel_min);
        let fire_at_ms = start_ms - (ready_min + i64::from(lead_min)) * 60_000;
        let starts_at = start.to_zoned(tz.clone()).strftime("%H:%M").to_string();
        out.push(Alert {
            key,
            title: if item.title.trim().is_empty() { "Untitled event".into() } else { item.title.clone() },
            body: alert_body(item.buffers.prep_min, item.buffers.travel_min, &item.location, &starts_at),
            fire_at_ms,
            start_ms,
        });
    }
    Ok(out)
}

fn alert_body(prep_min: u16, travel_min: u16, location: &str, starts_at: &str) -> String {
    let mut parts = Vec::new();
    if travel_min > 0 {
        parts.push(format!("Time to leave soon · {travel_min} min travel"));
    } else if prep_min > 0 {
        parts.push(format!("Time to get ready · {prep_min} min prep"));
    }
    parts.push(format!("Starts {starts_at}"));
    if !location.trim().is_empty() {
        parts.push(location.trim().to_string());
    }
    parts.join(" · ")
}

/// Remembers what was already announced and what was already late when watching began.
#[derive(Debug)]
pub struct AlertTracker {
    last_check_ms: i64,
    fired: HashSet<String>,
}

impl AlertTracker {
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

fn tick(app: &AppHandle, tracker: &mut AlertTracker) -> Result<(), IpcError> {
    let now_ms = clock::now_ms();
    let Some(state) = app.try_state::<DesktopState>() else { return Ok(()) };
    let (settings, view_tz) = {
        let conn = state.db.lock().map_err(IpcError::poisoned)?;
        (settings::load(&conn)?, db::get_preferences(&conn)?.view_tz)
    };
    if !settings.alerts_enabled {
        tracker.idle(now_ms);
        return Ok(());
    }
    let alerts = {
        let engine = state.engine.read().map_err(IpcError::poisoned)?;
        upcoming_alerts(&engine, &view_tz, settings.alert_lead_min, now_ms)?
    };
    for alert in tracker.take_due(alerts, now_ms) {
        if let Err(err) = notify(app, &alert.title, &alert.body) {
            eprintln!("tokizora: notification failed: {err}");
        }
    }
    Ok(())
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut tracker = AlertTracker::new(clock::now_ms());
        loop {
            tokio::time::sleep(TICK).await;
            if let Err(err) = tick(&app, &mut tracker) {
                eprintln!("tokizora: alert check failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const TZ: &str = "America/Los_Angeles";
    const MIN: i64 = 60_000;

    fn ms(utc: &str) -> i64 {
        utc.parse::<Timestamp>().unwrap().as_millisecond()
    }

    fn event(id: &str, start: &str, end: &str, extra: Value) -> Value {
        let mut base = json!({
            "id": id, "calendarId": "tokizora-local", "kind": "event", "title": id, "location": "",
            "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0},
            "timeMode": {"kind": "fixedUtc", "startUtc": start, "endUtc": end}, "syncState": "localOnly"
        });
        for (k, v) in extra.as_object().unwrap() {
            base[k] = v.clone();
        }
        base
    }

    fn engine(items: Vec<Value>, layers: Value) -> TokizoraEngine {
        TokizoraEngine::from_snapshot(
            serde_json::from_value(json!({"version": 1, "items": items, "layers": layers})).unwrap(),
        )
    }

    #[test]
    fn fires_at_leave_time_minus_lead_with_readable_text() {
        let e = engine(
            vec![event("Dentist", "2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z", json!({
                "location": "Main St", "buffers": {"prepMin": 10, "travelMin": 20, "recoveryMin": 0}
            }))],
            json!([]),
        );
        let alerts = upcoming_alerts(&e, TZ, 5, ms("2026-12-12T15:00:00Z")).unwrap();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].fire_at_ms, ms("2026-12-12T17:25:00Z"));
        assert_eq!(alerts[0].body, "Time to leave soon · 20 min travel · Starts 10:00 · Main St");
    }

    #[test]
    fn skips_started_completed_muted_and_busy_only_events() {
        let layer = |id: &str, role: &str, muted: bool| json!({
            "id": id, "name": id, "colorHex": "#7C9EF8",
            "sharing": {"ownerId": "o", "ownerDisplayName": "O", "myRole": role},
            "subscription": {"showOnHome": true, "muted": muted}
        });
        let later = ("2026-12-12T20:00:00Z", "2026-12-12T21:00:00Z");
        let e = engine(
            vec![
                event("running", "2026-12-12T17:00:00Z", "2026-12-12T20:00:00Z", json!({})),
                event("done", later.0, later.1, json!({"isCompleted": true})),
                event("quiet", later.0, later.1, json!({"calendarId": "muted"})),
                event("secret", later.0, later.1, json!({"calendarId": "busy"})),
                event("trip", later.0, later.1, json!({"calendarId": "viewer"})),
            ],
            json!([layer("muted", "editor", true), layer("busy", "free_busy", false), layer("viewer", "viewer", false)]),
        );
        let titles: Vec<_> = upcoming_alerts(&e, TZ, 5, ms("2026-12-12T18:00:00Z"))
            .unwrap().into_iter().map(|a| a.title).collect();
        assert_eq!(titles, ["trip"]);
    }

    #[test]
    fn floating_and_recurring_events_resolve_per_occurrence() {
        let e = engine(
            vec![
                event("Breakfast", "", "", json!({"timeMode": {
                    "kind": "floatingLocal", "startLocal": "2026-12-12T09:00:00", "endLocal": "2026-12-12T09:30:00"
                }})),
                event("Standup", "2026-12-10T16:30:00Z", "2026-12-10T17:00:00Z", json!({"rrule": "FREQ=DAILY"})),
            ],
            json!([]),
        );
        let alerts = upcoming_alerts(&e, TZ, 0, ms("2026-12-12T15:00:00Z")).unwrap();
        let of = |t: &str| alerts.iter().filter(|a| a.title == t).map(|a| a.start_ms).collect::<Vec<_>>();
        assert_eq!(of("Breakfast"), [ms("2026-12-12T17:00:00Z")]);
        assert_eq!(of("Standup"), [
            ms("2026-12-12T16:30:00Z"), ms("2026-12-13T16:30:00Z"), ms("2026-12-14T16:30:00Z"),
        ]);
    }

    #[test]
    fn an_event_crossing_midnight_alerts_once() {
        let e = engine(
            vec![event("Late flight", "2026-12-13T06:00:00Z", "2026-12-13T12:00:00Z", json!({}))],
            json!([]),
        );
        assert_eq!(upcoming_alerts(&e, TZ, 5, ms("2026-12-12T15:00:00Z")).unwrap().len(), 1);
    }

    #[test]
    fn tracker_fires_once_catches_up_after_sleep_and_rearms_when_moved() {
        let alert = |start: i64| Alert {
            key: format!("a@{start}"), title: "a".into(), body: String::new(),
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
