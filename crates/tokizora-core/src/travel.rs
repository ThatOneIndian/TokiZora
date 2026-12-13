//! Auto travel time (`docs/TRAVEL.md`): personal sidecar model plus the pure request planner.
//!
//! Everything here is host-agnostic: no network, no clock reads beyond the `now_ms` argument.
//! Hosts perform the actual lookups; the core decides *what* to ask and applies the answers.

use std::collections::{BTreeMap, HashMap};

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::model::{CalendarItem, CoreError, TimeMode};
use crate::recurrence::expand_for_visible_range;

/// Maximum minutes an estimate (or any buffer) may carry: one day.
pub const MAX_TRAVEL_MINUTES: u16 = 1440;

const MS_PER_MIN: i64 = 60_000;
const MS_PER_HOUR: i64 = 60 * MS_PER_MIN;
const VIEWPORT_MARGIN_DAYS: i64 = 14;

/// Events starting within this horizon are "live traffic" range.
const NEAR_HORIZON_MS: i64 = 3 * MS_PER_HOUR;
/// Events further away than this are "far".
const FAR_HORIZON_MS: i64 = 24 * MS_PER_HOUR;
/// Max estimate age for events within [`NEAR_HORIZON_MS`].
const NEAR_MAX_AGE_MS: i64 = 30 * MS_PER_MIN;
/// Max estimate age for events further than [`FAR_HORIZON_MS`].
const FAR_MAX_AGE_MS: i64 = 24 * MS_PER_HOUR;
/// Max estimate age for the in-between band (3 h .. 24 h away). The spec leaves this open; 6 h
/// keeps "today's later events" reasonably fresh without re-billing every half hour.
const MID_MAX_AGE_MS: i64 = 6 * MS_PER_HOUR;

/// How the user travels to the event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TravelMode {
    #[default]
    Driving,
    Transit,
    Walking,
    Cycling,
}

impl TravelMode {
    fn as_str(self) -> &'static str {
        match self {
            TravelMode::Driving => "driving",
            TravelMode::Transit => "transit",
            TravelMode::Walking => "walking",
            TravelMode::Cycling => "cycling",
        }
    }
}

/// Engine-level (global, personal, never synced) travel settings.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TravelSettings {
    pub enabled: bool,
    pub default_mode: TravelMode,
    pub home_address: Option<String>,
    pub work_address: Option<String>,
}

impl TravelSettings {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }

    /// Trims addresses; blank ones become `None`.
    pub(crate) fn normalized(mut self) -> Self {
        self.home_address = normalize_address(self.home_address);
        self.work_address = normalize_address(self.work_address);
        self
    }
}

fn normalize_address(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// How "where am I coming from" is resolved for one item.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TravelOrigin {
    /// Previous located event that local day, else home.
    #[default]
    Auto,
    Home,
    Work,
    Custom {
        address: String,
    },
}

/// Latest stored provider answer for one item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelEstimateValue {
    /// Clamped to `0..=1440`.
    pub minutes: u16,
    pub provider: String,
    pub computed_at_ms: i64,
    pub origin_label: String,
    pub input_fingerprint: String,
}

/// Per-item travel sidecar (personal, never pushed to providers or shared calendars).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelPlan {
    #[serde(default)]
    pub mode: TravelMode,
    #[serde(default)]
    pub origin: TravelOrigin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub estimate: Option<TravelEstimateValue>,
}

/// One provider answer handed to `ApplyTravelEstimates`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelEstimate {
    pub item_id: String,
    /// Clamped to `0..=1440` when stored.
    pub minutes: u32,
    pub provider: String,
    pub origin_label: String,
    pub input_fingerprint: String,
    pub computed_at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TravelRequestReason {
    Missing,
    InputsChanged,
    Stale,
}

/// One lookup the host should perform.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelRequest {
    pub item_id: String,
    pub destination: String,
    /// `None` => cannot plan yet (for example `Auto` with no earlier event and no home address).
    pub origin_address: Option<String>,
    pub origin_label: String,
    pub mode: TravelMode,
    pub arrive_by_utc: String,
    pub input_fingerprint: String,
    pub reason: TravelRequestReason,
}

/// Auto travel annotation carried by projected items.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelAuto {
    pub minutes: u16,
    pub provider: String,
    pub origin_label: String,
    /// The inputs changed since the estimate was computed (event moved, location/mode/origin changed).
    pub stale: bool,
}

/// Settings plus per-item plans, for UIs.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelState {
    pub settings: TravelSettings,
    pub plans: BTreeMap<String, TravelPlan>,
}

/// Outcome of `apply_travel_estimates`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelApplyResult {
    pub accepted: Vec<String>,
    /// Ids whose fingerprint no longer matches the current planned request (or that have no plan).
    pub rejected: Vec<String>,
    pub mutation: crate::commands::EngineMutationResult,
}

/// Outcome of `refresh_demo_travel`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoTravel {
    /// Items with a plan whose starting place is unknown ("Add a home address").
    pub no_origin: Vec<String>,
    pub updated: bool,
}

/// Made-up but steady minutes between two places, the same as `mockTravelMinutes` in
/// apps/web/src/travel/MockTravelProvider.ts: walking > transit > cycling > driving.
pub fn demo_minutes(origin: &str, destination: &str, mode: TravelMode) -> u32 {
    let pair = format!("{}|{}", origin.trim(), destination.trim());
    let hash = pair.encode_utf16().fold(0x811c_9dc5_u32, |h, unit| (h ^ u32::from(unit)).wrapping_mul(0x0100_0193));
    let distance = f64::from(1 + hash % 30);
    let (base, per_unit) = match mode {
        TravelMode::Driving => (3.0, 1.2),
        TravelMode::Cycling => (3.0, 3.0),
        TravelMode::Transit => (10.0, 3.5),
        TravelMode::Walking => (8.0, 12.0),
    };
    let minutes = (base + per_unit * distance).round() as u32;
    minutes.clamp(1, u32::from(MAX_TRAVEL_MINUTES))
}

/// Viewport the host last planned for; `ApplyTravelEstimates` re-derives fingerprints from it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TravelWindow {
    pub start_date: String,
    pub end_date: String,
    pub view_tz: String,
}

/// FNV-1a 64-bit, hex. Deterministic across platforms (no `RandomState`).
pub fn fingerprint(origin: Option<&str>, destination: &str, mode: TravelMode, arrive_by: &str) -> String {
    let joined = format!(
        "{}|{}|{}|{}",
        origin.unwrap_or(""),
        destination,
        mode.as_str(),
        arrive_by
    );
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in joined.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Plan key for an item: its own id when it has a plan, else its series master's id.
pub(crate) fn plan_key<'a>(
    plans: &BTreeMap<String, TravelPlan>,
    item: &'a CalendarItem,
) -> Option<&'a str> {
    if plans.contains_key(&item.id) {
        return Some(item.id.as_str());
    }
    item.recurrence_master_id
        .as_deref()
        .filter(|m| plans.contains_key(*m))
}

/// Request for one plan key together with its start instant (for staleness).
#[derive(Debug, Clone)]
pub(crate) struct PlannedRequest {
    pub request: TravelRequest,
    pub start_ms: i64,
    /// Planned for a series (keyed by master id).
    pub is_series: bool,
}

struct Timed<'a> {
    item: &'a CalendarItem,
    start: Timestamp,
    end: Timestamp,
    local_date: Date,
}

fn timed_of<'a>(item: &'a CalendarItem, tz: &TimeZone) -> Option<Timed<'a>> {
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let start: Timestamp = start_utc.trim().parse().ok()?;
            let end: Timestamp = end_utc.trim().parse().ok()?;
            Some(Timed {
                item,
                start,
                end,
                local_date: start.to_zoned(tz.clone()).date(),
            })
        }
        TimeMode::FloatingLocal {
            start_local,
            end_local,
            origin_tz,
        } => {
            let start_dt: jiff::civil::DateTime = start_local.trim().parse().ok()?;
            let end_dt: jiff::civil::DateTime = end_local.trim().parse().ok()?;
            let zone = origin_tz
                .as_deref()
                .and_then(|n| TimeZone::get(n).ok())
                .unwrap_or_else(|| tz.clone());
            Some(Timed {
                item,
                start: start_dt.to_zoned(zone.clone()).ok()?.timestamp(),
                end: end_dt.to_zoned(zone).ok()?.timestamp(),
                local_date: start_dt.date(),
            })
        }
        TimeMode::AllDay { .. } | TimeMode::Unscheduled => None,
    }
}

/// Computes the current request for every planned item in the viewport window, ignoring estimate
/// freshness. Events that already started (`start <= now_ms`) are skipped; series yield only their
/// next upcoming occurrence.
pub(crate) fn compute_requests(
    items: &[CalendarItem],
    settings: &TravelSettings,
    plans: &BTreeMap<String, TravelPlan>,
    start_date: &str,
    end_date: &str,
    view_tz: &str,
    now_ms: i64,
) -> Result<Vec<PlannedRequest>, CoreError> {
    if !settings.enabled || plans.is_empty() {
        return Ok(Vec::new());
    }
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let start: Date = start_date
        .trim()
        .parse()
        .map_err(|e| CoreError::InvalidDate(format!("{start_date}: {e}")))?;
    let end: Date = end_date
        .trim()
        .parse()
        .map_err(|e| CoreError::InvalidDate(format!("{end_date}: {e}")))?;
    let expanded = expand_for_visible_range(items, start, end, view_tz)?;
    let win_start = start
        .checked_add(jiff::Span::new().days(-VIEWPORT_MARGIN_DAYS))
        .map_err(|e| CoreError::InvalidDate(e.to_string()))?;
    let win_end = end
        .checked_add(jiff::Span::new().days(VIEWPORT_MARGIN_DAYS))
        .map_err(|e| CoreError::InvalidDate(e.to_string()))?;

    let timed: Vec<Timed> = expanded
        .iter()
        .filter(|i| !i.is_cancelled)
        .filter_map(|i| timed_of(i, &tz))
        .collect();

    // Best (earliest upcoming) occurrence per plan key.
    let mut chosen: BTreeMap<&str, &Timed> = BTreeMap::new();
    for t in &timed {
        let Some(key) = plan_key(plans, t.item) else {
            continue;
        };
        if t.item.is_completed
            || t.item.location.trim().is_empty()
            || t.local_date < win_start
            || t.local_date > win_end
            || t.start.as_millisecond() <= now_ms
        {
            continue;
        }
        match chosen.get(key) {
            Some(best) if (best.start, &best.item.id) <= (t.start, &t.item.id) => {}
            _ => {
                chosen.insert(key, t);
            }
        }
    }

    let mut out = Vec::with_capacity(chosen.len());
    for (key, t) in chosen {
        let plan = &plans[key];
        let destination = t.item.location.trim().to_string();
        let (origin_address, origin_label) = resolve_origin(plan, settings, t, &timed);
        let arrive_by_utc = t.start.to_string();
        out.push(PlannedRequest {
            request: TravelRequest {
                item_id: key.to_string(),
                input_fingerprint: fingerprint(
                    origin_address.as_deref(),
                    &destination,
                    plan.mode,
                    &arrive_by_utc,
                ),
                destination,
                origin_address,
                origin_label,
                mode: plan.mode,
                arrive_by_utc,
                reason: TravelRequestReason::Missing,
            },
            start_ms: t.start.as_millisecond(),
            is_series: t.item.rrule.is_some() || t.item.recurrence_master_id.is_some(),
        });
    }
    Ok(out)
}

fn resolve_origin(
    plan: &TravelPlan,
    settings: &TravelSettings,
    target: &Timed,
    all: &[Timed],
) -> (Option<String>, String) {
    let home = |hint: bool| match &settings.home_address {
        Some(a) => (Some(a.clone()), "From home".to_string()),
        None if hint => (None, "Add a home address".to_string()),
        None => (None, "From home".to_string()),
    };
    match &plan.origin {
        TravelOrigin::Home => home(true),
        TravelOrigin::Work => match &settings.work_address {
            Some(a) => (Some(a.clone()), "From work".to_string()),
            None => (None, "Add a work address".to_string()),
        },
        TravelOrigin::Custom { address } => {
            let address = address.trim();
            if address.is_empty() {
                (None, "Add an origin address".to_string())
            } else {
                (Some(address.to_string()), format!("From {address}"))
            }
        }
        TravelOrigin::Auto => {
            let prev = all
                .iter()
                .filter(|p| {
                    p.item.id != target.item.id
                        && p.local_date == target.local_date
                        && p.end <= target.start
                        && !p.item.location.trim().is_empty()
                        && !p.item.is_cancelled
                })
                .max_by(|a, b| (a.end, a.start, &b.item.id).cmp(&(b.end, b.start, &a.item.id)));
            match prev {
                Some(p) => (
                    Some(p.item.location.trim().to_string()),
                    format!("From {}", p.item.title),
                ),
                None => home(true),
            }
        }
    }
}

/// Re-request reason for a planned request, or `None` when the stored estimate is fresh.
pub(crate) fn reason_for(
    plan: &TravelPlan,
    planned: &PlannedRequest,
    now_ms: i64,
) -> Option<TravelRequestReason> {
    let Some(est) = &plan.estimate else {
        return Some(TravelRequestReason::Missing);
    };
    if est.input_fingerprint != planned.request.input_fingerprint {
        return Some(TravelRequestReason::InputsChanged);
    }
    let age = now_ms.saturating_sub(est.computed_at_ms);
    let to_start = planned.start_ms.saturating_sub(now_ms);
    let max_age = if to_start <= NEAR_HORIZON_MS {
        NEAR_MAX_AGE_MS
    } else if to_start > FAR_HORIZON_MS {
        FAR_MAX_AGE_MS
    } else {
        MID_MAX_AGE_MS
    };
    (age > max_age).then_some(TravelRequestReason::Stale)
}

/// Public planner: requests the host should perform now.
#[allow(clippy::too_many_arguments)]
pub(crate) fn plan_requests(
    items: &[CalendarItem],
    settings: &TravelSettings,
    plans: &BTreeMap<String, TravelPlan>,
    start_date: &str,
    end_date: &str,
    view_tz: &str,
    now_ms: i64,
    force_item_id: Option<&str>,
) -> Result<Vec<TravelRequest>, CoreError> {
    let planned = compute_requests(items, settings, plans, start_date, end_date, view_tz, now_ms)?;
    Ok(planned
        .into_iter()
        .filter_map(|p| {
            // A user Refresh forces exactly one plan key to be re-requested even when fresh.
            let forced = force_item_id.is_some_and(|f| f == p.request.item_id);
            let reason = reason_for(&plans[&p.request.item_id], &p, now_ms)
                .or(forced.then_some(TravelRequestReason::Stale))?;
            Some(TravelRequest { reason, ..p.request })
        })
        .collect())
}

/// Expected fingerprint per non-series plan key, for the projection `stale` flag (clock-free).
pub(crate) fn expected_fingerprints(
    items: &[CalendarItem],
    settings: &TravelSettings,
    plans: &BTreeMap<String, TravelPlan>,
    start_date: &str,
    end_date: &str,
    view_tz: &str,
) -> HashMap<String, String> {
    compute_requests(items, settings, plans, start_date, end_date, view_tz, i64::MIN)
        .unwrap_or_default()
        .into_iter()
        .filter(|p| !p.is_series)
        .map(|p| (p.request.item_id, p.request.input_fingerprint))
        .collect()
}

pub(crate) fn clamp_minutes(minutes: u32) -> u16 {
    minutes.min(u32::from(MAX_TRAVEL_MINUTES)) as u16
}

/// Lenient snapshot field: unreadable settings fall back to defaults instead of failing the load.
pub(crate) fn lenient_settings<'de, D>(d: D) -> Result<TravelSettings, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// Lenient snapshot field: unreadable plan entries are dropped one by one (the calendar itself
/// must stay loadable when this personal sidecar data is damaged).
pub(crate) fn lenient_plans<'de, D>(d: D) -> Result<BTreeMap<String, TravelPlan>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(d)?;
    let serde_json::Value::Object(map) = value else {
        return Ok(BTreeMap::new());
    };
    Ok(map
        .into_iter()
        .filter_map(|(k, v)| serde_json::from_value::<TravelPlan>(v).ok().map(|p| (k, p)))
        .collect())
}
