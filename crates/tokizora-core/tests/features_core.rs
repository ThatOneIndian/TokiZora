//! Feature tests: engine preferences, origin-anchored recurrence, shared layers, plural labels.
//! All run against the real engine with real jiff/IANA data (no mocks).

use serde_json::json;
use tokizora_core::recurrence::expand_items_in_window;
use tokizora_core::*;

fn item(id: &str, calendar_id: &str, tm: serde_json::Value, sync: &str) -> CalendarItem {
    serde_json::from_value(json!({
        "id": id, "calendarId": calendar_id, "kind": "event", "title": id,
        "notes": "secret notes", "location": "secret place",
        "buffers": {"prepMin": 5, "travelMin": 10, "recoveryMin": 5},
        "timeMode": tm, "syncState": sync
    }))
    .unwrap()
}

fn fixed(id: &str, cal: &str, start: &str, end: &str, sync: &str) -> CalendarItem {
    item(id, cal, json!({"kind":"fixedUtc","startUtc":start,"endUtc":end}), sync)
}

fn floating(id: &str, cal: &str, start: &str, end: &str) -> CalendarItem {
    item(
        id,
        cal,
        json!({"kind":"floatingLocal","startLocal":start,"endLocal":end,"originTz":"Asia/Tokyo"}),
        "clean",
    )
}

fn create(e: &mut TokizoraEngine, it: CalendarItem, now: i64) -> EngineMutationResult {
    e.apply(Command::CreateItem { item: it }, now).unwrap()
}

fn prefs(sync_local: bool, mode: RecurrenceTzMode) -> EnginePreferences {
    EnginePreferences {
        sync_local_only_items: sync_local,
        default_recurrence_tz_mode: mode,
        ..Default::default()
    }
}

fn layer(id: &str, role: Option<LayerRole>) -> Layer {
    Layer {
        id: id.to_string(),
        name: format!("Layer {id}"),
        color_hex: Some("#64D2C5".to_string()),
        sharing: role.map(|r| LayerSharing {
            owner_id: "u-owner".into(),
            owner_display_name: "Owner".into(),
            my_role: r,
            members: vec![
                LayerMember {
                    member_id: "u-owner".into(),
                    display_name: "Owner".into(),
                    role: LayerRole::Owner,
                    handle: Some("owner".into()),
                },
                LayerMember {
                    member_id: "u-me".into(),
                    display_name: "Me".into(),
                    role: r,
                    handle: None,
                },
            ],
            remote_id: Some("remote-1".into()),
        }),
        subscription: LayerSubscription::default(),
    }
}

fn upsert(e: &mut TokizoraEngine, l: Layer) {
    e.apply(Command::UpsertLayer { layer: l }, 0).unwrap();
}

// ---------------------------------------------------------------- (a) preferences

#[test]
fn local_only_items_are_not_queued_or_flushed_by_default() {
    let mut e = TokizoraEngine::new();
    assert_eq!(e.preferences(), &EnginePreferences::default());
    assert!(!e.preferences().sync_local_only_items);

    let r = create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    assert_eq!(r.pending_sync_count, 0);
    assert_eq!(r.pending_sync_deadline_ms, None);

    let mut upd = e.get_item("a").unwrap().clone();
    upd.title = "A2".into();
    let r = e.apply(Command::UpdateItem { item: upd }, 2_000).unwrap();
    assert_eq!(r.pending_sync_count, 0);
    assert_eq!(e.get_item("a").unwrap().sync_state, SyncState::LocalOnly);

    e.apply(Command::DeleteItem { item_id: "a".into() }, 3_000).unwrap();
    assert!(e.pending_sync_operations().is_empty());
    assert!(e.flush_due_sync(1_000_000).is_empty());

    // Undo/redo of local-only edits never queue either.
    e.undo(4_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    e.redo(5_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.flush_due_sync(1_000_000).is_empty());
}

#[test]
fn synced_items_still_queue_and_flush_with_default_preferences() {
    let mut e = TokizoraEngine::new();
    create(&mut e, fixed("s", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"), 1_000);
    create(&mut e, fixed("l", "local", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "localOnly"), 1_000);
    assert_eq!(e.pending_sync_count(), 1);
    let ops = e.flush_due_sync(6_000);
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0].item_id, "s");
    assert_eq!(ops[0].kind, SyncOperationKind::Upsert);
}

#[test]
fn opt_in_queues_local_only_items_and_keeps_them_local_only() {
    let mut e = TokizoraEngine::new();
    let r = e
        .apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 0)
        .unwrap();
    assert_eq!(r.pending_sync_count, 0, "changing preferences queues nothing");
    assert!(r.affected_ids.is_empty());

    let r = create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    assert_eq!(r.pending_sync_count, 1);
    assert_eq!(r.pending_sync_deadline_ms, Some(6_000));
    // Documented decision: opt-in queues the item but does not flip its sync_state.
    assert_eq!(e.get_item("a").unwrap().sync_state, SyncState::LocalOnly);

    let ops = e.flush_due_sync(6_000);
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0].kind, SyncOperationKind::Upsert);
    assert_eq!(e.get_item("a").unwrap().sync_state, SyncState::LocalOnly);

    e.apply(Command::DeleteItem { item_id: "a".into() }, 10_000).unwrap();
    let ops = e.flush_due_sync(15_000);
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0].kind, SyncOperationKind::Delete);
}

#[test]
fn enabling_preference_does_not_retro_flush_suppressed_edits_and_is_undoable() {
    let mut e = TokizoraEngine::new();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    assert_eq!(e.pending_sync_count(), 0);

    let r = e
        .apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 2_000)
        .unwrap();
    assert_eq!(r.pending_sync_count, 0);
    assert!(e.flush_due_sync(1_000_000).is_empty(), "earlier suppressed edit is not flushed");

    // Undo of the preference change restores the old prefs and stays quiet.
    let u = e.undo(3_000).unwrap();
    assert_eq!(u.undo_label, "Change sync & timezone preferences");
    assert_eq!(e.preferences(), &EnginePreferences::default());
    assert_eq!(u.pending_sync_count, 0);
    e.redo(4_000).unwrap();
    assert!(e.preferences().sync_local_only_items);
    assert_eq!(e.pending_sync_count(), 0);
}

#[test]
fn disabling_preference_drops_queued_local_only_entries_instead_of_flushing() {
    let mut e = TokizoraEngine::new();
    e.apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 0).unwrap();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    assert_eq!(e.pending_sync_count(), 1);
    e.apply(Command::SetPreferences { preferences: EnginePreferences::default() }, 2_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    assert_eq!(e.next_sync_deadline_ms(), None);
    assert!(e.pending_sync_operations().is_empty());
    assert!(e.flush_due_sync(1_000_000).is_empty());
}

#[test]
fn opt_in_undo_within_grace_cancels_local_only_queue_entry() {
    let mut e = TokizoraEngine::new();
    e.apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::Origin) }, 0).unwrap();
    create(&mut e, fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "localOnly"), 1_000);
    e.undo(2_000).unwrap();
    assert_eq!(e.pending_sync_count(), 0);
    assert!(e.flush_due_sync(1_000_000).is_empty());
}

#[test]
fn preferences_roundtrip_through_dispatch_snapshot_and_legacy_snapshots() {
    let mut e = TokizoraEngine::new();
    let default_json: serde_json::Value =
        serde_json::from_str(&e.dispatch_json(r#"{"method":"getPreferences"}"#, 0).unwrap()).unwrap();
    assert_eq!(default_json, json!({"syncLocalOnlyItems": false, "defaultRecurrenceTzMode": "origin"}));

    let cmd = json!({"method":"applyCommand","command":{"kind":"setPreferences","preferences":{
        "syncLocalOnlyItems": true, "defaultRecurrenceTzMode": "followCurrent"}}});
    e.dispatch_json(&cmd.to_string(), 0).unwrap();
    let snap = e.export_snapshot_json().unwrap();
    assert!(snap.contains("followCurrent"));
    let restored = TokizoraEngine::from_snapshot_json(&snap).unwrap();
    assert_eq!(restored.preferences(), &prefs(true, RecurrenceTzMode::FollowCurrent));

    // Legacy snapshot (no layers/preferences) loads with defaults and re-exports unchanged.
    let legacy = r#"{"version":1,"items":[]}"#;
    let l = TokizoraEngine::from_snapshot_json(legacy).unwrap();
    assert_eq!(l.preferences(), &EnginePreferences::default());
    assert!(l.list_layers().is_empty());
    assert_eq!(l.export_snapshot_json().unwrap(), r#"{"version":1,"items":[]}"#);
    // A partial preferences object fills in defaults.
    let partial = TokizoraEngine::from_snapshot_json(r#"{"items":[],"preferences":{"syncLocalOnlyItems":true}}"#).unwrap();
    assert_eq!(partial.preferences(), &prefs(true, RecurrenceTzMode::Origin));
}

// ---------------------------------------------------------------- (b) recurrence zone anchoring

/// Weekly 09:00 America/New_York (EST at the master start), as a `FixedUtc` master.
fn ny_weekly(origin: Option<&str>, mode: Option<RecurrenceTzMode>) -> CalendarItem {
    let mut m = fixed("ny", "local", "2026-03-02T14:00:00Z", "2026-03-02T15:00:00Z", "clean");
    m.rrule = Some("FREQ=WEEKLY".into());
    m.origin_tz = origin.map(str::to_string);
    m.recurrence_tz_mode = mode;
    m
}

/// `(date, startLabel, startUtc)` of every projected occurrence in the range.
fn occurrences(e: &TokizoraEngine, from: &str, to: &str, tz: &str) -> Vec<(String, String, String)> {
    let range = e.project_range(from, to, tz, QuietHoursConfig::default()).unwrap();
    let mut out = Vec::new();
    for day in range.days {
        for t in day.timed_items {
            let TimeMode::FixedUtc { start_utc, .. } = &t.item.time_mode else { panic!("fixed expected") };
            out.push((day.date.clone(), t.start_label.clone(), start_utc.clone()));
        }
    }
    out
}

fn instants(items: &[CalendarItem], tz: &str) -> Vec<String> {
    let d = |s: &str| s.parse().unwrap();
    let mut v: Vec<String> = expand_items_in_window(items, d("2026-02-20"), d("2026-04-10"), tz)
        .unwrap()
        .into_iter()
        .filter_map(|i| match i.time_mode {
            TimeMode::FixedUtc { start_utc, .. } => Some(start_utc),
            _ => None,
        })
        .filter(|s| s.as_str() >= "2026-03-01T00:00:00Z" && s.as_str() < "2026-03-30T00:00:00Z")
        .collect();
    v.sort();
    v
}

#[test]
fn origin_mode_keeps_new_york_wall_clock_across_us_dst_when_viewed_from_tokyo() {
    let e = TokizoraEngine::with_items(vec![ny_weekly(Some("America/New_York"), None)]);
    // US DST began 2026-03-08: 09:00 EST (14:00Z) -> 09:00 EDT (13:00Z). Tokyo has no DST.
    let occ = occurrences(&e, "2026-03-02", "2026-03-16", "Asia/Tokyo");
    assert_eq!(
        occ,
        vec![
            ("2026-03-02".into(), "23:00".into(), "2026-03-02T14:00:00Z".into()),
            ("2026-03-09".into(), "22:00".into(), "2026-03-09T13:00:00Z".into()),
            ("2026-03-16".into(), "22:00".into(), "2026-03-16T13:00:00Z".into()),
        ]
    );
}

#[test]
fn follow_current_mode_keeps_view_wall_clock_instead() {
    let e = TokizoraEngine::with_items(vec![ny_weekly(
        Some("America/New_York"),
        Some(RecurrenceTzMode::FollowCurrent),
    )]);
    let occ = occurrences(&e, "2026-03-02", "2026-03-16", "Asia/Tokyo");
    assert_eq!(
        occ,
        vec![
            ("2026-03-02".into(), "23:00".into(), "2026-03-02T14:00:00Z".into()),
            ("2026-03-09".into(), "23:00".into(), "2026-03-09T14:00:00Z".into()),
            ("2026-03-16".into(), "23:00".into(), "2026-03-16T14:00:00Z".into()),
        ]
    );
    // Viewed from Los Angeles (which also changes offset on 2026-03-08) it keeps ITS wall clock.
    let la = occurrences(&e, "2026-03-02", "2026-03-16", "America/Los_Angeles");
    assert_eq!(la.iter().map(|o| o.1.as_str()).collect::<Vec<_>>(), vec!["06:00", "06:00", "06:00"]);
    assert_eq!(la[1].2, "2026-03-09T13:00:00Z");
}

#[test]
fn default_pref_is_stamped_on_new_series_only_and_never_moves_existing_ones() {
    // An existing series with no explicit mode behaves as Origin.
    let mut e = TokizoraEngine::with_items(vec![ny_weekly(Some("America/New_York"), None)]);
    let before = occurrences(&e, "2026-03-02", "2026-04-27", "Asia/Tokyo");
    e.apply(Command::SetPreferences { preferences: prefs(false, RecurrenceTzMode::FollowCurrent) }, 0).unwrap();
    // Flipping the global default moves no existing occurrence.
    assert_eq!(occurrences(&e, "2026-03-02", "2026-04-27", "Asia/Tokyo"), before);
    assert_eq!(e.get_item("ny").unwrap().recurrence_tz_mode, None);
    // A NEW series created now is stamped FollowCurrent and follows the view tz.
    let mut fresh = ny_weekly(Some("America/New_York"), None);
    fresh.id = "ny2".into();
    create(&mut e, fresh, 1);
    assert_eq!(e.get_item("ny2").unwrap().recurrence_tz_mode, Some(RecurrenceTzMode::FollowCurrent));
    // An explicit per-item mode wins over the default at creation.
    let mut explicit = ny_weekly(Some("America/New_York"), Some(RecurrenceTzMode::Origin));
    explicit.id = "ny3".into();
    create(&mut e, explicit, 2);
    assert_eq!(e.get_item("ny3").unwrap().recurrence_tz_mode, Some(RecurrenceTzMode::Origin));
    // Flip back: still nothing existing moves.
    let snapshot = occurrences(&e, "2026-03-02", "2026-04-27", "Asia/Tokyo");
    e.apply(Command::SetPreferences { preferences: prefs(false, RecurrenceTzMode::Origin) }, 3).unwrap();
    assert_eq!(occurrences(&e, "2026-03-02", "2026-04-27", "Asia/Tokyo"), snapshot);
    // Non-recurring / non-FixedUtc / overrides are never stamped.
    let mut single = fixed("one", "local", "2026-03-02T14:00:00Z", "2026-03-02T15:00:00Z", "clean");
    single.origin_tz = Some("America/New_York".into());
    create(&mut e, single, 4);
    assert_eq!(e.get_item("one").unwrap().recurrence_tz_mode, None);
}

#[test]
fn origin_instants_and_override_keys_are_invariant_across_view_tz() {
    let items = vec![ny_weekly(Some("America/New_York"), None)];
    let tokyo = instants(&items, "Asia/Tokyo");
    assert_eq!(
        tokyo,
        vec![
            "2026-03-02T14:00:00Z",
            "2026-03-09T13:00:00Z",
            "2026-03-16T13:00:00Z",
            "2026-03-23T13:00:00Z",
        ]
    );
    for tz in ["America/Los_Angeles", "Europe/London", "Pacific/Auckland", "UTC", "America/New_York"] {
        assert_eq!(instants(&items, tz), tokyo, "view tz {tz}");
    }
    // The legacy/FollowCurrent expansion is NOT invariant (documents the difference).
    let follow = vec![ny_weekly(Some("America/New_York"), Some(RecurrenceTzMode::FollowCurrent))];
    assert_ne!(instants(&follow, "Asia/Tokyo"), tokyo);
}

#[test]
fn override_keyed_by_origin_instant_matches_from_every_view_tz() {
    let mut moved = fixed("ov", "local", "2026-03-09T20:00:00Z", "2026-03-09T21:00:00Z", "clean");
    moved.recurrence_master_id = Some("ny".into());
    moved.original_start_utc = Some("2026-03-09T13:00:00Z".into());
    let mut cancelled = fixed("ov2", "local", "2026-03-16T13:00:00Z", "2026-03-16T14:00:00Z", "clean");
    cancelled.recurrence_master_id = Some("ny".into());
    cancelled.original_start_utc = Some("2026-03-16T13:00:00Z".into());
    cancelled.is_cancelled = true;
    let items = vec![ny_weekly(Some("America/New_York"), None), moved, cancelled];
    for tz in ["Asia/Tokyo", "America/Los_Angeles", "Europe/London"] {
        let got = instants(&items, tz);
        assert_eq!(
            got,
            vec!["2026-03-02T14:00:00Z", "2026-03-09T20:00:00Z", "2026-03-23T13:00:00Z"],
            "view tz {tz}: 03-09 moved, 03-16 cancelled, no duplicates"
        );
    }
}

#[test]
fn legacy_master_without_origin_tz_expands_in_view_tz_exactly_as_before() {
    let legacy = ny_weekly(None, None);
    // Serialization of a legacy item omits the new fields entirely (byte-identical JSON).
    let json = serde_json::to_string(&legacy).unwrap();
    assert!(!json.contains("originTz") && !json.contains("recurrenceTzMode"), "{json}");
    assert_eq!(serde_json::from_str::<CalendarItem>(&json).unwrap(), legacy);

    let e = TokizoraEngine::with_items(vec![legacy.clone()]);
    // Tokyo: the master's Tokyo wall clock (23:00) repeats; instants stay at 14:00Z.
    let tokyo = occurrences(&e, "2026-03-02", "2026-03-16", "Asia/Tokyo");
    assert_eq!(tokyo.iter().map(|o| o.1.as_str()).collect::<Vec<_>>(), vec!["23:00"; 3]);
    assert!(tokyo.iter().all(|o| o.2.ends_with("T14:00:00Z")));
    // Los Angeles: 06:00 PST master -> 06:00 PDT after the switch (instant moves to 13:00Z).
    let la = occurrences(&e, "2026-03-02", "2026-03-16", "America/Los_Angeles");
    assert_eq!(la.iter().map(|o| o.2.as_str()).collect::<Vec<_>>(), vec![
        "2026-03-02T14:00:00Z", "2026-03-09T13:00:00Z", "2026-03-16T13:00:00Z"
    ]);
    // A legacy master behaves like an explicit FollowCurrent one, whatever the engine default.
    let mut d = TokizoraEngine::with_items(vec![legacy]);
    d.apply(Command::SetPreferences { preferences: prefs(false, RecurrenceTzMode::Origin) }, 0).unwrap();
    assert_eq!(occurrences(&d, "2026-03-02", "2026-03-16", "Asia/Tokyo"), tokyo);
}

#[test]
fn create_validates_origin_tz_and_undo_redo_restore_the_series() {
    let mut e = TokizoraEngine::new();
    let bad = ny_weekly(Some("Mars/Olympus"), None);
    assert!(matches!(
        e.apply(Command::CreateItem { item: bad }, 0),
        Err(CoreError::InvalidTimeZone(_))
    ));
    assert!(!e.can_undo(), "failed command leaves no history entry");
    create(&mut e, ny_weekly(Some("America/New_York"), None), 1);
    let before = e.export_snapshot();
    let mut upd = e.get_item("ny").unwrap().clone();
    upd.recurrence_tz_mode = Some(RecurrenceTzMode::FollowCurrent);
    e.apply(Command::UpdateItem { item: upd }, 2).unwrap();
    assert_eq!(occurrences(&e, "2026-03-09", "2026-03-09", "Asia/Tokyo")[0].1, "23:00");
    e.undo(3).unwrap();
    assert_eq!(without_queue(e.export_snapshot()), without_queue(before.clone()));
    assert_eq!(occurrences(&e, "2026-03-09", "2026-03-09", "Asia/Tokyo")[0].1, "22:00");
    e.redo(4).unwrap();
    assert_eq!(occurrences(&e, "2026-03-09", "2026-03-09", "Asia/Tokyo")[0].1, "23:00");
}

#[test]
fn viewport_expansion_window_still_bounded_for_origin_masters() {
    // Daily series anchored in Auckland (UTC+13 in March) viewed from Honolulu (UTC-10): a 1-day
    // view must still be exact at the date line, with no duplicates or gaps.
    let mut m = fixed("d", "local", "2026-03-01T20:00:00Z", "2026-03-01T21:00:00Z", "clean"); // 09:00 NZDT 03-02
    m.rrule = Some("FREQ=DAILY".into());
    m.origin_tz = Some("Pacific/Auckland".into());
    let e = TokizoraEngine::with_items(vec![m]);
    let day = e.project_day("2026-03-10", "Pacific/Honolulu", QuietHoursConfig::default()).unwrap();
    let ids: Vec<&str> = day.timed_items.iter().map(|t| t.item.id.as_str()).collect();
    // 09:00 NZDT == 20:00Z of the previous UTC day == 10:00 Honolulu on the SAME civil day.
    assert_eq!(ids.len(), 1, "{ids:?}");
    assert_eq!(day.timed_items[0].start_label, "10:00");
    assert_eq!(day.timed_items[0].item.id, "d::2026-03-10T20:00:00Z");
}

const NY_ICS: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:NY Standup\r\nBEGIN:VEVENT\r\nUID:ny-1@x\r\nSUMMARY:Standup\r\nDTSTART;TZID=America/New_York:20260302T090000\r\nDTEND;TZID=America/New_York:20260302T100000\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:utc-1@x\r\nSUMMARY:UTC series\r\nDTSTART:20260302T140000Z\r\nDTEND:20260302T150000Z\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:one@x\r\nSUMMARY:One-off\r\nDTSTART;TZID=Asia/Tokyo:20260305T090000\r\nDTEND;TZID=Asia/Tokyo:20260305T100000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

#[test]
fn ics_import_captures_tzid_as_origin_tz_for_recurring_fixed_masters_only() {
    let mut e = TokizoraEngine::new();
    let s = e.import_ics(NY_ICS, &ImportIcsOptions::default(), 0).unwrap();
    assert_eq!(s.imported, 3);
    let find = |uid: &str| {
        e.list_items()
            .iter()
            .find(|i| i.ical_uid.as_deref() == Some(uid))
            .unwrap()
            .clone()
    };
    let ny = find("ny-1@x");
    assert_eq!(ny.origin_tz.as_deref(), Some("America/New_York"));
    assert!(ny.rrule.as_deref().unwrap().starts_with("TZID=America/New_York;"));
    // New recurring FixedUtc masters are stamped with the default-for-new-items (Origin).
    assert_eq!(ny.recurrence_tz_mode, Some(RecurrenceTzMode::Origin));
    // A `Z` DTSTART is anchored to UTC (the importer has always prefixed such rules with TZID=UTC).
    assert_eq!(find("utc-1@x").origin_tz.as_deref(), Some("UTC"));
    assert_eq!(find("one@x").origin_tz, None, "non-recurring events are not anchored");

    // Imported series is anchored: 09:00 NY across DST from Tokyo.
    let occ = occurrences(&e, "2026-03-09", "2026-03-09", "Asia/Tokyo");
    let ny_occ = occ.iter().find(|o| o.2 == "2026-03-09T13:00:00Z").expect("NY occurrence");
    assert_eq!(ny_occ.1, "22:00");

    // Turning the imported series "fluid" ignores the TZID prefix and follows the view tz.
    let mut upd = ny.clone();
    upd.recurrence_tz_mode = Some(RecurrenceTzMode::FollowCurrent);
    e.apply(Command::UpdateItem { item: upd }, 1).unwrap();
    let occ = occurrences(&e, "2026-03-09", "2026-03-09", "Asia/Tokyo");
    assert!(occ.iter().any(|o| o.1 == "23:00" && o.2 == "2026-03-09T14:00:00Z"), "{occ:?}");

    // Re-importing is idempotent for the series' captured fields.
    let again = e.import_ics(NY_ICS, &ImportIcsOptions::default(), 2).unwrap();
    assert_eq!(again.imported, 0);
}

// ---------------------------------------------------------------- (c) shared layers

#[test]
fn layer_model_serde_shapes_match_supabase_roles() {
    let l = layer("trip", Some(LayerRole::FreeBusy));
    let v = serde_json::to_value(&l).unwrap();
    assert_eq!(v["sharing"]["myRole"], "free_busy");
    assert_eq!(v["sharing"]["members"][0]["role"], "owner");
    assert_eq!(v["sharing"]["remoteId"], "remote-1");
    assert_eq!(v["subscription"], json!({"showOnHome": true, "muted": false, "colorOverride": null}));
    assert_eq!(serde_json::from_value::<Layer>(v).unwrap(), l);
    for (role, s) in [(LayerRole::Owner, "owner"), (LayerRole::Editor, "editor"), (LayerRole::Viewer, "viewer")] {
        assert_eq!(serde_json::to_value(role).unwrap(), s);
    }
    // Minimal wire layer: subscription defaults to shown, unmuted.
    let min: Layer = serde_json::from_value(json!({"id":"x","name":"X"})).unwrap();
    assert!(min.subscription.show_on_home && !min.subscription.muted && min.sharing.is_none());
    // Typed error serialization.
    let err = CoreError::LayerReadOnly { layer_id: "trip".into(), role: LayerRole::Viewer };
    assert_eq!(
        serde_json::to_value(&err).unwrap(),
        json!({"kind":"layerReadOnly","message":{"layerId":"trip","role":"viewer"}})
    );
    assert_eq!(err.to_string(), "layer trip is read-only for role viewer");
}

#[test]
fn viewer_and_free_busy_layers_reject_every_mutation_atomically() {
    for role in [LayerRole::Viewer, LayerRole::FreeBusy] {
        let mut e = TokizoraEngine::with_items(vec![
            fixed("x", "trip", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
            fixed("mine", "local", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
        ]);
        upsert(&mut e, layer("trip", Some(role)));
        let before = e.export_snapshot();
        let depth_before = e.can_undo();
        let new_item = fixed("new", "trip", "2026-04-11T10:00:00Z", "2026-04-11T11:00:00Z", "clean");
        let mut edited = e.get_item("x").unwrap().clone();
        edited.title = "hacked".into();
        let mut moved_in = e.get_item("mine").unwrap().clone();
        moved_in.calendar_id = "trip".into();
        let cmds = vec![
            Command::CreateItem { item: new_item },
            Command::UpdateItem { item: edited },
            Command::UpdateItem { item: moved_in },
            Command::DeleteItem { item_id: "x".into() },
            Command::ScheduleItem {
                item_id: "x".into(),
                time_mode: TimeMode::AllDay { start_date: "2026-04-10".into(), end_date: "2026-04-10".into() },
            },
            Command::BulkShift { item_ids: vec!["mine".into(), "x".into()], delta_min: 15 },
        ];
        for cmd in cmds {
            let err = e.apply(cmd.clone(), 100).unwrap_err();
            assert_eq!(
                err,
                CoreError::LayerReadOnly { layer_id: "trip".into(), role },
                "{role:?} {cmd:?}"
            );
        }
        assert_eq!(e.export_snapshot(), before, "nothing changed for {role:?}");
        assert_eq!(e.pending_sync_count(), 0);
        assert_eq!(e.can_undo(), depth_before);
        // The user's own layer is unaffected.
        e.apply(Command::BulkShift { item_ids: vec!["mine".into()], delta_min: 15 }, 100).unwrap();
    }
}

#[test]
fn editor_and_owner_layers_allow_mutations() {
    for role in [LayerRole::Editor, LayerRole::Owner] {
        let mut e = TokizoraEngine::with_items(vec![fixed("x", "trip", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean")]);
        upsert(&mut e, layer("trip", Some(role)));
        create(&mut e, fixed("n", "trip", "2026-04-11T10:00:00Z", "2026-04-11T11:00:00Z", "clean"), 1);
        let mut upd = e.get_item("x").unwrap().clone();
        upd.title = "renamed".into();
        e.apply(Command::UpdateItem { item: upd }, 2).unwrap();
        e.apply(Command::BulkShift { item_ids: vec!["x".into(), "n".into()], delta_min: 30 }, 3).unwrap();
        e.apply(Command::DeleteItem { item_id: "n".into() }, 4).unwrap();
        assert!(e.get_item("n").is_none());
        assert_eq!(e.get_item("x").unwrap().title, "renamed");
    }
}

#[test]
fn bulk_shift_remaining_skips_read_only_and_hidden_layers_but_shifts_the_rest() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("mine", "local", "2026-04-10T13:00:00Z", "2026-04-10T14:00:00Z", "clean"),
        fixed("edit", "ed", "2026-04-10T14:00:00Z", "2026-04-10T15:00:00Z", "clean"),
        fixed("view", "vw", "2026-04-10T15:00:00Z", "2026-04-10T16:00:00Z", "clean"),
        fixed("busy", "fb", "2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z", "clean"),
        fixed("hid", "hd", "2026-04-10T17:00:00Z", "2026-04-10T18:00:00Z", "clean"),
    ]);
    upsert(&mut e, layer("ed", Some(LayerRole::Editor)));
    upsert(&mut e, layer("vw", Some(LayerRole::Viewer)));
    upsert(&mut e, layer("fb", Some(LayerRole::FreeBusy)));
    let mut hidden = layer("hd", None);
    hidden.subscription.show_on_home = false;
    upsert(&mut e, hidden);
    let before = e.export_snapshot();

    let r = e.bulk_shift_remaining("2026-04-10", 0, 15, "UTC", 1_000).unwrap();
    assert_eq!(r.affected_ids, vec!["mine", "edit"]);
    assert_eq!(r.undo_label, "Shift 2 items by +15m");
    assert!(matches!(e.get_item("view").unwrap().time_mode, TimeMode::FixedUtc { ref start_utc, .. } if start_utc == "2026-04-10T15:00:00Z"));
    assert_eq!(e.get_item("busy").unwrap(), before.items.iter().find(|i| i.id == "busy").unwrap());
    assert_eq!(e.get_item("hid").unwrap(), before.items.iter().find(|i| i.id == "hid").unwrap());
    e.undo(2_000).unwrap();
    assert_eq!(e.export_snapshot().items, before.items);
}

#[test]
fn bulk_shift_remaining_skips_occurrences_of_read_only_recurring_masters() {
    let mut m = fixed("series", "vw", "2026-04-07T15:00:00Z", "2026-04-07T16:00:00Z", "clean");
    m.rrule = Some("FREQ=DAILY".into());
    let mut e = TokizoraEngine::with_items(vec![m]);
    upsert(&mut e, layer("vw", Some(LayerRole::Viewer)));
    let r = e.bulk_shift_remaining("2026-04-10", 0, 15, "UTC", 0).unwrap();
    assert!(r.affected_ids.is_empty());
    assert_eq!(r.undo_label, "Shift 0 items");
    assert_eq!(e.list_items().len(), 1);
}

#[test]
fn import_into_read_only_layer_is_rejected_atomically() {
    let mut e = TokizoraEngine::new();
    let opts = ImportIcsOptions { layer_id: Some("friend-cal".into()), ..Default::default() };
    upsert(&mut e, layer("friend-cal", Some(LayerRole::Viewer)));
    let err = e.import_ics(NY_ICS, &opts, 0).unwrap_err();
    assert_eq!(err, CoreError::LayerReadOnly { layer_id: "friend-cal".into(), role: LayerRole::Viewer });
    assert!(e.list_items().is_empty());
    // An editor layer accepts it.
    upsert(&mut e, layer("friend-cal", Some(LayerRole::Editor)));
    assert_eq!(e.import_ics(NY_ICS, &opts, 0).unwrap().imported, 3);
}

#[test]
fn free_busy_layer_projects_untitled_busy_blocks_without_leaking_details() {
    let mut private = fixed("b1", "fb", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean");
    private.checklist = vec![ChecklistItem { id: "c".into(), label: "bring passport".into(), done: false }];
    private.external_id = Some("ext-secret".into());
    private.ical_uid = Some("uid-secret".into());
    private.color_hex = Some("#E684A7".into());
    let mut series = fixed("sr", "fb", "2026-04-07T12:00:00Z", "2026-04-07T13:00:00Z", "clean");
    series.rrule = Some("FREQ=DAILY".into());
    let mut allday = item("ad", "fb", json!({"kind":"allDay","startDate":"2026-04-10","endDate":"2026-04-10"}), "clean");
    allday.title = "Surprise party".into();
    let mut e = TokizoraEngine::with_items(vec![private, series, allday]);
    upsert(&mut e, layer("fb", Some(LayerRole::FreeBusy)));

    let day = e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(day.timed_items.len(), 2);
    for t in &day.timed_items {
        assert_eq!(t.item.title, "Busy");
        assert!(t.busy_only && t.read_only);
        assert!(t.item.notes.is_empty() && t.item.location.is_empty() && t.item.checklist.is_empty());
        assert_eq!(t.item.buffers, Buffers::default());
        assert!(t.prep_wing.is_none() && t.travel_wing.is_none() && t.recovery_wing.is_none());
        assert!(t.item.external_id.is_none() && t.item.ical_uid.is_none());
        assert_eq!(t.layer_color.as_deref(), Some("#64D2C5"));
    }
    assert_eq!(day.all_day_items[0].title, "Busy");
    // Nothing secret anywhere in the serialized projection (single day and range).
    let blob = serde_json::to_string(&day).unwrap()
        + &serde_json::to_string(&e.project_range("2026-04-08", "2026-04-12", "UTC", QuietHoursConfig::default()).unwrap()).unwrap();
    for needle in ["secret notes", "secret place", "Surprise", "passport", "uid-secret", "ext-secret", "#E684A7"] {
        assert!(!blob.contains(needle), "leaked {needle}");
    }
    // Recurring expansion still yields one busy block per day.
    let range = e.project_range("2026-04-08", "2026-04-09", "UTC", QuietHoursConfig::default()).unwrap();
    assert!(range.days.iter().all(|d| d.timed_items.len() == 1 && d.timed_items[0].item.title == "Busy"));
    // Raw access is deliberately not redacted (persistence path); stored data is untouched.
    assert_eq!(e.get_item("b1").unwrap().notes, "secret notes");
}

#[test]
fn show_on_home_false_hides_layer_unless_hidden_layers_are_requested() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("b", "trip", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
        item("ctx", "trip", json!({"kind":"allDay","startDate":"2026-04-09","endDate":"2026-04-12"}), "clean"),
    ]);
    let mut ctx = e.get_item("ctx").unwrap().clone();
    ctx.kind = ItemKind::Context;
    e.apply(Command::UpdateItem { item: ctx }, 0).unwrap();
    let ids = |d: &ProjectedDay| d.timed_items.iter().map(|t| t.item.id.clone()).collect::<Vec<_>>();
    let d = e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(ids(&d), vec!["a", "b"]);
    assert_eq!(d.context_ribbons.len(), 1);

    let queued_before = e.pending_sync_count();
    let r = e
        .apply(
            Command::SetLayerSubscription {
                layer_id: "trip".into(),
                subscription: LayerSubscription { show_on_home: false, color_override: None, muted: true, ..Default::default() },
            },
            1,
        )
        .unwrap();
    assert!(r.affected_ids.is_empty());
    assert_eq!(r.pending_sync_count, queued_before, "subscription change queues nothing");
    let d = e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    assert_eq!(ids(&d), vec!["a"]);
    assert!(d.context_ribbons.is_empty());
    let range = e.project_range("2026-04-10", "2026-04-11", "UTC", QuietHoursConfig::default()).unwrap();
    assert!(range.context_ribbons.is_empty());
    assert!(range.days.iter().flat_map(|d| &d.timed_items).all(|t| t.item.id == "a"));

    // Through the coarse-grained request surface, with and without the flag.
    let hidden: serde_json::Value = serde_json::from_str(
        &e.dispatch_json(r#"{"method":"projectDay","date":"2026-04-10","viewTz":"UTC","includeHiddenLayers":true}"#, 0).unwrap(),
    )
    .unwrap();
    assert_eq!(hidden["timedItems"].as_array().unwrap().len(), 2);
    let plain: serde_json::Value = serde_json::from_str(
        &e.dispatch_json(r#"{"method":"projectDay","date":"2026-04-10","viewTz":"UTC"}"#, 0).unwrap(),
    )
    .unwrap();
    assert_eq!(plain["timedItems"].as_array().unwrap().len(), 1);
    // Items stay in the store (and in raw listing) while hidden.
    assert_eq!(e.list_items().len(), 3);

    // Undo shows the layer again; redo hides it.
    e.undo(2).unwrap();
    assert_eq!(ids(&e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap()), vec!["a", "b"]);
    e.redo(3).unwrap();
    assert_eq!(ids(&e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap()), vec!["a"]);
}

#[test]
fn color_override_and_read_only_flags_reach_projected_items() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("a", "vw", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("b", "local", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
    ]);
    upsert(&mut e, layer("vw", Some(LayerRole::Viewer)));
    let sub = |c: &str| LayerSubscription { show_on_home: true, color_override: Some(c.to_string()), muted: false, ..Default::default() };
    // Invalid colours are rejected without changing anything.
    for bad in ["red", "#12345", "#GGGGGG", "123456", "#1234567"] {
        let err = e
            .apply(Command::SetLayerSubscription { layer_id: "vw".into(), subscription: sub(bad) }, 1)
            .unwrap_err();
        assert!(matches!(err, CoreError::InvalidLayer(_)), "{bad}");
    }
    e.apply(Command::SetLayerSubscription { layer_id: "vw".into(), subscription: sub("#e684a7") }, 2).unwrap();
    let d = e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
    let a = d.timed_items.iter().find(|t| t.item.id == "a").unwrap();
    assert_eq!(a.layer_color.as_deref(), Some("#e684a7"));
    assert!(a.read_only && !a.busy_only);
    assert_eq!(a.item.title, "a", "viewer sees full details");
    let b = d.timed_items.iter().find(|t| t.item.id == "b").unwrap();
    assert!(!b.read_only && b.layer_color.is_none());
    // Subscription changes are allowed for read-only roles, keep sharing, and are undoable.
    let stored = e.list_layers().into_iter().find(|l| l.id == "vw").unwrap();
    assert_eq!(stored.my_role(), Some(LayerRole::Viewer));
    e.undo(3).unwrap();
    assert_eq!(
        e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap().timed_items[0].layer_color.as_deref(),
        Some("#64D2C5")
    );
}

#[test]
fn layer_commands_are_reversible_and_validated() {
    let mut e = TokizoraEngine::new();
    let empty = e.export_snapshot();
    let created = e
        .apply(
            Command::UpsertLayer {
                layer: layer("trip", Some(LayerRole::Editor)),
            },
            0,
        )
        .unwrap();
    assert!(created.undo_label.starts_with("Create calendar \""), "{}", created.undo_label);
    e.undo(0).unwrap();
    e.redo(0).unwrap();
    assert_eq!(e.list_layers().len(), 1);
    let one = e.export_snapshot();
    assert_eq!(one.layers.len(), 1);

    // Replace in place (rename).
    let mut renamed = layer("trip", Some(LayerRole::Editor));
    renamed.name = "Japan 2027".into();
    let r = e.apply(Command::UpsertLayer { layer: renamed }, 1).unwrap();
    assert_eq!(r.undo_label, "Update calendar \"Japan 2027\"");
    assert_eq!(e.list_layers().len(), 1);
    e.undo(2).unwrap();
    assert_eq!(e.export_snapshot(), one);
    e.undo(3).unwrap();
    assert_eq!(e.export_snapshot(), empty);
    e.redo(4).unwrap();
    e.redo(5).unwrap();
    assert_eq!(e.list_layers()[0].name, "Japan 2027");

    // Validation.
    let mut bad = layer("t2", None);
    bad.color_hex = Some("blue".into());
    assert!(matches!(e.apply(Command::UpsertLayer { layer: bad }, 6), Err(CoreError::InvalidLayer(_))));
    let mut bad = layer("", None);
    bad.id = " ".into();
    assert!(matches!(e.apply(Command::UpsertLayer { layer: bad }, 6), Err(CoreError::InvalidLayer(_))));
    let mut dup = layer("t3", Some(LayerRole::Viewer));
    let first = dup.sharing.as_ref().unwrap().members[0].clone();
    dup.sharing.as_mut().unwrap().members.push(first);
    assert!(matches!(e.apply(Command::UpsertLayer { layer: dup }, 6), Err(CoreError::InvalidLayer(_))));
    assert!(matches!(
        e.apply(Command::SetLayerSubscription { layer_id: "nope".into(), subscription: Default::default() }, 6),
        Err(CoreError::LayerNotFound(_))
    ));
    assert!(matches!(
        e.apply(Command::DeleteLayer { layer_id: "nope".into(), cascade: false }, 6),
        Err(CoreError::LayerNotFound(_))
    ));
}

#[test]
fn delete_layer_rejects_non_empty_unless_cascade_and_cascade_is_undoable() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("x", "trip", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("keep", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
    ]);
    upsert(&mut e, layer("trip", Some(LayerRole::Viewer)));
    let before = e.export_snapshot();
    assert!(matches!(
        e.apply(Command::DeleteLayer { layer_id: "trip".into(), cascade: false }, 1),
        Err(CoreError::InvalidCommand(m)) if m.contains("1 item")
    ));
    assert_eq!(without_queue(e.export_snapshot()), without_queue(before.clone()));
    // Leaving a read-only shared layer removes the local copy (allowed even for viewers).
    let r = e.apply(Command::DeleteLayer { layer_id: "trip".into(), cascade: true }, 2).unwrap();
    assert_eq!(r.affected_ids, vec!["x"]);
    assert_eq!(r.pending_sync_count, 0, "leaving a read-only layer is local only: no remote deletes");
    assert!(e.get_item("x").is_none());
    assert!(e.list_layers().iter().all(|l| l.id != "trip"));
    e.undo(3).unwrap();
    assert_eq!(without_queue(e.export_snapshot()), without_queue(before.clone()));
    e.redo(4).unwrap();
    assert!(e.get_item("x").is_none());
}

#[test]
fn implicit_layers_are_listed_and_legacy_items_behave_as_local_writable_shown() {
    let ics = e_import_two_calendars();
    assert!(ics.list_layers().iter().any(|l| l.name == "NY Standup" && l.sharing.is_none()));
    // Legacy engine: items in unknown layers are writable and projected.
    let mut e = TokizoraEngine::with_items(vec![fixed("a", "whatever", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean")]);
    let names: Vec<String> = e.list_layers().into_iter().map(|l| l.id).collect();
    assert_eq!(names, vec!["whatever"]);
    assert_eq!(e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap().timed_items.len(), 1);
    e.apply(Command::DeleteItem { item_id: "a".into() }, 0).unwrap();
    // Setting a subscription on an implicit layer materializes it; the id "local" is named "Personal", as every app shows it.
    let mut e = TokizoraEngine::with_items(vec![fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean")]);
    assert_eq!(e.list_layers()[0].name, "Personal");
    e.apply(
        Command::SetLayerSubscription {
            layer_id: "local".into(),
            subscription: LayerSubscription { show_on_home: false, color_override: None, muted: false, ..Default::default() },
        },
        0,
    )
    .unwrap();
    assert_eq!(e.export_snapshot().layers.len(), 1);
    assert!(e.project_day("2026-04-10", "UTC", QuietHoursConfig::default()).unwrap().timed_items.is_empty());
    let lj: serde_json::Value = serde_json::from_str(&e.dispatch_json(r#"{"method":"listLayers"}"#, 0).unwrap()).unwrap();
    assert_eq!(lj[0]["id"], "local");
    assert_eq!(lj[0]["subscription"]["showOnHome"], false);
}

fn e_import_two_calendars() -> TokizoraEngine {
    let mut e = TokizoraEngine::new();
    e.import_ics(NY_ICS, &ImportIcsOptions::default(), 0).unwrap();
    e
}

#[test]
fn snapshot_roundtrip_preserves_layers_and_preferences_and_legacy_items_json_is_stable() {
    let mut e = TokizoraEngine::with_items(vec![fixed("x", "trip", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean")]);
    upsert(&mut e, layer("trip", Some(LayerRole::Viewer)));
    e.apply(Command::SetPreferences { preferences: prefs(true, RecurrenceTzMode::FollowCurrent) }, 1).unwrap();
    let json = e.export_snapshot_json().unwrap();
    let back = TokizoraEngine::from_snapshot_json(&json).unwrap();
    assert_eq!(back.export_snapshot(), e.export_snapshot());
    assert_eq!(back.preferences(), e.preferences());
    // The restored engine enforces the role.
    let mut back = back;
    assert!(matches!(
        back.apply(Command::DeleteItem { item_id: "x".into() }, 0),
        Err(CoreError::LayerReadOnly { .. })
    ));
    // Legacy item JSON (no new fields) deserializes and re-serializes without them.
    let legacy = r#"{"id":"l","calendarId":"local","externalId":null,"icalUid":null,"kind":"event","title":"T","notes":"","location":"","timeMode":{"kind":"unscheduled"},"buffers":{"prepMin":0,"travelMin":0,"recoveryMin":0},"rrule":null,"recurrenceMasterId":null,"originalStartUtc":null,"isCancelled":false,"isCompleted":false,"checklist":[],"colorHex":null,"syncState":"localOnly"}"#;
    let it: CalendarItem = serde_json::from_str(legacy).unwrap();
    assert_eq!(serde_json::to_string(&it).unwrap(), legacy);
}

#[test]
fn floating_local_trip_event_on_shared_layer_stays_pinned_across_view_tz() {
    let mut e = TokizoraEngine::with_items(vec![
        floating("dinner", "trip", "2027-04-10T19:00:00", "2027-04-10T20:30:00"),
        fixed("call", "trip", "2027-04-10T10:00:00Z", "2027-04-10T11:00:00Z", "clean"),
    ]);
    upsert(&mut e, layer("trip", Some(LayerRole::Viewer)));
    for tz in ["Asia/Tokyo", "America/Los_Angeles", "Europe/London", "Pacific/Kiritimati"] {
        let d = e.project_day("2027-04-10", tz, QuietHoursConfig::default()).unwrap();
        let dinner = d.timed_items.iter().find(|t| t.item.id == "dinner").unwrap();
        assert_eq!((dinner.start_label.as_str(), dinner.end_label.as_str()), ("19:00", "20:30"), "{tz}");
        assert!(dinner.is_floating && dinner.read_only, "{tz}");
    }
    // The FixedUtc call on the same layer does shift with the view tz.
    let tokyo = e.project_day("2027-04-10", "Asia/Tokyo", QuietHoursConfig::default()).unwrap();
    let la = e.project_day("2027-04-10", "America/Los_Angeles", QuietHoursConfig::default()).unwrap();
    let start = |d: &ProjectedDay| d.timed_items.iter().find(|t| t.item.id == "call").map(|t| t.start_label.clone());
    assert_eq!(start(&tokyo).as_deref(), Some("19:00"));
    assert_eq!(start(&la).as_deref(), Some("03:00"));
}

#[test]
fn free_busy_floating_events_stay_pinned_and_untitled() {
    let mut e = TokizoraEngine::with_items(vec![floating("dinner", "trip", "2027-04-10T19:00:00", "2027-04-10T20:30:00")]);
    upsert(&mut e, layer("trip", Some(LayerRole::FreeBusy)));
    let d = e.project_day("2027-04-10", "America/Los_Angeles", QuietHoursConfig::default()).unwrap();
    assert_eq!(d.timed_items[0].start_label, "19:00");
    assert_eq!(d.timed_items[0].item.title, "Busy");
}

#[test]
fn list_unscheduled_filters_hidden_and_free_busy_layers() {
    let mut e = TokizoraEngine::with_items(vec![
        item("t1", "local", json!({"kind":"unscheduled"}), "clean"),
        item("t2", "hd", json!({"kind":"unscheduled"}), "clean"),
        item("t3", "fb", json!({"kind":"unscheduled"}), "clean"),
    ]);
    let mut hd = layer("hd", None);
    hd.subscription.show_on_home = false;
    upsert(&mut e, hd);
    upsert(&mut e, layer("fb", Some(LayerRole::FreeBusy)));
    let ids: Vec<String> = e.list_unscheduled().into_iter().map(|i| i.id).collect();
    assert_eq!(ids, vec!["t1"]);
}

// ---------------------------------------------------------------- (d) labels

#[test]
fn labels_are_pluralised() {
    let mut e = TokizoraEngine::with_items(vec![
        fixed("a", "local", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "clean"),
        fixed("b", "local", "2026-04-10T12:00:00Z", "2026-04-10T13:00:00Z", "clean"),
    ]);
    let one = e.apply(Command::BulkShift { item_ids: vec!["a".into()], delta_min: 15 }, 0).unwrap();
    assert_eq!(one.undo_label, "Shift 1 item by +15m");
    let two = e.apply(Command::BulkShift { item_ids: vec!["a".into(), "b".into()], delta_min: -15 }, 0).unwrap();
    assert_eq!(two.undo_label, "Shift 2 items by -15m");
    let rem = e.bulk_shift_remaining("2026-04-10", 0, 5, "UTC", 0).unwrap();
    assert_eq!(rem.undo_label, "Shift 2 items by +5m");
    let none = e.bulk_shift_remaining("2030-01-01", 0, 5, "UTC", 0).unwrap();
    assert_eq!(none.undo_label, "Shift 0 items");

    let mut imp = TokizoraEngine::new();
    let s = imp.import_ics(NY_ICS, &ImportIcsOptions::default(), 0).unwrap();
    assert_eq!(s.mutation.undo_label, "Import \"NY Standup\" (3 items)");
    let single = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Solo\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:S\r\nDTSTART:20260410T160000Z\r\nDTEND:20260410T170000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let s = TokizoraEngine::new().import_ics(single, &ImportIcsOptions::default(), 0).unwrap();
    assert_eq!(s.mutation.undo_label, "Import \"Solo\" (1 item)");
    let again = imp.import_ics(NY_ICS, &ImportIcsOptions::default(), 1).unwrap();
    assert_eq!(again.mutation.undo_label, "Import \"NY Standup\" (no changes)");
}

/// Undo re-arms the sync debounce at the undo time; compare persisted calendar data only.
fn without_queue(mut snapshot: EngineSnapshot) -> EngineSnapshot {
    snapshot.pending_sync.clear();
    snapshot
}
