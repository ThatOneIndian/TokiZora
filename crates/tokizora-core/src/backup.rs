//! One file that holds everything, and reading it back on any of the apps.
//!
//! The file is JSON: the engine snapshot with a name and a version around it. Hosts choose where it
//! goes; the engine only makes and reads the text.

use std::collections::HashSet;

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::commands::EngineSnapshot;
use crate::engine::TokizoraEngine;
use crate::model::{CalendarItem, CoreError, ItemKind, TimeMode};

const FORMAT: &str = "tokizora-backup";
/// Goes up when an older app could no longer read the file without losing something.
const VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupFile {
    format: String,
    version: u32,
    created_ms: i64,
    snapshot: EngineSnapshot,
}

/// A backup, ready to be written to a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    /// `Tokizora 2026-12-13 0930.json`: sorts by age, and two in a day do not collide.
    pub file_name: String,
    pub text: String,
    pub summary: BackupSummary,
}

/// What is in a backup, to show before it replaces anything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    /// When it was made; `None` for a bare snapshot.
    pub created_ms: Option<i64>,
    /// Events and trips; a repeating one counts once.
    pub event_count: usize,
    /// Tasks and drafts.
    pub task_count: usize,
    pub calendar_count: usize,
    /// First and last day with something on it, in the view zone. A repeating item counts with its
    /// first day.
    pub first_date: Option<String>,
    pub last_date: Option<String>,
}

/// After a restore: what came in and, as a backup of its own, what it replaced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub summary: BackupSummary,
    /// To be kept as a file. `None` when there was nothing to replace.
    pub replaced: Option<Backup>,
}

impl TokizoraEngine {
    /// Everything that is stored, as one file. The sync queue stays behind: it belongs to this device.
    pub fn export_backup(&self, view_tz: &str, now_ms: i64) -> Result<Backup, CoreError> {
        let tz = zone(view_tz)?;
        let snapshot = EngineSnapshot { pending_sync: Vec::new(), cloud: None, ..self.export_snapshot() };
        let summary = summarize(&snapshot, Some(now_ms), &tz);
        let at = Timestamp::from_millisecond(now_ms)
            .map_err(|e| CoreError::InvalidTimestamp(format!("{now_ms}: {e}")))?
            .to_zoned(tz);
        let file = BackupFile { format: FORMAT.to_string(), version: VERSION, created_ms: now_ms, snapshot };
        Ok(Backup {
            file_name: at.strftime("Tokizora %Y-%m-%d %H%M.json").to_string(),
            text: serde_json::to_string(&file).map_err(|e| CoreError::SerializationError(e.to_string()))?,
            summary,
        })
    }

    /// Says what is in a backup. Changes nothing.
    pub fn inspect_backup(text: &str, view_tz: &str) -> Result<BackupSummary, CoreError> {
        let (snapshot, created_ms) = read(text)?;
        Ok(summarize(&snapshot, created_ms, &zone(view_tz)?))
    }

    /// Replaces everything stored with the backup. Undo does not reach back across it; what was there
    /// comes back as [`Restored::replaced`]. On an error nothing changes.
    pub fn restore_backup(&mut self, text: &str, view_tz: &str, now_ms: i64) -> Result<Restored, CoreError> {
        let (snapshot, created_ms) = read(text)?;
        let summary = summarize(&snapshot, created_ms, &zone(view_tz)?);
        let is_empty = self.list_items().is_empty() && self.stored_layers().is_empty() && self.templates().is_empty() && self.day_notes().is_empty();
        let replaced = if is_empty { None } else { Some(self.export_backup(view_tz, now_ms)?) };
        self.replace_stored(snapshot);
        Ok(Restored { summary, replaced })
    }
}

fn zone(view_tz: &str) -> Result<TimeZone, CoreError> {
    TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))
}

/// The snapshot in a backup, or in the bare snapshot files the apps put aside themselves.
fn read(text: &str) -> Result<(EngineSnapshot, Option<i64>), CoreError> {
    let bad = |why: &str| CoreError::InvalidBackup(why.to_string());
    let json: serde_json::Value =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| bad("this is not a Tokizora backup"))?;
    let (snapshot, created_ms) = if json["format"] == FORMAT {
        match json["version"].as_u64() {
            Some(v) if v > u64::from(VERSION) => {
                return Err(bad("this backup was made by a newer version of Tokizora"));
            }
            Some(_) => {}
            None => return Err(bad("the backup is damaged")),
        }
        (json["snapshot"].clone(), json["createdMs"].as_i64())
    } else if json["items"].is_array() && json["version"].as_u64().is_none_or(|v| v == 1) {
        (json, None)
    } else {
        return Err(bad("this is not a Tokizora backup"));
    };
    if !snapshot["items"].is_array() {
        return Err(bad("the backup is damaged"));
    }
    let mut snapshot: EngineSnapshot =
        serde_json::from_value(snapshot).map_err(|_| bad("the backup is damaged"))?;
    let mut seen = HashSet::new();
    if !snapshot.items.iter().all(|i| !i.id.trim().is_empty() && seen.insert(i.id.as_str())) {
        return Err(bad("the backup is damaged: two items share an id"));
    }
    snapshot.pending_sync.clear();
    snapshot.cloud = None;
    Ok((snapshot, created_ms))
}

fn summarize(snapshot: &EngineSnapshot, created_ms: Option<i64>, tz: &TimeZone) -> BackupSummary {
    // A changed day of a series is part of the series.
    let items: Vec<&CalendarItem> =
        snapshot.items.iter().filter(|i| !i.is_cancelled && i.recurrence_master_id.is_none()).collect();
    let is_task = |i: &CalendarItem| matches!(i.kind, ItemKind::Task | ItemKind::TbdDraft);
    let calendars: HashSet<&str> = snapshot
        .layers
        .iter()
        .map(|l| l.id.as_str())
        .chain(snapshot.items.iter().map(|i| i.calendar_id.as_str()))
        .collect();
    let days: Vec<(Date, Date)> = items.iter().filter_map(|i| span(i, tz)).collect();
    BackupSummary {
        created_ms,
        event_count: items.iter().filter(|i| !is_task(i)).count(),
        task_count: items.iter().filter(|i| is_task(i)).count(),
        calendar_count: calendars.len(),
        first_date: days.iter().map(|d| d.0).min().map(|d| d.to_string()),
        last_date: days.iter().map(|d| d.1).max().map(|d| d.to_string()),
    }
}

fn span(item: &CalendarItem, tz: &TimeZone) -> Option<(Date, Date)> {
    let instant = |s: &str| s.parse::<Timestamp>().ok().map(|t| t.to_zoned(tz.clone()).date());
    let clock = |s: &str| s.parse::<jiff::civil::DateTime>().ok().map(|t| t.date());
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => instant(start_utc).zip(instant(end_utc)),
        TimeMode::FloatingLocal { start_local, end_local, .. } => clock(start_local).zip(clock(end_local)),
        TimeMode::AllDay { start_date, end_date } => start_date.parse().ok().zip(end_date.parse().ok()),
        TimeMode::Unscheduled => None,
    }
}
