//! Backup copies of the whole calendar, kept as plain files the user can see.
//!
//! `backups/` next to the database gets a copy about once a day. An optional folder the user chose
//! (iCloud Drive works) gets the same one. Restoring replaces the SQLite contents in one
//! transaction. The engine only makes and reads the text (`tokizora_core::backup`).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokizora_core::{Backup, Restored, TokizoraEngine};

use crate::clock;
use crate::db;
use crate::error::IpcError;
use crate::state::DesktopState;

/// How many copies stay, in `backups/` and in the chosen folder.
pub const KEEP: usize = 14;
const FOLDER: &str = "backups";
/// What a restore replaced. Its name never matches a copy, so pruning cannot reach it.
const BEFORE_RESTORE: &str = "before-restore.json";
const META_KEY: &str = "backup";
const FIRST_CHECK: Duration = Duration::from_secs(5);
const TICK: Duration = Duration::from_secs(60);
/// A chosen folder that failed is tried again this often, not every tick.
const RETRY_MS: i64 = 60 * 60_000;
/// A copy is a few megabytes at most; anything bigger is not one of ours.
const MAX_COPY_BYTES: u64 = 200 * 1024 * 1024;

/// A copy in `backups/`, as the Restore list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Copy {
    pub name: String,
    /// `2026-12-13` and the minute of that day, as in the name (the view zone when it was made).
    pub date: String,
    pub minute: u16,
}

/// What Settings shows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub folder: Option<String>,
    pub last_copy_ms: Option<i64>,
    /// Why the chosen folder could not be written, in words for the user.
    pub last_error: Option<String>,
}

/// What the last restore replaced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Replaced {
    pub text: String,
    pub created_ms: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Stored {
    folder: Option<String>,
    last_copy_ms: Option<i64>,
    last_error: Option<String>,
    last_try_ms: Option<i64>,
}

impl Stored {
    fn load(conn: &Connection) -> Result<Self, IpcError> {
        let raw: Option<String> =
            conn.query_row("SELECT value FROM meta WHERE key = ?1", [META_KEY], |row| row.get(0)).optional()?;
        // A damaged note must never stop the copies.
        Ok(raw.and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default())
    }

    fn save(&self, conn: &Connection) -> Result<(), IpcError> {
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (META_KEY, serde_json::to_string(self)?),
        )?;
        Ok(())
    }

    fn status(&self) -> BackupStatus {
        BackupStatus { folder: self.folder.clone(), last_copy_ms: self.last_copy_ms, last_error: self.last_error.clone() }
    }
}

/// `Tokizora 2026-12-13 1830.json`, digits only, nothing before or after: the one name pattern that
/// is ever listed, read or deleted. Returns the date and the minute of the day.
pub fn parse_name(name: &str) -> Option<(String, u16)> {
    let rest = name.strip_prefix("Tokizora ")?.strip_suffix(".json")?;
    let b = rest.as_bytes();
    // Slicing below must never cut a multi-byte character.
    if !rest.is_ascii() || b.len() != 15 || b[4] != b'-' || b[7] != b'-' || b[10] != b' ' {
        return None;
    }
    let number = |from: usize, to: usize| -> Option<u16> {
        let digits = &rest[from..to];
        digits.bytes().all(|c| c.is_ascii_digit()).then(|| digits.parse().ok()).flatten()
    };
    let (month, day, hour, minute) = (number(5, 7)?, number(8, 10)?, number(11, 13)?, number(13, 15)?);
    number(0, 4)?;
    ((1..=12).contains(&month) && (1..=31).contains(&day) && hour < 24 && minute < 60)
        .then(|| (rest[..10].to_string(), hour * 60 + minute))
}

/// Our copies in a folder, newest first. Regular files only: a link or a folder of that name is not one.
pub fn list(dir: &Path) -> Vec<Copy> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut copies: Vec<Copy> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let (date, minute) = parse_name(&name)?;
            Some(Copy { name, date, minute })
        })
        .collect();
    copies.sort_by(|a, b| b.name.cmp(&a.name));
    copies
}

/// Deletes all but the newest [`KEEP`] copies. Anything else in the folder is left alone.
pub fn prune(dir: &Path) {
    for old in list(dir).into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(dir.join(old.name));
    }
}

/// Written under another name, synced, then renamed: a crash leaves the old file or the whole new one.
fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    let temp = dir.join(format!(".{name}.tmp"));
    let result = (|| {
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&temp, dir.join(name))
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result
}

fn local_date(ms: i64, tz: &str) -> Result<String, IpcError> {
    jiff::Timestamp::from_millisecond(ms)
        .and_then(|t| t.in_tz(tz))
        .map(|z| z.date().to_string())
        .map_err(|e| IpcError::new("invalidTimestamp", e.to_string()))
}

fn folder_name(path: &str) -> String {
    Path::new(path).file_name().map_or_else(|| path.to_string(), |n| n.to_string_lossy().into_owned())
}

fn folder_failed(path: &str) -> String {
    format!(
        "Couldn’t save to “{}”. Check that the folder is still there, or choose another. A copy is still kept on this Mac.",
        folder_name(path)
    )
}

impl DesktopState {
    fn data_dir(&self) -> Result<&Path, IpcError> {
        self.data_dir.as_deref().ok_or_else(|| IpcError::invalid_argument("Backups need the calendar to be stored on disk."))
    }

    fn backup_dir(&self) -> Result<PathBuf, IpcError> {
        Ok(self.data_dir()?.join(FOLDER))
    }

    fn stored_and_zone(&self) -> Result<(Stored, String), IpcError> {
        let conn = self.db.lock().map_err(IpcError::poisoned)?;
        Ok((Stored::load(&conn)?, db::get_preferences(&conn)?.view_tz))
    }

    /// The engine is locked only while the text is made. `None` for an empty calendar: an empty copy
    /// would push a good one out.
    fn export_for_backup(&self, view_tz: &str, now_ms: i64) -> Result<Option<Backup>, IpcError> {
        let engine = self.engine.read().map_err(IpcError::poisoned)?;
        if engine.list_items().is_empty() && engine.stored_layers().is_empty() {
            return Ok(None);
        }
        Ok(Some(engine.export_backup(view_tz, now_ms)?))
    }

    fn lock_backups(&self) -> Result<std::sync::MutexGuard<'_, ()>, IpcError> {
        self.backup_lock.lock().map_err(IpcError::poisoned)
    }

    /// Writes one copy to `backups/` and/or the chosen folder and stores what happened: a failure of
    /// either is kept in `last_error` for Settings. A failure of `backups/` is also returned.
    fn write_copies(
        &self,
        stored: &mut Stored,
        backup: &Backup,
        now_ms: i64,
        local: bool,
        folder: bool,
    ) -> Result<(), IpcError> {
        let mut result = Ok(());
        let mut failure = None;
        stored.last_try_ms = Some(now_ms);
        if local {
            let dir = self.backup_dir()?;
            let written = std::fs::create_dir_all(&dir)
                .and_then(|()| write_atomic(&dir, &backup.file_name, backup.text.as_bytes()));
            match written {
                Ok(()) => {
                    prune(&dir);
                    stored.last_copy_ms = Some(now_ms);
                }
                Err(e) => {
                    failure = Some("Couldn’t save today’s copy on this Mac. Check that there is free space.".to_string());
                    result = Err(IpcError::storage(format!("couldn’t save a copy on this Mac: {e}")));
                }
            }
        }
        if let (true, Some(path)) = (folder, stored.folder.clone()) {
            let target = Path::new(&path);
            // The folder is never created: one that vanished must show as a failure.
            let written = if target.is_dir() {
                write_atomic(target, &backup.file_name, backup.text.as_bytes())
            } else {
                Err(std::io::Error::from(std::io::ErrorKind::NotFound))
            };
            match written {
                Ok(()) => {
                    prune(target);
                    stored.last_copy_ms = Some(now_ms);
                }
                Err(e) => {
                    eprintln!("tokizora: backup folder {path}: {e}");
                    failure.get_or_insert_with(|| folder_failed(&path));
                }
            }
        }
        stored.last_error = failure;
        let conn = self.db.lock().map_err(IpcError::poisoned)?;
        stored.save(&conn)?;
        result
    }

    pub fn backup_status_inner(&self) -> Result<BackupStatus, IpcError> {
        let conn = self.db.lock().map_err(IpcError::poisoned)?;
        Ok(Stored::load(&conn)?.status())
    }

    /// The daily check: a copy when none carries today's date, and a retry of a failed chosen folder.
    pub fn backup_tick_inner(&self, now_ms: i64) -> Result<(), IpcError> {
        let _guard = self.lock_backups()?;
        let dir = self.backup_dir()?;
        let (mut stored, view_tz) = self.stored_and_zone()?;
        let today = local_date(now_ms, &view_tz)?;
        let has_today = list(&dir).iter().any(|c| c.date == today);
        // After a failure, anything is tried again about hourly, not every minute.
        let failed = stored.last_error.is_some();
        if failed && stored.last_try_ms.is_some_and(|at| at <= now_ms && now_ms - at < RETRY_MS) {
            return Ok(());
        }
        if has_today && !failed {
            return Ok(());
        }
        let Some(backup) = self.export_for_backup(&view_tz, now_ms)? else { return Ok(()) };
        self.write_copies(&mut stored, &backup, now_ms, !has_today, true)
    }

    /// Back up now: `backups/` and the chosen folder, which is tried at once whatever happened before.
    pub fn backup_now_inner(&self, now_ms: i64) -> Result<BackupStatus, IpcError> {
        let _guard = self.lock_backups()?;
        self.backup_dir()?;
        let (mut stored, view_tz) = self.stored_and_zone()?;
        let Some(backup) = self.export_for_backup(&view_tz, now_ms)? else {
            return Err(IpcError::invalid_argument("There is nothing to back up yet."));
        };
        self.write_copies(&mut stored, &backup, now_ms, true, true)?;
        Ok(stored.status())
    }

    /// Chooses the folder and makes a copy there at once. A folder that cannot be written is still
    /// remembered, with the reason, so Settings can say what to do.
    pub fn set_backup_folder_inner(&self, folder: &Path, now_ms: i64) -> Result<BackupStatus, IpcError> {
        let _guard = self.lock_backups()?;
        let path = folder.to_str().ok_or_else(|| IpcError::invalid_argument("That folder’s name can’t be used."))?;
        let (mut stored, view_tz) = self.stored_and_zone()?;
        stored.folder = Some(path.to_string());
        stored.last_error = None;
        stored.last_try_ms = None;
        match self.export_for_backup(&view_tz, now_ms)? {
            Some(backup) => self.write_copies(&mut stored, &backup, now_ms, false, true)?,
            None => stored.save(&*self.db.lock().map_err(IpcError::poisoned)?)?,
        }
        Ok(stored.status())
    }

    pub fn stop_backup_folder_inner(&self) -> Result<BackupStatus, IpcError> {
        let _guard = self.lock_backups()?;
        let (mut stored, _) = self.stored_and_zone()?;
        stored.folder = None;
        stored.last_error = None;
        stored.last_try_ms = None;
        stored.save(&*self.db.lock().map_err(IpcError::poisoned)?)?;
        Ok(stored.status())
    }

    pub fn list_backups_inner(&self) -> Result<Vec<Copy>, IpcError> {
        Ok(list(&self.backup_dir()?))
    }

    /// The text of one of our copies. The page names it; it never gives a path.
    pub fn read_backup_inner(&self, name: &str) -> Result<String, IpcError> {
        if parse_name(name).is_none() {
            return Err(IpcError::invalid_argument("That is not one of Tokizora’s backup copies."));
        }
        let path = self.backup_dir()?.join(name);
        let unreadable = |e: std::io::Error| IpcError::storage(format!("couldn’t read {name}: {e}"));
        let meta = std::fs::symlink_metadata(&path).map_err(unreadable)?;
        if !meta.is_file() || meta.len() > MAX_COPY_BYTES {
            return Err(IpcError::invalid_argument("That is not one of Tokizora’s backup copies."));
        }
        String::from_utf8(std::fs::read(&path).map_err(unreadable)?)
            .map_err(|_| IpcError::invalid_argument("The copy is damaged."))
    }

    /// Replaces the whole calendar. What it replaces is kept in `before-restore.json` first, and any
    /// failure puts everything back as it was: engine, database and the earlier file.
    pub fn restore_backup_inner(&self, text: &str, view_tz: &str, now_ms: i64) -> Result<Restored, IpcError> {
        let dir = self.data_dir()?;
        let mut engine = self.engine.write().map_err(IpcError::poisoned)?;
        let mut next = engine.clone();
        let restored = next.restore_backup(text, view_tz, now_ms)?;
        let file = dir.join(BEFORE_RESTORE);
        let earlier = std::fs::read(&file).ok();
        if let Some(kept) = &restored.replaced {
            write_atomic(dir, BEFORE_RESTORE, kept.text.as_bytes()).map_err(|e| {
                IpcError::new(
                    "serializationError",
                    format!("Couldn’t keep your current calendar first, so nothing was changed. ({e})"),
                )
            })?;
        }
        let saved = {
            let mut conn = self.db.lock().map_err(IpcError::poisoned)?;
            db::restore_all(&mut conn, &next, now_ms)
        };
        if let Err(err) = saved {
            if restored.replaced.is_some() {
                let _ = match earlier {
                    Some(bytes) => write_atomic(dir, BEFORE_RESTORE, &bytes),
                    None => std::fs::remove_file(&file),
                };
            }
            return Err(err);
        }
        *engine = next;
        Ok(restored)
    }

    /// What the last restore replaced, for Bring back. `None` when nothing was kept or it cannot be read.
    pub fn replaced_backup_inner(&self) -> Result<Option<Replaced>, IpcError> {
        let Ok(bytes) = std::fs::read(self.data_dir()?.join(BEFORE_RESTORE)) else { return Ok(None) };
        let Ok(text) = String::from_utf8(bytes) else { return Ok(None) };
        Ok(TokizoraEngine::inspect_backup(&text, "UTC").ok().map(|s| Replaced { text, created_ms: s.created_ms }))
    }

    pub fn is_new_database_inner(&self) -> Result<bool, IpcError> {
        db::is_new_database(&*self.db.lock().map_err(IpcError::poisoned)?)
    }
}

/// The daily copy: checked soon after the start, then about every minute. The file work runs off the
/// window's thread.
pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            let handle = app.clone();
            let done = tauri::async_runtime::spawn_blocking(move || {
                let Some(state) = handle.try_state::<DesktopState>() else { return };
                if let Err(err) = state.backup_tick_inner(clock::now_ms()) {
                    eprintln!("tokizora: backup failed: {err}");
                }
            })
            .await;
            if done.is_err() {
                eprintln!("tokizora: backup check stopped unexpectedly");
            }
            tokio::time::sleep(TICK).await;
        }
    });
}

/// Asks for a folder with the system's own window. The answer comes from its completion handler, on
/// the main thread: no nested modal loop. `None` when the user cancels.
#[cfg(target_os = "macos")]
pub async fn pick_folder(app: &AppHandle) -> Result<Option<PathBuf>, IpcError> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponse, NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::NSString;

    let (send, answer) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = send.send(None);
            return;
        };
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseFiles(false);
        panel.setCanChooseDirectories(true);
        panel.setCanCreateDirectories(true);
        panel.setAllowsMultipleSelection(false);
        panel.setPrompt(Some(&NSString::from_str("Choose")));
        panel.setMessage(Some(&NSString::from_str("Choose where Tokizora keeps copies of your calendar.")));
        let send = std::sync::Mutex::new(Some(send));
        let shown = panel.clone();
        let done = RcBlock::new(move |response: NSModalResponse| {
            let path = (response == NSModalResponseOK)
                .then(|| shown.URL().and_then(|url| url.path()).map(|p| PathBuf::from(p.to_string())))
                .flatten();
            if let Some(send) = send.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = send.send(path);
            }
        });
        panel.beginWithCompletionHandler(&done);
    })
    .map_err(|e| IpcError::new("unavailable", format!("Couldn’t open the folder window: {e}")))?;
    answer.await.map_err(|_| IpcError::new("unavailable", "The folder window closed unexpectedly."))
}

#[cfg(not(target_os = "macos"))]
pub async fn pick_folder(_app: &AppHandle) -> Result<Option<PathBuf>, IpcError> {
    Err(IpcError::new("unavailable", "Choosing a folder isn’t available on this system."))
}

#[cfg(test)]
mod tests {
    use super::parse_name;

    #[test]
    fn only_the_exact_pattern_counts() {
        assert_eq!(parse_name("Tokizora 2026-12-13 1830.json"), Some(("2026-12-13".into(), 1110)));
        for name in [
            "Tokizora 2026-12-13 1830.json.bak",
            "Tokizora 2026-12-13 183.json",
            "Tokizora 2026-12-13 18300.json",
            "tokizora 2026-12-13 1830.json",
            "Tokizora 2026-12-13  830.json",
            "Tokizora 2026-12-1a 1830.json",
            "Tokizora 2026-12-13 2460.json",
            "Tokizora 2026-13-13 1830.json",
            "Tokizora 2026-12-13 １８３０.json",
            "Tokizora 2026-12-13 1é0.json",
            "Tokizora 2026-12-1é 130.json",
            "Tokizora 2026-1é-13 1830.json",
            " Tokizora 2026-12-13 1830.json",
            "before-restore.json",
            "Tokizora 2026-12-13 1830.JSON",
        ] {
            assert_eq!(parse_name(name), None, "{name}");
        }
    }
}
