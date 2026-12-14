//! "Duplicate to…": a copy on another day, or at another time.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};

use crate::engine::TokizoraEngine;
use crate::model::{CalendarItem, CoreError, TimeMode};

/// Length of something without one that is put at a time.
const DEFAULT_MIN: i64 = 60;

impl TokizoraEngine {
    /// A copy on `date`, at `start_min` minutes past midnight or else at its own time of day. An
    /// all-day item stays all-day; something undated becomes all-day, or an hour at `start_min`. For
    /// a `createItem` command.
    pub fn duplicate_to(
        &self,
        item: &CalendarItem,
        new_id: String,
        date: &str,
        start_min: Option<u16>,
        view_tz: &str,
    ) -> Result<CalendarItem, CoreError> {
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let day: Date = date.trim().parse().map_err(|e| CoreError::InvalidDate(format!("{date}: {e}")))?;
        let bad = |e: jiff::Error| CoreError::InvalidDateTime(e.to_string());
        let start_of = |own: DateTime| day.to_datetime(own.time());
        let asked = match start_min {
            Some(m) if m >= 1440 => return Err(CoreError::InvalidDateTime(format!("{m} minutes past midnight"))),
            m => m.map(|m| day.at(0, 0, 0, 0).saturating_add(i64::from(m).minutes())),
        };
        let instant = |at: DateTime| at.to_zoned(tz.clone()).map(|z| z.timestamp()).map_err(bad);
        let mut copy = self.duplicate(item, new_id);
        copy.bucket = None;
        copy.time_mode = match &item.time_mode {
            TimeMode::AllDay { start_date, end_date } => {
                let (from, to): (Date, Date) = (start_date.parse().map_err(bad)?, end_date.parse().map_err(bad)?);
                TimeMode::AllDay { start_date: day.to_string(), end_date: day.saturating_add(from.until(to).map_err(bad)?).to_string() }
            }
            TimeMode::FloatingLocal { start_local, end_local, origin_tz } => {
                let (from, to): (DateTime, DateTime) = (start_local.parse().map_err(bad)?, end_local.parse().map_err(bad)?);
                let start = asked.unwrap_or_else(|| start_of(from));
                let text = |at: DateTime| at.strftime("%Y-%m-%dT%H:%M:%S").to_string();
                TimeMode::FloatingLocal {
                    start_local: text(start),
                    end_local: text(start.saturating_add(to.duration_since(from))),
                    origin_tz: origin_tz.clone(),
                }
            }
            TimeMode::FixedUtc { start_utc, end_utc } => {
                let (from, to): (Timestamp, Timestamp) = (start_utc.parse().map_err(bad)?, end_utc.parse().map_err(bad)?);
                let start = instant(asked.unwrap_or_else(|| start_of(from.to_zoned(tz.clone()).datetime())))?;
                let end = start.checked_add(to.duration_since(from)).map_err(bad)?;
                TimeMode::FixedUtc { start_utc: start.to_string(), end_utc: end.to_string() }
            }
            TimeMode::Unscheduled => match asked {
                Some(at) => {
                    let start = instant(at)?;
                    let end = start.checked_add(DEFAULT_MIN.minutes()).map_err(bad)?;
                    TimeMode::FixedUtc { start_utc: start.to_string(), end_utc: end.to_string() }
                }
                None => TimeMode::AllDay { start_date: day.to_string(), end_date: day.to_string() },
            },
        };
        Ok(copy)
    }
}
