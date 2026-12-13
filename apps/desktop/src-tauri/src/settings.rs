//! Desktop-only settings (alerts, system-wide Quick Add). Stored as one JSON value in `meta`, so
//! they never reach the shared web preferences or the sync outbox.

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::IpcError;

const META_KEY: &str = "desktop_settings";
pub const MAX_ALERT_LEAD_MIN: u16 = 120;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DesktopSettings {
    /// "Time to leave" / "starting soon" notifications. Off until the user asks for them.
    pub alerts_enabled: bool,
    /// Minutes before the leave time (start minus prep and travel).
    pub alert_lead_min: u16,
    /// Register the system-wide Quick Add shortcut.
    pub quick_add_shortcut: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self { alerts_enabled: false, alert_lead_min: 5, quick_add_shortcut: true }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DesktopSettingsPatch {
    pub alerts_enabled: Option<bool>,
    pub alert_lead_min: Option<u16>,
    pub quick_add_shortcut: Option<bool>,
}

impl DesktopSettings {
    pub fn merged(&self, patch: &DesktopSettingsPatch) -> Self {
        Self {
            alerts_enabled: patch.alerts_enabled.unwrap_or(self.alerts_enabled),
            alert_lead_min: patch
                .alert_lead_min
                .unwrap_or(self.alert_lead_min)
                .min(MAX_ALERT_LEAD_MIN),
            quick_add_shortcut: patch.quick_add_shortcut.unwrap_or(self.quick_add_shortcut),
        }
    }
}

pub fn load(conn: &Connection) -> Result<DesktopSettings, IpcError> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [META_KEY], |row| row.get(0))
        .optional()?;
    // Damaged settings fall back to defaults; they must never stop the app from opening.
    Ok(raw.and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default())
}

pub fn save(conn: &Connection, settings: &DesktopSettings) -> Result<(), IpcError> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (META_KEY, serde_json::to_string(settings)?),
    )?;
    Ok(())
}

const LAST_CHECK_KEY: &str = "last_alert_check_ms";

/// When alerts were last checked; `None` before the first time.
pub fn last_alert_check(conn: &Connection) -> Result<Option<i64>, IpcError> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [LAST_CHECK_KEY], |row| row.get(0))
        .optional()?;
    Ok(raw.and_then(|ms| ms.parse().ok()))
}

pub fn save_last_alert_check(conn: &Connection, now_ms: i64) -> Result<(), IpcError> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (LAST_CHECK_KEY, now_ms.to_string()),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn defaults_round_trip_and_survive_damage() {
        let conn = db::open_in_memory().unwrap();
        assert_eq!(load(&conn).unwrap(), DesktopSettings::default());
        assert!(!load(&conn).unwrap().alerts_enabled, "alerts are opt-in");

        let next = DesktopSettings::default().merged(&DesktopSettingsPatch {
            alerts_enabled: Some(true),
            alert_lead_min: Some(9_999),
            ..Default::default()
        });
        assert_eq!(next.alert_lead_min, MAX_ALERT_LEAD_MIN);
        assert!(next.quick_add_shortcut, "untouched fields are kept");
        save(&conn, &next).unwrap();
        assert_eq!(load(&conn).unwrap(), next);

        assert_eq!(last_alert_check(&conn).unwrap(), None);
        save_last_alert_check(&conn, 5).unwrap();
        save_last_alert_check(&conn, 7).unwrap();
        assert_eq!(last_alert_check(&conn).unwrap(), Some(7));

        conn.execute("UPDATE meta SET value = '{broken' WHERE key = 'desktop_settings'", []).unwrap();
        assert_eq!(load(&conn).unwrap(), DesktopSettings::default());
    }
}
