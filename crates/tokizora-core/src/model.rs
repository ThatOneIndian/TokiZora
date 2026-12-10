use serde::{Deserialize, Deserializer, Serialize};

/// Errors produced by `tokizora-core` domain, time, recurrence, and engine operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum CoreError {
    #[error("invalid time zone: {0}")]
    InvalidTimeZone(String),
    #[error("invalid timestamp: {0}")]
    InvalidTimestamp(String),
    #[error("invalid date time: {0}")]
    InvalidDateTime(String),
    #[error("invalid date: {0}")]
    InvalidDate(String),
    #[error("invalid time range: {0}")]
    InvalidTimeRange(String),
    #[error("invalid recurrence rule: {0}")]
    InvalidRecurrenceRule(String),
    #[error("item not found: {0}")]
    ItemNotFound(String),
    #[error("invalid command: {0}")]
    InvalidCommand(String),
    #[error("parse error: {0}")]
    ParseError(String),
    #[error("serialization error: {0}")]
    SerializationError(String),
    #[error("invalid iCalendar data: {0}")]
    InvalidIcs(String),
}

/// Semantic layer classification for a calendar item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    Context,
    Event,
    Task,
    TbdDraft,
}

/// Local-first synchronization status for a calendar item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncState {
    #[default]
    LocalOnly,
    Clean,
    PendingPush,
    Conflict,
}

/// Dual-time representation for scheduled and unscheduled items.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TimeMode {
    /// Fixed instant in UTC (RFC 3339). Shifts wall-clock time when `view_tz` changes.
    FixedUtc {
        start_utc: String,
        end_utc: String,
    },
    /// Wall-clock `YYYY-MM-DDTHH:mm:ss` pinned regardless of `view_tz`.
    FloatingLocal {
        start_local: String,
        end_local: String,
        #[serde(default)]
        origin_tz: Option<String>,
    },
    /// Inclusive `[start_date, end_date]` range in `YYYY-MM-DD` format.
    AllDay {
        start_date: String,
        end_date: String,
    },
    /// Backlog tasks and TBD drafts not yet placed on the calendar grid.
    #[default]
    Unscheduled,
}

/// Attached pre-event and post-event time buffers in minutes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Buffers {
    pub prep_min: u16,
    pub travel_min: u16,
    pub recovery_min: u16,
}

/// Sub-task checklist entry attached to a calendar item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub done: bool,
}

/// Provenance of an item created by the iCalendar (`.ics`) importer. Lives in Tokizora's sidecar
/// model, never in the item's description/notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSource {
    /// iCalendar `UID` of the source event/todo.
    pub uid: String,
    /// Canonical occurrence key (`RECURRENCE-ID` / `EXDATE`) for exception overrides.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence_id: Option<String>,
    /// Display name of the source calendar (`X-WR-CALNAME`), which is also the layer name.
    pub calendar_name: String,
    pub import_id: String,
}

fn default_calendar_id() -> String {
    "local".to_string()
}

fn deserialize_null_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

fn deserialize_null_vec<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<Vec<T>>::deserialize(deserializer)?.unwrap_or_default())
}

/// Canonical domain model for events, tasks, context ribbons, and TBD drafts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarItem {
    pub id: String,
    #[serde(default = "default_calendar_id")]
    pub calendar_id: String,
    #[serde(default)]
    pub external_id: Option<String>,
    #[serde(default)]
    pub ical_uid: Option<String>,
    pub kind: ItemKind,
    pub title: String,
    #[serde(default, deserialize_with = "deserialize_null_string")]
    pub notes: String,
    #[serde(default, deserialize_with = "deserialize_null_string")]
    pub location: String,
    #[serde(default)]
    pub time_mode: TimeMode,
    #[serde(default)]
    pub buffers: Buffers,
    #[serde(default)]
    pub rrule: Option<String>,
    #[serde(default)]
    pub recurrence_master_id: Option<String>,
    #[serde(default)]
    pub original_start_utc: Option<String>,
    #[serde(default)]
    pub is_cancelled: bool,
    #[serde(default)]
    pub is_completed: bool,
    #[serde(default, deserialize_with = "deserialize_null_vec")]
    pub checklist: Vec<ChecklistItem>,
    #[serde(default)]
    pub color_hex: Option<String>,
    #[serde(default)]
    pub sync_state: SyncState,
    /// Set for items created by the `.ics` importer (sidecar provenance; omitted when absent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import_source: Option<ImportSource>,
}

fn default_quiet_start() -> u16 {
    0
}

fn default_quiet_end() -> u16 {
    360
}

fn default_true() -> bool {
    true
}

fn default_seam_px() -> f64 {
    28.0
}

fn default_px_per_hour() -> f64 {
    64.0
}

/// Configuration for collapsing overnight quiet hours into a compact horizon seam.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuietHoursConfig {
    #[serde(default = "default_quiet_start")]
    pub start_min: u16,
    #[serde(default = "default_quiet_end")]
    pub end_min: u16,
    #[serde(default = "default_true", alias = "isCollapsed")]
    pub collapsed: bool,
    #[serde(default = "default_seam_px")]
    pub seam_px: f64,
    #[serde(default = "default_px_per_hour")]
    pub px_per_hour: f64,
}

impl Default for QuietHoursConfig {
    fn default() -> Self {
        Self {
            start_min: default_quiet_start(),
            end_min: default_quiet_end(),
            collapsed: default_true(),
            seam_px: default_seam_px(),
            px_per_hour: default_px_per_hour(),
        }
    }
}

/// Summary of the quiet hours coordinate mapping for a projected day.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuietHoursSummary {
    pub start_min: u16,
    pub end_min: u16,
    pub collapsed: bool,
    pub seam_px: f64,
    pub grid_start_min: u16,
    pub total_grid_px: f64,
    pub hidden_item_count: usize,
    pub label: String,
}

/// Vertical pixel and normalized coordinates for a core card or attached buffer wing.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSpan {
    pub start_min: u16,
    pub end_min: u16,
    pub duration_min: u16,
    pub top_px: f64,
    pub height_px: f64,
    pub top_norm: f64,
    pub height_norm: f64,
}

/// Single timed event or task projected into a specific day and view timezone.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectedTimedItem {
    pub item: CalendarItem,
    pub occurrence_id: String,
    pub date: String,
    pub start_label: String,
    pub end_label: String,
    pub is_floating: bool,
    pub is_recurring: bool,
    pub start_min: u16,
    pub end_min: u16,
    pub effective_start_min: u16,
    pub effective_end_min: u16,
    pub column_index: usize,
    pub column_count: usize,
    pub core_span: LayoutSpan,
    pub prep_wing: Option<LayoutSpan>,
    pub travel_wing: Option<LayoutSpan>,
    pub recovery_wing: Option<LayoutSpan>,
    pub has_buffer_conflict: bool,
    pub has_core_conflict: bool,
}

/// Complete day projection containing context ribbons, all-day items, and timed items.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectedDay {
    pub date: String,
    pub view_tz: String,
    pub context_ribbons: Vec<CalendarItem>,
    pub all_day_items: Vec<CalendarItem>,
    pub timed_items: Vec<ProjectedTimedItem>,
    pub quiet_hours: QuietHoursSummary,
}

/// Multi-day range projection containing ordered `ProjectedDay` columns.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectedRange {
    pub start_date: String,
    pub end_date: String,
    pub view_tz: String,
    pub days: Vec<ProjectedDay>,
    pub context_ribbons: Vec<CalendarItem>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_item() -> CalendarItem {
        CalendarItem {
            id: "item-1".to_string(),
            calendar_id: "local".to_string(),
            external_id: Some("ext-1".to_string()),
            ical_uid: Some("uid-1@tokizora".to_string()),
            kind: ItemKind::TbdDraft,
            title: "Tokyo Dinner".to_string(),
            notes: "Reserve counter seat".to_string(),
            location: "Ginza".to_string(),
            time_mode: TimeMode::FloatingLocal {
                start_local: "2026-04-10T19:00:00".to_string(),
                end_local: "2026-04-10T20:30:00".to_string(),
                origin_tz: Some("Asia/Tokyo".to_string()),
            },
            buffers: Buffers {
                prep_min: 10,
                travel_min: 25,
                recovery_min: 15,
            },
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: vec![ChecklistItem {
                id: "chk-1".to_string(),
                label: "Confirm booking".to_string(),
                done: true,
            }],
            color_hex: Some("#64D2C5".to_string()),
            sync_state: SyncState::PendingPush,
            import_source: None,
        }
    }

    #[test]
    fn serde_camel_case_roundtrip_all_variants() {
        let item = sample_item();
        let json = serde_json::to_string(&item).expect("serialize item");
        let val: serde_json::Value = serde_json::from_str(&json).expect("parse json");

        assert_eq!(val["calendarId"], "local");
        assert_eq!(val["externalId"], "ext-1");
        assert_eq!(val["icalUid"], "uid-1@tokizora");
        assert_eq!(val["kind"], "tbdDraft");
        assert_eq!(val["syncState"], "pendingPush");
        assert_eq!(val["colorHex"], "#64D2C5");
        assert_eq!(val["buffers"]["prepMin"], 10);
        assert_eq!(val["buffers"]["travelMin"], 25);
        assert_eq!(val["buffers"]["recoveryMin"], 15);
        assert_eq!(val["timeMode"]["kind"], "floatingLocal");
        assert_eq!(val["timeMode"]["startLocal"], "2026-04-10T19:00:00");
        assert_eq!(val["timeMode"]["endLocal"], "2026-04-10T20:30:00");
        assert_eq!(val["timeMode"]["originTz"], "Asia/Tokyo");

        let roundtrip: CalendarItem = serde_json::from_str(&json).expect("deserialize item");
        assert_eq!(roundtrip, item);

        // Verify all TimeMode variants have camelCase tag + camelCase fields
        let fixed = TimeMode::FixedUtc {
            start_utc: "2026-04-10T10:00:00Z".to_string(),
            end_utc: "2026-04-10T11:00:00Z".to_string(),
        };
        let fixed_val: serde_json::Value =
            serde_json::to_value(&fixed).expect("serialize fixedUtc");
        assert_eq!(fixed_val["kind"], "fixedUtc");
        assert_eq!(fixed_val["startUtc"], "2026-04-10T10:00:00Z");
        assert_eq!(fixed_val["endUtc"], "2026-04-10T11:00:00Z");
        assert_eq!(
            serde_json::from_value::<TimeMode>(fixed_val).unwrap(),
            fixed
        );

        let all_day = TimeMode::AllDay {
            start_date: "2026-04-10".to_string(),
            end_date: "2026-04-12".to_string(),
        };
        let all_day_val: serde_json::Value =
            serde_json::to_value(&all_day).expect("serialize allDay");
        assert_eq!(all_day_val["kind"], "allDay");
        assert_eq!(all_day_val["startDate"], "2026-04-10");
        assert_eq!(all_day_val["endDate"], "2026-04-12");
        assert_eq!(
            serde_json::from_value::<TimeMode>(all_day_val).unwrap(),
            all_day
        );

        let unscheduled_val: serde_json::Value =
            serde_json::to_value(TimeMode::Unscheduled).expect("serialize unscheduled");
        assert_eq!(unscheduled_val["kind"], "unscheduled");
        assert_eq!(
            serde_json::from_value::<TimeMode>(unscheduled_val).unwrap(),
            TimeMode::Unscheduled
        );
    }

    #[test]
    fn serde_enums_and_null_defaults() {
        let minimal_json = r#"{
            "id": "min-1",
            "kind": "context",
            "title": "Kyoto Trip",
            "notes": null,
            "location": null,
            "checklist": null
        }"#;
        let parsed: CalendarItem = serde_json::from_str(minimal_json).expect("parse minimal");
        assert_eq!(parsed.calendar_id, "local");
        assert_eq!(parsed.kind, ItemKind::Context);
        assert_eq!(parsed.notes, "");
        assert_eq!(parsed.location, "");
        assert!(parsed.checklist.is_empty());
        assert_eq!(parsed.time_mode, TimeMode::Unscheduled);
        assert_eq!(parsed.sync_state, SyncState::LocalOnly);

        assert_eq!(
            serde_json::to_string(&ItemKind::Event).unwrap(),
            "\"event\""
        );
        assert_eq!(serde_json::to_string(&ItemKind::Task).unwrap(), "\"task\"");
        assert_eq!(
            serde_json::to_string(&SyncState::LocalOnly).unwrap(),
            "\"localOnly\""
        );
        assert_eq!(
            serde_json::to_string(&SyncState::Clean).unwrap(),
            "\"clean\""
        );
        assert_eq!(
            serde_json::to_string(&SyncState::Conflict).unwrap(),
            "\"conflict\""
        );
    }

    #[test]
    fn serde_projected_day_roundtrip() {
        let day = ProjectedDay {
            date: "2026-04-10".to_string(),
            view_tz: "Asia/Tokyo".to_string(),
            context_ribbons: vec![],
            all_day_items: vec![],
            timed_items: vec![ProjectedTimedItem {
                item: sample_item(),
                occurrence_id: "item-1".to_string(),
                date: "2026-04-10".to_string(),
                start_label: "19:00".to_string(),
                end_label: "20:30".to_string(),
                is_floating: true,
                is_recurring: false,
                start_min: 1140,
                end_min: 1230,
                effective_start_min: 1105,
                effective_end_min: 1245,
                column_index: 0,
                column_count: 1,
                core_span: LayoutSpan {
                    start_min: 1140,
                    end_min: 1230,
                    duration_min: 90,
                    top_px: 860.0,
                    height_px: 96.0,
                    top_norm: 0.72,
                    height_norm: 0.08,
                },
                prep_wing: None,
                travel_wing: None,
                recovery_wing: None,
                has_buffer_conflict: false,
                has_core_conflict: false,
            }],
            quiet_hours: QuietHoursSummary {
                start_min: 0,
                end_min: 360,
                collapsed: true,
                seam_px: 28.0,
                grid_start_min: 360,
                total_grid_px: 1180.0,
                hidden_item_count: 0,
                label: "✦ 6 quiet hours".to_string(),
            },
        };

        let val = serde_json::to_value(&day).expect("serialize day");
        assert_eq!(val["viewTz"], "Asia/Tokyo");
        assert_eq!(val["quietHours"]["gridStartMin"], 360);
        assert_eq!(val["quietHours"]["totalGridPx"], 1180.0);
        assert_eq!(val["timedItems"][0]["occurrenceId"], "item-1");
        assert_eq!(val["timedItems"][0]["effectiveStartMin"], 1105);
        assert_eq!(val["timedItems"][0]["coreSpan"]["topPx"], 860.0);

        let decoded: ProjectedDay = serde_json::from_value(val).expect("deserialize day");
        assert_eq!(decoded, day);
    }

    #[test]
    fn quiet_hours_config_alias_is_collapsed() {
        let cfg: QuietHoursConfig = serde_json::from_str(r#"{"isCollapsed": false}"#).unwrap();
        assert!(!cfg.collapsed);
        assert_eq!(cfg.start_min, 0);
        assert_eq!(cfg.end_min, 360);
        assert_eq!(cfg.seam_px, 28.0);
        assert_eq!(cfg.px_per_hour, 64.0);
    }
}
