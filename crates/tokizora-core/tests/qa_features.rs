//! Adversarial QA for core-features: prefs/undo interleavings, role holes, free_busy leakage,
//! origin tz edge cases. Real engine, real jiff tz data, no mocks.

use serde_json::json;
use tokizora_core::*;

fn item(id: &str, cal: &str, tm: serde_json::Value, sync: &str) -> CalendarItem {
    serde_json::from_value(json!({
        "id": id, "calendarId": cal, "kind": "event", "title": format!("T-{id}"),
        "notes": "secret notes", "location": "secret place",
        "checklist": [{"id":"c1","label":"secret todo","done":false}],
        "externalId": "ext-secret", "icalUid": "uid-secret", "colorHex": "#FF0000",
        "buffers": {"prepMin": 5, "travelMin": 10, "recoveryMin": 5},
        "timeMode": tm, "syncState": sync
    }))
    .unwrap()
}
fn fixed(id: &str, cal: &str, s: &str, e: &str, sync: &str) -> CalendarItem {
    item(id, cal, json!({"kind":"fixedUtc","startUtc":s,"endUtc":e}), sync)
}
fn layer(id: &str, role: Option<LayerRole>) -> Layer {
    Layer {
        id: id.into(),
        name: format!("L {id}"),
        color_hex: Some("#64D2C5".into()),
        sharing: role.map(|r| LayerSharing {
            owner_id: "o".into(),
            owner_display_name: "O".into(),
            my_role: r,
            members: vec![],
            remote_id: None,
        }),
        subscription: LayerSubscription::default(),
    }
}
fn prefs(on: bool, m: RecurrenceTzMode) -> EnginePreferences {
    EnginePreferences { sync_local_only_items: on, default_recurrence_tz_mode: m, ..Default::default() }
}
fn up(e: &mut TokizoraEngine, l: Layer) {
    e.apply(Command::UpsertLayer { layer: l }, 0).unwrap();
}
fn create(e: &mut TokizoraEngine, it: CalendarItem, now: i64) {
    e.apply(Command::CreateItem { item: it }, now).unwrap();
}
fn is_ro(r: &Result<EngineMutationResult, CoreError>) -> bool {
    matches!(r, Err(CoreError::LayerReadOnly { .. }))
}

// ------------------------------------------------------------ undo / sync interleavings

#[test]
fn pref_on_edit_local_then_pref_off_then_undo_pref_within_grace_requeues() {
    let mut e = TokizoraEngine::new();
    e.apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 0).unwrap();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    assert_eq!(e.pending_sync_count(), 1);
    e.apply(Command::SetPreferences { preferences: EnginePreferences::default() }, 2_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    // Undo the pref within the grace window: the queued edit is live again, not lost.
    e.undo(3_000).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    let ops = e.flush_due_sync(6_000);
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0].item_id, "a");
    assert_eq!(e.get_item("a").unwrap().sync_state, SyncState::LocalOnly);
}

#[test]
fn pref_on_edit_then_undo_edit_then_undo_pref_never_pushes() {
    let mut e = TokizoraEngine::new();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 0);
    e.apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 10).unwrap();
    let mut u = e.get_item("a").unwrap().clone();
    u.title = "x".into();
    e.apply(Command::UpdateItem { item: u }, 20).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    e.undo(30).unwrap();
    e.undo(40).unwrap();
    assert!(e.flush_due_sync(1_000_000).is_empty());
    // Redo both: pref on, edit queued again.
    e.redo(50).unwrap();
    e.redo(60).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
}

#[test]
fn set_layer_subscription_undo_while_items_pending_keeps_queue_intact() {
    let mut e = TokizoraEngine::new();
    up(&mut e, layer("w", None));
    create(&mut e, fixed("a", "w", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"), 1_000);
    assert_eq!(e.pending_sync_count(), 1);
    let sub = LayerSubscription { show_on_home: false, color_override: Some("#112233".into()), muted: true, ..Default::default() };
    e.apply(Command::SetLayerSubscription { layer_id: "w".into(), subscription: sub }, 2_000).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    assert_eq!(e.next_sync_deadline_ms(), Some(6_000), "subscription change must not re-arm debounce");
    e.undo(3_000).unwrap();
    assert_eq!(e.pending_sync_count(), 1);
    assert_eq!(e.next_sync_deadline_ms(), Some(6_000));
    e.undo(3_500).unwrap(); // undo create -> cancels push
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.flush_due_sync(1_000_000).is_empty());
    // Subscription is local-only: never touches item sync_state.
    e.redo(4_000).unwrap();
    e.redo(4_500).unwrap();
    assert_eq!(e.get_item("a").unwrap().sync_state, SyncState::PendingPush);
}

#[test]
fn delete_layer_cascade_undo_within_grace_pushes_nothing_and_restores_baselines() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("a", "w", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("b", "w", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
        fixed("k", "other", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
    ]);
    let before: Vec<CalendarItem> = e.list_items().to_vec();
    let r = e.apply(Command::DeleteLayer { layer_id: "w".into(), cascade: true }, 1_000).unwrap();
    assert_eq!(r.pending_sync_count, 2);
    assert_eq!(e.list_items().len(), 1);
    e.undo(2_000).unwrap();
    assert_eq!(e.list_items(), before.as_slice(), "byte-identical restore incl. sync_state");
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.flush_due_sync(1_000_000).is_empty(), "no external push for an undone delete");
    // Redo then flush: deletes are pushed.
    e.redo(3_000).unwrap();
    let ops = e.flush_due_sync(8_000);
    assert_eq!(ops.len(), 2);
    assert!(ops.iter().all(|o| o.kind == SyncOperationKind::Delete));
    // Undo AFTER flush re-queues upserts for restored items.
    e.undo(9_000).unwrap();
    let ops = e.flush_due_sync(14_000);
    assert_eq!(ops.len(), 2);
    assert!(ops.iter().all(|o| o.kind == SyncOperationKind::Upsert));
}

#[test]
fn rapid_repeat_undo_redo_never_panics_or_leaks_queue() {
    let mut e = TokizoraEngine::new();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"), 0);
    for i in 0..200 {
        let _ = e.undo(i);
        let _ = e.undo(i);
        let _ = e.redo(i);
        let _ = e.redo(i);
        let _ = e.redo(i);
    }
    assert_eq!(e.list_items().len(), 1);
    assert!(e.pending_sync_count() <= 1);
}

// ------------------------------------------------------------ role enforcement

fn viewer_engine() -> TokizoraEngine {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("v", "shared", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("w", "mine", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
    ]);
    up(&mut e, layer("shared", Some(LayerRole::Viewer)));
    up(&mut e, layer("mine", None));
    e
}

#[test]
fn update_cannot_move_item_out_of_or_into_viewer_layer() {
    let mut e = viewer_engine();
    let mut out = e.get_item("v").unwrap().clone();
    out.calendar_id = "mine".into();
    assert!(is_ro(&e.apply(Command::UpdateItem { item: out }, 0)));
    let mut into = e.get_item("w").unwrap().clone();
    into.calendar_id = "shared".into();
    assert!(is_ro(&e.apply(Command::UpdateItem { item: into }, 0)));
    assert_eq!(e.get_item("v").unwrap().calendar_id, "shared");
}

#[test]
fn schedule_bulkshift_delete_blocked_on_viewer_items_atomically() {
    let mut e = viewer_engine();
    let tm = TimeMode::Unscheduled;
    assert!(is_ro(&e.apply(Command::ScheduleItem { item_id: "v".into(), time_mode: tm }, 0)));
    // Mixed bulk shift: one writable + one viewer item -> all-or-nothing.
    let r = e.apply(Command::BulkShift { item_ids: vec!["w".into(), "v".into()], delta_min: 30 }, 0);
    assert!(is_ro(&r));
    assert!(matches!(e.get_item("w").unwrap().time_mode, TimeMode::FixedUtc { ref start_utc, .. } if start_utc == "2026-04-10T10:00:00Z"));
    assert!(is_ro(&e.apply(Command::DeleteItem { item_id: "v".into() }, 0)));
    assert!(!e.can_redo());
}

#[test]
fn bulk_shift_remaining_skips_viewer_and_hidden_occurrences_of_recurring_series() {
    let mut snap = viewer_engine().export_snapshot();
    let mut m = fixed("rv", "shared", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean");
    m.rrule = Some("FREQ=DAILY".into());
    let mut mine = fixed("rw", "mine", "2026-04-10T10:30:00Z", "2026-04-10T11:00:00Z", "clean");
    mine.rrule = Some("FREQ=DAILY".into());
    snap.items.push(m);
    snap.items.push(mine);
    let mut e = TokizoraEngine::from_snapshot(snap);
    let r = e.bulk_shift_remaining("2026-04-12", 0, 15, "UTC", 0).unwrap();
    assert!(!r.affected_ids.is_empty());
    assert!(r.affected_ids.iter().all(|id| id.starts_with("rw::")), "{:?}", r.affected_ids);
    assert!(e.list_items().iter().all(|i| i.recurrence_master_id.as_deref() != Some("rv")));
}

#[test]
fn ics_reimport_into_layer_downgraded_to_viewer_fails_atomically() {
    const ICS: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Feed\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:A\r\nDTSTART:20260410T100000Z\r\nDTEND:20260410T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    const ICS2: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Feed\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:A changed\r\nDTSTART:20260410T100000Z\r\nDTEND:20260410T110000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b@x\r\nSUMMARY:B\r\nDTSTART:20260411T100000Z\r\nDTEND:20260411T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let mut e = TokizoraEngine::new();
    let s = e.import_ics(ICS, &ImportIcsOptions::default(), 0).unwrap();
    up(&mut e, layer(&s.layer_id, Some(LayerRole::Viewer)));
    let before = e.list_items().to_vec();
    let r = e.import_ics(ICS2, &ImportIcsOptions::default(), 10);
    assert!(matches!(r, Err(CoreError::LayerReadOnly { .. })), "{r:?}");
    assert_eq!(e.list_items(), before.as_slice(), "nothing partially applied");
}

#[test]
fn upsert_layer_can_change_my_role_documented_host_driven() {
    // my_role is host/server-derived; the engine has no identity, so UpsertLayer is the channel
    // by which the host applies role changes (promotion AND downgrade). Documented, intended.
    let mut e = viewer_engine();
    up(&mut e, layer("shared", Some(LayerRole::Editor)));
    e.apply(Command::DeleteItem { item_id: "v".into() }, 0).unwrap();
}

#[test]
fn override_for_viewer_master_cannot_be_created_in_viewer_layer_but_can_via_writable_layer_is_flagged() {
    let mut e = viewer_engine();
    let mut ov = fixed("ov", "shared", "2026-04-11T12:00:00Z", "2026-04-11T13:00:00Z", "clean");
    ov.recurrence_master_id = Some("v".into());
    ov.original_start_utc = Some("2026-04-11T10:00:00Z".into());
    assert!(is_ro(&e.apply(Command::CreateItem { item: ov.clone() }, 0)));
    // Same override placed in a WRITABLE layer must not alter the viewer's series either.
    ov.calendar_id = "mine".into();
    assert!(is_ro(&e.apply(Command::CreateItem { item: ov }, 0)));
    // A viewer-layer series with an override target in a writable layer: bulk-shift of the
    // writable layer's own items is unaffected.
    assert!(e.apply(Command::BulkShift { item_ids: vec!["w".into()], delta_min: 5 }, 0).is_ok());
}

// ------------------------------------------------------------ free_busy leakage

fn fb_engine() -> TokizoraEngine {
    let mut e = TokizoraEngine::new();
    up(&mut e, layer("fb", Some(LayerRole::FreeBusy)));
    let mut m = fixed("m", "fb", "2026-04-06T10:00:00Z", "2026-04-06T11:00:00Z", "clean");
    m.rrule = Some("FREQ=DAILY".into());
    m.origin_tz = Some("Europe/Paris".into());
    let mut ov = fixed("ov", "fb", "2026-04-08T15:00:00Z", "2026-04-08T16:00:00Z", "clean");
    ov.recurrence_master_id = Some("m".into());
    ov.original_start_utc = Some("2026-04-08T10:00:00Z".into());
    ov.title = "OVERRIDE secret".into();
    let allday = item("ad", "fb", json!({"kind":"allDay","startDate":"2026-04-09","endDate":"2026-04-09"}), "clean");
    let unsched = item("un", "fb", json!({"kind":"unscheduled"}), "clean");
    let floating = item("fl", "fb", json!({"kind":"floatingLocal","startLocal":"2026-04-07T09:00:00","endLocal":"2026-04-07T10:00:00","originTz":"Asia/Tokyo"}), "clean");
    for it in [m, ov, allday, unsched, floating] {
        let mut snap = e.export_snapshot();
        snap.items.push(it);
        e = TokizoraEngine::from_snapshot(snap);
    }
    e
}

#[test]
fn free_busy_never_leaks_in_any_projection() {
    let e = fb_engine();
    let range = e.project_range("2026-04-05", "2026-04-12", "UTC", QuietHoursConfig::default()).unwrap();
    let blob = serde_json::to_string(&range).unwrap();
    for needle in ["secret", "T-m", "T-ov", "T-ad", "T-fl", "ext-secret", "uid-secret", "#FF0000", "OVERRIDE"] {
        assert!(!blob.contains(needle), "leaked `{needle}` in range: {blob}");
    }
    let day = e.project_day("2026-04-08", "UTC", QuietHoursConfig::default()).unwrap();
    let blob = serde_json::to_string(&day).unwrap();
    for needle in ["secret", "T-m", "T-ov", "ext-secret", "uid-secret", "#FF0000"] {
        assert!(!blob.contains(needle), "leaked `{needle}` in day: {blob}");
    }
    // Hidden-include path too.
    let blob = serde_json::to_string(
        &e.project_day_with("2026-04-08", "UTC", QuietHoursConfig::default(), ProjectionOptions { include_hidden_layers: true }).unwrap(),
    ).unwrap();
    assert!(!blob.contains("secret") && !blob.contains("OVERRIDE"));
    assert!(e.list_unscheduled().is_empty());
    // And via the dispatch JSON path.
    let mut e = e;
    let out = e.dispatch_json(r#"{"method":"projectRange","startDate":"2026-04-05","endDate":"2026-04-12","viewTz":"Asia/Tokyo"}"#, 0).unwrap();
    assert!(!out.contains("secret") && !out.contains("OVERRIDE"), "{out}");
}

#[test]
fn free_busy_blocks_still_show_correct_times_and_busy_flag() {
    let e = fb_engine();
    let day = e.project_day("2026-04-08", "UTC", QuietHoursConfig::default()).unwrap();
    // Override moved the 04-08 occurrence to 15:00; no duplicate at 10:00.
    let starts: Vec<&str> = day.timed_items.iter().map(|t| t.start_label.as_str()).collect();
    assert_eq!(starts, vec!["15:00"], "{starts:?}");
    assert!(day.timed_items.iter().all(|t| t.busy_only && t.read_only && t.item.title == "Busy"));
}

#[test]
fn free_busy_origin_tz_and_floating_origin_do_not_reveal_location() {
    let e = fb_engine();
    let day = e.project_day("2026-04-07", "UTC", QuietHoursConfig::default()).unwrap();
    let blob = serde_json::to_string(&day).unwrap();
    assert!(!blob.contains("Asia/Tokyo"), "floating originTz leaked (travel location): {blob}");
    assert!(!blob.contains("Europe/Paris"), "originTz leaked: {blob}");
}

// ------------------------------------------------------------ origin tz

fn ny_series(start: &str, end: &str, origin: &str) -> CalendarItem {
    let mut m = fixed("ny", "local", start, end, "clean");
    m.rrule = Some("FREQ=DAILY".into());
    m.origin_tz = Some(origin.into());
    m
}

#[test]
fn origin_dst_gap_wall_clock_is_deterministic_and_never_panics() {
    // 02:30 NY wall clock series starting before spring-forward (2026-03-08 02:30 does not exist).
    // 02:30 EST == 07:30Z.
    let e = TokizoraEngine::with_items(vec![ny_series("2026-03-06T07:30:00Z", "2026-03-06T08:00:00Z", "America/New_York")]);
    for tz in ["Asia/Tokyo", "America/New_York", "UTC", "Pacific/Chatham"] {
        let r = e.project_range("2026-03-06", "2026-03-11", tz, QuietHoursConfig::default()).unwrap();
        let mut starts: Vec<String> = r.days.iter().flat_map(|d| d.timed_items.iter())
            .map(|t| match &t.item.time_mode { TimeMode::FixedUtc{start_utc,..} => start_utc.clone(), _ => unreachable!() }).collect();
        starts.sort();
        starts.dedup();
        // One occurrence per civil day in NY; on the gap day jiff resolves 02:30 forward (03:30 EDT == 07:30Z).
        assert!(starts.contains(&"2026-03-08T07:30:00Z".to_string()), "{tz}: {starts:?}");
        assert!(starts.contains(&"2026-03-09T06:30:00Z".to_string()), "{tz}: {starts:?}");
    }
}

#[test]
fn origin_dst_overlap_fall_back_yields_one_occurrence_per_day() {
    // 01:30 NY on 2026-11-01 is ambiguous (EDT/EST). Series from 2026-10-30 05:30Z (01:30 EDT).
    let e = TokizoraEngine::with_items(vec![ny_series("2026-10-30T05:30:00Z", "2026-10-30T06:00:00Z", "America/New_York")]);
    let r = e.project_range("2026-10-30", "2026-11-03", "America/New_York", QuietHoursConfig::default()).unwrap();
    let n: usize = r.days.iter().map(|d| d.timed_items.len()).sum();
    assert_eq!(n, 5, "one per day, none duplicated by the overlap");
}

#[test]
fn invalid_origin_tz_in_snapshot_is_left_out_and_reported() {
    let e = TokizoraEngine::with_items(vec![ny_series("2026-03-06T07:30:00Z", "2026-03-06T08:00:00Z", "Mars/Olympus")]);
    let day = e.project_day("2026-03-07", "UTC", QuietHoursConfig::default()).unwrap();
    assert!(day.timed_items.is_empty());
    assert_eq!(e.unreadable_items().len(), 1);
    // And it must reject on create/update, not only at projection time.
    let mut e = TokizoraEngine::new();
    let r = e.apply(Command::CreateItem { item: ny_series("2026-03-06T07:30:00Z", "2026-03-06T08:00:00Z", "Mars/Olympus") }, 0);
    assert!(r.is_err(), "invalid origin_tz accepted on create");
}

#[test]
fn floating_local_unaffected_by_origin_mode_and_pref_flips() {
    let mut f = item("f", "local", json!({"kind":"floatingLocal","startLocal":"2026-03-09T09:00:00","endLocal":"2026-03-09T10:00:00"}), "clean");
    f.rrule = Some("FREQ=DAILY".into());
    let mut e = TokizoraEngine::with_items(vec![f]);
    let a = serde_json::to_string(&e.project_range("2026-03-07", "2026-03-12", "Asia/Tokyo", QuietHoursConfig::default()).unwrap()).unwrap();
    e.apply(Command::SetPreferences { preferences: prefs(false, RecurrenceTzMode::FollowCurrent) }, 0).unwrap();
    let b = serde_json::to_string(&e.project_range("2026-03-07", "2026-03-12", "Asia/Tokyo", QuietHoursConfig::default()).unwrap()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn stamped_mode_survives_snapshot_roundtrip_and_ics_reimport_is_idempotent_after_pref_flip() {
    const ICS: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:NY\r\nBEGIN:VEVENT\r\nUID:ny@x\r\nSUMMARY:S\r\nDTSTART;TZID=America/New_York:20260302T090000\r\nDTEND;TZID=America/New_York:20260302T100000\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let mut e = TokizoraEngine::new();
    e.import_ics(ICS, &ImportIcsOptions::default(), 0).unwrap();
    let id = e.list_items()[0].id.clone();
    assert_eq!(e.get_item(&id).unwrap().recurrence_tz_mode, Some(RecurrenceTzMode::Origin));
    e.apply(Command::SetPreferences { preferences: prefs(false, RecurrenceTzMode::FollowCurrent) }, 1).unwrap();
    let again = e.import_ics(ICS, &ImportIcsOptions::default(), 2).unwrap();
    assert_eq!((again.imported, again.updated, again.skipped), (0, 0, 1), "pref flip must not make re-import dirty");
    assert_eq!(e.get_item(&id).unwrap().recurrence_tz_mode, Some(RecurrenceTzMode::Origin));
    let rt = TokizoraEngine::from_snapshot_json(&e.export_snapshot_json().unwrap()).unwrap();
    assert_eq!(rt.get_item(&id), e.get_item(&id));
}

#[test]
fn deleting_read_only_layer_is_local_unsubscribe_and_never_queues_remote_deletes() {
    for role in [LayerRole::Viewer, LayerRole::FreeBusy] {
        let mut e = viewer_engine();
        up(&mut e, layer("shared", Some(role)));
        let r = e.apply(Command::DeleteLayer { layer_id: "shared".into(), cascade: true }, 1_000).unwrap();
        assert!(e.get_item("v").is_none());
        assert_eq!(r.pending_sync_count, 0, "{role}: delete of someone else's items must not be pushed");
        assert!(e.flush_due_sync(1_000_000).is_empty());
        // undo/redo stay quiet too
        e.undo(2_000).unwrap();
        assert_eq!(e.pending_sync_count(), 0, "{role} undo");
        assert!(e.get_item("v").is_some());
        e.redo(3_000).unwrap();
        assert_eq!(e.pending_sync_count(), 0, "{role} redo");
        assert!(e.flush_due_sync(1_000_000).is_empty());
    }
    // Writable shared layers still push the deletes.
    let mut e = viewer_engine();
    up(&mut e, layer("shared", Some(LayerRole::Editor)));
    let r = e.apply(Command::DeleteLayer { layer_id: "shared".into(), cascade: true }, 1_000).unwrap();
    assert_eq!(r.pending_sync_count, 1);
}

#[test]
fn hidden_layers_filtered_everywhere_unless_requested_and_dispatch_matches_direct() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("h", "hid", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        item("hu", "hid", json!({"kind":"unscheduled"}), "clean"),
        fixed("s", "vis", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
    ]);
    let hidden = LayerSubscription { show_on_home: false, ..Default::default() };
    e.apply(Command::SetLayerSubscription { layer_id: "hid".into(), subscription: hidden }, 0).unwrap();
    let d = e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(d.timed_items.len(), 1);
    assert!(e.list_unscheduled().is_empty());
    let with = e.project_day_with("2026-04-10", "UTC", QuietHoursConfig::default(), ProjectionOptions { include_hidden_layers: true }).unwrap();
    assert_eq!(with.timed_items.len(), 2);
    let via = e.dispatch_json(r#"{"method":"projectDay","date":"2026-04-10","viewTz":"UTC","includeHiddenLayers":true}"#, 0).unwrap();
    let parse = |t: &str| serde_json::from_str::<serde_json::Value>(t).unwrap();
    assert_eq!(parse(&via), parse(&serde_json::to_string(&with).unwrap()));
    // Hidden layer's items are not shifted by "shift the rest of today" either.
    let r = e.bulk_shift_remaining("2026-04-10", 0, 10, "UTC", 0).unwrap();
    assert_eq!(r.affected_ids, vec!["s"]);
    // Garbage dispatch input errors, never panics.
    assert!(e.dispatch_json(r#"{"method":"applyCommand","command":{"kind":"setPreferences","preferences":{"defaultRecurrenceTzMode":"sideways"}}}"#, 0).is_err());
    assert!(e.dispatch_json("{", 0).is_err());
}
