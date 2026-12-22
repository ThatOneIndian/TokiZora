//! Transport-agnostic request surface for hosts that embed the engine in-process (for example a
//! future Tauri desktop shell) or behind a thin JSON shim (`tokizora-wasm`).
//!
//! Everything here is plain serde data. No `wasm-bindgen`, I/O or clocks are involved: the caller
//! supplies `now_ms` explicitly, which keeps the engine deterministic and testable.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::cloud::{CloudChange, CloudKeep, CloudReceipt, CloudRecord};
use crate::trip::TripFormat;
use crate::commands::Command;
use crate::engine::{ProjectionOptions, TokizoraEngine};
use crate::find_time::FindTimeOptions;
use crate::ics::ImportIcsOptions;
use crate::ics_export::ExportIcsOptions;
use crate::locale::DeviceLocale;
use crate::model::{CalendarItem, CoreError, Layer, QuietHoursConfig, TimeMode};
use crate::series::adjust_time;
use crate::share_times::Slot;
use crate::templates::ItemTemplate;
use crate::travel::TravelEstimate;

fn default_search_limit() -> usize {
    50
}

/// One coarse-grained engine call. Serialized as `{"method": "projectDay", ...fields}` (camelCase).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "method", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineRequest {
    ListItems,
    ListUnscheduled,
    GetItem {
        item_id: String,
    },
    ProjectDay {
        date: String,
        view_tz: String,
        #[serde(default)]
        quiet_hours: Option<QuietHoursConfig>,
        /// Also project layers hidden from home (`showOnHome = false`).
        #[serde(default)]
        include_hidden_layers: bool,
    },
    ProjectRange {
        start_date: String,
        end_date: String,
        view_tz: String,
        #[serde(default)]
        quiet_hours: Option<QuietHoursConfig>,
        #[serde(default)]
        include_hidden_layers: bool,
    },
    /// Whole weeks around a month (see [`TokizoraEngine::project_month`]); same result as `ProjectRange`.
    ProjectMonth {
        /// `YYYY-MM`.
        month: String,
        view_tz: String,
        #[serde(default)]
        quiet_hours: Option<QuietHoursConfig>,
        #[serde(default)]
        include_hidden_layers: bool,
    },
    /// How the device writes times and starts weeks (see [`DeviceLocale`]). Not stored: to be sent at
    /// every start.
    SetDeviceLocale {
        #[serde(flatten)]
        locale: DeviceLocale,
        /// Where the device is; what comes back days after it is done counts from its today.
        #[serde(default)]
        time_zone: Option<String>,
    },
    /// The holiday calendars there are; `holidays` in the preferences switches them on.
    ListHolidayCalendars,
    /// Stored plus implicit layers (see [`TokizoraEngine::list_layers`]).
    ListLayers,
    GetPreferences,
    ParseQuickAdd {
        input: String,
        reference_local: String,
        view_tz: String,
    },
    /// Drafts to review for the events in a block of text (see [`TokizoraEngine::find_events_in_text`]).
    FindEventsInText {
        text: String,
        reference_local: String,
        view_tz: String,
    },
    ApplyCommand {
        command: Box<Command>,
    },
    BulkShiftRemaining {
        date: String,
        after_minute: u16,
        delta_min: i32,
        view_tz: String,
    },
    /// "Time to leave" / "starting soon" alerts (see [`TokizoraEngine::upcoming_alerts`]).
    UpcomingAlerts {
        view_tz: String,
        lead_min: u16,
        days: u16,
    },
    /// Items whose text holds every word of `query` (see [`TokizoraEngine::search`]).
    SearchItems {
        query: String,
        view_tz: String,
        #[serde(default = "default_search_limit")]
        limit: usize,
    },
    /// Where a timed item lands after being dragged (see [`adjust_time`]). Changes nothing.
    AdjustTime {
        time_mode: TimeMode,
        view_tz: String,
        #[serde(default)]
        days: i32,
        #[serde(default)]
        minutes: i32,
        #[serde(default)]
        length_delta_min: i32,
    },
    /// Open times for a new event (see [`TokizoraEngine::find_time`]).
    FindTime {
        view_tz: String,
        #[serde(default)]
        options: FindTimeOptions,
    },
    /// Open times as text to send to somebody (see [`TokizoraEngine::format_slots`]).
    FormatSlots {
        slots: Vec<Slot>,
        view_tz: String,
        #[serde(default)]
        other_tz: Option<String>,
    },
    /// A trip day by day (see [`TokizoraEngine::trip_plan`]).
    TripPlan {
        id: String,
        view_tz: String,
    },
    /// Days until trips and marked items (see [`TokizoraEngine::countdowns`]).
    Countdowns {
        view_tz: String,
        #[serde(default = "default_search_limit")]
        limit: usize,
    },
    /// Cities to choose the sky for.
    ListCities,
    /// Sun and moon of each day (see [`TokizoraEngine::sky`]).
    Sky {
        start_date: String,
        end_date: String,
        #[serde(default)]
        city_id: Option<String>,
    },
    /// Moves the day's flexible plans up to the next fixed one (see [`TokizoraEngine::run_late`]).
    RunLate {
        date: String,
        after_minute: u16,
        delta_min: u16,
        view_tz: String,
        #[serde(default)]
        preview: bool,
    },
    /// Unscheduled items by week and month (see [`TokizoraEngine::task_buckets`]).
    TaskBuckets {
        view_tz: String,
    },
    /// The last times and the next ones (see [`TokizoraEngine::life_log`]).
    SearchLog {
        query: String,
        view_tz: String,
        #[serde(default = "default_search_limit")]
        limit: usize,
    },
    /// Items that appear on no day because their data is damaged (see [`TokizoraEngine::unreadable_items`]).
    ListUnreadable,
    ListTrash,
    /// Deletes for good: what is older than thirty days (hosts ask for this at launch), or `all`, or
    /// one entry. No undo. Returns how many went.
    PurgeTrash {
        #[serde(default)]
        all: bool,
        #[serde(default)]
        trash_id: Option<String>,
    },
    ListTemplates,
    /// `item` as a template to save with `upsertTemplate`, named after its title and still without an id.
    TemplateFromItem {
        item: Box<CalendarItem>,
    },
    /// A fresh copy to change and save as a new item (see [`TokizoraEngine::duplicate`]). Changes nothing.
    DuplicateItem {
        item: Box<CalendarItem>,
        new_id: String,
    },
    /// A copy for another day (see [`TokizoraEngine::duplicate_to`]).
    DuplicateTo {
        item: Box<CalendarItem>,
        new_id: String,
        date: String,
        #[serde(default)]
        start_min: Option<u16>,
        view_tz: String,
    },
    /// A trip to send or save (see [`TokizoraEngine::trip_text`]).
    TripText {
        id: String,
        view_tz: String,
        #[serde(default)]
        format: TripFormat,
    },
    /// Twelve months at once (see [`TokizoraEngine::project_year`]).
    ProjectYear {
        year: i16,
        view_tz: String,
        #[serde(default)]
        calendar_ids: Option<Vec<String>>,
    },
    /// Where the time goes (see [`TokizoraEngine::insights`]).
    Insights {
        start_date: String,
        end_date: String,
        view_tz: String,
    },
    /// Daylight through a day (see [`TokizoraEngine::sky_light`]).
    SkyLight {
        date: String,
        view_tz: String,
        #[serde(default)]
        city_id: Option<String>,
    },
    ImportIcs {
        text: String,
        #[serde(default)]
        options: Option<ImportIcsOptions>,
    },
    /// `.ics` text for sharing or as a backup (see [`TokizoraEngine::export_ics`]).
    ExportIcs {
        view_tz: String,
        #[serde(default)]
        options: ExportIcsOptions,
    },
    Undo,
    Redo,
    FlushDueSync,
    PendingSyncOperations,
    ExportSnapshot,
    /// Everything as one file (see [`TokizoraEngine::export_backup`]).
    ExportBackup {
        view_tz: String,
    },
    /// What a backup holds, to ask before restoring it. Changes nothing.
    InspectBackup {
        text: String,
        view_tz: String,
    },
    /// Replaces everything with a backup (see [`TokizoraEngine::restore_backup`]). The host saves the
    /// result and keeps `replaced` as a file.
    RestoreBackup {
        text: String,
        view_tz: String,
    },
    /// Personal auto-travel settings and per-item plans.
    GetTravelState,
    /// Requests the host should look up (`docs/TRAVEL.md` section 5). Also remembers the viewport
    /// so `ApplyTravelEstimates` can validate fingerprints.
    PlanTravelRequests {
        start_date: String,
        end_date: String,
        view_tz: String,
        /// Plan key to re-request even when fresh (user Refresh); absent means none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        force_item_id: Option<String>,
    },
    ApplyTravelEstimates {
        estimates: Vec<TravelEstimate>,
        #[serde(default)]
        record_history: bool,
    },
    /// Plans and answers with demo minutes (see [`TokizoraEngine::refresh_demo_travel`]).
    RefreshDemoTravel {
        start_date: String,
        end_date: String,
        view_tz: String,
    },
    /// The device's own calendars, to show but not keep (see [`TokizoraEngine::set_device_calendars`]).
    SetDeviceCalendars {
        calendars: Vec<Layer>,
        events: Vec<CalendarItem>,
    },
    /// Syncing with an account (see [`crate::cloud`]). The host fetches records above
    /// `cloudStatus.cursor`, gives them to `cloudApply`, sends what `cloudPush` says and reports it
    /// with `cloudPushed`; it saves after each of these.
    CloudStatus,
    CloudLink {
        user_id: String,
    },
    CloudUnlink,
    CloudApply {
        records: Vec<CloudRecord>,
        #[serde(default)]
        cursor: Option<i64>,
    },
    CloudPush,
    CloudPushed {
        sent: Vec<CloudChange>,
        taken: Vec<CloudReceipt>,
    },
    CloudResolve {
        item_id: String,
        keep: CloudKeep,
        #[serde(default)]
        new_id: String,
    },
}

impl TokizoraEngine {
    /// Executes one [`EngineRequest`] and returns its result as JSON (the same shapes the
    /// individual `tokizora-wasm` methods return). `Undo`/`Redo` yield `null` when there is
    /// nothing to undo/redo; `GetItem` yields `null` for unknown ids.
    pub fn dispatch(&mut self, request: EngineRequest, now_ms: i64) -> Result<Value, CoreError> {
        fn to_value<T: Serialize + ?Sized>(v: &T) -> Result<Value, CoreError> {
            serde_json::to_value(v).map_err(|e| CoreError::SerializationError(e.to_string()))
        }
        match request {
            EngineRequest::ListItems => to_value(self.list_items()),
            EngineRequest::ListUnscheduled => to_value(&self.list_unscheduled()),
            EngineRequest::GetItem { item_id } => to_value(&self.get_item(&item_id)),
            EngineRequest::ProjectDay {
                date,
                view_tz,
                quiet_hours,
                include_hidden_layers,
            } => to_value(&self.project_day_with(
                &date,
                &view_tz,
                quiet_hours.unwrap_or_default(),
                ProjectionOptions {
                    include_hidden_layers,
                },
            )?),
            EngineRequest::ProjectRange {
                start_date,
                end_date,
                view_tz,
                quiet_hours,
                include_hidden_layers,
            } => to_value(&self.project_range_with(
                &start_date,
                &end_date,
                &view_tz,
                quiet_hours.unwrap_or_default(),
                ProjectionOptions {
                    include_hidden_layers,
                },
            )?),
            EngineRequest::ProjectMonth { month, view_tz, quiet_hours, include_hidden_layers } => {
                let options = ProjectionOptions { include_hidden_layers };
                to_value(&self.project_month(&month, &view_tz, quiet_hours.unwrap_or_default(), options)?)
            }
            EngineRequest::SetDeviceLocale { locale, time_zone } => {
                self.set_device_locale(locale);
                self.time_zone = time_zone.or(self.time_zone.take());
                Ok(Value::Null)
            }
            EngineRequest::ListHolidayCalendars => to_value(&self.holiday_calendars()),
            EngineRequest::ListLayers => to_value(&self.list_layers()),
            EngineRequest::GetPreferences => to_value(self.preferences()),
            EngineRequest::ParseQuickAdd {
                input,
                reference_local,
                view_tz,
            } => to_value(&self.parse_quick_add(&input, &reference_local, &view_tz)?),
            EngineRequest::FindEventsInText { text, reference_local, view_tz } => {
                to_value(&self.find_events_in_text(&text, &reference_local, &view_tz)?)
            }
            EngineRequest::ApplyCommand { command } => to_value(&self.apply(*command, now_ms)?),
            EngineRequest::BulkShiftRemaining {
                date,
                after_minute,
                delta_min,
                view_tz,
            } => to_value(&self.bulk_shift_remaining(
                &date,
                after_minute,
                delta_min,
                &view_tz,
                now_ms,
            )?),
            EngineRequest::UpcomingAlerts {
                view_tz,
                lead_min,
                days,
            } => to_value(&self.upcoming_alerts(&view_tz, lead_min, days, now_ms)?),
            EngineRequest::SearchItems { query, view_tz, limit } => {
                to_value(&self.search(&query, &view_tz, limit, now_ms)?)
            }
            EngineRequest::AdjustTime { time_mode, view_tz, days, minutes, length_delta_min } => {
                to_value(&adjust_time(&time_mode, &view_tz, days, minutes, length_delta_min)?)
            }
            EngineRequest::FindTime { view_tz, options } => {
                to_value(&self.find_time(&options, &view_tz, now_ms)?)
            }
            EngineRequest::FormatSlots { slots, view_tz, other_tz } => {
                to_value(&self.format_slots(&slots, &view_tz, other_tz.as_deref())?)
            }
            EngineRequest::TripPlan { id, view_tz } => to_value(&self.trip_plan(&id, &view_tz, now_ms)?),
            EngineRequest::Countdowns { view_tz, limit } => to_value(&self.countdowns(&view_tz, limit, now_ms)?),
            EngineRequest::ListCities => to_value(&crate::sky::CITIES),
            EngineRequest::Sky { start_date, end_date, city_id } => to_value(&self.sky(&start_date, &end_date, city_id.as_deref())?),
            EngineRequest::RunLate { date, after_minute, delta_min, view_tz, preview } => {
                to_value(&self.run_late(&date, after_minute, delta_min, &view_tz, preview, now_ms)?)
            }
            EngineRequest::TaskBuckets { view_tz } => to_value(&self.task_buckets(&view_tz, now_ms)?),
            EngineRequest::SearchLog { query, view_tz, limit } => to_value(&self.life_log(&query, &view_tz, limit, now_ms)?),
            EngineRequest::ListUnreadable => to_value(&self.unreadable_items()),
            EngineRequest::ListTrash => to_value(&self.list_trash(now_ms)),
            EngineRequest::PurgeTrash { all, trash_id } => to_value(&self.purge_trash(all, trash_id.as_deref(), now_ms)?),
            EngineRequest::ListTemplates => to_value(&self.templates()),
            EngineRequest::TemplateFromItem { item } => to_value(&ItemTemplate::of(&item)),
            EngineRequest::DuplicateItem { item, new_id } => to_value(&self.duplicate(&item, new_id)),
            EngineRequest::DuplicateTo { item, new_id, date, start_min, view_tz } => {
                to_value(&self.duplicate_to(&item, new_id, &date, start_min, &view_tz)?)
            }
            EngineRequest::TripText { id, view_tz, format } => to_value(&self.trip_text(&id, &view_tz, format, now_ms)?),
            EngineRequest::ProjectYear { year, view_tz, calendar_ids } => {
                to_value(&self.project_year(year, &view_tz, calendar_ids.as_deref())?)
            }
            EngineRequest::Insights { start_date, end_date, view_tz } => to_value(&self.insights(&start_date, &end_date, &view_tz)?),
            EngineRequest::SkyLight { date, view_tz, city_id } => to_value(&self.sky_light(&date, &view_tz, city_id.as_deref())?),
            EngineRequest::ImportIcs { text, options } => {
                to_value(&self.import_ics(&text, &options.unwrap_or_default(), now_ms)?)
            }
            EngineRequest::ExportIcs { view_tz, options } => {
                to_value(&self.export_ics(&options, &view_tz, now_ms)?)
            }
            EngineRequest::Undo => to_value(&self.undo(now_ms)),
            EngineRequest::Redo => to_value(&self.redo(now_ms)),
            EngineRequest::FlushDueSync => to_value(&self.flush_due_sync(now_ms)),
            EngineRequest::PendingSyncOperations => to_value(&self.pending_sync_operations()),
            EngineRequest::ExportSnapshot => to_value(&self.export_snapshot()),
            EngineRequest::ExportBackup { view_tz } => to_value(&self.export_backup(&view_tz, now_ms)?),
            EngineRequest::InspectBackup { text, view_tz } => to_value(&Self::inspect_backup(&text, &view_tz)?),
            EngineRequest::RestoreBackup { text, view_tz } => {
                to_value(&self.restore_backup(&text, &view_tz, now_ms)?)
            }
            EngineRequest::GetTravelState => to_value(&self.travel_state()),
            EngineRequest::PlanTravelRequests {
                start_date,
                end_date,
                view_tz,
                force_item_id,
            } => to_value(&self.plan_travel_requests_tracked_with(
                &start_date,
                &end_date,
                &view_tz,
                now_ms,
                force_item_id.as_deref(),
            )?),
            EngineRequest::ApplyTravelEstimates {
                estimates,
                record_history,
            } => to_value(&self.apply_travel_estimates(estimates, record_history, now_ms)?),
            EngineRequest::RefreshDemoTravel { start_date, end_date, view_tz } => {
                to_value(&self.refresh_demo_travel(&start_date, &end_date, &view_tz, now_ms)?)
            }
            EngineRequest::SetDeviceCalendars { calendars, events } => {
                to_value(&self.set_device_calendars(calendars, events)?)
            }
            EngineRequest::CloudStatus => to_value(&self.cloud_status()),
            EngineRequest::CloudLink { user_id } => to_value(&self.cloud_link(&user_id)?),
            EngineRequest::CloudUnlink => {
                self.cloud_unlink();
                Ok(Value::Null)
            }
            EngineRequest::CloudApply { records, cursor } => to_value(&self.cloud_apply(records, cursor, now_ms)?),
            EngineRequest::CloudPush => to_value(&self.cloud_push(now_ms)),
            EngineRequest::CloudPushed { sent, taken } => to_value(&self.cloud_pushed(sent, &taken)?),
            EngineRequest::CloudResolve { item_id, keep, new_id } => {
                to_value(&self.cloud_resolve(&item_id, keep, &new_id, now_ms)?)
            }
        }
    }

    /// JSON-in / JSON-out convenience over [`TokizoraEngine::dispatch`].
    pub fn dispatch_json(&mut self, request_json: &str, now_ms: i64) -> Result<String, CoreError> {
        let request: EngineRequest = serde_json::from_str(request_json)
            .map_err(|e| CoreError::SerializationError(format!("invalid request: {e}")))?;
        let value = self.dispatch(request, now_ms)?;
        serde_json::to_string(&value).map_err(|e| CoreError::SerializationError(e.to_string()))
    }
}
