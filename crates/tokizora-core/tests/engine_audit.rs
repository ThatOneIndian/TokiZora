//! Audit regression tests exercising the public engine API with real jiff/tz data.

use serde_json::json;
use tokizora_core::*;

fn item(id: &str, kind: &str, tm: serde_json::Value) -> CalendarItem {
    // Synced (`clean`) fixtures: LocalOnly items are never queued by default.
    serde_json::from_value(
        json!({"id": id, "kind": kind, "title": id, "timeMode": tm, "syncState": "clean"}),
    )
    .unwrap()
}

fn floating(id: &str, start: &str, end: &str) -> CalendarItem {
    item(
        id,
        "event",
        json!({"kind":"floatingLocal","startLocal":start,"endLocal":end}),
    )
}

fn recurring_floating(id: &str, start: &str, end: &str, rrule: &str) -> CalendarItem {
    let mut m = floating(id, start, end);
    m.rrule = Some(rrule.to_string());
    m
}

fn timed_starts(engine: &TokizoraEngine, date: &str, tz: &str) -> Vec<(String, String)> {
    engine
        .project_day(date, tz, QuietHoursConfig::default())
        .unwrap()
        .timed_items
        .into_iter()
        .map(|t| (t.item.id, t.start_label))
        .collect()
}

#[test]
fn deleting_recurring_master_cascades_to_overrides_and_undo_restores_everything() {
    let mut engine = TokizoraEngine::new();
    engine
        .apply(
            Command::CreateItem {
                item: recurring_floating(
                    "m",
                    "2026-12-07T09:00:00",
                    "2026-12-07T10:00:00",
                    "FREQ=DAILY",
                ),
            },
            0,
        )
        .unwrap();
    let mut moved = floating("o", "2026-12-08T11:00:00", "2026-12-08T12:00:00");
    moved.recurrence_master_id = Some("m".into());
    moved.original_start_utc = Some("2026-12-08T09:00:00".into());
    engine
        .apply(Command::CreateItem { item: moved }, 0)
        .unwrap();
    let before = engine.export_snapshot();

    let res = engine
        .apply(Command::DeleteItem { item_id: "m".into() }, 1)
        .unwrap();
    assert_eq!(res.affected_ids, vec!["m", "o"]);
    assert!(engine.list_items().is_empty());
    assert!(timed_starts(&engine, "2026-12-08", "UTC").is_empty());

    engine.undo(2).unwrap();
    // Undo re-arms the sync debounce at the undo time, so compare calendar data only.
    let mut after = engine.export_snapshot();
    let mut before = before;
    after.pending_sync.clear();
    before.pending_sync.clear();
    assert_eq!(after, before);
    assert_eq!(
        timed_starts(&engine, "2026-12-08", "UTC"),
        vec![("o".to_string(), "11:00".to_string())]
    );
}

#[test]
fn deleting_an_override_does_not_touch_the_master() {
    let mut engine = TokizoraEngine::new();
    engine
        .apply(
            Command::CreateItem {
                item: recurring_floating("m", "2026-12-07T09:00:00", "2026-12-07T10:00:00", "FREQ=DAILY"),
            },
            0,
        )
        .unwrap();
    let mut o = floating("o", "2026-12-08T11:00:00", "2026-12-08T12:00:00");
    o.recurrence_master_id = Some("m".into());
    o.original_start_utc = Some("2026-12-08T09:00:00".into());
    engine.apply(Command::CreateItem { item: o }, 0).unwrap();
    let res = engine
        .apply(Command::DeleteItem { item_id: "o".into() }, 1)
        .unwrap();
    assert_eq!(res.affected_ids, vec!["o"]);
    assert!(engine.get_item("m").is_some());
}

#[test]
fn running_late_shifts_recurring_occurrences_atomically_and_undoes_byte_identical() {
    let mut engine = TokizoraEngine::with_items(vec![
        recurring_floating("standup", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY"),
        floating("lunch", "2026-12-09T12:00:00", "2026-12-09T13:00:00"),
        floating("early", "2026-12-09T08:00:00", "2026-12-09T09:00:00"),
    ]);
    let original = engine.export_snapshot();

    let res = engine
        .bulk_shift_remaining("2026-12-09", 600, 30, "UTC", 1_000)
        .unwrap();
    assert_eq!(
        res.affected_ids,
        vec!["lunch", "standup::2026-12-09T15:00:00"]
    );
    assert_eq!(res.pending_sync_deadline_ms, Some(6_000));

    // Master untouched; only that day's occurrence moved; other days keep the master's time.
    assert_eq!(engine.get_item("standup").unwrap(), &original.items[0]);
    assert_eq!(
        timed_starts(&engine, "2026-12-09", "UTC"),
        vec![
            ("early".to_string(), "08:00".to_string()),
            ("lunch".to_string(), "12:30".to_string()),
            ("standup::2026-12-09T15:00:00".to_string(), "15:30".to_string()),
        ]
    );
    assert_eq!(
        timed_starts(&engine, "2026-12-10", "UTC"),
        vec![("standup::2026-12-10T15:00:00".to_string(), "15:00".to_string())]
    );

    // A second running-late press shifts the stored override again instead of duplicating it.
    let again = engine
        .bulk_shift_remaining("2026-12-09", 600, 15, "UTC", 2_000)
        .unwrap();
    assert_eq!(again.affected_ids.len(), 2);
    assert_eq!(
        timed_starts(&engine, "2026-12-09", "UTC")[2],
        ("standup::2026-12-09T15:00:00".to_string(), "15:45".to_string())
    );

    engine.undo(3_000).unwrap();
    engine.undo(3_000).unwrap();
    assert_eq!(engine.export_snapshot(), original);
    assert_eq!(engine.pending_sync_count(), 0);
}

#[test]
fn running_late_skips_cancelled_and_completed_occurrences() {
    let master = recurring_floating("s", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY");
    let mut cancelled = floating("c", "2026-12-09T15:00:00", "2026-12-09T15:30:00");
    cancelled.recurrence_master_id = Some("s".into());
    cancelled.original_start_utc = Some("2026-12-09T15:00:00".into());
    cancelled.is_cancelled = true;
    let mut engine = TokizoraEngine::with_items(vec![master, cancelled]);
    let res = engine
        .bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0)
        .unwrap();
    assert!(res.affected_ids.is_empty());
    assert!(!res.can_undo);
}

#[test]
fn running_late_shifts_fixed_utc_recurring_occurrence_with_tzid() {
    let mut master = item(
        "fx",
        "event",
        json!({"kind":"fixedUtc","startUtc":"2026-12-07T17:00:00Z","endUtc":"2026-12-07T17:30:00Z"}),
    );
    master.rrule = Some("TZID=America/Los_Angeles;FREQ=DAILY".into());
    let mut engine = TokizoraEngine::with_items(vec![master]);
    let res = engine
        .bulk_shift_remaining("2026-12-09", 0, 60, "America/Los_Angeles", 0)
        .unwrap();
    assert_eq!(res.affected_ids, vec!["fx::2026-12-09T17:00:00Z"]);
    assert_eq!(
        timed_starts(&engine, "2026-12-09", "America/Los_Angeles"),
        vec![("fx::2026-12-09T17:00:00Z".to_string(), "10:00".to_string())]
    );
}

#[test]
fn floating_local_rejects_lossy_strings_on_write_but_accepts_wall_clock() {
    for bad in [
        "2026-04-10T10:00:00Z",
        "2026-04-10T10:00:00+09:00",
        "2026-04-10",
        "2026-04-10 10:00:00",
        "2026-04-10T10:00:00[Asia/Tokyo]",
    ] {
        let mut engine = TokizoraEngine::new();
        let err = engine
            .apply(Command::CreateItem { item: floating("x", bad, bad) }, 0)
            .unwrap_err();
        assert!(matches!(err, CoreError::InvalidDateTime(_)), "{bad}: {err:?}");
        assert!(engine.list_items().is_empty());
    }
    let mut engine = TokizoraEngine::new();
    for ok in ["2026-04-10T10:00:00", "2026-04-10T10:00"] {
        engine
            .apply(
                Command::CreateItem {
                    item: floating(&format!("ok-{ok}"), ok, ok),
                },
                0,
            )
            .unwrap();
    }
    // ScheduleItem goes through the same validation.
    let draft = item("d", "tbdDraft", json!({"kind":"unscheduled"}));
    engine.apply(Command::CreateItem { item: draft }, 0).unwrap();
    let err = engine
        .apply(
            Command::ScheduleItem {
                item_id: "d".into(),
                time_mode: TimeMode::FloatingLocal {
                    start_local: "2026-04-10T10:00:00+09:00".into(),
                    end_local: "2026-04-10T11:00:00".into(),
                    origin_tz: None,
                },
            },
            0,
        )
        .unwrap_err();
    assert!(matches!(err, CoreError::InvalidDateTime(_)));
}

#[test]
fn floating_local_rejects_unknown_origin_tz() {
    let mut it = floating("x", "2026-04-10T10:00:00", "2026-04-10T11:00:00");
    it.time_mode = TimeMode::FloatingLocal {
        start_local: "2026-04-10T10:00:00".into(),
        end_local: "2026-04-10T11:00:00".into(),
        origin_tz: Some("Mars/Olympus".into()),
    };
    let err = TokizoraEngine::new()
        .apply(Command::CreateItem { item: it }, 0)
        .unwrap_err();
    assert!(matches!(err, CoreError::InvalidTimeZone(_)));
}

#[test]
fn history_depth_is_bounded_and_oldest_entries_are_dropped() {
    let mut engine = TokizoraEngine::new();
    let total = MAX_HISTORY_DEPTH + 25;
    for i in 0..total {
        engine
            .apply(
                Command::CreateItem {
                    item: floating(&format!("i{i}"), "2026-04-10T10:00:00", "2026-04-10T11:00:00"),
                },
                0,
            )
            .unwrap();
    }
    let mut undone = 0;
    while engine.undo(0).is_some() {
        undone += 1;
    }
    assert_eq!(undone, MAX_HISTORY_DEPTH);
    assert_eq!(engine.list_items().len(), total - MAX_HISTORY_DEPTH);
}

#[test]
fn dispatch_json_roundtrip_matches_direct_calls() {
    let mut engine = TokizoraEngine::new();
    let create = json!({
        "method": "applyCommand",
        "command": {"kind":"createItem","item":{
            "id":"d","kind":"event","title":"Dinner","syncState":"clean",
            "timeMode":{"kind":"floatingLocal","startLocal":"2026-04-10T19:00:00","endLocal":"2026-04-10T20:00:00"}}}
    });
    let out: serde_json::Value =
        serde_json::from_str(&engine.dispatch_json(&create.to_string(), 1_000).unwrap()).unwrap();
    assert_eq!(out["affectedIds"], json!(["d"]));
    assert_eq!(out["pendingSyncDeadlineMs"], 6_000);

    let day: serde_json::Value = serde_json::from_str(
        &engine
            .dispatch_json(
                r#"{"method":"projectDay","date":"2026-04-10","viewTz":"Asia/Tokyo"}"#,
                0,
            )
            .unwrap(),
    )
    .unwrap();
    assert_eq!(day["timedItems"][0]["startLabel"], "19:00");

    let parsed: serde_json::Value = serde_json::from_str(
        &engine
            .dispatch_json(
                r#"{"method":"parseQuickAdd","input":"Dentist Thu 2pm 1h +25m drive floating","referenceLocal":"2026-04-06T09:00:00","viewTz":"America/Los_Angeles"}"#,
                0,
            )
            .unwrap(),
    )
    .unwrap();
    assert_eq!(parsed["draft"]["buffers"]["travelMin"], 25);

    let late = engine
        .dispatch_json(
            r#"{"method":"bulkShiftRemaining","date":"2026-04-10","afterMinute":0,"deltaMin":30,"viewTz":"UTC"}"#,
            2_000,
        )
        .unwrap();
    assert!(late.contains("\"d\""));
    assert_ne!(engine.dispatch_json(r#"{"method":"undo"}"#, 3_000).unwrap(), "null");
    assert_ne!(engine.dispatch_json(r#"{"method":"undo"}"#, 3_000).unwrap(), "null");
    assert_eq!(engine.dispatch_json(r#"{"method":"undo"}"#, 3_000).unwrap(), "null");
    assert_eq!(
        engine.dispatch_json(r#"{"method":"getItem","itemId":"d"}"#, 0).unwrap(),
        "null"
    );

    let err = engine.dispatch_json(r#"{"method":"nope"}"#, 0).unwrap_err();
    assert!(matches!(err, CoreError::SerializationError(_)));
    let err = engine
        .dispatch_json(r#"{"method":"projectDay","date":"2026-04-10","viewTz":"Nope/Zone"}"#, 0)
        .unwrap_err();
    assert!(matches!(err, CoreError::InvalidTimeZone(_)));
}

#[test]
fn pending_sync_queue_survives_snapshot_json_round_trip() {
    let mut engine = TokizoraEngine::with_items(vec![floating(
        "a",
        "2026-12-08T09:00:00",
        "2026-12-08T10:00:00",
    )]);
    let mut moved = engine.get_item("a").unwrap().clone();
    moved.title = "renamed".into();
    engine.apply(Command::UpdateItem { item: moved }, 1_000).unwrap();
    engine
        .apply(
            Command::CreateItem {
                item: floating("b", "2026-12-08T11:00:00", "2026-12-08T12:00:00"),
            },
            2_000,
        )
        .unwrap();
    assert_eq!(engine.pending_sync_count(), 2);

    let json = engine.export_snapshot_json().unwrap();
    let mut reloaded = TokizoraEngine::from_snapshot_json(&json).unwrap();
    assert_eq!(reloaded.pending_sync_count(), 2);
    assert_eq!(reloaded.next_sync_deadline_ms(), Some(6_000));
    assert_eq!(reloaded.pending_sync_operations(), engine.pending_sync_operations());

    // Not yet due, then both flush once due, exactly like the original engine.
    assert!(reloaded.flush_due_sync(5_999).is_empty());
    let flushed = reloaded.flush_due_sync(7_000);
    assert_eq!(flushed.len(), 2);
    assert!(flushed.iter().all(|op| op.kind == SyncOperationKind::Upsert));
    assert_eq!(reloaded.pending_sync_count(), 0);
    assert!(!reloaded.export_snapshot_json().unwrap().contains("pendingSync"));
}

#[test]
fn pending_delete_survives_reload_and_legacy_snapshots_load_without_queue() {
    let mut engine = TokizoraEngine::with_items(vec![floating(
        "gone",
        "2026-12-08T09:00:00",
        "2026-12-08T10:00:00",
    )]);
    engine
        .apply(Command::DeleteItem { item_id: "gone".into() }, 0)
        .unwrap();
    let mut reloaded =
        TokizoraEngine::from_snapshot_json(&engine.export_snapshot_json().unwrap()).unwrap();
    let flushed = reloaded.flush_due_sync(10_000);
    assert_eq!(flushed.len(), 1);
    assert_eq!(flushed[0].item_id, "gone");
    assert_eq!(flushed[0].kind, SyncOperationKind::Delete);

    let legacy = r#"{"version":1,"items":[]}"#;
    let legacy_engine = TokizoraEngine::from_snapshot_json(legacy).unwrap();
    assert_eq!(legacy_engine.pending_sync_count(), 0);

    let blank_id = r#"{"version":1,"items":[],"pendingSync":[{"itemId":"","deadlineMs":5}]}"#;
    assert_eq!(TokizoraEngine::from_snapshot_json(blank_id).unwrap().pending_sync_count(), 0);
}
