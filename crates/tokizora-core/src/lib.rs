#![forbid(unsafe_code)]

//! Tokizora Core — Pure Rust dual-time, buffer-aware calendar engine (`時空`).

pub mod alerts;
pub mod api;
pub mod backup;
mod busy;
pub mod cloud;
pub mod commands;
pub mod copies;
pub mod countdown;
pub mod day_notes;
pub mod engine;
pub mod find_time;
pub mod holidays;
pub mod insights;
mod history;
pub mod ics;
pub mod ics_export;
pub mod layout;
pub mod life_log;
pub mod locale;
pub mod model;
pub mod paste;
pub mod nlp;
pub mod recurrence;
pub mod run_late;
pub mod search;
pub mod series;
pub mod share_times;
pub mod sky;
pub mod stays;
pub mod tasks;
pub mod templates;
pub mod time;
pub mod trash;
pub mod travel;
pub mod trip;
pub mod unreadable;
pub mod year;

pub use alerts::Alert;
pub use api::EngineRequest;
pub use backup::{Backup, BackupSummary, Restored};
pub use cloud::{
    CloudApplied, CloudChange, CloudConflict, CloudKeep, CloudKind, CloudPush, CloudReceipt, CloudRecord, CloudSnapshot, CloudStatus,
};
pub use commands::*;
pub use countdown::Countdown;
pub use engine::*;
pub use ics::{parse_ics, windows_zone_to_iana, IcsImportSummary, ImportIcsOptions, ImportWarning, ParsedIcs};
pub use find_time::{FindTimeOptions, OpenTime, OtherTime};
pub use ics_export::{ExportIcsOptions, IcsExport};
pub use layout::pack_day_timed_items;
pub use holidays::{holidays, Holiday, HolidayCalendar, HolidayCountry, HOLIDAY_PREFIX};
pub use locale::DeviceLocale;
pub use model::*;
pub use nlp::*;
pub use search::{SearchHit, SearchMatch};
pub use series::{adjust_time, SeriesScope};
pub use share_times::Slot;
pub use templates::{ItemTemplate, TemplateTime};
pub use time::{project_day_items, project_range};
pub use travel::{
    demo_minutes, DemoTravel, TravelApplyResult, TravelAuto, TravelEstimate, TravelEstimateValue, TravelMode, TravelOrigin,
    TravelPlan, TravelRequest, TravelRequestReason, TravelSettings, TravelState,
};
pub use history::MAX_HISTORY_DEPTH;
pub use unreadable::UnreadableItem;
pub use trip::{TripDay, TripEntry, TripPlan};

pub fn core_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
