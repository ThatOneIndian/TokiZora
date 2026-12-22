//! Integration tests for the offline `.ics` importer (handwritten fixtures, no real data).

use serde_json::json;
use tokizora_core::*;

const GOOGLE: &str = include_str!("fixtures/google.ics");
const APPLE: &str = include_str!("fixtures/apple.ics");
const OUTLOOK: &str = include_str!("fixtures/outlook.ics");
const DST: &str = include_str!("fixtures/dst.ics");
const MISC: &str = include_str!("fixtures/misc.ics");

fn opts() -> ImportIcsOptions {
    ImportIcsOptions::default()
}

fn import(engine: &mut TokizoraEngine, text: &str, now: i64) -> IcsImportSummary {
    engine.import_ics(text, &opts(), now).expect("import")
}

fn by_uid<'a>(items: &'a [CalendarItem], uid: &str) -> Vec<&'a CalendarItem> {
    items
        .iter()
        .filter(|i| i.ical_uid.as_deref() == Some(uid))
        .collect()
}

fn master<'a>(items: &'a [CalendarItem], uid: &str) -> &'a CalendarItem {
    by_uid(items, uid)
        .into_iter()
        .find(|i| i.recurrence_master_id.is_none())
        .unwrap_or_else(|| panic!("no master for {uid}"))
}

fn fixed(item: &CalendarItem) -> (String, String) {
    match &item.time_mode {
        TimeMode::FixedUtc { start_utc, end_utc } => (start_utc.clone(), end_utc.clone()),
        other => panic!("expected FixedUtc, got {other:?}"),
    }
}

fn labels(engine: &TokizoraEngine, date: &str, tz: &str) -> Vec<(String, String)> {
    engine
        .project_day(date, tz, QuietHoursConfig::default())
        .unwrap()
        .timed_items
        .into_iter()
        .map(|t| (t.item.title.clone(), t.start_label))
        .collect()
}

#[test]
fn google_export_maps_layer_utc_rrule_exdate_override_allday() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, GOOGLE, 1_000);
    assert_eq!(s.layer_name, "Family Calendar");
    assert!(s.layer_id.starts_with("ics-"));
    assert!(s.import_id.starts_with("imp-"));
    assert_eq!(s.failed, 0);
    // standup master + exdate + override, holiday, birthday, cancelled = 6
    assert_eq!((s.imported, s.updated, s.skipped), (6, 0, 0));
    assert!(s.warnings.is_empty(), "{:?}", s.warnings);

    let items = engine.list_items();
    assert!(items.iter().all(|i| i.calendar_id == s.layer_id));

    let m = master(items, "standup-1@example.test");
    assert_eq!(fixed(m), ("2026-04-07T17:00:00Z".into(), "2026-04-07T17:30:00Z".into()));
    assert_eq!(
        m.rrule.as_deref(),
        Some("TZID=UTC;FREQ=WEEKLY;BYDAY=TU;COUNT=6")
    );
    assert_eq!(m.title, "Team standup");
    assert_eq!(m.location, "Room 4, Floor 2");
    assert_eq!(m.notes, "Weekly sync\nAgenda: status; blockers");
    assert_eq!(m.kind, ItemKind::Event);
    assert!(m.id.starts_with(&format!("{}:", s.layer_id)));
    let src = m.import_source.as_ref().unwrap();
    assert_eq!(src.uid, "standup-1@example.test");
    assert_eq!(src.calendar_name, "Family Calendar");
    assert_eq!(src.recurrence_id, None);
    // Provenance never leaks into notes.
    assert!(!m.notes.contains("standup-1"));

    // EXDATE -> cancelled override using the engine's override convention.
    let ex = engine
        .get_item(&format!("{}::2026-04-14T17:00:00Z", m.id))
        .expect("cancelled override");
    assert!(ex.is_cancelled);
    assert_eq!(ex.recurrence_master_id.as_deref(), Some(m.id.as_str()));
    assert_eq!(ex.original_start_utc.as_deref(), Some("2026-04-14T17:00:00Z"));
    assert_eq!(ex.rrule, None);

    // RECURRENCE-ID -> modified override.
    let ov = engine
        .get_item(&format!("{}::2026-04-21T17:00:00Z", m.id))
        .expect("modified override");
    assert!(!ov.is_cancelled);
    assert_eq!(ov.title, "Team standup (moved)");
    assert_eq!(fixed(ov).0, "2026-04-21T19:00:00Z");
    assert_eq!(
        ov.import_source.as_ref().unwrap().recurrence_id.as_deref(),
        Some("2026-04-21T17:00:00Z")
    );

    // All-day: DTEND exclusive -> inclusive end_date.
    let h = master(items, "holiday-1@example.test");
    assert_eq!(
        h.time_mode,
        TimeMode::AllDay {
            start_date: "2026-05-01".into(),
            end_date: "2026-05-02".into()
        }
    );
    let b = master(items, "birthday-1@example.test");
    assert_eq!(
        b.time_mode,
        TimeMode::AllDay {
            start_date: "2026-05-20".into(),
            end_date: "2026-05-20".into()
        }
    );
    assert_eq!(b.rrule.as_deref(), Some("FREQ=YEARLY"));

    // STATUS:CANCELLED is kept as a cancelled item.
    assert!(master(items, "cancelled-1@example.test").is_cancelled);

    // Only masters + exceptions were stored: no expansion at import time.
    assert_eq!(items.iter().filter(|i| i.rrule.is_some()).count(), 2);

    // Projection honours the exception: Apr 14 is gone, Apr 21 moved to 19:00.
    assert!(labels(&engine, "2026-04-14", "UTC").is_empty());
    assert_eq!(
        labels(&engine, "2026-04-21", "UTC"),
        vec![("Team standup (moved)".to_string(), "19:00".to_string())]
    );
    assert_eq!(
        labels(&engine, "2026-04-28", "UTC"),
        vec![("Team standup".to_string(), "17:00".to_string())]
    );
    let range = engine
        .project_range("2026-04-06", "2026-05-17", "UTC", QuietHoursConfig::default())
        .unwrap();
    let starts: Vec<String> = range
        .days
        .iter()
        .flat_map(|d| d.timed_items.iter().map(|t| format!("{} {}", d.date, t.start_label)))
        .collect();
    assert_eq!(
        starts,
        vec![
            "2026-04-07 17:00",
            "2026-04-21 19:00",
            "2026-04-28 17:00",
            "2026-05-05 17:00",
            "2026-05-12 17:00"
        ]
    );
}

#[test]
fn apple_export_tzid_folding_escapes_valarm_and_dst_aware_recurrence() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, APPLE, 0);
    assert_eq!(s.layer_name, "Home");
    assert_eq!((s.imported, s.failed), (1, 0));
    // VTIMEZONE resolved silently; VALARM + ATTENDEE reported.
    let msgs: Vec<&str> = s.warnings.iter().map(|w| w.message.as_str()).collect();
    assert!(msgs.iter().any(|m| m.contains("VALARM")), "{msgs:?}");
    assert!(msgs.iter().any(|m| m.contains("ATTENDEE")), "{msgs:?}");
    assert!(!msgs.iter().any(|m| m.contains("TZID")), "{msgs:?}");
    assert!(s.warnings.iter().all(|w| w.uid == "ABCD-1234-APPLE"));

    let m = master(engine.list_items(), "ABCD-1234-APPLE");
    assert_eq!(m.title, "Piano lesson");
    assert_eq!(m.location, "Studio B, 12 Example St");
    // VALARM's DESCRIPTION must not clobber the event's.
    assert_eq!(
        m.notes,
        "Bring the red book\nand a pencil; also snacks, please. Folded across\tmultiple lines with a back\\slash."
    );
    // 09:30 PST (UTC-8) on 2026-03-03.
    assert_eq!(fixed(m), ("2026-03-03T17:30:00Z".into(), "2026-03-03T18:30:00Z".into()));
    assert_eq!(
        m.rrule.as_deref(),
        Some("TZID=America/Los_Angeles;FREQ=WEEKLY;BYDAY=TU;COUNT=4")
    );
    // Recurrence stays in the event zone across the Mar 8 DST change.
    assert_eq!(labels(&engine, "2026-03-03", "America/Los_Angeles")[0].1, "09:30");
    assert_eq!(labels(&engine, "2026-03-10", "America/Los_Angeles")[0].1, "09:30");
    assert_eq!(labels(&engine, "2026-03-10", "UTC")[0].1, "16:30");
}

#[test]
fn outlook_windows_zones_duration_and_unknown_zone_fallback() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, OUTLOOK, 0);
    assert_eq!((s.imported, s.failed), (4, 0));
    let items = engine.list_items();

    // 14:00 PDT = 21:00Z; DURATION PT1H30M.
    let p = master(items, "040000008200E00074C5B7101A82E008-outlook");
    assert_eq!(fixed(p), ("2026-06-10T21:00:00Z".into(), "2026-06-10T22:30:00Z".into()));

    let w = master(items, "outlook-weekly");
    assert_eq!(
        w.rrule.as_deref(),
        Some("TZID=Europe/Berlin;FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T000000Z")
    );
    assert_eq!(fixed(w).0, "2026-01-05T09:00:00Z");
    assert_eq!(labels(&engine, "2026-07-06", "Europe/Berlin")[0].1, "10:00");

    // Unknown TZID -> warning + floating wall clock preserved.
    let odd = master(items, "outlook-odd-zone");
    assert_eq!(
        odd.time_mode,
        TimeMode::FloatingLocal {
            start_local: "2026-06-10T09:00:00".into(),
            end_local: "2026-06-10T10:00:00".into(),
            origin_tz: None
        }
    );
    let w: Vec<_> = s.warnings.iter().filter(|w| w.uid == "outlook-odd-zone").collect();
    assert_eq!(w.len(), 1, "deduplicated: {w:?}");
    assert!(w[0].message.contains("Totally Fake Standard Time"));

    // Windows "Tokyo Standard Time" + P1D duration.
    let t = master(items, "outlook-tokyo");
    assert_eq!(fixed(t), ("2026-06-11T00:00:00Z".into(), "2026-06-12T00:00:00Z".into()));
}

#[test]
fn windows_zone_table_covers_common_names() {
    for (win, iana) in [
        ("Eastern Standard Time", "America/New_York"),
        ("Pacific Standard Time", "America/Los_Angeles"),
        ("W. Europe Standard Time", "Europe/Berlin"),
        ("GMT Standard Time", "Europe/London"),
        ("Tokyo Standard Time", "Asia/Tokyo"),
        ("India Standard Time", "Asia/Kolkata"),
        ("AUS Eastern Standard Time", "Australia/Sydney"),
        ("Central Standard Time", "America/Chicago"),
        ("Mountain Standard Time", "America/Denver"),
        ("Romance Standard Time", "Europe/Paris"),
        ("China Standard Time", "Asia/Shanghai"),
    ] {
        assert_eq!(windows_zone_to_iana(win), Some(iana));
        assert_eq!(windows_zone_to_iana(&win.to_lowercase()), Some(iana));
    }
    assert_eq!(windows_zone_to_iana("Nope"), None);
}

#[test]
fn dst_gap_and_overlap_resolve_deterministically() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, DST, 0);
    assert_eq!(s.imported, 2);
    let items = engine.list_items();
    // 02:30 does not exist on 2026-03-08 in New York: compatible = later (03:30 EDT = 07:30Z).
    assert_eq!(
        fixed(master(items, "gap")),
        ("2026-03-08T07:30:00Z".into(), "2026-03-08T07:30:00Z".into())
    );
    // 01:30 on 2026-11-01 happens twice: compatible = earlier (EDT = 05:30Z).
    assert_eq!(
        fixed(master(items, "overlap")),
        ("2026-11-01T05:30:00Z".into(), "2026-11-01T06:30:00Z".into())
    );
    // Deterministic across repeated parses.
    let a = parse_ics(DST, &opts()).unwrap();
    let b = parse_ics(DST, &opts()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn floating_events_recurring_floating_and_vtodo() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, MISC, 0);
    assert_eq!(s.layer_name, "Misc");
    assert_eq!((s.imported, s.failed), (4, 0));
    let items = engine.list_items();

    let f = master(items, "float-1");
    assert_eq!(
        f.time_mode,
        TimeMode::FloatingLocal {
            start_local: "2026-04-15T06:30:00".into(),
            end_local: "2026-04-15T07:30:00".into(),
            origin_tz: None
        }
    );
    // Floating stays pinned regardless of view tz.
    assert_eq!(labels(&engine, "2026-04-15", "Asia/Tokyo")[0].1, "06:30");
    assert_eq!(labels(&engine, "2026-04-15", "America/New_York")[0].1, "06:30");

    let fw = master(items, "float-weekly");
    assert_eq!(fw.rrule.as_deref(), Some("FREQ=WEEKLY;COUNT=3"));
    assert!(matches!(&fw.time_mode, TimeMode::FloatingLocal { end_local, .. } if end_local == "2026-04-13T18:45:00"));

    let t1 = master(items, "todo-1");
    assert_eq!(t1.kind, ItemKind::Task);
    assert_eq!(t1.time_mode, TimeMode::Unscheduled);
    assert!(!t1.is_completed);
    assert_eq!(t1.notes, "Photos first");
    assert!(master(items, "todo-2").is_completed);
    assert!(engine.list_unscheduled().iter().any(|i| i.title == "Renew passport"));
    assert!(s.warnings.iter().any(|w| w.uid == "todo-1" && w.message.contains("DUE")));
}

#[test]
fn malformed_input_never_panics() {
    let mut engine = TokizoraEngine::new();
    for bad in ["", "garbage", "BEGIN:VEVENT\nEND:VEVENT", "\u{feff}", "BEGIN:VCALENDA", "\u{0}\u{1}:::;;;\"\"\""] {
        assert!(
            matches!(engine.import_ics(bad, &opts(), 0), Err(CoreError::InvalidIcs(_))),
            "input {bad:?}"
        );
    }
    assert!(engine.list_items().is_empty());
    assert!(!engine.can_undo());

    // Truncated: missing END:VEVENT and END:VCALENDAR -> recovered with warnings.
    let truncated = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:t1\nSUMMARY:Cut off\nDTSTART:20260101T100000Z\n";
    let s = engine.import_ics(truncated, &opts(), 0).unwrap();
    assert_eq!(s.imported, 1);
    assert!(s.warnings.iter().any(|w| w.message.contains("missing END")));

    // One bad event does not sink the good ones.
    let mixed = "BEGIN:VCALENDAR\r\n\
        BEGIN:VEVENT\r\nUID:bad-date\r\nSUMMARY:Bad\r\nDTSTART:2026-13-45\r\nEND:VEVENT\r\n\
        BEGIN:VEVENT\r\nUID:no-start\r\nSUMMARY:No start\r\nEND:VEVENT\r\n\
        BEGIN:VEVENT\r\nUID:bad-end\r\nSUMMARY:Bad end\r\nDTSTART:20260102T100000Z\r\nDTEND:nonsense\r\nDURATION:xyz\r\nEND:VEVENT\r\n\
        BEGIN:VEVENT\r\nUID:bad-rrule\r\nSUMMARY:Hourly\r\nDTSTART:20260103T100000Z\r\nRRULE:FREQ=HOURLY\r\nEND:VEVENT\r\n\
        BEGIN:VEVENT\r\nUID:neg\r\nSUMMARY:Backwards\r\nDTSTART:20260104T100000Z\r\nDTEND:20260104T090000Z\r\nEND:VEVENT\r\n\
        BEGIN:VEVENT\r\nUID:good\r\nSUMMARY:Fine\r\nDTSTART:20260105T100000Z\r\nEND:VEVENT\r\n\
        END:VCALENDAR\r\n";
    let mut e2 = TokizoraEngine::new();
    let s = e2.import_ics(mixed, &opts(), 0).unwrap();
    assert_eq!(s.imported, 4); // bad-end, bad-rrule, neg, good
    let uids: Vec<&str> = s.warnings.iter().map(|w| w.uid.as_str()).collect();
    for u in ["bad-date", "no-start", "bad-end", "bad-rrule", "neg"] {
        assert!(uids.contains(&u), "missing warning for {u}: {:?}", s.warnings);
    }
    assert!(e2.get_item(&format!("{}:bad-date", s.layer_id)).is_none());
    let hourly = e2.get_item(&format!("{}:bad-rrule", s.layer_id)).unwrap();
    assert_eq!(hourly.rrule, None, "unsupported RRULE degrades to a single event");

    // Pseudo-fuzz: every prefix of a real file parses without panicking.
    for n in (0..GOOGLE.len()).step_by(7) {
        if GOOGLE.is_char_boundary(n) {
            let _ = parse_ics(&GOOGLE[..n], &opts());
        }
    }
}

#[test]
fn reimport_is_idempotent_and_updates_in_place() {
    let mut engine = TokizoraEngine::new();
    let first = import(&mut engine, GOOGLE, 0);
    let ids_before: Vec<String> = engine.list_items().iter().map(|i| i.id.clone()).collect();
    let snap_before = engine.export_snapshot();
    assert!(first.imported > 0);

    let again = import(&mut engine, GOOGLE, 100_000);
    assert_eq!((again.imported, again.updated, again.skipped), (0, 0, first.imported));
    assert_eq!(engine.export_snapshot(), snap_before);

    // Local sidecar data survives a re-import that changes one SUMMARY.
    let id = ids_before
        .iter()
        .find(|id| engine.get_item(id).unwrap().title == "Sam birthday")
        .unwrap()
        .clone();
    let mut local = engine.get_item(&id).unwrap().clone();
    local.buffers.prep_min = 15;
    engine.apply(Command::UpdateItem { item: local }, 200_000).unwrap();
    engine.flush_due_sync(300_000);

    let edited = GOOGLE.replace("Sam birthday", "Sam's birthday");
    let upd = import(&mut engine, &edited, 400_000);
    assert_eq!((upd.imported, upd.updated, upd.skipped), (0, 1, first.imported - 1));
    let after = engine.get_item(&id).unwrap();
    assert_eq!(after.title, "Sam's birthday");
    assert_eq!(after.buffers.prep_min, 15);
    let ids_after: Vec<String> = engine.list_items().iter().map(|i| i.id.clone()).collect();
    assert_eq!(ids_before, ids_after, "ids are stable and in place");
}

/// Imported items are `localOnly`; they are only queued for sync when the preference is on.
fn syncing_engine() -> TokizoraEngine {
    TokizoraEngine::from_snapshot(EngineSnapshot {
        templates: Vec::new(),
        day_notes: Vec::new(),
        trash: Vec::new(), cloud: None,
        version: 1,
        items: Vec::new(),
        layers: Vec::new(),
        pending_sync: Vec::new(),
        preferences: Some(EnginePreferences {
            sync_local_only_items: true,
            ..Default::default()
        }),
        travel_settings: Default::default(),
        travel_plans: Default::default(),
    })
}

#[test]
fn import_is_one_undo_entry_with_no_pending_sync_after_undo() {
    let mut engine = syncing_engine();
    let empty = engine.export_snapshot();
    let s = import(&mut engine, GOOGLE, 1_000);
    assert_eq!(s.mutation.pending_sync_deadline_ms, Some(6_000));
    assert_eq!(s.mutation.affected_ids.len(), s.imported);
    assert_eq!(s.mutation.pending_sync_count, s.imported);
    assert!(s.mutation.undo_label.contains("Family Calendar"));

    let undo = engine.undo(2_000).expect("single undo entry");
    assert_eq!(undo.pending_sync_count, 0);
    assert!(engine.pending_sync_operations().is_empty());
    assert_eq!(engine.export_snapshot_json().unwrap(), serde_json::to_string(&empty).unwrap());
    assert!(!engine.can_undo(), "exactly one history entry");
    assert!(engine.flush_due_sync(60_000).is_empty());

    // Redo brings everything back in one step.
    engine.redo(3_000).unwrap();
    assert_eq!(engine.list_items().len(), s.imported);

    // Undo of an update restores the byte-identical previous snapshot.
    let flushed = engine.flush_due_sync(100_000);
    assert_eq!(flushed.len(), s.imported);
    assert_eq!(engine.pending_sync_count(), 0);
    let before_flushed = engine.export_snapshot_json().unwrap();
    let u = import(&mut engine, &GOOGLE.replace("Team standup\n", "x").replace("Long weekend away", "Trip"), 200_000);
    assert_eq!(u.updated, 1);
    engine.undo(201_000).unwrap();
    assert_eq!(engine.export_snapshot_json().unwrap(), before_flushed);
    assert_eq!(engine.pending_sync_count(), 0);
}

#[test]
fn options_name_import_id_layer_and_determinism() {
    let nameless = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:n1\nDTSTART:20260101T100000Z\nEND:VEVENT\nEND:VCALENDAR\n";
    let mut e = TokizoraEngine::new();
    let s = e.import_ics(nameless, &opts(), 0).unwrap();
    assert_eq!(s.layer_name, "Imported calendar");
    assert_eq!(e.get_item(&format!("{}:n1", s.layer_id)).unwrap().title, "Untitled");

    let o = ImportIcsOptions {
        calendar_name: Some("Proton Work".into()),
        import_id: Some("imp-fixed".into()),
        layer_id: Some("layer-proton".into()),
        color_hex: Some("#7C9EF8".into()),
    };
    let mut e2 = TokizoraEngine::new();
    let s2 = e2.import_ics(nameless, &o, 0).unwrap();
    assert_eq!(
        (s2.layer_name.as_str(), s2.import_id.as_str(), s2.layer_id.as_str()),
        ("Proton Work", "imp-fixed", "layer-proton")
    );
    let item = e2.get_item("layer-proton:n1").unwrap();
    assert_eq!(item.calendar_id, "layer-proton");
    assert_eq!(item.color_hex.as_deref(), Some("#7C9EF8"));
    assert_eq!(item.import_source.as_ref().unwrap().import_id, "imp-fixed");

    // X-WR-CALNAME wins over the option name.
    let s3 = TokizoraEngine::new().import_ics(GOOGLE, &o, 0).unwrap();
    assert_eq!(s3.layer_name, "Family Calendar");

    // Same input -> identical ids regardless of engine or clock.
    let a = TokizoraEngine::new().import_ics(GOOGLE, &opts(), 1).unwrap();
    let b = TokizoraEngine::new().import_ics(GOOGLE, &opts(), 999_999).unwrap();
    assert_eq!((a.layer_id, a.import_id), (b.layer_id, b.import_id));
}

#[test]
fn dispatch_import_ics_request_and_serde_shapes() {
    let mut engine = syncing_engine();
    let req = json!({"method": "importIcs", "text": GOOGLE, "options": {"calendarName": "ignored"}});
    let out = engine.dispatch_json(&req.to_string(), 5_000).unwrap();
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["imported"], 6);
    assert_eq!(v["layerName"], "Family Calendar");
    assert_eq!(v["mutation"]["pendingSyncDeadlineMs"], 10_000);
    assert!(v["warnings"].is_array());

    // Options are optional.
    let out2 = engine
        .dispatch_json(&json!({"method":"importIcs","text":GOOGLE}).to_string(), 6_000)
        .unwrap();
    assert_eq!(serde_json::from_str::<serde_json::Value>(&out2).unwrap()["skipped"], 6);

    // Errors are typed and serialize to camelCase kind.
    let err = engine
        .dispatch_json(&json!({"method":"importIcs","text":"nope"}).to_string(), 0)
        .unwrap_err();
    assert!(matches!(err, CoreError::InvalidIcs(_)));
    assert_eq!(serde_json::to_value(&err).unwrap()["kind"], "invalidIcs");

    // importSource is camelCase, additive and omitted for ordinary items.
    let item = engine.list_items()[0].clone();
    let j = serde_json::to_value(&item).unwrap();
    assert_eq!(j["importSource"]["calendarName"], "Family Calendar");
    let legacy: CalendarItem =
        serde_json::from_value(json!({"id":"x","kind":"task","title":"t"})).unwrap();
    assert!(legacy.import_source.is_none());
    assert!(serde_json::to_value(&legacy).unwrap().get("importSource").is_none());
}

#[test]
fn reimport_after_deleting_master_recreates_it() {
    let mut engine = TokizoraEngine::new();
    let s = import(&mut engine, GOOGLE, 0);
    let master_id = master(engine.list_items(), "standup-1@example.test").id.clone();
    engine
        .apply(Command::DeleteItem { item_id: master_id.clone() }, 10)
        .unwrap();
    // Master + its two exceptions are gone; re-import restores exactly those three.
    let again = import(&mut engine, GOOGLE, 100);
    assert_eq!(again.imported, 3);
    assert_eq!(again.skipped, s.imported - 3);
}
