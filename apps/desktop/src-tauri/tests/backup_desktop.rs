//! The Mac's backups against real files in temp folders and a real SQLite file that is reopened.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::{json, Value};
use tokizora_core::{CalendarItem, Command, EngineSnapshot, TokizoraEngine};
use tokizora_desktop_lib::backup::{self, KEEP};
use tokizora_desktop_lib::db::{self, UserPreferencesPatch};
use tokizora_desktop_lib::state::DesktopState;

/// 2026-12-13 18:30 in Tokyo.
const NOW: i64 = 1_797_154_200_000;
const DAY: i64 = 86_400_000;
const HOUR: i64 = 3_600_000;
const TZ: &str = "Asia/Tokyo";
/// The same file the web tests use: every field of every stored type.
const FULL: &str = include_str!("../../../web/src/__tests__/fixtures/backup-full.json");

fn folder(tag: &str) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("tokizora-backup-{}-{}-{tag}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(dir: &Path) -> DesktopState {
    let state = DesktopState::from_connection_default(db::open_db(&dir.join("tokizora.db")).unwrap()).unwrap();
    state
        .update_preferences_inner(UserPreferencesPatch { view_tz: Some(TZ.into()), ..Default::default() })
        .unwrap();
    state
}

fn fill(state: &DesktopState) {
    let snapshot: EngineSnapshot = serde_json::from_str(FULL).unwrap();
    state.load_snapshot_inner(snapshot, NOW).unwrap();
}

fn snapshot_of(state: &DesktopState) -> Value {
    serde_json::to_value(state.engine.read().unwrap().export_snapshot()).unwrap()
}

fn names(dir: &Path) -> Vec<String> {
    backup::list(dir).into_iter().map(|c| c.name).collect()
}

fn outbox_rows(state: &DesktopState) -> i64 {
    state.db.lock().unwrap().query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get(0)).unwrap()
}

fn db_items(dir: &Path) -> Vec<String> {
    let conn = db::open_db(&dir.join("tokizora.db")).unwrap();
    db::load_items(&conn).unwrap().into_iter().map(|i| i.id).collect()
}

#[test]
fn a_daily_copy_is_made_once_a_day_and_never_for_an_empty_calendar() {
    let dir = folder("daily");
    let state = open(&dir);
    state.backup_tick_inner(NOW).unwrap();
    assert!(names(&dir.join("backups")).is_empty(), "an empty copy would push a good one out");

    fill(&state);
    state.backup_tick_inner(NOW).unwrap();
    assert_eq!(names(&dir.join("backups")), ["Tokizora 2026-12-13 1830.json"]);
    state.backup_tick_inner(NOW + 3 * HOUR).unwrap();
    assert_eq!(names(&dir.join("backups")).len(), 1, "a second tick on the same day adds nothing");

    state.backup_tick_inner(NOW + DAY).unwrap();
    assert_eq!(names(&dir.join("backups")), ["Tokizora 2026-12-14 1830.json", "Tokizora 2026-12-13 1830.json"]);

    // The copy is a real backup of what was stored, and another Mac could restore it.
    let text = state.read_backup_inner("Tokizora 2026-12-13 1830.json").unwrap();
    let mut elsewhere = TokizoraEngine::new();
    elsewhere.restore_backup(&text, TZ, NOW).unwrap();
    assert_eq!(serde_json::to_value(elsewhere.export_snapshot()).unwrap(), snapshot_of(&state));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_newest_fourteen_stay_and_nothing_foreign_is_touched() {
    let dir = folder("prune");
    let state = open(&dir);
    fill(&state);
    let backups = dir.join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    let foreign = [
        "notes.txt",
        "Tokizora 2020-01-01 0000.json.bak",
        "Tokizora 2020-01-01 000.json",
        "tokizora 2020-01-01 0000.json",
        "Tokizora 2020-1-01 0000.json",
    ];
    for name in foreign {
        std::fs::write(backups.join(name), "keep me").unwrap();
    }
    // A folder and (on unix) a link that carry our name are not copies either.
    std::fs::create_dir(backups.join("Tokizora 2019-01-01 0000.json")).unwrap();
    #[cfg(unix)]
    {
        std::fs::write(dir.join("elsewhere"), "keep me").unwrap();
        std::os::unix::fs::symlink(dir.join("elsewhere"), backups.join("Tokizora 2019-01-02 0000.json")).unwrap();
    }
    for day in 0..20 {
        state.backup_tick_inner(NOW + day * DAY).unwrap();
    }
    let kept = names(&backups);
    assert_eq!(kept.len(), KEEP);
    assert_eq!(kept[0], "Tokizora 2027-01-01 1830.json");
    assert_eq!(kept[KEEP - 1], "Tokizora 2026-12-19 1830.json", "the oldest six went");
    for name in foreign {
        assert_eq!(std::fs::read_to_string(backups.join(name)).unwrap(), "keep me", "{name}");
    }
    assert!(backups.join("Tokizora 2019-01-01 0000.json").is_dir());
    #[cfg(unix)]
    assert!(std::fs::symlink_metadata(backups.join("Tokizora 2019-01-02 0000.json")).unwrap().file_type().is_symlink());
    assert_eq!(std::fs::read_to_string(dir.join("elsewhere")).unwrap(), "keep me");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_chosen_folder_gets_the_same_copy_at_once_and_each_day() {
    let dir = folder("chosen");
    let chosen = folder("chosen-target");
    let state = open(&dir);
    fill(&state);
    let status = state.set_backup_folder_inner(&chosen, NOW).unwrap();
    assert_eq!(status.folder.as_deref(), chosen.to_str());
    assert_eq!((status.last_copy_ms, status.last_error), (Some(NOW), None));
    assert_eq!(names(&chosen), ["Tokizora 2026-12-13 1830.json"], "choosing makes a copy there");

    state.backup_tick_inner(NOW).unwrap();
    assert_eq!(names(&dir.join("backups")), ["Tokizora 2026-12-13 1830.json"]);
    assert_eq!(
        std::fs::read_to_string(chosen.join("Tokizora 2026-12-13 1830.json")).unwrap(),
        std::fs::read_to_string(dir.join("backups/Tokizora 2026-12-13 1830.json")).unwrap()
    );
    std::fs::write(chosen.join("Holiday photos.json"), "keep me").unwrap();
    for day in 1..20 {
        state.backup_tick_inner(NOW + day * DAY).unwrap();
    }
    assert_eq!(names(&chosen).len(), KEEP);
    assert_eq!(names(&dir.join("backups")).len(), KEEP);
    assert!(chosen.join("Holiday photos.json").exists());

    // The setting survives a restart, and stopping forgets the folder but not the copies.
    drop(state);
    let state = open(&dir);
    assert_eq!(state.backup_status_inner().unwrap().folder.as_deref(), chosen.to_str());
    assert_eq!(state.stop_backup_folder_inner().unwrap().folder, None);
    assert_eq!(names(&chosen).len(), KEEP);
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_dir_all(&chosen).unwrap();
}

#[test]
fn a_vanished_folder_is_reported_and_retried_about_hourly_and_by_back_up_now() {
    let dir = folder("vanish");
    let chosen = folder("vanish-target");
    let state = open(&dir);
    fill(&state);
    state.set_backup_folder_inner(&chosen, NOW).unwrap();
    std::fs::remove_dir_all(&chosen).unwrap();

    let next = NOW + DAY;
    state.backup_tick_inner(next).unwrap();
    assert_eq!(names(&dir.join("backups")).len(), 1, "the copy on this Mac is still made");
    let status = state.backup_status_inner().unwrap();
    assert!(status.last_error.as_deref().unwrap().contains("choose another"), "{status:?}");
    assert!(!chosen.exists(), "a vanished folder is never recreated");

    // Back in place, but a minute is too soon for the automatic retry.
    std::fs::create_dir_all(&chosen).unwrap();
    state.backup_tick_inner(next + 10 * 60_000).unwrap();
    assert!(names(&chosen).is_empty());
    state.backup_tick_inner(next + 61 * 60_000).unwrap();
    assert_eq!(names(&chosen).len(), 1);
    let status = state.backup_status_inner().unwrap();
    assert_eq!((status.last_error, status.last_copy_ms), (None, Some(next + 61 * 60_000)));

    // Back up now does not wait for the hour.
    std::fs::remove_dir_all(&chosen).unwrap();
    state.backup_now_inner(next + 3 * HOUR).unwrap();
    assert!(state.backup_status_inner().unwrap().last_error.is_some());
    std::fs::create_dir_all(&chosen).unwrap();
    let status = state.backup_now_inner(next + 3 * HOUR + 60_000).unwrap();
    assert_eq!(status.last_error, None);
    assert_eq!(names(&chosen).len(), 1);
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_dir_all(&chosen).unwrap();
}

#[test]
fn back_up_now_refuses_an_empty_calendar_and_only_reads_its_own_names() {
    let dir = folder("now");
    let state = open(&dir);
    assert!(state.backup_now_inner(NOW).unwrap_err().message.contains("nothing to back up"));
    fill(&state);
    state.backup_now_inner(NOW).unwrap();
    for bad in ["../tokizora.db", "Tokizora 2026-12-13 1830.json/..", "before-restore.json", "/etc/passwd", ""] {
        assert!(state.read_backup_inner(bad).is_err(), "{bad}");
    }
    assert!(state.read_backup_inner("Tokizora 2026-12-13 1830.json").is_ok());
    assert!(state.read_backup_inner("Tokizora 2026-12-12 1830.json").is_err(), "no such copy");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_restore_brings_back_every_field_through_a_restart_and_empties_the_outbox() {
    let dir = folder("restore");
    let state = open(&dir);
    // Something synced is waiting in the outbox.
    let synced: CalendarItem = serde_json::from_value(json!({
        "id": "old", "calendarId": "work", "kind": "event", "title": "Old", "notes": "", "location": "",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T16:00:00Z", "endUtc": "2026-12-14T16:30:00Z"},
        "buffers": {"prepMin": 0, "travelMin": 0, "recoveryMin": 0}, "rrule": null, "recurrenceMasterId": null,
        "originalStartUtc": null, "isCancelled": false, "isCompleted": false, "checklist": [], "colorHex": null,
        "syncState": "clean"
    }))
    .unwrap();
    state.apply_command_inner(Command::CreateItem { item: synced }, NOW).unwrap();
    assert!(outbox_rows(&state) > 0, "the fixture of this test needs a waiting row");

    let restored = state.restore_backup_inner(FULL, TZ, NOW).unwrap();
    assert_eq!(restored.summary.event_count, 2);
    assert!(restored.replaced.is_some());
    assert_eq!(outbox_rows(&state), 0);
    assert_eq!(state.engine.read().unwrap().pending_sync_count(), 0);
    assert!(!state.engine.read().unwrap().can_undo(), "undo does not reach back across a restore");

    let fixture: Value = serde_json::from_str(FULL).unwrap();
    assert_eq!(snapshot_of(&state), fixture);
    drop(state);
    let reopened = open(&dir);
    assert_eq!(snapshot_of(&reopened), fixture, "every field is in the database, not just the engine");
    assert_eq!(outbox_rows(&reopened), 0);
    assert!(!reopened.is_new_database_inner().unwrap());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn what_was_replaced_can_be_brought_back() {
    let dir = folder("bring-back");
    let state = open(&dir);
    assert!(state.replaced_backup_inner().unwrap().is_none());
    fill(&state);
    let before = snapshot_of(&state);

    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap();
    state.restore_backup_inner(&empty.text, TZ, NOW + 1000).unwrap();
    assert!(state.engine.read().unwrap().list_items().is_empty());
    let kept = state.replaced_backup_inner().unwrap().expect("kept first");
    assert_eq!(kept.created_ms, Some(NOW + 1000));
    assert!(!names(&dir.join("backups")).iter().any(|n| n.contains("before")), "never in the daily list");

    state.restore_backup_inner(&kept.text, TZ, NOW + 2000).unwrap();
    assert_eq!(snapshot_of(&state), before);
    drop(state);
    assert_eq!(snapshot_of(&open(&dir)), before);

    // Restoring over nothing leaves the kept file alone.
    let state = open(&dir);
    state.restore_backup_inner(&empty.text, TZ, NOW + 3000).unwrap();
    let after_empty = state.replaced_backup_inner().unwrap().unwrap();
    state.restore_backup_inner(&empty.text, TZ, NOW + 4000).unwrap();
    assert_eq!(state.replaced_backup_inner().unwrap().unwrap(), after_empty);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_damaged_file_changes_nothing() {
    let dir = folder("damaged");
    let state = open(&dir);
    fill(&state);
    let before = snapshot_of(&state);
    for text in ["", "BEGIN:VCALENDAR", "{}", "{\"format\":\"tokizora-backup\",\"version\":1}"] {
        let err = state.restore_backup_inner(text, TZ, NOW).unwrap_err();
        assert_eq!(err.kind, "invalidBackup", "{text}");
    }
    assert_eq!(snapshot_of(&state), before);
    assert!(state.replaced_backup_inner().unwrap().is_none(), "nothing was kept for a restore that did not happen");
    drop(state);
    assert_eq!(snapshot_of(&open(&dir)), before);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn if_the_old_calendar_cannot_be_kept_the_restore_stops() {
    let dir = folder("keep-fails");
    let state = open(&dir);
    fill(&state);
    let before = snapshot_of(&state);
    // A folder where the file belongs: writing it fails, and the old one is not replaced.
    std::fs::create_dir(dir.join("before-restore.json")).unwrap();
    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap();
    let err = state.restore_backup_inner(&empty.text, TZ, NOW).unwrap_err();
    assert!(err.message.contains("nothing was changed"), "{err}");
    assert_eq!(snapshot_of(&state), before);
    drop(state);
    assert_eq!(db_items(&dir).len(), 4);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn if_saving_fails_everything_is_as_before_including_the_earlier_kept_file() {
    let dir = folder("save-fails");
    let state = open(&dir);
    fill(&state);
    std::fs::write(dir.join("before-restore.json"), "the earlier one").unwrap();
    let before = snapshot_of(&state);
    // The database refuses part of the write.
    state.db.lock().unwrap().execute("DROP TABLE travel_plans", []).unwrap();
    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap();
    assert!(state.restore_backup_inner(&empty.text, TZ, NOW).is_err());
    assert_eq!(snapshot_of(&state), before);
    assert_eq!(std::fs::read_to_string(dir.join("before-restore.json")).unwrap(), "the earlier one");
    assert_eq!(db_items(&dir).len(), 4, "the transaction rolled back");

    // With no earlier file, the failed attempt leaves none behind.
    std::fs::remove_file(dir.join("before-restore.json")).unwrap();
    assert!(state.restore_backup_inner(&empty.text, TZ, NOW).is_err());
    assert!(!dir.join("before-restore.json").exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_emptied_or_restored_calendar_is_never_seeded_again() {
    let dir = folder("seed");
    let state = open(&dir);
    assert!(state.is_new_database_inner().unwrap(), "nothing was ever saved");
    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap();
    state.restore_backup_inner(&empty.text, TZ, NOW).unwrap();
    assert!(state.engine.read().unwrap().list_items().is_empty());
    assert!(!state.is_new_database_inner().unwrap(), "an empty restore counts as used");
    drop(state);
    let state = open(&dir);
    assert!(!state.is_new_database_inner().unwrap(), "also after a restart");

    // A database from before the marker existed counts as used when it holds anything.
    let old = folder("seed-old");
    let state = open(&old);
    fill(&state);
    state.db.lock().unwrap().execute("DELETE FROM meta WHERE key = 'seeded'", []).unwrap();
    assert!(!state.is_new_database_inner().unwrap());
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_dir_all(&old).unwrap();
}

#[test]
fn a_failure_of_the_copy_on_this_mac_is_shown_and_retried_about_hourly() {
    let dir = folder("local-fails");
    let state = open(&dir);
    fill(&state);
    // A file where the folder belongs.
    std::fs::write(dir.join("backups"), "in the way").unwrap();
    assert!(state.backup_tick_inner(NOW).is_err());
    let status = state.backup_status_inner().unwrap();
    assert!(status.last_error.as_deref().unwrap().contains("free space"), "{status:?}");

    std::fs::remove_file(dir.join("backups")).unwrap();
    state.backup_tick_inner(NOW + 10 * 60_000).unwrap();
    assert!(names(&dir.join("backups")).is_empty(), "not every minute");
    state.backup_tick_inner(NOW + 61 * 60_000).unwrap();
    assert_eq!(names(&dir.join("backups")).len(), 1);
    assert_eq!(state.backup_status_inner().unwrap().last_error, None);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn choosing_and_stopping_while_a_tick_runs_ends_with_what_the_user_did_last() {
    let dir = folder("race");
    let (first, second) = (folder("race-a"), folder("race-b"));
    let state = std::sync::Arc::new(open(&dir));
    fill(&state);
    let running = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let ticker = {
        let (state, running) = (state.clone(), running.clone());
        std::thread::spawn(move || {
            let mut day = 0;
            while running.load(Ordering::SeqCst) {
                let _ = state.backup_tick_inner(NOW + day * DAY);
                day += 1;
            }
        })
    };
    for round in 0..30 {
        state.set_backup_folder_inner(&first, NOW + round).unwrap();
        state.stop_backup_folder_inner().unwrap();
        assert_eq!(state.backup_status_inner().unwrap().folder, None);
    }
    state.set_backup_folder_inner(&second, NOW).unwrap();
    running.store(false, Ordering::SeqCst);
    ticker.join().unwrap();
    assert_eq!(state.backup_status_inner().unwrap().folder.as_deref(), second.to_str());
    state.stop_backup_folder_inner().unwrap();
    state.backup_tick_inner(NOW + 400 * DAY).unwrap();
    assert_eq!(state.backup_status_inner().unwrap().folder, None, "a late tick does not bring it back");
    for d in [dir, first, second] {
        std::fs::remove_dir_all(d).unwrap();
    }
}

#[test]
fn odd_file_names_in_the_folder_never_panic_the_list_or_the_prune() {
    let dir = folder("odd-names");
    for name in [
        "Tokizora 2026-12-13 1é0.json",
        "Tokizora 2026-12-1é 130.json",
        "Tokizora 2026-1é-13 1830.json",
        "Tokizora 2026-12-13 １８３０.json",
        "Tokizora 2026-12-13 1830.json.bak",
        "💾",
    ] {
        std::fs::write(dir.join(name), "x").unwrap();
    }
    // Dates that read fine but do not exist stay in the list (the page labels them by name).
    std::fs::write(dir.join("Tokizora 2026-02-31 0900.json"), "x").unwrap();
    assert_eq!(names(&dir), ["Tokizora 2026-02-31 0900.json"]);
    backup::prune(&dir);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 7, "nothing foreign was deleted");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn restoring_while_commands_ticks_and_flushes_run_loses_no_write_and_never_deadlocks() {
    let dir = folder("storm");
    let state = std::sync::Arc::new(open(&dir));
    fill(&state);
    let empty = TokizoraEngine::new().export_backup(TZ, NOW).unwrap().text;
    let running = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let mut workers = Vec::new();
    {
        let (state, running) = (state.clone(), running.clone());
        workers.push(std::thread::spawn(move || {
            let mut n = 0;
            while running.load(Ordering::SeqCst) {
                let item: CalendarItem = serde_json::from_value(json!({
                    "id": format!("storm-{n}"), "kind": "event", "title": "Storm",
                    "timeMode": {"kind": "unscheduled"}, "syncState": "localOnly"
                })).unwrap();
                let _ = state.apply_command_inner(Command::CreateItem { item }, NOW + n);
                n += 1;
            }
        }));
    }
    for tick in 0..2 {
        let (state, running) = (state.clone(), running.clone());
        workers.push(std::thread::spawn(move || {
            let mut day = tick;
            while running.load(Ordering::SeqCst) {
                let _ = state.backup_tick_inner(NOW + day * DAY);
                let _ = state.flush_due_sync_inner(NOW + day * DAY);
                let _ = state.backup_now_inner(NOW + day);
                day += 2;
            }
        }));
    }
    let full = serde_json::to_string(&serde_json::from_str::<Value>(FULL).unwrap()).unwrap();
    for round in 0..16 {
        let text = if round % 2 == 0 { &empty } else { &full };
        state.restore_backup_inner(text, TZ, NOW + round).unwrap();
    }
    running.store(false, Ordering::SeqCst);
    for w in workers {
        w.join().expect("no thread panicked or deadlocked");
    }
    // What the engine holds is exactly what the database holds, after a restart too.
    let mut live: Vec<String> = state.engine.read().unwrap().list_items().iter().map(|i| i.id.clone()).collect();
    live.sort();
    drop(state);
    let mut stored = db_items(&dir);
    stored.sort();
    assert_eq!(live, stored);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_symlinked_or_read_only_backups_folder_fails_in_words_and_changes_nothing_else() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = folder("links");
    let state = open(&dir);
    fill(&state);
    // `backups` is a link to a folder elsewhere: copies land there and nothing breaks.
    let elsewhere = folder("links-target");
    symlink(&elsewhere, dir.join("backups")).unwrap();
    state.backup_tick_inner(NOW).unwrap();
    assert_eq!(names(&elsewhere).len(), 1);
    std::fs::remove_file(dir.join("backups")).unwrap();

    // A read-only folder: the failure is reported, the calendar is untouched.
    std::fs::create_dir(dir.join("backups")).unwrap();
    std::fs::set_permissions(dir.join("backups"), std::fs::Permissions::from_mode(0o500)).unwrap();
    let writable = std::fs::File::create(dir.join("backups").join("probe")).is_ok();
    if !writable {
        let before = snapshot_of(&state);
        assert!(state.backup_now_inner(NOW + DAY).is_err());
        let status = state.backup_status_inner().unwrap();
        assert!(status.last_error.as_deref().unwrap().contains("free space"), "{status:?}");
        assert!(state.backup_tick_inner(NOW + DAY + 60_000).is_ok(), "the tick is quiet inside the hour");
        assert_eq!(snapshot_of(&state), before);
    }
    std::fs::set_permissions(dir.join("backups"), std::fs::Permissions::from_mode(0o700)).unwrap();
    // A dangling link named like a copy is not read, listed or followed.
    symlink("/etc/hosts", dir.join("backups").join("Tokizora 2026-01-01 0000.json")).unwrap();
    assert!(names(&dir.join("backups")).is_empty());
    assert!(state.read_backup_inner("Tokizora 2026-01-01 0000.json").is_err());
    for d in [dir, elsewhere] {
        std::fs::remove_dir_all(d).unwrap();
    }
}

#[test]
fn a_clock_set_back_and_a_changed_view_zone_still_leave_a_copy_of_today() {
    let dir = folder("clock");
    let state = open(&dir);
    fill(&state);
    state.backup_tick_inner(NOW).unwrap();
    // Set back a day: a copy named for that day, and the newer one stays.
    state.backup_tick_inner(NOW - DAY).unwrap();
    assert_eq!(names(&dir.join("backups")).len(), 2);
    // Over midnight in Tokyo (15:00 UTC) the date changes there before it does in UTC.
    let before_midnight = NOW + 5 * HOUR + 29 * 60_000; // 2026-12-13 23:59 JST
    state.backup_tick_inner(before_midnight).unwrap();
    assert_eq!(names(&dir.join("backups")).len(), 2, "still the same local day");
    state.backup_tick_inner(before_midnight + 2 * 60_000).unwrap();
    assert!(names(&dir.join("backups")).iter().any(|n| n.starts_with("Tokizora 2026-12-14 ")));
    // The view zone moves to Los Angeles: it is still 13 Dec there, a copy of "today" is made once.
    state
        .update_preferences_inner(UserPreferencesPatch { view_tz: Some("America/Los_Angeles".into()), ..Default::default() })
        .unwrap();
    let now = before_midnight + 2 * 60_000;
    state.backup_tick_inner(now).unwrap();
    let la_copies = names(&dir.join("backups")).into_iter().filter(|n| n.starts_with("Tokizora 2026-12-13 ")).count();
    assert!(la_copies >= 1);
    state.backup_tick_inner(now + 60_000).unwrap();
    assert_eq!(
        names(&dir.join("backups")).into_iter().filter(|n| n.starts_with("Tokizora 2026-12-13 ")).count(),
        la_copies,
    );
    std::fs::remove_dir_all(&dir).unwrap();
}
