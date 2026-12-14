//! "Time to leave" and "starting soon" alerts: which ones are due and when. Pure and shared; the
//! host decides how to deliver them (desktop watches the clock, phones schedule them ahead).

use std::collections::HashSet;

use jiff::{civil, tz::TimeZone, Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::{TokizoraEngine, DEVICE_PREFIX};
use crate::model::{LayerRole, CoreError, QuietHoursConfig, TimeMode};

/// Longest look-ahead a host may ask for.
pub const MAX_ALERT_DAYS: u16 = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    /// Occurrence id + start instant, so moving an event re-arms its alert.
    pub key: String,
    pub occurrence_id: String,
    pub title: String,
    /// What to do first ("Time to leave soon · 20 min travel"); absent without prep or travel.
    pub lead_text: Option<String>,
    pub location: String,
    /// Start as `HH:MM` (or `2:30 PM`, as the device has it) in the view timezone, after the day (`Sat Dec 12, 10:00`) when the alert comes on
    /// an earlier one.
    pub starts_at: String,
    /// Rings like an alarm until it is answered.
    #[serde(default)]
    pub is_urgent: bool,
    /// The start is a wall-clock time that moves with the traveller.
    pub is_floating: bool,
    pub fire_at_ms: i64,
    pub start_ms: i64,
}

impl Alert {
    pub fn body(&self) -> String {
        let mut parts: Vec<String> = self.lead_text.iter().cloned().collect();
        parts.push(format!("Starts {}", self.starts_at));
        if !self.location.is_empty() {
            parts.push(self.location.clone());
        }
        parts.join(" · ")
    }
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

/// Notice up to this long is about leaving now; more is a reminder.
const SOON_MIN: i64 = 60;

fn lead_text(prep_min: u16, travel_min: u16, lead_min: i64) -> Option<String> {
    if lead_min > SOON_MIN {
        if travel_min > 0 {
            Some(format!("Allow {travel_min} min travel"))
        } else if prep_min > 0 {
            Some(format!("Allow {prep_min} min prep"))
        } else {
            None
        }
    } else if travel_min > 0 {
        Some(format!("Time to leave soon · {travel_min} min travel"))
    } else if prep_min > 0 {
        Some(format!("Time to get ready · {prep_min} min prep"))
    } else {
        None
    }
}

impl TokizoraEngine {
    /// Alerts for events that have not started yet, from today until `days` ahead, soonest first.
    /// Fires before prep and travel begin: by the event's own `alert_lead_min`, else its calendar's, else
    /// `lead_min`. Skips completed, muted and busy-only events and those set to no alert.
    /// An alert whose moment has passed is included: whether to still show it is the host's call.
    pub fn upcoming_alerts(
        &self,
        view_tz: &str,
        lead_min: u16,
        days: u16,
        now_ms: i64,
    ) -> Result<Vec<Alert>, CoreError> {
        let tz = TimeZone::get(view_tz)
            .map_err(|_| CoreError::InvalidTimeZone(view_tz.to_string()))?;
        let today = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(e.to_string()))?
            .to_zoned(tz.clone())
            .date();
        let until = today.saturating_add(i64::from(days.min(MAX_ALERT_DAYS)).days());
        let range = self.project_range(
            &today.to_string(),
            &until.to_string(),
            view_tz,
            QuietHoursConfig::default(),
        )?;

        let mut seen = HashSet::new();
        let mut out = Vec::new();
        // A stay with a time to check in is listed with the all-day items.
        let items = range.days.iter().flat_map(|d| d.timed_items.iter().map(|t| &t.item).chain(&d.all_day_items));
        for item in items.filter(|i| !matches!(i.time_mode, TimeMode::AllDay { .. })) {
            // Busy blocks are somebody else's event with its details hidden: nothing to leave for.
            // The device's calendar app has alerts of its own.
            if self.role_of(&item.calendar_id) == Some(LayerRole::FreeBusy) || item.is_completed || item.calendar_id.starts_with(DEVICE_PREFIX) {
                continue;
            }
            let layer = self.stored_layers().iter().find(|l| l.id == item.calendar_id).map(|l| &l.subscription);
            if layer.is_some_and(|l| l.muted) {
                continue;
            }
            let own = item.alert_lead_min.or(layer.and_then(|l| l.alert_lead_min));
            let lead_min = own.map_or(i64::from(lead_min), i64::from);
            if lead_min < 0 {
                continue;
            }
            let Some(start) = start_instant(&item.time_mode, &tz) else { continue };
            let start_ms = start.as_millisecond();
            if start_ms <= now_ms {
                continue;
            }
            let key = format!("{}@{start_ms}", item.id);
            // An event crossing midnight is projected on both days.
            if !seen.insert(key.clone()) {
                continue;
            }
            let ready_min = i64::from(item.buffers.prep_min) + i64::from(item.buffers.travel_min);
            let fire_at_ms = start_ms - (ready_min + lead_min) * 60_000;
            let starts = start.to_zoned(tz.clone());
            let same_day = Timestamp::from_millisecond(fire_at_ms)
                .is_ok_and(|at| at.to_zoned(tz.clone()).date() == starts.date());
            out.push(Alert {
                key,
                occurrence_id: item.id.clone(),
                title: if item.title.trim().is_empty() { "Untitled event".into() } else { item.shown_title().to_string() },
                lead_text: lead_text(item.buffers.prep_min, item.buffers.travel_min, lead_min),
                location: item.location.trim().to_string(),
                starts_at: self.clock(&starts.strftime(if same_day { "%H:%M" } else { "%a %b %-d, %H:%M" }).to_string()),
                is_urgent: item.is_urgent,
                is_floating: matches!(item.time_mode, TimeMode::FloatingLocal { .. }),
                fire_at_ms,
                start_ms,
            });
        }
        out.sort_by_key(|a| a.fire_at_ms);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::EngineRequest;
    use serde_json::{json, Value};

    const TZ: &str = "America/Los_Angeles";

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
        let alerts = e.upcoming_alerts(TZ, 5, 2, ms("2026-12-12T15:00:00Z")).unwrap();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].fire_at_ms, ms("2026-12-12T17:25:00Z"));
        assert_eq!(alerts[0].body(), "Time to leave soon · 20 min travel · Starts 10:00 · Main St");
    }

    #[test]
    fn the_events_notice_wins_over_its_calendars_and_that_over_the_apps() {
        let at = ("2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z");
        let on = |id: &str, calendar: &str, own: Value| event(id, at.0, at.1, json!({"calendarId": calendar, "alertLeadMin": own}));
        let e = engine(
            vec![
                on("own", "work", json!(45)),
                on("calendar", "work", Value::Null),
                on("app", "home", Value::Null),
                on("quiet calendar", "birthdays", Value::Null),
                on("loud in a quiet calendar", "birthdays", json!(0)),
                on("silent in a loud calendar", "work", json!(-1)),
            ],
            json!([
                {"id": "work", "name": "Work", "subscription": {"alertLeadMin": 30}},
                {"id": "birthdays", "name": "Birthdays", "subscription": {"alertLeadMin": -1}},
                {"id": "home", "name": "Home"},
            ]),
        );
        let alerts = e.upcoming_alerts(TZ, 5, 2, ms("2026-12-12T15:00:00Z")).unwrap();
        let notice: Vec<(&str, i64)> = alerts.iter().map(|a| (a.title.as_str(), (a.start_ms - a.fire_at_ms) / 60_000)).collect();
        assert_eq!(notice, [("own", 45), ("calendar", 30), ("app", 5), ("loud in a quiet calendar", 0)]);
    }

    #[test]
    fn an_event_can_have_its_own_notice_or_none() {
        let at = ("2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z");
        let e = engine(
            vec![
                event("Flight", at.0, at.1, json!({"alertLeadMin": 1440, "buffers": {"prepMin": 0, "travelMin": 60, "recoveryMin": 0}})),
                event("Standup", at.0, at.1, json!({"alertLeadMin": -1})),
                event("On the dot", at.0, at.1, json!({"alertLeadMin": 0})),
                event("Usual", at.0, at.1, json!({})),
            ],
            json!([]),
        );
        let alerts = e.upcoming_alerts(TZ, 5, 2, ms("2026-12-11T15:00:00Z")).unwrap();
        let titles: Vec<_> = alerts.iter().map(|a| a.title.as_str()).collect();
        assert_eq!(titles, ["Flight", "Usual", "On the dot"]);
        assert_eq!(alerts[0].fire_at_ms, ms("2026-12-11T17:00:00Z"));
        assert_eq!(alerts[0].body(), "Allow 60 min travel · Starts Sat Dec 12, 10:00");
        assert_eq!(alerts[2].fire_at_ms, alerts[2].start_ms);
        assert_eq!(alerts[2].body(), "Starts 10:00");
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
        let titles: Vec<_> = e.upcoming_alerts(TZ, 5, 2, ms("2026-12-12T18:00:00Z"))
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
        let alerts = e.upcoming_alerts(TZ, 0, 2, ms("2026-12-12T15:00:00Z")).unwrap();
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
        assert_eq!(e.upcoming_alerts(TZ, 5, 2, ms("2026-12-12T15:00:00Z")).unwrap().len(), 1);
    }

    #[test]
    fn dispatch_returns_soonest_first_within_the_horizon() {
        let mut e = engine(
            vec![
                event("early but far drive", "2026-12-12T20:00:00Z", "2026-12-12T21:00:00Z", json!({
                    "buffers": {"prepMin": 0, "travelMin": 120, "recoveryMin": 0}
                })),
                event("soon", "2026-12-12T19:00:00Z", "2026-12-12T19:30:00Z", json!({})),
                event("next month", "2027-01-20T19:00:00Z", "2027-01-20T19:30:00Z", json!({})),
            ],
            json!([]),
        );
        let request = EngineRequest::UpcomingAlerts { view_tz: TZ.into(), lead_min: 5, days: 30 };
        let out = e.dispatch(request, ms("2026-12-12T15:00:00Z")).unwrap();
        let ids: Vec<_> = out.as_array().unwrap().iter().map(|a| a["occurrenceId"].as_str().unwrap()).collect();
        assert_eq!(ids, ["early but far drive", "soon"]);
        assert_eq!(out[0]["leadText"], "Time to leave soon · 120 min travel");
        assert_eq!(out[1]["leadText"], Value::Null);
        assert_eq!(out[1]["isFloating"], false);
    }
}
