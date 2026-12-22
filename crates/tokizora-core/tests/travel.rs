//! Auto travel time (docs/TRAVEL.md sections 3-5) against the real engine, jiff and IANA data.

use serde_json::json;
use tokizora_core::*;

const TZ: &str = "America/Los_Angeles";
const DAY: &str = "2026-04-10";
/// 2026-04-09T12:00:00Z, the day before the events.
const NOW: i64 = 1_775_736_000_000;
const HOUR: i64 = 3_600_000;

fn fixed(id: &str, title: &str, location: &str, start: &str, end: &str, cal: &str) -> CalendarItem {
    serde_json::from_value(json!({
        "id": id, "calendarId": cal, "kind": "event", "title": title, "location": location,
        "buffers": {"prepMin": 0, "travelMin": 10, "recoveryMin": 0},
        "timeMode": {"kind": "fixedUtc", "startUtc": start, "endUtc": end},
        "syncState": "clean"
    }))
    .unwrap()
}

fn plan(mode: TravelMode, origin: TravelOrigin) -> TravelPlan {
    TravelPlan { mode, origin, estimate: None }
}

fn enabled(home: Option<&str>) -> TravelSettings {
    TravelSettings {
        enabled: true,
        default_mode: TravelMode::Driving,
        home_address: home.map(str::to_string),
        work_address: Some("Work HQ".into()),
    }
}

/// Engine with a morning event at "Office" (09:00-10:00 PDT) and "b" at "Cafe" (12:00-13:00 PDT).
fn engine() -> TokizoraEngine {
    let mut e = TokizoraEngine::new();
    for it in [
        fixed("a", "Design Review", "Office", "2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z", "local"),
        fixed("b", "Lunch", "Cafe", "2026-04-10T19:00:00Z", "2026-04-10T20:00:00Z", "local"),
    ] {
        e.apply(Command::CreateItem { item: it }, 0).unwrap();
    }
    e.flush_due_sync(10_000);
    e
}

fn set_settings(e: &mut TokizoraEngine, s: TravelSettings) {
    e.apply(Command::SetTravelSettings { settings: s }, 1).unwrap();
}

fn set_plan(e: &mut TokizoraEngine, id: &str, p: Option<TravelPlan>) -> Result<EngineMutationResult, CoreError> {
    e.apply(Command::SetTravelPlan { item_id: id.into(), plan: p }, 1)
}

fn requests(e: &mut TokizoraEngine, now: i64) -> Vec<TravelRequest> {
    e.plan_travel_requests_tracked(DAY, DAY, TZ, now).unwrap()
}

fn answer(r: &TravelRequest, minutes: u32, at: i64) -> TravelEstimate {
    TravelEstimate {
        item_id: r.item_id.clone(),
        minutes,
        provider: "mock".into(),
        origin_label: r.origin_label.clone(),
        input_fingerprint: r.input_fingerprint.clone(),
        computed_at_ms: at,
    }
}

fn day_item(e: &TokizoraEngine, id: &str) -> ProjectedTimedItem {
    e.project_day(DAY, TZ, QuietHoursConfig::default())
        .unwrap()
        .timed_items
        .into_iter()
        .find(|t| t.item.id == id)
        .unwrap()
}

// ------------------------------------------------------------------ planner

#[test]
fn planner_is_off_unless_enabled_and_planned() {
    let mut e = engine();
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Auto))).unwrap();
    assert!(requests(&mut e, NOW).is_empty(), "master switch off");
    set_settings(&mut e, enabled(Some("1 Home St")));
    assert_eq!(requests(&mut e, NOW).len(), 1);
    // Item without plan never requested.
    assert!(requests(&mut e, NOW).iter().all(|r| r.item_id == "b"));
}

#[test]
fn auto_origin_is_previous_located_event_same_day_else_home_else_none() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Transit, TravelOrigin::Auto))).unwrap();
    set_plan(&mut e, "a", Some(plan(TravelMode::Walking, TravelOrigin::Auto))).unwrap();
    let reqs = requests(&mut e, NOW);
    let a = reqs.iter().find(|r| r.item_id == "a").unwrap();
    let b = reqs.iter().find(|r| r.item_id == "b").unwrap();
    // a is first of the day: home.
    assert_eq!(a.origin_address.as_deref(), Some("1 Home St"));
    assert_eq!(a.origin_label, "From home");
    assert_eq!(a.destination, "Office");
    assert_eq!(a.arrive_by_utc, "2026-04-10T16:00:00Z");
    assert_eq!(a.reason, TravelRequestReason::Missing);
    // b follows a.
    assert_eq!(b.origin_address.as_deref(), Some("Office"));
    assert_eq!(b.origin_label, "From Design Review");
    assert_eq!(b.mode, TravelMode::Transit);

    // No home address: first event is unplannable but still reported.
    set_settings(&mut e, enabled(None));
    let reqs = requests(&mut e, NOW);
    let a = reqs.iter().find(|r| r.item_id == "a").unwrap();
    assert_eq!(a.origin_address, None);
    assert!(a.origin_label.to_lowercase().contains("home"));
}

#[test]
fn auto_origin_ignores_cancelled_unlocated_and_other_day_events() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Auto))).unwrap();
    let mut a = e.get_item("a").unwrap().clone();
    a.is_cancelled = true;
    e.apply(Command::UpdateItem { item: a.clone() }, 2).unwrap();
    assert_eq!(requests(&mut e, NOW)[0].origin_label, "From home");
    a.is_cancelled = false;
    a.location = "  ".into();
    e.apply(Command::UpdateItem { item: a.clone() }, 3).unwrap();
    assert_eq!(requests(&mut e, NOW)[0].origin_label, "From home");
    // Previous event ending after b starts is not "previous".
    a.location = "Office".into();
    a.time_mode = TimeMode::FixedUtc {
        start_utc: "2026-04-10T18:30:00Z".into(),
        end_utc: "2026-04-10T19:30:00Z".into(),
    };
    e.apply(Command::UpdateItem { item: a }, 4).unwrap();
    assert_eq!(requests(&mut e, NOW)[0].origin_label, "From home");
}

#[test]
fn home_work_custom_origins_resolve_from_settings() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    for (origin, addr, label) in [
        (TravelOrigin::Home, "1 Home St", "From home"),
        (TravelOrigin::Work, "Work HQ", "From work"),
        (TravelOrigin::Custom { address: " Pier 9 ".into() }, "Pier 9", "From Pier 9"),
    ] {
        set_plan(&mut e, "b", Some(plan(TravelMode::Cycling, origin))).unwrap();
        let r = &requests(&mut e, NOW)[0];
        assert_eq!(r.origin_address.as_deref(), Some(addr));
        assert_eq!(r.origin_label, label);
        assert_eq!(r.mode, TravelMode::Cycling);
    }
}

#[test]
fn staleness_reasons_and_fresh_not_requested() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let start_ms = 1_775_847_600_000; // 2026-04-10T19:00:00Z
    let first = requests(&mut e, NOW).remove(0);
    assert_eq!(first.reason, TravelRequestReason::Missing);

    let res = e
        .apply_travel_estimates(vec![answer(&first, 25, NOW)], false, NOW)
        .unwrap();
    assert_eq!(res.accepted, vec!["b"]);
    // Fresh and > 3h away (30h away => 24h rule): not requested.
    assert!(requests(&mut e, NOW + HOUR).is_empty());
    // Older than 24h while > 1 day away: Stale.
    let far_now = start_ms - 30 * HOUR;
    let far = e
        .apply_travel_estimates(vec![answer(&first, 25, far_now - 25 * HOUR)], false, far_now)
        .unwrap();
    assert_eq!(far.accepted, vec!["b"]);
    assert_eq!(requests(&mut e, far_now)[0].reason, TravelRequestReason::Stale);
    assert!(requests(&mut e, far_now - 20 * HOUR).is_empty());
    // Within 3h: older than 30 min is stale, 29 min is fresh.
    let near_now = start_ms - 2 * HOUR;
    e.apply_travel_estimates(vec![answer(&first, 25, near_now - 31 * 60_000)], false, near_now)
        .unwrap();
    assert_eq!(requests(&mut e, near_now)[0].reason, TravelRequestReason::Stale);
    e.apply_travel_estimates(vec![answer(&first, 25, near_now - 29 * 60_000)], false, near_now)
        .unwrap();
    assert!(requests(&mut e, near_now).is_empty());
    // In between (3h..24h): 6h rule.
    let mid_now = start_ms - 10 * HOUR;
    e.apply_travel_estimates(vec![answer(&first, 25, mid_now - 7 * HOUR)], false, mid_now)
        .unwrap();
    assert_eq!(requests(&mut e, mid_now)[0].reason, TravelRequestReason::Stale);
    e.apply_travel_estimates(vec![answer(&first, 25, mid_now - 5 * HOUR)], false, mid_now)
        .unwrap();
    assert!(requests(&mut e, mid_now).is_empty());

    // Moving the event changes the fingerprint: InputsChanged.
    let mut b = e.get_item("b").unwrap().clone();
    b.time_mode = TimeMode::FixedUtc {
        start_utc: "2026-04-10T19:30:00Z".into(),
        end_utc: "2026-04-10T20:30:00Z".into(),
    };
    e.apply(Command::UpdateItem { item: b }, 5).unwrap();
    let r = requests(&mut e, mid_now);
    assert_eq!(r[0].reason, TravelRequestReason::InputsChanged);
    assert_eq!(r[0].arrive_by_utc, "2026-04-10T19:30:00Z");
}

#[test]
fn fingerprint_is_deterministic_and_input_sensitive() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let f1 = requests(&mut e, NOW)[0].input_fingerprint.clone();
    let f2 = requests(&mut e, NOW)[0].input_fingerprint.clone();
    assert_eq!(f1, f2);
    assert_eq!(f1.len(), 16);
    set_plan(&mut e, "b", Some(plan(TravelMode::Walking, TravelOrigin::Home))).unwrap();
    assert_ne!(f1, requests(&mut e, NOW)[0].input_fingerprint);
}

#[test]
fn started_events_and_out_of_window_events_are_not_requested() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    // Already started (13:00Z+ now).
    assert!(requests(&mut e, 1_775_847_600_000 + 1).is_empty());
    // Window far away from the event (> 14 days).
    assert!(e.plan_travel_requests("2026-06-01", "2026-06-02", TZ, NOW).unwrap().is_empty());
    // Within 14 days margin.
    assert_eq!(e.plan_travel_requests("2026-04-20", "2026-04-21", TZ, NOW).unwrap().len(), 1);
    // Completed items are skipped.
    let mut b = e.get_item("b").unwrap().clone();
    b.is_completed = true;
    e.apply(Command::UpdateItem { item: b }, 2).unwrap();
    assert!(requests(&mut e, NOW).is_empty());
}

#[test]
fn recurring_series_keyed_by_master_with_next_occurrence() {
    let mut e = TokizoraEngine::new();
    let mut m = fixed("m", "Standup", "HQ", "2026-04-10T16:00:00Z", "2026-04-10T16:30:00Z", "local");
    m.rrule = Some("FREQ=DAILY;COUNT=5".into());
    m.origin_tz = Some(TZ.into());
    e.apply(Command::CreateItem { item: m }, 0).unwrap();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "m", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let reqs = e.plan_travel_requests("2026-04-10", "2026-04-14", TZ, NOW).unwrap();
    assert_eq!(reqs.len(), 1);
    assert_eq!(reqs[0].item_id, "m");
    assert_eq!(reqs[0].arrive_by_utc, "2026-04-10T16:00:00Z");
    // After the first occurrence started the next one is chosen.
    let later = e
        .plan_travel_requests("2026-04-10", "2026-04-14", TZ, 1_775_836_800_000 + 16 * HOUR - 8 * HOUR + 1)
        .unwrap();
    assert_eq!(later.len(), 1);
    assert_ne!(later[0].arrive_by_utc, "2026-04-10T16:00:00Z");
}

// ------------------------------------------------------------------ apply / fingerprints

#[test]
fn stale_fingerprints_are_rejected_and_reported() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let r = requests(&mut e, NOW).remove(0);
    let mut bad = answer(&r, 30, NOW);
    bad.input_fingerprint = "deadbeefdeadbeef".into();
    let res = e.apply_travel_estimates(vec![bad], true, NOW).unwrap();
    assert!(res.accepted.is_empty());
    assert_eq!(res.rejected, vec!["b"]);
    assert!(e.travel_plans()["b"].estimate.is_none());
    // Nothing recorded for an all-rejected batch.
    assert!(!res.mutation.can_undo || e.can_undo());
    let undo_before = e.can_undo();
    e.apply_travel_estimates(vec![], true, NOW).unwrap();
    assert_eq!(e.can_undo(), undo_before);

    // Inputs change after planning: previously-valid answer is now rejected.
    let good = answer(&r, 30, NOW);
    set_plan(&mut e, "b", Some(plan(TravelMode::Walking, TravelOrigin::Home))).unwrap();
    let res = e.apply_travel_estimates(vec![good], false, NOW).unwrap();
    assert_eq!(res.rejected, vec!["b"]);

    // Never planned (no window): everything rejected.
    let mut fresh = TokizoraEngine::from_snapshot(e.export_snapshot());
    let res = fresh.apply_travel_estimates(vec![answer(&r, 30, NOW)], false, NOW).unwrap();
    assert_eq!(res.rejected, vec!["b"]);
}

#[test]
fn unknown_item_ids_are_item_not_found() {
    let mut e = engine();
    let err = set_plan(&mut e, "nope", Some(TravelPlan::default())).unwrap_err();
    assert_eq!(err, CoreError::ItemNotFound("nope".into()));
    let est = TravelEstimate {
        item_id: "nope".into(),
        minutes: 5,
        provider: "mock".into(),
        origin_label: "x".into(),
        input_fingerprint: "x".into(),
        computed_at_ms: 0,
    };
    assert_eq!(
        e.apply_travel_estimates(vec![est], false, 0).unwrap_err(),
        CoreError::ItemNotFound("nope".into())
    );
}

#[test]
fn minutes_are_clamped_to_a_day() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let r = requests(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![answer(&r, 99_999, NOW)], false, NOW).unwrap();
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 1440);
}

// ------------------------------------------------------------------ effective buffer

fn with_estimate(e: &mut TokizoraEngine, minutes: u32) {
    set_settings(e, enabled(Some("1 Home St")));
    set_plan(e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let r = requests(e, NOW).remove(0);
    e.apply_travel_estimates(vec![answer(&r, minutes, NOW)], true, NOW).unwrap();
}

#[test]
fn effective_buffer_uses_estimate_and_restores_manual_exactly() {
    let mut e = engine();
    let stored_before = e.get_item("b").unwrap().clone();
    assert_eq!(day_item(&e, "b").item.buffers.travel_min, 10);
    assert!(day_item(&e, "b").travel_auto.is_none());

    with_estimate(&mut e, 45);
    let t = day_item(&e, "b");
    assert_eq!(t.item.buffers.travel_min, 45);
    let wing = t.travel_wing.expect("travel wing");
    assert_eq!(wing.duration_min, 45);
    let auto = t.travel_auto.expect("travelAuto");
    assert_eq!((auto.minutes, auto.provider.as_str(), auto.stale), (45, "mock", false));
    assert_eq!(auto.origin_label, "From home");
    // Stored item untouched.
    assert_eq!(e.get_item("b").unwrap(), &stored_before);
    // Item without plan unaffected.
    assert_eq!(day_item(&e, "a").item.buffers.travel_min, 10);

    // Range projection agrees.
    let range = e.project_range(DAY, DAY, TZ, QuietHoursConfig::default()).unwrap();
    let r = range.days[0].timed_items.iter().find(|t| t.item.id == "b").unwrap();
    assert_eq!(r.item.buffers.travel_min, 45);

    // Off restores manual exactly.
    set_settings(&mut e, TravelSettings { enabled: false, ..enabled(Some("1 Home St")) });
    let t = day_item(&e, "b");
    assert_eq!(t.item.buffers.travel_min, 10);
    assert!(t.travel_auto.is_none());
    assert_eq!(t.travel_wing.unwrap().duration_min, 10);
}

#[test]
fn longer_travel_time_causes_the_standard_buffer_conflict() {
    let mut e = engine();
    // a ends 10:00 PDT, b starts 12:00 PDT; recovery none. 10 min travel: no conflict.
    assert!(!day_item(&e, "b").has_buffer_conflict);
    with_estimate(&mut e, 150); // travel wing 09:30-12:00 overlaps a (09:00-10:00)
    let b = day_item(&e, "b");
    assert!(b.has_buffer_conflict, "travel wing overlaps a's core");
    assert!(day_item(&e, "a").has_buffer_conflict);
}

#[test]
fn stale_flag_set_when_inputs_changed_since_estimate() {
    let mut e = engine();
    with_estimate(&mut e, 20);
    assert!(!day_item(&e, "b").travel_auto.unwrap().stale);
    let mut b = e.get_item("b").unwrap().clone();
    b.location = "Elsewhere".into();
    e.apply(Command::UpdateItem { item: b }, 9).unwrap();
    let t = day_item(&e, "b");
    assert_eq!(t.item.buffers.travel_min, 20, "still shown until refreshed");
    assert!(t.travel_auto.unwrap().stale);
}

// ------------------------------------------------------------------ history

#[test]
fn undo_semantics_recorded_vs_background() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let r = requests(&mut e, NOW).remove(0);

    // Background: no history entry, redo stack preserved.
    e.undo(5).unwrap(); // undo SetTravelPlan -> plan gone
    assert!(e.can_redo());
    assert!(e.travel_plans().is_empty());
    e.redo(6).unwrap();
    assert!(!e.can_redo());
    e.undo(7).unwrap();
    assert!(e.can_redo());
    e.redo(8).unwrap();
    let res = e.apply_travel_estimates(vec![answer(&r, 12, NOW)], false, NOW).unwrap();
    assert_eq!(res.accepted, vec!["b"]);
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 12);
    e.undo(9).unwrap();
    assert!(e.travel_plans().is_empty());
    assert!(e.can_redo(), "background write did not clear the redo stack");
    e.redo(10).unwrap();

    // Undoing a different, later command keeps the background estimate.
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    let r = requests(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![answer(&r, 12, NOW)], false, NOW).unwrap();
    let mut a = e.get_item("a").unwrap().clone();
    a.title = "Renamed".into();
    e.apply(Command::UpdateItem { item: a }, 20).unwrap();
    e.undo(21).unwrap();
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 12);
    e.redo(22).unwrap();
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 12);

    // Recorded refresh: undoable and redoable.
    let res = e.apply_travel_estimates(vec![answer(&r, 33, NOW + 1)], true, NOW).unwrap();
    assert_eq!(res.mutation.undo_label, "Refresh travel times");
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 33);
    e.undo(30).unwrap();
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 12);
    e.redo(31).unwrap();
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap().minutes, 33);
}

#[test]
fn settings_and_plan_commands_are_undoable() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("  1 Home St ")));
    assert_eq!(e.travel_settings().home_address.as_deref(), Some("1 Home St"));
    set_plan(&mut e, "b", Some(TravelPlan::default())).unwrap();
    assert!(e.travel_plans().contains_key("b"));
    e.undo(5).unwrap();
    assert!(e.travel_plans().is_empty());
    e.undo(6).unwrap();
    assert!(e.travel_settings().is_default());
    e.redo(7).unwrap();
    assert!(e.travel_settings().enabled);
}

#[test]
fn deleting_an_item_drops_its_plan_and_undo_restores_it() {
    let mut e = engine();
    with_estimate(&mut e, 40);
    let before = e.travel_plans().clone();
    e.apply(Command::DeleteItem { item_id: "b".into() }, 50).unwrap();
    assert!(e.travel_plans().is_empty());
    e.undo(51).unwrap();
    assert_eq!(e.travel_plans(), &before);
    e.redo(52).unwrap();
    assert!(e.travel_plans().is_empty());
    assert!(e.travel_plans().is_empty());
}

// ------------------------------------------------------------------ layers / sync

fn viewer_layer() -> Layer {
    Layer {
        id: "shared".into(),
        name: "Japan Trip".into(),
        color_hex: None,
        sharing: Some(LayerSharing {
            owner_id: "u-owner".into(),
            owner_display_name: "Owner".into(),
            my_role: LayerRole::Viewer,
            members: vec![
                LayerMember {
                    member_id: "u-owner".into(),
                    display_name: "Owner".into(),
                    role: LayerRole::Owner,
                    handle: None,
                },
                LayerMember {
                    member_id: "u-me".into(),
                    display_name: "Me".into(),
                    role: LayerRole::Viewer,
                    handle: None,
                },
            ],
            remote_id: Some("r1".into()),
        }),
        subscription: LayerSubscription::default(),
    }
}

#[test]
fn read_only_layers_allow_travel_plans_and_estimates_without_touching_the_item() {
    let mut e = TokizoraEngine::from_snapshot(EngineSnapshot {
        templates: Vec::new(),
        day_notes: Vec::new(),
        trash: Vec::new(), cloud: None,
        version: 1,
        items: vec![fixed("v", "Shared Dinner", "Izakaya", "2026-04-10T10:00:00Z", "2026-04-10T11:00:00Z", "shared")],
        layers: vec![viewer_layer()],
        preferences: None,
        pending_sync: vec![],
        travel_settings: TravelSettings::default(),
        travel_plans: Default::default(),
    });
    let stored = e.get_item("v").unwrap().clone();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "v", Some(plan(TravelMode::Transit, TravelOrigin::Home))).unwrap();
    let r = requests(&mut e, NOW).remove(0);
    let res = e.apply_travel_estimates(vec![answer(&r, 18, NOW)], true, NOW).unwrap();
    assert_eq!(res.accepted, vec!["v"]);
    assert_eq!(day_item(&e, "v").item.buffers.travel_min, 18);
    assert_eq!(e.get_item("v").unwrap(), &stored);
    // Still blocked for real edits.
    let mut changed = stored.clone();
    changed.title = "x".into();
    assert!(matches!(
        e.apply(Command::UpdateItem { item: changed }, 1),
        Err(CoreError::LayerReadOnly { .. })
    ));
}

#[test]
fn travel_commands_never_queue_provider_sync() {
    let mut e = engine();
    // Make b a synced item so a real edit would queue.
    assert_eq!(e.get_item("b").unwrap().sync_state, SyncState::Clean);
    let r1 = set_settings_result(&mut e, enabled(Some("1 Home St")));
    assert_eq!(r1.pending_sync_count, 0);
    let r2 = set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    assert_eq!(r2.pending_sync_count, 0);
    assert!(r2.affected_ids.is_empty());
    let req = requests(&mut e, NOW).remove(0);
    let r3 = e.apply_travel_estimates(vec![answer(&req, 15, NOW)], true, NOW).unwrap();
    assert_eq!(r3.mutation.pending_sync_count, 0);
    let r4 = e
        .apply_travel_estimates(vec![answer(&req, 16, NOW)], false, NOW)
        .unwrap();
    assert_eq!(r4.mutation.pending_sync_count, 0);
    assert!(e.pending_sync_operations().is_empty());
    assert!(e.flush_due_sync(i64::MAX).is_empty());
    e.undo(1).unwrap();
    e.redo(2).unwrap();
    assert!(e.pending_sync_operations().is_empty());
    assert_eq!(e.get_item("b").unwrap().sync_state, SyncState::Clean);
}

fn set_settings_result(e: &mut TokizoraEngine, s: TravelSettings) -> EngineMutationResult {
    e.apply(Command::SetTravelSettings { settings: s }, 1).unwrap()
}

// ------------------------------------------------------------------ snapshots / dispatch

#[test]
fn legacy_snapshot_loads_and_round_trips_byte_identically() {
    let legacy = r#"{"version":1,"items":[{"id":"x","calendarId":"local","externalId":null,"icalUid":null,"kind":"event","title":"X","notes":"","location":"Cafe","timeMode":{"kind":"unscheduled"},"buffers":{"prepMin":0,"travelMin":5,"recoveryMin":0},"rrule":null,"recurrenceMasterId":null,"originalStartUtc":null,"isCancelled":false,"isCompleted":false,"checklist":[],"colorHex":null,"syncState":"localOnly"}]}"#;
    let e = TokizoraEngine::from_snapshot_json(legacy).unwrap();
    assert!(e.travel_settings().is_default());
    assert!(e.travel_plans().is_empty());
    let out = e.export_snapshot_json().unwrap();
    assert!(!out.contains("travelSettings") && !out.contains("travelPlans"), "{out}");
    assert_eq!(out, legacy, "legacy snapshot round-trips byte-identically");
    let again = TokizoraEngine::from_snapshot_json(&out).unwrap().export_snapshot_json().unwrap();
    assert_eq!(out, again);
    // Byte-identical to the legacy fixture once parsed as values (key order is stable).
    let a: serde_json::Value = serde_json::from_str(legacy).unwrap();
    let b: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(a, b);
}

#[test]
fn snapshot_round_trip_preserves_travel_state() {
    let mut e = engine();
    with_estimate(&mut e, 27);
    let json = e.export_snapshot_json().unwrap();
    assert!(json.contains("\"travelSettings\"") && json.contains("\"travelPlans\""));
    let restored = TokizoraEngine::from_snapshot_json(&json).unwrap();
    assert_eq!(restored.travel_settings(), e.travel_settings());
    assert_eq!(restored.travel_plans(), e.travel_plans());
    assert_eq!(restored.export_snapshot_json().unwrap(), json);
    assert_eq!(day_item(&restored, "b").item.buffers.travel_min, 27);
}

#[test]
fn dispatch_json_surface() {
    let mut e = engine();
    let call = |e: &mut TokizoraEngine, v: serde_json::Value| -> serde_json::Value {
        serde_json::from_str(&e.dispatch_json(&v.to_string(), NOW).unwrap()).unwrap()
    };
    call(&mut e, json!({"method":"applyCommand","command":{"kind":"setTravelSettings","settings":{"enabled":true,"defaultMode":"transit","homeAddress":"1 Home St"}}}));
    call(&mut e, json!({"method":"applyCommand","command":{"kind":"setTravelPlan","itemId":"b","plan":{"mode":"transit","origin":{"kind":"custom","address":"Pier 9"}}}}));
    let state = call(&mut e, json!({"method":"getTravelState"}));
    assert_eq!(state["settings"]["enabled"], true);
    assert_eq!(state["plans"]["b"]["origin"]["kind"], "custom");
    let reqs = call(&mut e, json!({"method":"planTravelRequests","startDate":DAY,"endDate":DAY,"viewTz":TZ}));
    let req = &reqs[0];
    assert_eq!(req["reason"], "missing");
    assert_eq!(req["originAddress"], "Pier 9");
    let applied = call(&mut e, json!({"method":"applyTravelEstimates","recordHistory":true,"estimates":[{
        "itemId":"b","minutes":22,"provider":"mock","originLabel":req["originLabel"],
        "inputFingerprint":req["inputFingerprint"],"computedAtMs":NOW}]}));
    assert_eq!(applied["accepted"], json!(["b"]));
    assert_eq!(applied["rejected"], json!([]));
    assert_eq!(applied["mutation"]["canUndo"], true);
    let proj = call(&mut e, json!({"method":"projectDay","date":DAY,"viewTz":TZ}));
    let b = proj["timedItems"].as_array().unwrap().iter().find(|t| t["item"]["id"] == "b").unwrap();
    assert_eq!(b["travelAuto"]["minutes"], 22);
    assert_eq!(b["travelAuto"]["stale"], false);
    // Non-auto items carry no travelAuto key.
    let a = proj["timedItems"].as_array().unwrap().iter().find(|t| t["item"]["id"] == "a").unwrap();
    assert!(a.get("travelAuto").is_none());
}

#[test]
fn force_item_id_rerequests_only_that_fresh_plan_as_stale() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "a", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    for r in requests(&mut e, NOW) {
        e.apply_travel_estimates(vec![answer(&r, 20, NOW)], false, NOW).unwrap();
    }
    // Everything fresh: plain planner and `None` agree and return nothing.
    assert!(requests(&mut e, NOW + HOUR).is_empty());
    assert!(e.plan_travel_requests_with(DAY, DAY, TZ, NOW + HOUR, None).unwrap().is_empty());
    // Forcing one plan key re-requests exactly that one, reason Stale, same fingerprint.
    let before = e.plan_travel_requests_with(DAY, DAY, TZ, NOW, Some("zzz")).unwrap();
    assert!(before.is_empty(), "unknown force id is ignored");
    let forced = e.plan_travel_requests_tracked_with(DAY, DAY, TZ, NOW + HOUR, Some("b")).unwrap();
    assert_eq!(forced.len(), 1);
    assert_eq!(forced[0].item_id, "b");
    assert_eq!(forced[0].reason, TravelRequestReason::Stale);
    // The forced answer is accepted (tracked viewport, unchanged fingerprint).
    let res = e
        .apply_travel_estimates(vec![answer(&forced[0], 31, NOW + HOUR)], true, NOW + HOUR)
        .unwrap();
    assert_eq!(res.accepted, vec!["b"]);
}

#[test]
fn plan_travel_requests_json_force_item_id_is_optional() {
    let mut e = engine();
    set_settings(&mut e, enabled(Some("1 Home St")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home))).unwrap();
    for r in requests(&mut e, NOW) {
        e.apply_travel_estimates(vec![answer(&r, 20, NOW)], false, NOW).unwrap();
    }
    let mut call = |v: serde_json::Value| -> serde_json::Value {
        serde_json::from_str(&e.dispatch_json(&v.to_string(), NOW + HOUR).unwrap()).unwrap()
    };
    let plain = call(json!({"method":"planTravelRequests","startDate":DAY,"endDate":DAY,"viewTz":TZ}));
    assert_eq!(plain, json!([]));
    let forced = call(json!({"method":"planTravelRequests","startDate":DAY,"endDate":DAY,"viewTz":TZ,"forceItemId":"b"}));
    assert_eq!(forced[0]["itemId"], "b");
    assert_eq!(forced[0]["reason"], "stale");
}
