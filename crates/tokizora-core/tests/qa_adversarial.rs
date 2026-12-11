//! Adversarial QA tests against the real engine (real jiff tz data).

use serde_json::json;
use tokizora_core::*;

fn item(id: &str, tm: serde_json::Value) -> CalendarItem {
    // Synced (`clean`) fixtures: LocalOnly items are never queued by default.
    serde_json::from_value(
        json!({"id": id, "kind": "event", "title": id, "timeMode": tm, "syncState": "clean"}),
    )
    .unwrap()
}
fn floating(id: &str, s: &str, e: &str) -> CalendarItem {
    item(id, json!({"kind":"floatingLocal","startLocal":s,"endLocal":e}))
}
fn rfloat(id: &str, s: &str, e: &str, rr: &str) -> CalendarItem {
    let mut m = floating(id, s, e);
    m.rrule = Some(rr.into());
    m
}
fn create(engine: &mut TokizoraEngine, it: CalendarItem) {
    engine.apply(Command::CreateItem { item: it }, 0).unwrap();
}
fn v(s: &str) -> serde_json::Value {
    serde_json::from_str(s).unwrap()
}
fn day(engine: &TokizoraEngine, date: &str, tz: &str) -> Vec<(String, String)> {
    engine
        .project_day(date, tz, QuietHoursConfig::default())
        .unwrap()
        .timed_items
        .into_iter()
        .map(|t| (t.item.id, t.start_label))
        .collect()
}

#[test]
fn negative_delta_pushes_occurrence_into_previous_day_and_stays_unique() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T00:30:00", "2026-12-07T01:00:00", "FREQ=DAILY",
    )]);
    let orig = e.export_snapshot();
    e.bulk_shift_remaining("2026-12-09", 0, -60, "UTC", 0).unwrap();
    // The Dec-9 occurrence now lives at Dec-8 23:30.
    let d8 = day(&e, "2026-12-08", "UTC");
    assert!(d8.iter().any(|(id, l)| id == "m::2026-12-09T00:30:00" && l == "23:30"), "{d8:?}");
    // Dec 8 still has its own regular occurrence, Dec 9 must have no duplicate of the moved one.
    let d9 = day(&e, "2026-12-09", "UTC");
    assert!(d9.iter().all(|(id, _)| id != "m::2026-12-09T00:30:00"), "{d9:?}");
    assert_eq!(d9.len(), 0, "{d9:?}");
    // Running again on Dec 9 must not duplicate/rematerialize.
    let r = e.bulk_shift_remaining("2026-12-09", 0, -60, "UTC", 0).unwrap();
    assert!(r.affected_ids.is_empty(), "{r:?}");
    e.undo(0).unwrap();
    assert_eq!(e.export_snapshot(), orig);
}

#[test]
fn shifting_twice_undo_redo_undo_is_consistent() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY",
    )]);
    let orig = e.export_snapshot();
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    let s1 = e.export_snapshot();
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    let s2 = e.export_snapshot();
    e.undo(0).unwrap();
    assert_eq!(e.export_snapshot(), s1);
    e.redo(0).unwrap();
    assert_eq!(e.export_snapshot(), s2);
    e.undo(0).unwrap();
    e.undo(0).unwrap();
    assert_eq!(e.export_snapshot(), orig);
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.pending_sync_operations().is_empty());
    assert!(e.flush_due_sync(1_000_000).is_empty());
}

#[test]
fn undo_within_grace_leaves_no_pending_ops_for_materialized_overrides() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY",
    )]);
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 1_000).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    e.undo(2_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.pending_sync_operations().is_empty());
    e.redo(3_000).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    e.undo(3_500).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
}

#[test]
fn dst_days_new_york_floating_and_fixed() {
    for date in ["2026-03-08", "2026-11-01"] {
        let mut e = TokizoraEngine::with_items(vec![
            rfloat("f", "2026-03-01T01:30:00", "2026-03-01T02:30:00", "FREQ=DAILY"),
            {
                let mut m = item("x", json!({"kind":"fixedUtc","startUtc":"2026-03-01T15:00:00Z","endUtc":"2026-03-01T16:00:00Z"}));
                m.rrule = Some("TZID=America/New_York;FREQ=DAILY".into());
                m
            },
        ]);
        let orig = e.export_snapshot();
        let r = e.bulk_shift_remaining(date, 0, 90, "America/New_York", 0).unwrap();
        assert!(!r.affected_ids.is_empty(), "{date}: {r:?}");
        // every occurrence for that date appears exactly once in projection
        let d = day(&e, date, "America/New_York");
        let mut ids: Vec<_> = d.iter().map(|(i, _)| i.clone()).collect();
        let n = ids.len();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), n, "{date}: duplicates {d:?}");
        e.undo(0).unwrap();
        assert_eq!(e.export_snapshot(), orig);
    }
}

#[test]
fn existing_modified_override_is_shifted_not_duplicated() {
    let mut e = TokizoraEngine::new();
    create(&mut e, rfloat("m", "2026-12-07T09:00:00", "2026-12-07T10:00:00", "FREQ=DAILY"));
    let mut o = floating("o", "2026-12-09T11:00:00", "2026-12-09T12:00:00");
    o.recurrence_master_id = Some("m".into());
    o.original_start_utc = Some("2026-12-09T09:00:00".into());
    create(&mut e, o);
    let r = e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    assert_eq!(r.affected_ids, vec!["o"]);
    assert_eq!(day(&e, "2026-12-09", "UTC"), vec![("o".to_string(), "11:30".to_string())]);
}

#[test]
fn override_moved_off_target_date_does_not_resurrect_original() {
    let mut e = TokizoraEngine::new();
    create(&mut e, rfloat("m", "2026-12-07T09:00:00", "2026-12-07T10:00:00", "FREQ=DAILY"));
    let mut o = floating("o", "2026-12-20T11:00:00", "2026-12-20T12:00:00");
    o.recurrence_master_id = Some("m".into());
    o.original_start_utc = Some("2026-12-09T09:00:00".into());
    create(&mut e, o);
    let r = e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    assert!(r.affected_ids.is_empty(), "{r:?}");
}

#[test]
fn materialized_override_then_delete_master_cascades_and_undoes() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY",
    )]);
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    let before = e.export_snapshot();
    let r = e.apply(Command::DeleteItem { item_id: "m".into() }, 10).unwrap();
    assert_eq!(r.affected_ids, vec!["m", "m::2026-12-09T15:00:00"]);
    assert!(e.list_items().is_empty());
    // Created-then-deleted inside the grace window: the override never reaches a provider.
    assert!(e.pending_sync_operations().iter().all(|o| o.item_id != "m::2026-12-09T15:00:00"));
    e.undo(11).unwrap();
    assert_eq!(without_queue(e.export_snapshot()), without_queue(before.clone()));
    e.redo(12).unwrap();
    assert!(e.list_items().is_empty());
    e.undo(13).unwrap();
    assert_eq!(without_queue(e.export_snapshot()), without_queue(before.clone()));
}

#[test]
fn delete_master_with_no_overrides_and_delete_unknown() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY",
    )]);
    let r = e.apply(Command::DeleteItem { item_id: "m".into() }, 0).unwrap();
    assert_eq!(r.affected_ids, vec!["m"]);
    assert!(e.apply(Command::DeleteItem { item_id: "m".into() }, 0).is_err());
}

#[test]
fn delete_after_flush_emits_delete_ops_for_overrides() {
    let mut e = TokizoraEngine::new();
    create(&mut e, rfloat("m", "2026-12-07T09:00:00", "2026-12-07T10:00:00", "FREQ=DAILY"));
    let mut o = floating("o", "2026-12-08T11:00:00", "2026-12-08T12:00:00");
    o.recurrence_master_id = Some("m".into());
    o.original_start_utc = Some("2026-12-08T09:00:00".into());
    create(&mut e, o);
    e.flush_due_sync(10_000);
    assert_eq!(e.pending_sync_count(), 0);
    e.apply(Command::DeleteItem { item_id: "m".into() }, 20_000).unwrap();
    let ops = e.flush_due_sync(30_000);
    let mut ids: Vec<_> = ops.iter().map(|o| (o.item_id.clone(), o.kind)).collect();
    ids.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(ids, vec![("m".into(), SyncOperationKind::Delete), ("o".into(), SyncOperationKind::Delete)]);
}

#[test]
fn floating_validation_edge_cases() {
    let cases: Vec<(&str, bool)> = vec![
        ("2026-01-01T09:00:00.5", true),
        ("2026-01-01T09:00:00.123456789", true),
        ("2026-01-01T09:00-05:00", false),
        ("2026-01-01t09:00:00", false),
        ("2026-01-01T09:00:00z", false),
        ("2026-01-01T09:00:00 ", true),
        (" 2026-01-01T09:00:00", true),
        ("2026-01-01T09:00:00.", false),
        ("2026-01-01T24:00:00", false),
        ("2026-02-30T09:00:00", false),
        ("", false),
        ("T", false),
        ("2026-01-01T", false),
        ("+2026-01-01T09:00:00", false),
    ];
    for (s, ok) in cases {
        let mut e = TokizoraEngine::new();
        let r = e.apply(Command::CreateItem { item: floating("x", s, s) }, 0);
        // Accepted values must be readable by every other path without panicking.
        if r.is_ok() {
            let _ = e.project_day("2026-01-01", "UTC", QuietHoursConfig::default());
            let _ = e.bulk_shift_remaining("2026-01-01", 0, 5, "UTC", 0);
            let _ = e.export_snapshot_json();
        }
        assert_eq!(r.is_ok(), ok, "{s:?}: {r:?}");
    }
}

#[test]
fn floating_end_before_start_rejected_everywhere() {
    let mut e = TokizoraEngine::new();
    assert!(matches!(
        e.apply(Command::CreateItem { item: floating("x", "2026-01-01T10:00:00", "2026-01-01T09:00:00") }, 0),
        Err(CoreError::InvalidTimeRange(_))
    ));
    create(&mut e, floating("y", "2026-01-01T10:00:00", "2026-01-01T11:00:00"));
    assert!(e.apply(Command::UpdateItem { item: floating("y", "2026-01-01T10:00:00+01:00", "2026-01-01T11:00:00") }, 0).is_err());
    assert!(e.apply(Command::ScheduleItem { item_id: "y".into(), time_mode: TimeMode::FloatingLocal{ start_local: "2026-01-01T10:00:00".into(), end_local: "2026-01-01T09:00:00".into(), origin_tz: None } }, 0).is_err());
    assert_eq!(e.list_items().len(), 1);
}

#[test]
fn legacy_lossy_snapshot_imports_and_reads_without_panic() {
    let snap = json!({"version":1,"items":[
        {"id":"a","kind":"event","title":"a","timeMode":{"kind":"floatingLocal","startLocal":"2026-01-01T09:00:00-05:00","endLocal":"2026-01-01T10:00:00Z"}},
        {"id":"b","kind":"event","title":"b","timeMode":{"kind":"floatingLocal","startLocal":"2026-01-01","endLocal":"2026-01-01"}},
        {"id":"c","kind":"event","title":"c","timeMode":{"kind":"floatingLocal","startLocal":"garbage","endLocal":"x"},"rrule":"FREQ=DAILY"}
    ]});
    let mut e = TokizoraEngine::from_snapshot_json(&snap.to_string()).unwrap();
    assert_eq!(e.list_items().len(), 3);
    let _ = e.project_day("2026-01-01", "UTC", QuietHoursConfig::default());
    let _ = e.project_range("2026-01-01", "2026-01-31", "Asia/Tokyo", QuietHoursConfig::default());
    let _ = e.bulk_shift_remaining("2026-01-01", 0, 5, "UTC", 0);
    let _ = e.export_snapshot_json().unwrap();
    // Leniency: item "a" is readable (projection works)
    let d = e.project_day("2026-01-01", "UTC", QuietHoursConfig::default());
    let _ = d;
    // But deleting (no validation) a legacy item must still work.
    e.apply(Command::DeleteItem { item_id: "a".into() }, 0).unwrap();
}

#[test]
fn legacy_lossy_floating_offset_items_are_still_projectable() {
    let snap = json!({"version":1,"items":[
        {"id":"a","kind":"event","title":"a","timeMode":{"kind":"floatingLocal","startLocal":"2026-01-01T09:00:00-05:00","endLocal":"2026-01-01T10:00:00+01:00"}}
    ]});
    let e = TokizoraEngine::from_snapshot_json(&snap.to_string()).unwrap();
    let d = e.project_day("2026-01-01", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(d.timed_items.len(), 1);
}

#[test]
fn history_cap_redo_and_full_undo_consistent() {
    let mut e = TokizoraEngine::new();
    let n = MAX_HISTORY_DEPTH + 10;
    for i in 0..n {
        create(&mut e, floating(&format!("i{i}"), "2026-04-10T10:00:00", "2026-04-10T11:00:00"));
    }
    let full = e.export_snapshot();
    for _ in 0..MAX_HISTORY_DEPTH {
        assert!(e.undo(0).is_some());
    }
    assert!(e.undo(0).is_none());
    assert_eq!(e.list_items().len(), 10);
    for _ in 0..MAX_HISTORY_DEPTH {
        assert!(e.redo(0).is_some());
    }
    assert!(e.redo(0).is_none());
    assert_eq!(e.export_snapshot(), full);
    // After undo, a new command clears redo.
    e.undo(0).unwrap();
    create(&mut e, floating("z", "2026-04-10T10:00:00", "2026-04-10T11:00:00"));
    assert!(!e.can_redo());
}

#[test]
fn dispatch_json_bad_input_is_serialization_error() {
    let mut e = TokizoraEngine::new();
    for bad in [
        "",
        "null",
        "[]",
        "{}",
        r#"{"method":"getItem"}"#,
        r#"{"method":"getItem","itemId":5}"#,
        r#"{"method":"nope"}"#,
        r#"{"method":"bulkShiftRemaining","date":"2026-01-01","afterMinute":-1,"deltaMin":1,"viewTz":"UTC"}"#,
        r#"{"method":"bulkShiftRemaining","date":"2026-01-01","afterMinute":70000,"deltaMin":1,"viewTz":"UTC"}"#,
        r#"{"method":"bulkShiftRemaining","date":"2026-01-01","afterMinute":0,"deltaMin":1.5,"viewTz":"UTC"}"#,
        r#"{"method":"applyCommand","command":{"kind":"zzz"}}"#,
        r#"{"method":"applyCommand"}"#,
        r#"{"method":"projectDay","date":"2026-01-01","viewTz":"UTC","quietHours":5}"#,
        r#"{"method":"undo""#,
    ] {
        let r = e.dispatch_json(bad, 0);
        assert!(matches!(r, Err(CoreError::SerializationError(_))), "{bad}: {r:?}");
    }
    // Extra fields are tolerated and results equal the direct call.
    let out = e.dispatch_json(r#"{"method":"listItems","extra":1}"#, 0).unwrap();
    assert_eq!(out, "[]");
    // Every parameterless variant.
    for m in ["listItems","listUnscheduled","undo","redo","flushDueSync","pendingSyncOperations","exportSnapshot"] {
        e.dispatch_json(&format!(r#"{{"method":"{m}"}}"#), 0).unwrap();
    }
}

#[test]
fn dispatch_every_variant_matches_direct_calls() {
    let mut a = TokizoraEngine::new();
    let mut b = TokizoraEngine::new();
    let it = rfloat("m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY");
    let create = json!({"method":"applyCommand","command":{"kind":"createItem","item":it}});
    let ra: serde_json::Value = serde_json::from_str(&a.dispatch_json(&create.to_string(), 5).unwrap()).unwrap();
    let rb = serde_json::to_value(b.apply(Command::CreateItem{item: it}, 5).unwrap()).unwrap();
    assert_eq!(ra, rb);
    let pd = a.dispatch_json(r#"{"method":"projectRange","startDate":"2026-12-08","endDate":"2026-12-10","viewTz":"UTC"}"#, 0).unwrap();
    assert_eq!(v(&pd), serde_json::to_value(b.project_range("2026-12-08","2026-12-10","UTC",QuietHoursConfig::default()).unwrap()).unwrap());
    let sa = a.dispatch_json(r#"{"method":"exportSnapshot"}"#, 0).unwrap();
    assert_eq!(v(&sa), serde_json::to_value(b.export_snapshot()).unwrap());
    let ba: serde_json::Value = serde_json::from_str(&a.dispatch_json(r#"{"method":"bulkShiftRemaining","date":"2026-12-09","afterMinute":0,"deltaMin":10,"viewTz":"UTC"}"#, 7).unwrap()).unwrap();
    let bb = serde_json::to_value(b.bulk_shift_remaining("2026-12-09",0,10,"UTC",7).unwrap()).unwrap();
    assert_eq!(ba, bb);
    assert_eq!(v(&a.dispatch_json(r#"{"method":"pendingSyncOperations"}"#,0).unwrap()), serde_json::to_value(b.pending_sync_operations()).unwrap());
    assert_eq!(v(&a.dispatch_json(r#"{"method":"flushDueSync"}"#,100).unwrap()), serde_json::to_value(b.flush_due_sync(100)).unwrap());
}

#[test]
fn padded_and_fractional_floating_recurring_master_shifts_and_cascades() {
    let mut e = TokizoraEngine::new();
    create(&mut e, rfloat("m", " 2026-12-07T15:00:00 ", "2026-12-07T15:30:00.0", "FREQ=DAILY"));
    let orig = e.export_snapshot();
    let r = e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    assert_eq!(r.affected_ids.len(), 1, "{r:?}");
    let d = day(&e, "2026-12-09", "UTC");
    assert_eq!(d.len(), 1, "{d:?}");
    assert_eq!(d[0].1, "15:30");
    // Second run is idempotent in identity (no duplicate series occurrence)
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    assert_eq!(day(&e, "2026-12-09", "UTC").len(), 1);
    e.apply(Command::DeleteItem { item_id: "m".into() }, 0).unwrap();
    assert!(e.list_items().is_empty());
    e.undo(0).unwrap();
    e.undo(0).unwrap();
    e.undo(0).unwrap();
    assert_eq!(e.export_snapshot(), orig);
}

#[test]
fn bulk_shift_after_minute_filters_recurring_and_view_tz_changes_date() {
    // Fixed-UTC recurring with TZID: in Tokyo the 17:00Z occurrence is the next morning.
    let mut m = item("fx", json!({"kind":"fixedUtc","startUtc":"2026-12-07T17:00:00Z","endUtc":"2026-12-07T17:30:00Z"}));
    m.rrule = Some("TZID=Asia/Tokyo;FREQ=DAILY".into());
    let mut e = TokizoraEngine::with_items(vec![m]);
    let r = e.bulk_shift_remaining("2026-12-09", 0, 10, "Asia/Tokyo", 0).unwrap();
    assert_eq!(r.affected_ids.len(), 1, "{r:?}");
    let r = e.bulk_shift_remaining("2026-12-09", 24 * 60 - 1, 10, "Asia/Tokyo", 0).unwrap();
    assert!(r.affected_ids.is_empty());
}

#[test]
fn bulk_shift_extreme_deltas_on_recurring_are_atomic() {
    let mut e = TokizoraEngine::with_items(vec![rfloat(
        "m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY",
    )]);
    let orig = e.export_snapshot();
    let _ = e.bulk_shift_remaining("2026-12-09", 0, i32::MAX, "UTC", 0);
    let _ = e.bulk_shift_remaining("2026-12-09", 0, i32::MIN, "UTC", 0);
    let _ = e.bulk_shift_remaining("2026-12-09", 0, 0, "UTC", 0);
    for _ in 0..5 { e.undo(0); }
    assert_eq!(e.export_snapshot(), orig);
}

#[test]
fn materialized_override_does_not_inherit_master_provider_identity() {
    let mut m = rfloat("m", "2026-12-07T15:00:00", "2026-12-07T15:30:00", "FREQ=DAILY");
    m.external_id = Some("google-abc".into());
    m.ical_uid = Some("uid-1@example".into());
    m.sync_state = SyncState::Clean;
    let mut e = TokizoraEngine::with_items(vec![m]);
    e.bulk_shift_remaining("2026-12-09", 0, 30, "UTC", 0).unwrap();
    let o = e.get_item("m::2026-12-09T15:00:00").unwrap();
    assert_eq!(o.recurrence_master_id.as_deref(), Some("m"));
    assert_eq!(o.sync_state, SyncState::PendingPush);
    // The override must not claim the master's provider event id (it would clobber the series).
    assert_eq!(o.external_id, None, "{o:?}");
    assert_eq!(o.ical_uid.as_deref(), Some("uid-1@example"));
}

#[test]
fn dst_gap_and_overlap_recurring_fixed_utc_no_duplicates_after_shift() {
    // 02:30 EST daily (07:30Z) crosses the 2026-03-08 gap; 01:30 EDT (05:30Z) the 2026-11-01 overlap.
    for (start, dates) in [
        ("2026-03-01T07:30:00Z", ["2026-03-07", "2026-03-08", "2026-03-09"]),
        ("2026-10-25T05:30:00Z", ["2026-10-31", "2026-11-01", "2026-11-02"]),
    ] {
        let mut m = item("x", json!({"kind":"fixedUtc","startUtc":start,"endUtc":start.replace(":30:00Z", ":50:00Z")}));
        m.rrule = Some("TZID=America/New_York;FREQ=DAILY".into());
        let mut e = TokizoraEngine::with_items(vec![m]);
        let before: Vec<_> = dates.iter().map(|d| day(&e, d, "America/New_York")).collect();
        let orig = e.export_snapshot();
        let r = e.bulk_shift_remaining(dates[1], 0, 20, "America/New_York", 0).unwrap();
        assert_eq!(r.affected_ids.len(), 1, "{start}: {r:?} before={before:?}");
        let all: Vec<_> = dates.iter().flat_map(|d| day(&e, d, "America/New_York")).collect();
        let mut ids: Vec<_> = all.iter().map(|x| x.0.clone()).collect();
        ids.sort();
        let n = ids.len();
        ids.dedup();
        assert_eq!(n, ids.len(), "{start}: dup {all:?}");
        assert_eq!(n, 3, "{start}: {all:?}");
        e.undo(0).unwrap();
        assert_eq!(e.export_snapshot(), orig);
    }
}

/// Undo re-arms the sync debounce at the undo time; compare persisted calendar data only.
fn without_queue(mut snapshot: EngineSnapshot) -> EngineSnapshot {
    snapshot.pending_sync.clear();
    snapshot
}
