//! Tasks without a time: the weeks and months they are meant for, and the ones that come back some
//! days after they are done.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::{require_writable, TokizoraEngine, Working};
use crate::model::{Bucket, BucketSpan, CalendarItem, CoreError, SyncState, TimeMode, WeekStart};

/// Unscheduled items by when they are meant to happen. What was done stays in its list until the
/// week or month is over.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskBuckets {
    /// Also what was left over from earlier weeks.
    pub this_week: Vec<CalendarItem>,
    pub this_month: Vec<CalendarItem>,
    /// Meant for a later week or month, soonest first.
    pub later: Vec<CalendarItem>,
    /// No week or month.
    pub someday: Vec<CalendarItem>,
}

fn today(now_ms: i64, tz: &TimeZone) -> Result<Date, CoreError> {
    let at = Timestamp::from_millisecond(now_ms).map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?;
    Ok(at.to_zoned(tz.clone()).date())
}

/// First day of the week or month with `day` in it.
fn start_of(span: BucketSpan, day: Date, week_start: WeekStart) -> Date {
    match span {
        BucketSpan::Week => week_start.week_of(day),
        BucketSpan::Month => day.first_of_month(),
    }
}

impl TokizoraEngine {
    pub fn task_buckets(&self, view_tz: &str, now_ms: i64) -> Result<TaskBuckets, CoreError> {
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let today = today(now_ms, &tz)?;
        let week_start = self.week_start();
        let mut out = TaskBuckets::default();
        let mut later: Vec<(Date, CalendarItem)> = Vec::new();
        for item in self.list_unscheduled() {
            let Some((span, from)) = item.bucket.as_ref().and_then(|b| Some((b.span, b.from.parse::<Date>().ok()?))) else {
                out.someday.push(item);
                continue;
            };
            let (current, meant) = (start_of(span, today, week_start), start_of(span, from, week_start));
            let done_at = item.completed_at.as_deref().and_then(|t| t.parse::<Timestamp>().ok());
            let done_on = done_at.map_or(meant, |t| t.to_zoned(tz.clone()).date());
            if item.is_completed && start_of(span, done_on, week_start) < current {
                continue;
            }
            if meant > current {
                later.push((meant, item));
            } else if span == BucketSpan::Week {
                out.this_week.push(item);
            } else {
                out.this_month.push(item);
            }
        }
        later.sort_by_key(|(meant, _)| *meant);
        out.later = later.into_iter().map(|(_, item)| item).collect();
        for list in [&mut out.this_week, &mut out.this_month, &mut out.someday] {
            list.sort_by_key(|i| i.is_completed);
        }
        Ok(out)
    }
}

/// Takes an item off its time and into this week or month, or out of any.
pub(crate) fn set_bucket(
    w: &mut Working,
    item_id: String,
    span: Option<BucketSpan>,
    view_tz: &str,
) -> Result<(String, Vec<String>), CoreError> {
    let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let from = today(w.now_ms, &tz)?.to_string();
    let item = w.items.iter_mut().find(|i| i.id == item_id).ok_or_else(|| CoreError::ItemNotFound(item_id.clone()))?;
    require_writable(&w.layers, &item.calendar_id)?;
    if item.rrule.is_some() || item.recurrence_master_id.is_some() {
        return Err(CoreError::InvalidRecurrenceRule("a repeating item needs its days".to_string()));
    }
    item.time_mode = TimeMode::Unscheduled;
    item.bucket = span.map(|span| Bucket { span, from });
    item.sync_state = crate::commands::dirty_sync_state(item.sync_state);
    let place = match span {
        Some(BucketSpan::Week) => "this week",
        Some(BucketSpan::Month) => "this month",
        None => "someday",
    };
    Ok((format!("Move \"{}\" to {place}", item.title), vec![item_id]))
}

/// After a change: notes when things were ticked off, and brings back those that repeat after it.
pub(crate) fn follow_completions(w: &mut Working, before: &[CalendarItem], affected: &mut Vec<String>) -> Result<(), CoreError> {
    let was_done = |id: &str| before.iter().find(|i| i.id == id).map(|i| i.is_completed);
    for item in w.items.iter_mut().filter(|i| i.is_completed && i.completed_at.is_none() && affected.contains(&i.id)) {
        if was_done(&item.id).is_none() {
            item.completed_at = Timestamp::from_millisecond(w.now_ms).ok().map(|t| t.to_string());
        }
    }
    let turned: Vec<(usize, bool)> = affected
        .iter()
        .filter_map(|id| w.items.iter().position(|i| i.id == *id))
        .filter(|&pos| was_done(&w.items[pos].id).is_some_and(|was| was != w.items[pos].is_completed))
        .map(|pos| (pos, w.items[pos].is_completed))
        .collect();
    let mut gone: Vec<String> = Vec::new();
    for (pos, is_done) in turned {
        let now = Timestamp::from_millisecond(w.now_ms).map_err(|e| CoreError::InvalidTimestamp(format!("{}: {e}", w.now_ms)))?;
        w.items[pos].completed_at = is_done.then(|| now.to_string());
        let Some(days) = w.items[pos].repeat_after_days else { continue };
        let (id, next_id) = (w.items[pos].id.clone(), next_id(&w.items[pos].id));
        if is_done {
            if !w.items.iter().any(|i| i.id == next_id) {
                let next = next_time(&w.items[pos], next_id, days, w.now_ms, w.time_zone.as_deref())?;
                affected.push(next.id.clone());
                w.items.push(next);
            }
        } else if w.items.iter().any(|i| i.id == next_id && !i.is_completed) && id != next_id {
            // Not done after all: the one that was to follow goes again.
            gone.push(next_id);
        }
    }
    w.items.retain(|i| !gone.contains(&i.id));
    affected.extend(gone);
    Ok(())
}

/// `water` is followed by `water~2`, and that by `water~3`.
fn next_id(id: &str) -> String {
    let (root, n) = id.rsplit_once('~').and_then(|(root, n)| Some((root, n.parse::<u32>().ok()?))).unwrap_or((id, 1));
    format!("{root}~{}", n.saturating_add(1))
}

fn next_time(done: &CalendarItem, id: String, days: u16, now_ms: i64, device_tz: Option<&str>) -> Result<CalendarItem, CoreError> {
    let name = done.origin_tz.as_deref().or(device_tz).unwrap_or("UTC");
    let tz = TimeZone::get(name).map_err(|e| CoreError::InvalidTimeZone(format!("{name}: {e}")))?;
    let date = today(now_ms, &tz)?.saturating_add(i64::from(days).days());
    let bad = |e: jiff::Error| CoreError::InvalidDateTime(e.to_string());
    let mut next = CalendarItem {
        id,
        external_id: None,
        ical_uid: None,
        import_source: None,
        is_completed: false,
        completed_at: None,
        sync_state: crate::commands::dirty_sync_state(SyncState::default()),
        ..done.clone()
    };
    for step in &mut next.checklist {
        step.done = false;
    }
    match &mut next.time_mode {
        TimeMode::Unscheduled => {
            let span = done.bucket.as_ref().map_or(BucketSpan::Week, |b| b.span);
            next.bucket = Some(Bucket { span, from: date.to_string() });
        }
        TimeMode::AllDay { start_date, end_date } => {
            let (from, to): (Date, Date) = (start_date.parse().map_err(bad)?, end_date.parse().map_err(bad)?);
            *end_date = date.saturating_add(from.until(to).map_err(bad)?).to_string();
            *start_date = date.to_string();
        }
        TimeMode::FloatingLocal { start_local, end_local, .. } => {
            let (from, to): (DateTime, DateTime) = (start_local.parse().map_err(bad)?, end_local.parse().map_err(bad)?);
            let start = date.to_datetime(from.time());
            let end = start.saturating_add(to.duration_since(from));
            *start_local = start.strftime("%Y-%m-%dT%H:%M:%S").to_string();
            *end_local = end.strftime("%Y-%m-%dT%H:%M:%S").to_string();
        }
        TimeMode::FixedUtc { start_utc, end_utc } => {
            let (from, to): (Timestamp, Timestamp) = (start_utc.parse().map_err(bad)?, end_utc.parse().map_err(bad)?);
            let time = from.to_zoned(tz.clone()).time();
            let start = date.to_datetime(time).to_zoned(tz).map_err(bad)?.timestamp();
            *end_utc = start.saturating_add(to.duration_since(from)).map_err(bad)?.to_string();
            *start_utc = start.to_string();
        }
    }
    Ok(next)
}
