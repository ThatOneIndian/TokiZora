//! Saving, deleting and nudging one occurrence of a series through the core (`saveItem`,
//! `removeItem`, `nudgeItem`), so no app builds the exception itself.

use serde_json::{json, Value};
use tokizora_core::{CoreError, TokizoraEngine};

const LA: &str = "America/Los_Angeles";
/// 2026-12-12 10:00 in Los Angeles.
const NOW: i64 = 1_797_098_400_000;

struct App(TokizoraEngine);

impl App {
    /// "Standup", 09:00–10:00 in Los Angeles every Tuesday from 2026-12-01.
    fn weekly() -> Self {
        let mut app = App(TokizoraEngine::new());
        app.command(json!({"kind": "createItem", "item": {
            "id": "s", "kind": "event", "title": "Standup", "originTz": LA, "rrule": "FREQ=WEEKLY",
            "externalId": "google-series-1",
            "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-01T17:00:00Z", "endUtc": "2026-12-01T18:00:00Z"},
        }}));
        app
    }
    fn try_call(&mut self, request: Value) -> Result<Value, CoreError> {
        self.0.dispatch(serde_json::from_value(request).unwrap(), NOW)
    }
    fn call(&mut self, request: Value) -> Value {
        self.try_call(request).unwrap()
    }
    fn try_command(&mut self, command: Value) -> Result<Value, CoreError> {
        self.try_call(json!({"method": "applyCommand", "command": command}))
    }
    fn command(&mut self, command: Value) -> Value {
        self.try_command(command).unwrap()
    }
    fn undo(&mut self) {
        self.call(json!({"method": "undo"}));
    }
    /// The occurrence shown on `date`, as an app would hold it.
    fn on(&mut self, date: &str) -> Option<Value> {
        let day = self.call(json!({"method": "projectRange", "startDate": date, "endDate": date, "viewTz": LA}));
        day["days"][0]["timedItems"].as_array().unwrap().first().map(|t| t["item"].clone())
    }
    /// "09:00-10:00 Standup" for each Tuesday of December.
    fn december(&mut self) -> Vec<String> {
        let range = self.call(json!({"method": "projectRange", "startDate": "2026-12-01", "endDate": "2026-12-31", "viewTz": LA}));
        range["days"].as_array().unwrap().iter().flat_map(|d| {
            let date = d["date"].as_str().unwrap()[8..].to_string();
            d["timedItems"].as_array().unwrap().iter().map(move |t| {
                format!("{date} {}-{} {}", t["startLabel"].as_str().unwrap(), t["endLabel"].as_str().unwrap(), t["item"]["title"].as_str().unwrap())
            }).collect::<Vec<_>>()
        }).collect()
    }
    fn stored(&mut self) -> Vec<Value> {
        self.call(json!({"method": "listItems"})).as_array().unwrap().clone()
    }
    fn exceptions(&mut self) -> Vec<Value> {
        self.stored().into_iter().filter(|i| i["recurrenceMasterId"] == json!("s")).collect()
    }
    fn remove(&mut self, shown: &Value) -> Result<Value, CoreError> {
        self.try_command(json!({"kind": "removeItem", "itemId": shown["id"], "occurrence": shown, "viewTz": LA}))
    }
    fn nudge(&mut self, shown: &Value, minutes: i32) -> Result<Value, CoreError> {
        self.try_command(json!({"kind": "nudgeItem", "itemId": shown["id"], "occurrence": shown,
            "deltaMin": minutes, "viewTz": LA}))
    }
    fn save(&mut self, item: &Value) -> Result<Value, CoreError> {
        self.try_command(json!({"kind": "saveItem", "item": item, "viewTz": LA}))
    }
}

const DECEMBER: [&str; 5] = [
    "01 09:00-10:00 Standup",
    "08 09:00-10:00 Standup",
    "15 09:00-10:00 Standup",
    "22 09:00-10:00 Standup",
    "29 09:00-10:00 Standup",
];

#[test]
fn deleting_one_occurrence_cancels_only_that_day_and_undo_brings_it_back() {
    let mut app = App::weekly();
    let shown = app.on("2026-12-15").unwrap();
    let done = app.remove(&shown).unwrap();
    assert_eq!(done["undoLabel"], "Delete \"Standup\"");
    assert!(app.on("2026-12-15").is_none());
    assert_eq!(app.december(), [DECEMBER[0], DECEMBER[1], DECEMBER[3], DECEMBER[4]]);

    let exceptions = app.exceptions();
    assert_eq!(exceptions.len(), 1);
    assert_eq!(exceptions[0]["isCancelled"], true);
    assert_eq!(exceptions[0]["rrule"], Value::Null);
    assert_eq!(exceptions[0]["externalId"], Value::Null, "the series' provider id stays on the series");

    app.undo();
    assert_eq!(app.december(), DECEMBER);
    assert!(app.exceptions().is_empty());
}

#[test]
fn deleting_a_changed_occurrence_cancels_its_exception_instead_of_bringing_the_day_back() {
    let mut app = App::weekly();
    let shown = app.on("2026-12-08").unwrap();
    app.nudge(&shown, 30).unwrap();
    let moved = app.on("2026-12-08").unwrap();
    let stored = app.call(json!({"method": "getItem", "itemId": moved["id"]}));
    assert_eq!(stored["timeMode"]["startUtc"], "2026-12-08T17:30:00Z", "the moved day is the stored exception");

    app.remove(&moved).unwrap();
    assert!(app.on("2026-12-08").is_none());
    let exceptions = app.exceptions();
    assert_eq!(exceptions.len(), 1, "the same exception is reused, not a second one");
    assert_eq!(exceptions[0]["isCancelled"], true);
}

#[test]
fn nudging_one_occurrence_moves_only_that_day_and_keeps_its_length() {
    let mut app = App::weekly();
    let shown = app.on("2026-12-22").unwrap();
    app.nudge(&shown, 15).unwrap();
    assert_eq!(app.december(), [DECEMBER[0], DECEMBER[1], DECEMBER[2], "22 09:15-10:15 Standup", DECEMBER[4]]);

    // Nudging again reuses the exception rather than making a second one.
    let moved = app.on("2026-12-22").unwrap();
    app.nudge(&moved, -30).unwrap();
    assert_eq!(app.december()[3], "22 08:45-09:45 Standup");
    assert_eq!(app.exceptions().len(), 1);

    app.undo();
    app.undo();
    assert_eq!(app.december(), DECEMBER);
}

#[test]
fn nudging_a_stored_item_moves_it_and_a_missing_one_is_refused() {
    let mut app = App(TokizoraEngine::new());
    app.command(json!({"kind": "createItem", "item": {"id": "a", "kind": "event", "title": "Lunch",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T20:00:00Z", "endUtc": "2026-12-14T21:00:00Z"}}}));
    app.command(json!({"kind": "nudgeItem", "itemId": "a", "deltaMin": -15, "viewTz": LA}));
    let lunch = app.call(json!({"method": "getItem", "itemId": "a"}));
    assert_eq!(lunch["timeMode"]["startUtc"], "2026-12-14T19:45:00Z");
    assert_eq!(lunch["timeMode"]["endUtc"], "2026-12-14T20:45:00Z");

    let missing = app.try_command(json!({"kind": "nudgeItem", "itemId": "gone", "deltaMin": 15, "viewTz": LA}));
    assert!(matches!(missing, Err(CoreError::ItemNotFound(_))));
    let missing = app.try_command(json!({"kind": "removeItem", "itemId": "gone", "viewTz": LA}));
    assert!(matches!(missing, Err(CoreError::ItemNotFound(_))));
}

#[test]
fn removing_a_stored_item_deletes_it_to_the_trash() {
    let mut app = App(TokizoraEngine::new());
    app.command(json!({"kind": "createItem", "item": {"id": "a", "kind": "event", "title": "Lunch",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T20:00:00Z", "endUtc": "2026-12-14T21:00:00Z"}}}));
    app.command(json!({"kind": "removeItem", "itemId": "a", "viewTz": LA}));
    assert!(app.stored().is_empty());
    let trash = app.call(json!({"method": "listTrash"}));
    assert_eq!(trash.as_array().unwrap().len(), 1);
}

#[test]
fn removing_the_series_itself_deletes_it_with_its_exceptions() {
    let mut app = App::weekly();
    let shown = app.on("2026-12-08").unwrap();
    app.remove(&shown).unwrap();
    app.command(json!({"kind": "removeItem", "itemId": "s", "viewTz": LA}));
    assert!(app.stored().is_empty());
    assert!(app.december().is_empty());
}

#[test]
fn saving_one_occurrence_stores_it_as_an_exception() {
    let mut app = App::weekly();
    let mut shown = app.on("2026-12-29").unwrap();
    shown["title"] = json!("Year-end standup");
    shown["isCompleted"] = json!(true);
    app.save(&shown).unwrap();
    assert_eq!(app.december()[4], "29 09:00-10:00 Year-end standup");
    assert_eq!(app.december()[3], DECEMBER[3], "the rest of the series is untouched");

    let mut again = app.on("2026-12-29").unwrap();
    again["title"] = json!("Last standup");
    app.save(&again).unwrap();
    assert_eq!(app.december()[4], "29 09:00-10:00 Last standup");
    assert_eq!(app.exceptions().len(), 1);
    assert_eq!(app.exceptions()[0]["isCompleted"], true);
}

#[test]
fn saving_a_new_item_creates_it_and_a_stored_one_updates_it() {
    let mut app = App(TokizoraEngine::new());
    let mut item = json!({"id": "a", "kind": "event", "title": "Lunch",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-14T20:00:00Z", "endUtc": "2026-12-14T21:00:00Z"}});
    assert_eq!(app.save(&item).unwrap()["undoLabel"], "Create \"Lunch\"");
    item["title"] = json!("Late lunch");
    assert_eq!(app.save(&item).unwrap()["undoLabel"], "Update \"Late lunch\"");
    assert_eq!(app.stored().len(), 1);
}

#[test]
fn a_day_that_is_not_in_the_series_is_refused() {
    let mut app = App::weekly();
    let mut shown = app.on("2026-12-08").unwrap();
    // A Wednesday: the series only meets on Tuesdays.
    shown["originalStartUtc"] = json!("2026-12-09T17:00:00Z");
    shown["id"] = json!("s::2026-12-09T17:00:00Z");
    assert!(app.remove(&shown).is_err());
    assert!(app.exceptions().is_empty());
}

#[test]
fn an_occurrence_in_a_read_only_calendar_cannot_be_deleted_or_moved() {
    let mut app = App(TokizoraEngine::new());
    app.command(json!({"kind": "createItem", "item": {
        "id": "s", "kind": "event", "title": "Team sync", "originTz": LA, "rrule": "FREQ=WEEKLY", "calendarId": "team",
        "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-01T17:00:00Z", "endUtc": "2026-12-01T18:00:00Z"},
    }}));
    app.command(json!({"kind": "upsertLayer", "layer": {"id": "team", "name": "Team", "colorHex": "#7C9EF8",
        "sharing": {"ownerId": "o", "ownerDisplayName": "Aoi", "myRole": "viewer", "members": []}}}));
    let shown = app.on("2026-12-08").unwrap();
    assert!(matches!(app.remove(&shown), Err(CoreError::LayerReadOnly { .. })));
    assert!(matches!(app.nudge(&shown, 15), Err(CoreError::LayerReadOnly { .. })));
    assert!(app.exceptions().is_empty());
}
