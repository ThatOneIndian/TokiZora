//! Series edits, time moves and search through the same JSON requests every app sends.

use serde_json::{json, Value};
use tokizora_core::{CoreError, TokizoraEngine};

const LA: &str = "America/Los_Angeles";
/// 2026-12-12 10:00 in Los Angeles.
const NOW: i64 = 1_797_098_400_000;

struct App(TokizoraEngine);

impl App {
    fn new() -> Self {
        App(TokizoraEngine::new())
    }
    fn try_call(&mut self, request: Value) -> Result<Value, CoreError> {
        self.0.dispatch(serde_json::from_value(request).unwrap(), NOW)
    }
    fn call(&mut self, request: Value) -> Value {
        self.try_call(request).unwrap()
    }
    fn create(&mut self, id: &str, title: &str, mode: Value, rrule: Option<&str>) {
        let mut item = json!({"id": id, "kind": "event", "title": title, "timeMode": mode, "rrule": rrule});
        if rrule.is_some() {
            item["originTz"] = json!(LA);
        }
        self.call(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": item}}));
    }
    /// 09:00–10:00 in Los Angeles every week from Tuesday 2026-12-01.
    fn weekly(rrule: &str) -> Self {
        let mut app = App::new();
        app.create("s", "Standup", utc("2026-12-01T17:00:00Z", "2026-12-01T18:00:00Z"), Some(rrule));
        app
    }
    fn shown(&mut self, from: &str, to: &str) -> Vec<Value> {
        let range = self.call(json!({"method": "projectRange", "startDate": from, "endDate": to, "viewTz": LA}));
        range["days"].as_array().unwrap().iter()
            .flat_map(|d| d["timedItems"].as_array().unwrap().iter().map(|t| t["item"].clone()))
            .collect()
    }
    /// "12-08 09:00 Standup" for everything on the calendar.
    fn lines(&mut self, from: &str, to: &str) -> Vec<String> {
        let range = self.call(json!({"method": "projectRange", "startDate": from, "endDate": to, "viewTz": LA}));
        range["days"].as_array().unwrap().iter().flat_map(|d| {
            let date = d["date"].as_str().unwrap()[5..].to_string();
            d["timedItems"].as_array().unwrap().iter().map(move |t| {
                format!("{date} {}-{} {}", t["startLabel"].as_str().unwrap(), t["endLabel"].as_str().unwrap(), t["item"]["title"].as_str().unwrap())
            }).collect::<Vec<_>>()
        }).collect()
    }
    fn on(&mut self, date: &str) -> Value {
        self.shown(date, date).into_iter().next().unwrap()
    }
    fn edit(&mut self, base: &Value, item: &Value, scope: &str) -> Value {
        self.try_edit(base, item, scope).unwrap()
    }
    fn try_edit(&mut self, base: &Value, item: &Value, scope: &str) -> Result<Value, CoreError> {
        self.try_call(json!({"method": "applyCommand", "command": {"kind": "editSeries", "base": base,
            "item": item, "scope": scope, "newId": "s2", "viewTz": LA}}))
    }
    /// Drags the occurrence on `date` by days and minutes, then applies it to `scope`.
    fn drag(&mut self, date: &str, days: i32, minutes: i32, scope: &str) -> Result<Value, CoreError> {
        let base = self.on(date);
        let mut item = base.clone();
        item["timeMode"] = self.call(json!({"method": "adjustTime", "timeMode": base["timeMode"], "viewTz": LA,
            "days": days, "minutes": minutes}));
        self.try_edit(&base, &item, scope)
    }
    fn override_one(&mut self, date: &str, change: impl FnOnce(&mut Value)) {
        let mut one = self.on(date);
        one["id"] = json!(format!("ov-{date}"));
        change(&mut one);
        self.call(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": one}}));
    }
    fn rule(&mut self, id: &str) -> Value {
        self.call(json!({"method": "getItem", "itemId": id}))["rrule"].clone()
    }
    fn search(&mut self, query: &str) -> Vec<Value> {
        self.call(json!({"method": "searchItems", "query": query, "viewTz": LA})).as_array().unwrap().clone()
    }
}

fn utc(start: &str, end: &str) -> Value {
    json!({"kind": "fixedUtc", "startUtc": start, "endUtc": end})
}

#[test]
fn following_splits_the_series_and_undo_joins_it_again() {
    let mut app = App::weekly("FREQ=WEEKLY");
    let before = app.0.list_items().to_vec();
    app.drag("2026-12-15", 0, 90, "following").unwrap();
    assert_eq!(app.lines("2026-12-01", "2026-12-31"), [
        "12-01 09:00-10:00 Standup", "12-08 09:00-10:00 Standup",
        "12-15 10:30-11:30 Standup", "12-22 10:30-11:30 Standup", "12-29 10:30-11:30 Standup",
    ]);
    assert_eq!(app.rule("s"), "FREQ=WEEKLY;UNTIL=20261208T170000Z");
    assert_eq!(app.rule("s2"), "FREQ=WEEKLY");
    app.call(json!({"method": "undo"}));
    assert_eq!(app.0.list_items(), before);
}

#[test]
fn the_days_named_in_a_rule_move_with_the_series() {
    for scope in ["following", "all"] {
        let mut app = App::weekly("FREQ=WEEKLY;BYDAY=TU");
        app.drag("2026-12-15", 1, 0, scope).unwrap();
        let expected: &[&str] = if scope == "all" {
            &["12-02", "12-09", "12-16", "12-23"]
        } else {
            &["12-01", "12-08", "12-16", "12-23"]
        };
        let days: Vec<String> = app.lines("2026-12-01", "2026-12-27").iter().map(|l| l[..5].to_string()).collect();
        assert_eq!(days, expected, "{scope}");
    }
}

#[test]
fn monthly_rules_follow_the_new_date_or_refuse() {
    let moved = |rule: &str, days: i32| {
        let mut app = App::weekly(rule);
        app.drag("2026-12-01", days, 0, "all").map(|_| app.rule("s"))
    };
    assert_eq!(moved("FREQ=MONTHLY;BYDAY=1TU", 8).unwrap(), "FREQ=MONTHLY;BYDAY=2WE");
    assert_eq!(moved("FREQ=MONTHLY;BYMONTHDAY=1", 3).unwrap(), "FREQ=MONTHLY;BYMONTHDAY=4");
    assert_eq!(moved("FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=1", -1).unwrap(), "FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=30");
    assert_eq!(moved("FREQ=MONTHLY;BYDAY=1TU", 28).unwrap(), "FREQ=MONTHLY;BYDAY=-1TU");
    let err = moved("FREQ=MONTHLY;BYMONTHDAY=1,15", 1).unwrap_err();
    assert_eq!(serde_json::to_value(&err).unwrap()["kind"], "seriesDaysFixed");
}

#[test]
fn counted_and_bounded_series_keep_their_number_of_occurrences() {
    for rule in ["FREQ=WEEKLY;COUNT=4", "FREQ=WEEKLY;UNTIL=20261222T170000Z"] {
        for scope in ["following", "all"] {
            let mut app = App::weekly(rule);
            app.drag("2026-12-15", 1, 120, scope).unwrap();
            assert_eq!(app.lines("2026-12-01", "2027-02-28").len(), 4, "{rule} {scope}");
        }
    }
}

#[test]
fn a_cancelled_or_changed_occurrence_stays_so_when_the_series_moves() {
    for scope in ["following", "all"] {
        let mut app = App::weekly("FREQ=WEEKLY");
        app.override_one("2026-12-22", |o| o["isCancelled"] = json!(true));
        app.override_one("2026-12-29", |o| o["title"] = json!("Standup with Aoi"));
        app.drag("2026-12-15", 0, 60, scope).unwrap();
        let lines = app.lines("2026-12-14", "2027-01-07");
        assert_eq!(lines, [
            "12-15 10:00-11:00 Standup", "12-29 09:00-10:00 Standup with Aoi", "01-05 10:00-11:00 Standup",
        ], "{scope}");
    }
}

#[test]
fn editing_the_series_itself_keeps_its_exceptions_too() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.override_one("2026-12-22", |o| o["isCancelled"] = json!(true));
    let mut series = app.call(json!({"method": "getItem", "itemId": "s"}));
    series["timeMode"] = utc("2026-12-01T19:00:00Z", "2026-12-01T20:00:00Z");
    app.call(json!({"method": "applyCommand", "command": {"kind": "updateItem", "item": series}}));
    assert_eq!(app.lines("2026-12-15", "2026-12-31"), ["12-15 11:00-12:00 Standup", "12-29 11:00-12:00 Standup"]);
}

#[test]
fn only_what_was_changed_reaches_the_series() {
    let mut app = App::weekly("FREQ=WEEKLY");
    let base = {
        // As a host sees it: a calendar's colour and an estimated travel time are already mixed in.
        let mut b = app.on("2026-12-15");
        b["colorHex"] = json!("#E684A7");
        b["buffers"]["travelMin"] = json!(35);
        b
    };
    let mut item = base.clone();
    item["title"] = json!("Planning");
    item["isCompleted"] = json!(true);
    app.edit(&base, &item, "all");
    let series = app.call(json!({"method": "getItem", "itemId": "s"}));
    assert_eq!((&series["title"], &series["isCompleted"]), (&json!("Planning"), &json!(false)));
    assert!(series["colorHex"].is_null() && series["buffers"]["travelMin"] == 0);
    // Done belongs to that one occurrence.
    let done: Vec<bool> = app.shown("2026-12-08", "2026-12-22").iter().map(|i| i["isCompleted"].as_bool().unwrap()).collect();
    assert_eq!(done, [false, true, false]);
}

#[test]
fn renaming_all_leaves_an_occurrence_at_its_own_time() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.override_one("2026-12-15", |o| o["timeMode"] = utc("2026-12-15T22:00:00Z", "2026-12-15T23:00:00Z"));
    for scope in ["all", "following"] {
        let base = app.on("2026-12-15");
        let mut item = base.clone();
        item["title"] = json!(format!("Sync {scope}"));
        app.edit(&base, &item, scope);
    }
    assert_eq!(app.lines("2026-12-08", "2026-12-22"), [
        "12-08 09:00-10:00 Sync all", "12-15 14:00-15:00 Sync following", "12-22 09:00-10:00 Sync following",
    ]);
}

#[test]
fn the_repeat_itself_can_change_or_stop_from_here_on() {
    let mut app = App::weekly("FREQ=WEEKLY");
    let mut base = app.on("2026-12-15");
    base["rrule"] = json!("FREQ=WEEKLY");
    let mut item = base.clone();
    item["rrule"] = json!("FREQ=DAILY");
    app.edit(&base, &item, "following");
    assert_eq!(app.lines("2026-12-07", "2026-12-17").len(), 4);
    app.call(json!({"method": "undo"}));
    item["rrule"] = Value::Null;
    assert!(app.try_edit(&base, &item, "all").is_err());
    app.edit(&base, &item, "following");
    assert_eq!(app.lines("2026-12-01", "2027-01-31").len(), 3);
}

#[test]
fn deleting_from_here_on_keeps_the_earlier_ones() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.override_one("2026-12-22", |o| o["title"] = json!("Changed"));
    let command = |start: &str| json!({"method": "applyCommand", "command": {"kind": "deleteFollowing",
        "itemId": "s", "originalStart": start, "viewTz": LA}});
    app.call(command("2026-12-15T17:00:00Z"));
    assert_eq!(app.lines("2026-12-01", "2027-01-31").len(), 2);
    app.call(command("2026-12-01T17:00:00Z"));
    assert!(app.0.list_items().is_empty());
    assert!(matches!(app.try_call(command("2026-12-01T17:00:00Z")), Err(CoreError::ItemNotFound(_))));
}

#[test]
fn a_series_anchored_in_another_zone_splits_on_its_own_days() {
    let mut app = App::new();
    // 08:00 Wednesdays in Tokyo is Tuesday afternoon in Los Angeles.
    app.call(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": {
        "id": "s", "kind": "event", "title": "Tokyo call", "rrule": "FREQ=WEEKLY;BYDAY=WE", "originTz": "Asia/Tokyo",
        "timeMode": utc("2026-12-01T23:00:00Z", "2026-12-02T00:00:00Z")}}}));
    app.drag("2026-12-15", 1, 0, "following").unwrap();
    assert_eq!(app.rule("s2"), "FREQ=WEEKLY;BYDAY=TH");
    assert_eq!(app.lines("2026-12-01", "2026-12-24"), [
        "12-01 15:00-16:00 Tokyo call", "12-08 15:00-16:00 Tokyo call",
        "12-16 15:00-16:00 Tokyo call", "12-23 15:00-16:00 Tokyo call",
    ]);
}

#[test]
fn floating_and_all_day_series_split_too() {
    let floating = json!({"kind": "floatingLocal", "startLocal": "2026-12-01T09:00:00", "endLocal": "2026-12-01T10:00:00"});
    let mut app = App::new();
    app.create("s", "Walk", floating, Some("FREQ=DAILY"));
    app.drag("2026-12-03", 0, 60, "following").unwrap();
    assert_eq!(app.lines("2026-12-01", "2026-12-04"), [
        "12-01 09:00-10:00 Walk", "12-02 09:00-10:00 Walk", "12-03 10:00-11:00 Walk", "12-04 10:00-11:00 Walk",
    ]);
    assert_eq!(app.rule("s"), "FREQ=DAILY;UNTIL=20261202T090000");

    let mut app = App::new();
    app.create("s", "Rent", json!({"kind": "allDay", "startDate": "2026-12-01", "endDate": "2026-12-01"}), Some("FREQ=DAILY"));
    app.call(json!({"method": "applyCommand", "command": {"kind": "deleteFollowing", "itemId": "s", "originalStart": "2026-12-03", "viewTz": LA}}));
    assert_eq!(app.rule("s"), "FREQ=DAILY;UNTIL=20261202");
}

#[test]
fn moving_a_time_keeps_its_length_across_the_clock_change() {
    let mut app = App::new();
    let mut adjust = |days: i32, minutes: i32, length: i32| app.call(json!({"method": "adjustTime",
        "timeMode": utc("2026-03-07T17:00:00Z", "2026-03-07T18:00:00Z"), "viewTz": LA,
        "days": days, "minutes": minutes, "lengthDeltaMin": length}));
    // 09:00 the day before summer time is still 09:00 the day after.
    assert_eq!(adjust(1, 0, 0), utc("2026-03-08T16:00:00Z", "2026-03-08T17:00:00Z"));
    assert_eq!(adjust(0, -30, 0), utc("2026-03-07T16:30:00Z", "2026-03-07T17:30:00Z"));
    assert_eq!(adjust(0, 0, 45), utc("2026-03-07T17:00:00Z", "2026-03-07T18:45:00Z"));
    assert_eq!(adjust(0, 0, -300), utc("2026-03-07T17:00:00Z", "2026-03-07T17:05:00Z"));
}

#[test]
fn search_lists_what_is_coming_first_then_undated_then_past() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.create("past", "Standup retro", utc("2026-12-03T17:00:00Z", "2026-12-03T18:00:00Z"), None);
    app.create("someday", "Plan standup", json!({"kind": "unscheduled"}), None);
    app.create("soon", "Lunch", utc("2026-12-13T20:00:00Z", "2026-12-13T21:00:00Z"), None);
    let mut lunch = app.call(json!({"method": "getItem", "itemId": "soon"}));
    lunch["notes"] = json!("After STANDUP");
    app.call(json!({"method": "applyCommand", "command": {"kind": "updateItem", "item": lunch}}));

    let hits = app.search("  stand UP ");
    assert!(hits.iter().all(|h| h["matched"].is_string()));
    let hits = app.search("standup");
    let seen: Vec<_> = hits.iter().map(|h| (h["item"]["title"].as_str().unwrap(), h["date"].as_str())).collect();
    assert_eq!(seen, [
        ("Lunch", Some("2026-12-13")), ("Standup", Some("2026-12-15")),
        ("Plan standup", None), ("Standup retro", Some("2026-12-03")),
    ]);
    assert_eq!((&hits[0]["matched"], &hits[1]["isRepeating"], &hits[3]["isPast"]), (&json!("notes"), &json!(true), &json!(true)));
    assert!(app.search("   ").is_empty() && app.search("standup zebra").is_empty());
}

#[test]
fn search_skips_cancelled_days_and_finds_changed_ones() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.override_one("2026-12-15", |o| o["isCancelled"] = json!(true));
    app.override_one("2026-12-22", |o| o["location"] = json!("Café Aoi"));
    assert_eq!(app.search("standup")[0]["date"], "2026-12-22");
    let hits = app.search("café standup");
    assert_eq!((hits.len(), &hits[0]["item"]["id"]), (1, &json!("ov-2026-12-22")));
}

#[test]
fn search_leaves_out_hidden_calendars_and_busy_blocks() {
    for (role, shown) in [("viewer", true), ("free_busy", true), ("owner", false)] {
        let mut app = App::new();
        app.call(json!({"method": "applyCommand", "command": {"kind": "createItem", "item": {
            "id": "x", "calendarId": "trip", "kind": "event", "title": "Secret dinner",
            "timeMode": utc("2026-12-20T17:00:00Z", "2026-12-20T18:00:00Z")}}}));
        let role = serde_json::from_value::<tokizora_core::LayerRole>(json!(role))
            .or_else(|_| serde_json::from_value(json!("freeBusy"))).unwrap();
        app.call(json!({"method": "applyCommand", "command": {"kind": "upsertLayer", "layer": {
            "id": "trip", "name": "Trip", "subscription": {"showOnHome": shown},
            "sharing": {"ownerId": "aoi", "ownerDisplayName": "Aoi", "myRole": role, "members": []}}}}));
        let expected = usize::from(shown && role == tokizora_core::LayerRole::Viewer);
        assert_eq!(app.search("secret").len(), expected, "{role:?} {shown}");
        assert!(app.search("busy").is_empty());
    }
}

#[test]
fn editing_one_occurrence_reuses_its_exception() {
    let mut app = App::weekly("FREQ=WEEKLY");
    app.drag("2026-12-15", 1, 0, "one").unwrap();
    app.drag("2026-12-16", 0, 60, "one").unwrap();
    assert_eq!(app.lines("2026-12-08", "2026-12-22"), [
        "12-08 09:00-10:00 Standup", "12-16 10:00-11:00 Standup", "12-22 09:00-10:00 Standup",
    ]);
    assert_eq!(app.0.list_items().len(), 2);
    let base = app.on("2026-12-16");
    let mut gone = base.clone();
    gone["isCancelled"] = json!(true);
    let label = app.edit(&base, &gone, "one")["undoLabel"].clone();
    assert_eq!((label, app.lines("2026-12-14", "2026-12-20").len()), (json!("Delete \"Standup\""), 0));
}

#[test]
fn one_occurrence_or_the_whole_series_can_have_its_own_alert() {
    let mut app = App::weekly("FREQ=WEEKLY");
    let mut quiet = app.on("2026-12-15");
    let base = quiet.clone();
    quiet["alertLeadMin"] = json!(-1);
    app.edit(&base, &quiet, "one");
    let lead = |app: &mut App, date: &str| app.on(date)["alertLeadMin"].clone();
    assert_eq!(lead(&mut app, "2026-12-15"), json!(-1));
    assert_eq!(lead(&mut app, "2026-12-22"), Value::Null);

    let base = app.on("2026-12-22");
    let mut early = base.clone();
    early["alertLeadMin"] = json!(60);
    app.edit(&base, &early, "all");
    assert_eq!(lead(&mut app, "2026-12-08"), json!(60));
}
