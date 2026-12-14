use serde::{Deserialize, Deserializer, Serialize};

use crate::day_notes::DayNote;
use crate::holidays::HolidayCountry;

/// Errors produced by `tokizora-core` domain, time, recurrence, and engine operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[serde(
    tag = "kind",
    content = "message",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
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
    /// Not a backup, a damaged one, or one from a newer version. The message is meant for the user.
    #[error("{0}")]
    InvalidBackup(String),
    /// A mutation touched an item in a shared layer where the local member may not write
    /// (`viewer` or `free_busy`). Nothing is changed.
    #[error("layer {layer_id} is read-only for role {role}")]
    LayerReadOnly { layer_id: String, role: LayerRole },
    #[error("layer not found: {0}")]
    LayerNotFound(String),
    #[error("invalid layer: {0}")]
    InvalidLayer(String),
    /// The rule names several fixed days, so the series cannot follow one occurrence to a new day.
    #[error("this series repeats on fixed days and cannot move to another day: {0}")]
    SeriesDaysFixed(String),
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

/// How a recurring `FixedUtc` master anchors its RRULE to a time zone.
///
/// * `Origin` (default): expand in the master's `origin_tz` wall-clock ("weekly 09:00 Tokyo" stays
///   09:00 Tokyo across DST and travel; occurrence instants never depend on `view_tz`).
/// * `FollowCurrent`: expand in the *current* `view_tz` wall-clock (the series is "fluid": it keeps
///   the same local time wherever the user currently is).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecurrenceTzMode {
    #[default]
    Origin,
    FollowCurrent,
}

/// First day of the week.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WeekStart {
    Sunday,
    #[default]
    Monday,
    Saturday,
}

/// Local engine preferences (distinct from host/UI `UserPreferences`). Part of reversible history.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EnginePreferences {
    /// When `false` (default) `LocalOnly` items are never queued for provider sync.
    pub sync_local_only_items: bool,
    /// Default-for-new-items: stamped into `recurrence_tz_mode` when a recurring `FixedUtc` master is
    /// created (or imported). Never consulted at expansion time, so changing it moves no existing series.
    pub default_recurrence_tz_mode: RecurrenceTzMode,
    /// `None` follows the device (see [`DeviceLocale`](crate::locale::DeviceLocale)).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub week_start: Option<WeekStart>,
    /// Countries whose public holidays are shown.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub holidays: Vec<HolidayCountry>,
    /// City whose sun and moon are shown (an id from [`CITIES`](crate::sky::CITIES)). `None` shows none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sky_city: Option<String>,
    /// Golden hour ends when the sun touches the horizon instead of a little below it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub golden_above_horizon: bool,
    /// Shows an event once for every calendar that has it instead of once.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub show_every_copy: bool,
}

/// Membership role on a shared layer. Mirrors `calendar_members.role` in supabase migration 0002.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerRole {
    Owner,
    Editor,
    Viewer,
    FreeBusy,
}

impl std::fmt::Display for LayerRole {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            LayerRole::Owner => "owner",
            LayerRole::Editor => "editor",
            LayerRole::Viewer => "viewer",
            LayerRole::FreeBusy => "free_busy",
        })
    }
}

impl LayerRole {
    /// Owners and editors may mutate items; viewers and free/busy members may not.
    pub fn can_write(self) -> bool {
        matches!(self, LayerRole::Owner | LayerRole::Editor)
    }
}

/// One member of a shared layer (roster entry).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerMember {
    pub member_id: String,
    pub display_name: String,
    pub role: LayerRole,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
}

/// Sharing metadata of a layer (absent for purely local layers).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerSharing {
    pub owner_id: String,
    pub owner_display_name: String,
    /// The local user's role on this layer.
    pub my_role: LayerRole,
    #[serde(default)]
    pub members: Vec<LayerMember>,
    /// Server-side calendar id once the layer is shared (sync layer, deferred).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
}

fn default_true_flag() -> bool {
    true
}

/// Local, per-member display preferences of a layer (never shared; mirrors
/// `member_calendar_settings`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LayerSubscription {
    /// `false` hides the layer from the home calendar (default `true`).
    pub show_on_home: bool,
    /// `#RRGGBB` colour used instead of the layer colour on this device/account.
    pub color_override: Option<String>,
    /// Notifications muted for this layer (no projection effect).
    pub muted: bool,
    /// Notice for this layer's items that have none of their own. `None` uses the app's setting; a
    /// negative number means no alert.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alert_lead_min: Option<i32>,
}

impl Default for LayerSubscription {
    fn default() -> Self {
        Self {
            show_on_home: default_true_flag(),
            color_override: None,
            muted: false,
            alert_lead_min: None,
        }
    }
}

/// A calendar layer; `id` equals `CalendarItem.calendar_id`. Items whose layer is unknown to the
/// engine behave as local, writable and shown (legacy data).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sharing: Option<LayerSharing>,
    #[serde(default)]
    pub subscription: LayerSubscription,
}

impl Layer {
    /// The local user's role, or `None` for a purely local (always writable) layer.
    pub fn my_role(&self) -> Option<LayerRole> {
        self.sharing.as_ref().map(|s| s.my_role)
    }

    pub fn is_writable(&self) -> bool {
        self.my_role().is_none_or(LayerRole::can_write)
    }

    /// Effective colour: the subscription override, else the layer colour.
    pub fn effective_color(&self) -> Option<&str> {
        self.subscription
            .color_override
            .as_deref()
            .or(self.color_hex.as_deref())
    }
}

/// `true` for `#RRGGBB` (case-insensitive hex).
pub(crate) fn is_hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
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
    /// IANA zone a recurring `FixedUtc` master is anchored to (captured at creation by the host,
    /// or from the ICS `DTSTART;TZID`). `None` keeps the legacy view-timezone expansion.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_tz: Option<String>,
    /// Per-series override of the engine default (`Origin` when both are unset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence_tz_mode: Option<RecurrenceTzMode>,
    /// Minutes of notice before prep and travel begin. `None` uses the app's setting; a negative
    /// number means no alert.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alert_lead_min: Option<i32>,
    /// Show the days until it. `None`: trips do, the rest does not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub countdown: Option<bool>,
    /// Pencilled in: it holds its time like any other, and shows that it may still change.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_tentative: bool,
    /// May be moved along when the day runs late (see [`CalendarItem::can_move`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_flexible: Option<bool>,
    /// Rings like an alarm instead of a quiet notice.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_urgent: bool,
    /// For something unscheduled that is meant for a week or a month.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bucket: Option<Bucket>,
    /// When it was ticked off; kept by the engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
    /// Comes back this many days after it is done. Not together with `rrule`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat_after_days: Option<u16>,
    /// The year a yearly item counts from ("25th Birthday").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_year: Option<i16>,
    /// The trip (a `Context` item) it belongs to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trip_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trip_role: Option<TripRole>,
    /// Zones it spans: where a flight leaves and lands, or where a trip goes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub zones: Vec<String>,
    /// Only on what the engine hands out, never stored: the title to show when it differs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_title: Option<String>,
    /// Only on what the engine hands out: the same event in other calendars, merged into this one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub copies: Vec<ItemCopy>,
}

impl Default for CalendarItem {
    fn default() -> Self {
        Self {
            id: String::new(),
            calendar_id: default_calendar_id(),
            external_id: None,
            ical_uid: None,
            kind: ItemKind::Event,
            title: String::new(),
            notes: String::new(),
            location: String::new(),
            time_mode: TimeMode::default(),
            buffers: Buffers::default(),
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state: SyncState::default(),
            import_source: None,
            origin_tz: None,
            recurrence_tz_mode: None,
            alert_lead_min: None,
            countdown: None,
            is_tentative: false,
            is_flexible: None,
            is_urgent: false,
            bucket: None,
            completed_at: None,
            repeat_after_days: None,
            start_year: None,
            trip_id: None,
            trip_role: None,
            zones: Vec::new(),
            display_title: None,
            copies: Vec::new(),
        }
    }
}

impl CalendarItem {
    /// The title as shown.
    pub fn shown_title(&self) -> &str {
        self.display_title.as_deref().unwrap_or(&self.title)
    }

    /// The user's word on it, else: tasks move, appointments stay.
    pub fn can_move(&self) -> bool {
        self.is_flexible.unwrap_or(matches!(self.kind, ItemKind::Task | ItemKind::TbdDraft))
    }

    /// Drops what only the engine adds on the way out, and the bucket of something with a time.
    pub(crate) fn without_shown_parts(mut self) -> Self {
        if !matches!(self.time_mode, TimeMode::Unscheduled) {
            self.bucket = None;
        }
        self.display_title = None;
        self.copies.clear();
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BucketSpan {
    Week,
    Month,
}

/// "Some time this week": the week or month that has `from` in it. What is not done by then stays
/// until it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub span: BucketSpan,
    /// `YYYY-MM-DD`
    pub from: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TripRole {
    /// Where you sleep: from the day of checking in to the day of checking out.
    Lodging,
    /// A flight, train or ferry, from `zones[0]` to `zones[1]`.
    Transit,
}

/// One more calendar that has this event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemCopy {
    pub item_id: String,
    pub calendar_id: String,
    pub calendar_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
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
    /// Effective layer colour (`color_override`, else the layer colour) for UI colouring.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_color: Option<String>,
    /// The item's layer is read-only for the local user (`viewer` / `free_busy`).
    #[serde(default)]
    pub read_only: bool,
    /// The item is an untitled busy block (`free_busy` layer); details are redacted.
    #[serde(default)]
    pub busy_only: bool,
    /// Auto travel annotation when the effective travel buffer comes from a personal estimate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub travel_auto: Option<crate::travel::TravelAuto>,
    /// `10:30 PST → 15:20 JST (+1)` for a journey between two zones; shown in place of the times.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zone_label: Option<String>,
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
    /// Minutes taken outside quiet hours, buffers included.
    #[serde(default)]
    pub busy_min: u16,
    /// How strongly to shade the day in a month: 0 (open) to 3 (full).
    #[serde(default)]
    pub busy_level: u8,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub day_notes: Vec<DayNote>,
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
            origin_tz: None,
            recurrence_tz_mode: None,
            ..Default::default()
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
            busy_min: 90,
            busy_level: 1,
            day_notes: Vec::new(),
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
                layer_color: None,
                read_only: false,
                busy_only: false,
                travel_auto: None,
                zone_label: None,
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
