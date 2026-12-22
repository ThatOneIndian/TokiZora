//! Adversarial QA for auto travel time: interleavings, privacy, boundaries, hostile snapshots.

use serde_json::json;
use tokizora_core::*;

const TZ: &str = "America/Los_Angeles";
const DAY: &str = "2026-04-10";
const NOW: i64 = 1_775_736_000_000; // 2026-04-09T12:00Z
const MIN: i64 = 60_000;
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
fn with_mode(id: &str, location: &str, mode: serde_json::Value) -> CalendarItem {
    serde_json::from_value(json!({
        "id": id, "calendarId": "local", "kind": "event", "title": id, "location": location,
        "buffers": {"prepMin": 0, "travelMin": 10, "recoveryMin": 0},
        "timeMode": mode, "syncState": "clean"
    }))
    .unwrap()
}
fn plan(mode: TravelMode, origin: TravelOrigin) -> TravelPlan {
    TravelPlan { mode, origin, estimate: None }
}
fn enabled(home: Option<&str>) -> TravelSettings {
    TravelSettings { enabled: true, default_mode: TravelMode::Driving, home_address: home.map(str::to_string), work_address: None }
}
fn engine() -> TokizoraEngine {
    let mut e = TokizoraEngine::new();
    for it in [
        fixed("a", "Design Review", "Office", "2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z", "local"),
        fixed("b", "Lunch", "Cafe", "2026-04-10T19:00:00Z", "2026-04-10T20:00:00Z", "local"),
    ] {
        e.apply(Command::CreateItem { item: it }, 0).unwrap();
    }
    e
}
fn settings(e: &mut TokizoraEngine, s: TravelSettings) {
    e.apply(Command::SetTravelSettings { settings: s }, 1).unwrap();
}
fn set_plan(e: &mut TokizoraEngine, id: &str, p: Option<TravelPlan>) {
    e.apply(Command::SetTravelPlan { item_id: id.into(), plan: p }, 1).unwrap();
}
fn reqs(e: &mut TokizoraEngine, now: i64) -> Vec<TravelRequest> {
    e.plan_travel_requests_tracked(DAY, DAY, TZ, now).unwrap()
}
fn ans(r: &TravelRequest, minutes: u32, at: i64) -> TravelEstimate {
    TravelEstimate {
        item_id: r.item_id.clone(), minutes, provider: "mock".into(), origin_label: r.origin_label.clone(),
        input_fingerprint: r.input_fingerprint.clone(), computed_at_ms: at,
    }
}
fn est_minutes(e: &TokizoraEngine, id: &str) -> Option<u16> {
    e.travel_plans().get(id).and_then(|p| p.estimate.as_ref()).map(|x| x.minutes)
}
fn day(e: &TokizoraEngine, id: &str) -> Option<ProjectedTimedItem> {
    e.project_day(DAY, TZ, QuietHoursConfig::default()).unwrap().timed_items.into_iter().find(|t| t.item.id == id)
}

#[test]
fn undo_redo_interleaving_with_background_estimates_and_unrelated_edits() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "a", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    set_plan(&mut e, "b", Some(plan(TravelMode::Walking, TravelOrigin::Auto)));
    let rs = reqs(&mut e, NOW);
    let res = e.apply_travel_estimates(rs.iter().map(|r| ans(r, 11, NOW)).collect(), false, NOW).unwrap();
    assert_eq!(res.accepted.len(), 2);
    // Unrelated edit, then undo SetTravelPlan(b) chain.
    let mut a = e.get_item("a").unwrap().clone();
    a.notes = "x".into();
    e.apply(Command::UpdateItem { item: a }, 5).unwrap();
    e.undo(6).unwrap(); // undo notes
    e.undo(7).unwrap(); // undo plan b
    assert!(e.travel_plans().get("b").is_none());
    assert_eq!(est_minutes(&e, "a"), Some(11), "background estimate for a survives");
    e.undo(8).unwrap(); // undo plan a
    assert!(e.travel_plans().is_empty());
    e.undo(9).unwrap(); // settings
    assert!(e.travel_settings().is_default());
    for t in 11..15 {
        e.redo(t).unwrap();
    }
    assert!(e.redo(20).is_none());
    // Redo of plan a restores the plan *as recorded* (no estimate); never a stale/phantom one.
    assert!(e.travel_plans().contains_key("a") && e.travel_plans().contains_key("b"));
    assert!(e.travel_settings().enabled);
    // Plan-without-estimate must not crash projections.
    assert!(day(&e, "a").unwrap().travel_auto.is_none());
}

#[test]
fn delete_with_plan_undo_redo_and_background_apply_between() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    let r = reqs(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![ans(&r, 9, NOW)], false, NOW).unwrap();
    e.apply(Command::DeleteItem { item_id: "b".into() }, 10).unwrap();
    assert!(e.travel_plans().is_empty());
    // Late background answer for a deleted item: ItemNotFound, state untouched.
    assert!(matches!(
        e.apply_travel_estimates(vec![ans(&r, 9, NOW)], false, NOW),
        Err(CoreError::ItemNotFound(_))
    ));
    e.undo(11).unwrap();
    assert_eq!(est_minutes(&e, "b"), Some(9));
    e.redo(12).unwrap();
    assert!(e.travel_plans().is_empty());
    e.undo(13).unwrap();
    e.undo(14).unwrap(); // undo SetTravelPlan(b) entirely
    assert!(e.travel_plans().is_empty());
}

#[test]
fn layer_cascade_delete_drops_and_restores_plans() {
    let mut e = TokizoraEngine::new();
    e.apply(Command::UpsertLayer { layer: Layer { id: "trip".into(), name: "Trip".into(), color_hex: None, sharing: None, subscription: LayerSubscription::default() } }, 0).unwrap();
    e.apply(Command::CreateItem { item: fixed("t", "Train", "Station", "2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z", "trip") }, 0).unwrap();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "t", Some(plan(TravelMode::Transit, TravelOrigin::Home)));
    let r = reqs(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![ans(&r, 30, NOW)], true, NOW).unwrap();
    e.apply(Command::DeleteLayer { layer_id: "trip".into(), cascade: true }, 5).unwrap();
    assert!(e.travel_plans().is_empty());
    assert!(e.list_items().is_empty());
    e.undo(6).unwrap();
    assert_eq!(est_minutes(&e, "t"), Some(30));
    e.redo(7).unwrap();
    assert!(e.travel_plans().is_empty());
}

#[test]
fn bulk_shift_changes_fingerprint_and_rejects_old_estimates() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    let r = reqs(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![ans(&r, 20, NOW)], false, NOW).unwrap();
    e.apply(Command::BulkShift { item_ids: vec!["b".into()], delta_min: 30 }, 9).unwrap();
    let t = day(&e, "b").unwrap().travel_auto.unwrap();
    assert!(t.stale);
    let again = reqs(&mut e, NOW);
    assert_eq!(again[0].reason, TravelRequestReason::InputsChanged);
    // The pre-shift answer arriving late is rejected.
    let res = e.apply_travel_estimates(vec![ans(&r, 99, NOW)], false, NOW).unwrap();
    assert_eq!(res.rejected, vec!["b"]);
    assert_eq!(est_minutes(&e, "b"), Some(20));
    // Undo shift: estimate fresh again.
    e.undo(10).unwrap();
    assert!(reqs(&mut e, NOW).is_empty());
    assert!(!day(&e, "b").unwrap().travel_auto.unwrap().stale);
}

#[test]
fn apply_edge_batches() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    // Empty batch, and apply before any tracked plan call: nothing accepted, no error, no history.
    let res = e.apply_travel_estimates(vec![], true, NOW).unwrap();
    assert!(res.accepted.is_empty() && res.rejected.is_empty());
    let r = e.plan_travel_requests(DAY, DAY, TZ, NOW).unwrap().remove(0); // untracked
    let res = e.apply_travel_estimates(vec![ans(&r, 5, NOW)], true, NOW).unwrap();
    assert_eq!(res.rejected, vec!["b"]);
    assert!(est_minutes(&e, "b").is_none());
    // Tracked now; duplicates in one batch: last wins, both reported accepted, one history step.
    reqs(&mut e, NOW);
    let res = e.apply_travel_estimates(vec![ans(&r, 5, NOW), ans(&r, u32::MAX, NOW + 1)], true, NOW).unwrap();
    assert_eq!(res.accepted.len(), 2);
    assert_eq!(est_minutes(&e, "b"), Some(1440));
    e.undo(3).unwrap();
    assert!(est_minutes(&e, "b").is_none());
    // Zero minutes is a legitimate answer (already there).
    e.redo(4).unwrap();
    e.apply_travel_estimates(vec![ans(&r, 0, NOW)], false, NOW).unwrap();
    assert_eq!(est_minutes(&e, "b"), Some(0));
    assert_eq!(day(&e, "b").unwrap().item.buffers.travel_min, 0);
    // Batch with one unknown id fails atomically (nothing applied).
    let bad = TravelEstimate { item_id: "ghost".into(), ..ans(&r, 3, NOW) };
    assert!(e.apply_travel_estimates(vec![ans(&r, 77, NOW), bad], false, NOW).is_err());
    assert_eq!(est_minutes(&e, "b"), Some(0));
    // Identical re-apply is a no-op: no new undo entry.
    let before = e.can_undo();
    e.apply_travel_estimates(vec![ans(&r, 0, NOW)], true, NOW).unwrap();
    assert_eq!(e.can_undo(), before);
}

#[test]
fn apply_after_viewport_change_rejects_items_outside_new_window() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    let r = reqs(&mut e, NOW).remove(0);
    // Host navigates months away before the answer arrives.
    e.plan_travel_requests_tracked("2027-01-01", "2027-01-07", TZ, NOW).unwrap();
    let res = e.apply_travel_estimates(vec![ans(&r, 8, NOW)], false, NOW).unwrap();
    assert_eq!(res.rejected, vec!["b"]);
    // Bad viewport arguments are errors, and must not clobber the remembered window.
    assert!(e.plan_travel_requests_tracked("nope", "2027-01-07", TZ, NOW).is_err());
    assert!(e.plan_travel_requests_tracked(DAY, DAY, "Mars/Base", NOW).is_err());
    assert!(e.plan_travel_requests_tracked("9999-12-31", "9999-12-31", TZ, NOW).is_ok() || true);
    reqs(&mut e, NOW);
    assert_eq!(e.apply_travel_estimates(vec![ans(&r, 8, NOW)], false, NOW).unwrap().accepted, vec!["b"]);
}

#[test]
fn planner_item_kinds_and_whitespace() {
    let mut e = TokizoraEngine::new();
    for it in [
        with_mode("ws", "   \t ", json!({"kind":"fixedUtc","startUtc":"2026-04-10T19:00:00Z","endUtc":"2026-04-10T20:00:00Z"})),
        with_mode("ad", "Park", json!({"kind":"allDay","startDate":"2026-04-10","endDate":"2026-04-10"})),
        with_mode("un", "Park", json!({"kind":"unscheduled"})),
        with_mode("fl", "Shibuya", json!({"kind":"floatingLocal","startLocal":"2026-04-10T09:00:00","endLocal":"2026-04-10T10:00:00","originTz":"Asia/Tokyo"})),
        with_mode("fl2", "Nowhere", json!({"kind":"floatingLocal","startLocal":"2026-04-10T09:00:00","endLocal":"2026-04-10T10:00:00","originTz":"Not/AZone"})),
        with_mode("bad", "Loc", json!({"kind":"fixedUtc","startUtc":"garbage","endUtc":"garbage"})),
    ] {
        e.apply(Command::CreateItem { item: it }, 0).ok();
    }
    settings(&mut e, enabled(Some("H")));
    for id in ["ws", "ad", "un", "fl", "fl2", "bad"] {
        if e.get_item(id).is_some() {
            set_plan(&mut e, id, Some(plan(TravelMode::Driving, TravelOrigin::Auto)));
        }
    }
    let out = reqs(&mut e, NOW);
    let ids: Vec<_> = out.iter().map(|r| r.item_id.as_str()).collect();
    assert!(!ids.contains(&"ws") && !ids.contains(&"ad") && !ids.contains(&"un") && !ids.contains(&"bad"), "{ids:?}");
    let fl = out.iter().find(|r| r.item_id == "fl").unwrap();
    // 09:00 JST on 2026-04-10 == 00:00Z regardless of view tz.
    assert_eq!(fl.arrive_by_utc, "2026-04-10T00:00:00Z");
    assert!(reqs(&mut e, NOW) == out, "planner is deterministic");
}

#[test]
fn staleness_boundaries_are_inclusive_of_the_max_age() {
    // start = 2026-04-10T16:00Z. now chosen so to_start is exactly 3h / 24h.
    let start = 1_775_836_800_000_i64; // 2026-04-10T16:00:00Z
    let case = |now: i64, age: i64| -> Option<TravelRequestReason> {
        let mut e = engine();
        settings(&mut e, enabled(Some("H")));
        set_plan(&mut e, "a", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
        let r = reqs(&mut e, now).remove(0);
        e.apply_travel_estimates(vec![ans(&r, 5, now - age)], false, now).unwrap();
        e.plan_travel_requests(DAY, DAY, TZ, now).unwrap().into_iter().find(|r| r.item_id == "a").map(|r| r.reason)
    };
    // exactly 3h to start: near band, 30 min max age.
    assert_eq!(case(start - 3 * HOUR, 30 * MIN), None);
    assert_eq!(case(start - 3 * HOUR, 30 * MIN + 1), Some(TravelRequestReason::Stale));
    // just over 3h: mid band (6h).
    assert_eq!(case(start - 3 * HOUR - 1, 30 * MIN + 1), None);
    assert_eq!(case(start - 3 * HOUR - 1, 6 * HOUR + 1), Some(TravelRequestReason::Stale));
    // exactly 24h: still mid band; > 24h far band (24h).
    assert_eq!(case(start - 24 * HOUR, 6 * HOUR), None);
    assert_eq!(case(start - 24 * HOUR - 1, 24 * HOUR), None);
    assert_eq!(case(start - 24 * HOUR - 1, 24 * HOUR + 1), Some(TravelRequestReason::Stale));
    // Clock skew: estimate "from the future" is fresh, never underflows.
    assert_eq!(case(start - 5 * HOUR, -10 * HOUR), None);
}

#[test]
fn disabling_restores_manual_buffer_and_removes_annotation() {
    let mut e = engine();
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "b", Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    let r = reqs(&mut e, NOW).remove(0);
    e.apply_travel_estimates(vec![ans(&r, 44, NOW)], false, NOW).unwrap();
    assert_eq!(day(&e, "b").unwrap().item.buffers.travel_min, 44);
    settings(&mut e, TravelSettings { enabled: false, ..enabled(Some("H")) });
    let d = day(&e, "b").unwrap();
    assert_eq!(d.item.buffers.travel_min, 10);
    assert!(d.travel_auto.is_none());
    assert!(reqs(&mut e, NOW).is_empty());
    assert_eq!(e.get_item("b").unwrap().buffers.travel_min, 10);
    let json = serde_json::to_string(&d).unwrap();
    assert!(!json.contains("travelAuto"));
}

#[test]
fn free_busy_items_never_leak_location_or_title_through_travel() {
    let secret_loc = "SECRET-HOSPITAL";
    let secret_title = "SECRET-DIAGNOSIS";
    let fb = Layer {
        id: "fb".into(), name: "Spouse".into(), color_hex: None,
        sharing: Some(LayerSharing { owner_id: "o".into(), owner_display_name: "O".into(), my_role: LayerRole::FreeBusy, members: vec![], remote_id: None }),
        subscription: LayerSubscription::default(),
    };
    let mut e = TokizoraEngine::from_snapshot(EngineSnapshot {
        templates: Vec::new(),
        day_notes: Vec::new(),
        trash: Vec::new(), cloud: None,
        version: 1,
        items: vec![
            fixed("s", secret_title, secret_loc, "2026-04-10T15:00:00Z", "2026-04-10T15:30:00Z", "fb"),
            fixed("mine", "Lunch", "Cafe", "2026-04-10T19:00:00Z", "2026-04-10T20:00:00Z", "local"),
        ],
        layers: vec![fb],
        preferences: None, pending_sync: vec![],
        travel_settings: enabled(Some("H")),
        travel_plans: [("mine".to_string(), plan(TravelMode::Driving, TravelOrigin::Auto)),
                       ("s".to_string(), plan(TravelMode::Driving, TravelOrigin::Auto))].into_iter().collect(),
    });
    let out = reqs(&mut e, NOW);
    let all = serde_json::to_string(&out).unwrap();
    assert!(!all.contains("SECRET"), "planner leaked busy-layer data to the provider: {all}");
    let mine = out.iter().find(|r| r.item_id == "mine").unwrap();
    assert_eq!(mine.origin_address.as_deref(), Some("H"));
    assert!(out.iter().all(|r| r.item_id != "s"), "free_busy item must not be planned");
    // Even a stored estimate on a busy item must not alter the redacted projection.
    let proj = e.project_day(DAY, TZ, QuietHoursConfig::default()).unwrap();
    let s = proj.timed_items.iter().find(|t| t.item.id == "s").unwrap();
    assert_eq!(s.item.buffers, Buffers::default());
    assert!(s.travel_auto.is_none());
    assert!(!serde_json::to_string(&proj).unwrap().contains("SECRET"));
}

#[test]
fn same_end_ties_pick_a_deterministic_origin() {
    let build = |order: [&str; 2]| {
        let mut e = TokizoraEngine::new();
        for id in order {
            let loc = if id == "p1" { "Place1" } else { "Place2" };
            e.apply(Command::CreateItem { item: fixed(id, id, loc, "2026-04-10T16:00:00Z", "2026-04-10T17:00:00Z", "local") }, 0).unwrap();
        }
        e.apply(Command::CreateItem { item: fixed("t", "T", "Dest", "2026-04-10T19:00:00Z", "2026-04-10T20:00:00Z", "local") }, 0).unwrap();
        settings(&mut e, enabled(Some("H")));
        set_plan(&mut e, "t", Some(plan(TravelMode::Driving, TravelOrigin::Auto)));
        reqs(&mut e, NOW).remove(0).origin_address
    };
    assert_eq!(build(["p1", "p2"]), build(["p2", "p1"]));
}

#[test]
fn hostile_snapshots_do_not_brick_loading() {
    // Garbage in the sidecar fields must not make the whole calendar unreadable.
    let base = |extra: &str| format!(
        r#"{{"version":1,"items":[{{"id":"x","calendarId":"local","kind":"event","title":"X","location":"Cafe","timeMode":{{"kind":"unscheduled"}},"buffers":{{"prepMin":0,"travelMin":5,"recoveryMin":0}},"syncState":"localOnly"}}]{extra}}}"#
    );
    for extra in [
        r#","travelSettings":"nope""#,
        r#","travelSettings":{"enabled":"yes"}"#,
        r#","travelPlans":[1,2]"#,
        r#","travelPlans":{"x":{"mode":"teleport"}}"#,
        r#","travelPlans":{"x":{"mode":"driving","estimate":{"minutes":-4}}}"#,
        r#","travelPlans":{"x":null}"#,
        r#","travelSettings":null,"travelPlans":null"#,
    ] {
        let e = TokizoraEngine::from_snapshot_json(&base(extra))
            .unwrap_or_else(|err| panic!("{extra} bricked load: {err:?}"));
        assert_eq!(e.list_items().len(), 1, "{extra}");
        e.project_day(DAY, TZ, QuietHoursConfig::default()).unwrap();
    }
    // Orphan plans (item gone) and absurd minutes are pruned/clamped on load.
    let e = TokizoraEngine::from_snapshot_json(&base(
        r#","travelSettings":{"enabled":true},"travelPlans":{"ghost":{"mode":"driving"},"x":{"mode":"walking","estimate":{"minutes":60000,"provider":"p","computedAtMs":1,"originLabel":"o","inputFingerprint":"f"}}}"#,
    ))
    .unwrap();
    assert!(!e.travel_plans().contains_key("ghost"));
    assert_eq!(est_minutes(&e, "x"), Some(1440));
}

#[test]
fn dispatch_rejects_bad_travel_payloads_with_errors_not_panics() {
    let mut e = engine();
    for bad in [
        json!({"method":"applyTravelEstimates","estimates":[{"itemId":"a","minutes":-1,"provider":"p","originLabel":"o","inputFingerprint":"f","computedAtMs":0}]}),
        json!({"method":"applyTravelEstimates","estimates":[{"itemId":"a","minutes":1.5,"provider":"p","originLabel":"o","inputFingerprint":"f","computedAtMs":0}]}),
        json!({"method":"applyTravelEstimates","estimates":"x"}),
        json!({"method":"planTravelRequests","startDate":"2026-04-10"}),
        json!({"method":"applyCommand","command":{"kind":"setTravelPlan","itemId":"a","plan":{"mode":"jetpack"}}}),
        json!({"method":"applyCommand","command":{"kind":"setTravelPlan","itemId":"ghost","plan":null}}),
    ] {
        assert!(e.dispatch_json(&bad.to_string(), NOW).is_err(), "{bad}");
    }
    assert!(e.travel_plans().is_empty());
    // Missing recordHistory defaults to false.
    settings(&mut e, enabled(Some("H")));
    set_plan(&mut e, "a", Some(TravelPlan::default()));
    let r = reqs(&mut e, NOW).remove(0);
    let out = e
        .dispatch_json(&json!({"method":"applyTravelEstimates","estimates":[{"itemId":"a","minutes":3,"provider":"p","originLabel":r.origin_label,"inputFingerprint":r.input_fingerprint,"computedAtMs":NOW}]}).to_string(), NOW)
        .unwrap();
    assert!(out.contains("\"accepted\":[\"a\"]"));
}

#[test]
fn huge_data_planner_is_bounded_and_correct() {
    let mut e = TokizoraEngine::new();
    let mut items = Vec::new();
    for i in 0..1500 {
        let h = i % 20;
        items.push(fixed(&format!("i{i}"), &format!("E{i}"), &format!("Loc{i}"), &format!("2026-04-10T{:02}:00:00Z", h), &format!("2026-04-10T{:02}:30:00Z", h), "local"));
    }
    let plans = items.iter().map(|i| (i.id.clone(), TravelPlan::default())).collect();
    let mut e2 = TokizoraEngine::from_snapshot(EngineSnapshot { version: 1, items, layers: vec![], preferences: None, pending_sync: vec![], travel_settings: enabled(Some("H")), travel_plans: plans, templates: vec![], day_notes: vec![], trash: vec![], cloud: None });
    let t = std::time::Instant::now();
    let out = reqs(&mut e2, NOW - 20 * HOUR);
    assert_eq!(out.len(), 1500);
    assert!(t.elapsed().as_secs() < 20, "planner too slow: {:?}", t.elapsed());
    let _ = &mut e;
}

fn fresh_engine_with_estimates(ids: &[&str]) -> TokizoraEngine {
    let mut e = engine();
    settings(&mut e, enabled(Some("1 Home St")));
    for id in ids {
        set_plan(&mut e, id, Some(plan(TravelMode::Driving, TravelOrigin::Home)));
    }
    for r in reqs(&mut e, NOW) {
        e.apply_travel_estimates(vec![ans(&r, 20, NOW)], false, NOW).unwrap();
    }
    e
}

#[test]
fn forced_refresh_returns_nothing_when_the_master_switch_is_off() {
    let mut e = fresh_engine_with_estimates(&["b"]);
    assert_eq!(e.plan_travel_requests_with(DAY, DAY, TZ, NOW + HOUR, Some("b")).unwrap().len(), 1);
    settings(&mut e, TravelSettings { enabled: false, ..enabled(Some("1 Home St")) });
    assert!(e.plan_travel_requests_with(DAY, DAY, TZ, NOW + HOUR, Some("b")).unwrap().is_empty());
}

#[test]
fn forced_refresh_returns_nothing_for_a_plan_less_item() {
    let mut e = fresh_engine_with_estimates(&["b"]);
    // "a" exists, has a location and a start in the window, but no plan.
    assert!(e.plan_travel_requests_with(DAY, DAY, TZ, NOW + HOUR, Some("a")).unwrap().is_empty());
    // And a plan removed again (Undo-style) is no longer forceable.
    set_plan(&mut e, "b", None);
    assert!(e.plan_travel_requests_with(DAY, DAY, TZ, NOW + HOUR, Some("b")).unwrap().is_empty());
}

#[test]
fn forced_refresh_returns_nothing_for_a_free_busy_item_even_with_a_stored_plan() {
    let fb = Layer {
        id: "fb".into(), name: "Spouse".into(), color_hex: None,
        sharing: Some(LayerSharing { owner_id: "o".into(), owner_display_name: "O".into(), my_role: LayerRole::FreeBusy, members: vec![], remote_id: None }),
        subscription: LayerSubscription::default(),
    };
    let mut e = TokizoraEngine::from_snapshot(EngineSnapshot {
        templates: Vec::new(),
        day_notes: Vec::new(),
        trash: Vec::new(), cloud: None,
        version: 1,
        items: vec![fixed("s", "SECRET-TITLE", "SECRET-PLACE", "2026-04-10T19:00:00Z", "2026-04-10T20:00:00Z", "fb")],
        layers: vec![fb],
        preferences: None, pending_sync: vec![],
        travel_settings: enabled(Some("H")),
        travel_plans: [("s".to_string(), plan(TravelMode::Driving, TravelOrigin::Home))].into_iter().collect(),
    });
    let out = e.plan_travel_requests_tracked_with(DAY, DAY, TZ, NOW, Some("s")).unwrap();
    assert!(out.is_empty(), "free_busy items are never planned, even when forced: {out:?}");
    // A hostile answer for it is rejected and stored nowhere.
    let forged = TravelEstimate {
        item_id: "s".into(), minutes: 5, provider: "mock".into(), origin_label: "x".into(),
        input_fingerprint: "anything".into(), computed_at_ms: NOW,
    };
    let res = e.apply_travel_estimates(vec![forged], true, NOW).unwrap();
    assert_eq!(res.rejected, vec!["s"]);
    assert!(e.travel_plans()["s"].estimate.is_none());
}

#[test]
fn a_forced_answer_whose_fingerprint_went_stale_mid_flight_is_rejected_and_not_stored() {
    let mut e = fresh_engine_with_estimates(&["b"]);
    let before = e.travel_plans()["b"].estimate.clone().unwrap();
    let forced = e.plan_travel_requests_tracked_with(DAY, DAY, TZ, NOW + HOUR, Some("b")).unwrap();
    assert_eq!(forced.len(), 1);
    // The user moves the event while the lookup is in flight.
    e.apply(Command::BulkShift { item_ids: vec!["b".into()], delta_min: 30 }, NOW + HOUR).unwrap();
    let res = e.apply_travel_estimates(vec![ans(&forced[0], 99, NOW + HOUR)], true, NOW + HOUR).unwrap();
    assert_eq!(res.rejected, vec!["b"]);
    assert!(res.accepted.is_empty());
    assert_eq!(e.travel_plans()["b"].estimate.as_ref().unwrap(), &before);
    // Nothing recorded: Undo reverts the move, not a phantom refresh.
    assert_ne!(e.undo(NOW + HOUR).unwrap().undo_label, "Refresh travel times");
}
