//! Undo and redo keep only what each step changed; they must still land on exactly the same data.

use serde_json::{json, Value};
use tokizora_core::{Command, EngineSnapshot, TokizoraEngine, MAX_HISTORY_DEPTH};

/// Repeatable pseudo-random numbers.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % sides
    }
}

fn item(id: &str, hour: usize, layer: usize, extra: Value) -> Value {
    let mut item = json!({
        "id": id, "kind": "event", "title": format!("{id} at {hour}"), "calendarId": format!("cal-{layer}"), "syncState": "clean",
        "timeMode": {"kind": "fixedUtc", "startUtc": format!("2026-04-10T{hour:02}:00:00Z"), "endUtc": format!("2026-04-10T{hour:02}:30:00Z")},
    });
    item.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    item
}

fn command(dice: &mut Dice, n: usize, app: &TokizoraEngine) -> Value {
    let items = app.list_items();
    let any = |dice: &mut Dice| items.get(dice.roll(items.len().max(1))).map_or(String::new(), |i| i.id.clone());
    let (hour, layer) = (dice.roll(23), dice.roll(3));
    match dice.roll(12) {
        0 | 1 => json!({"kind": "createItem", "item": item(&format!("new-{n}"), hour, layer, json!({}))}),
        2 => json!({"kind": "createItem", "item": item(&format!("series-{n}"), hour, layer, json!({"rrule": "FREQ=DAILY"}))}),
        3 | 4 => json!({"kind": "updateItem", "item": item(&any(dice), hour, layer, json!({"notes": format!("edit {n}")}))}),
        5 => json!({"kind": "deleteItem", "itemId": any(dice)}),
        6 => json!({"kind": "bulkShift", "itemIds": [any(dice), any(dice)], "deltaMin": 15}),
        7 => json!({"kind": "upsertLayer", "layer": {"id": format!("cal-{layer}"), "name": format!("Name {n}")}}),
        8 => json!({"kind": "deleteLayer", "layerId": format!("cal-{layer}"), "cascade": true}),
        9 => json!({"kind": "upsertDayNote", "note": {"id": format!("note-{}", dice.roll(4)), "date": "2026-04-10", "text": format!("text {n}")}}),
        10 => json!({"kind": "setPreferences", "preferences": {"syncLocalOnlyItems": dice.roll(2) == 0, "defaultRecurrenceTzMode": "origin"}}),
        _ => json!({"kind": "batch", "commands": [
            {"kind": "deleteItem", "itemId": any(dice)},
            {"kind": "createItem", "item": item(&format!("batch-{n}"), hour, layer, json!({}))},
        ]}),
    }
}

/// What undo promises to bring back: everything stored but the queue, whose deadlines are times.
fn data(app: &TokizoraEngine) -> EngineSnapshot {
    EngineSnapshot { pending_sync: Vec::new(), ..app.export_snapshot() }
}

#[test]
fn any_run_of_commands_can_be_undone_and_redone_step_by_step() {
    for seed in 1..=40 {
        let mut dice = Dice(seed);
        let mut app = TokizoraEngine::new();
        let mut states = vec![data(&app)];
        let mut n = 0;
        while states.len() <= 40 {
            n += 1;
            let command: Command = serde_json::from_value(command(&mut dice, n, &app)).unwrap();
            // All at one moment, so nothing is pushed to a provider in between.
            if app.apply(command, 1_000).is_ok() {
                states.push(data(&app));
            }
        }
        for _ in 0..2 {
            for state in states.iter().rev().skip(1) {
                app.undo(1_000).unwrap();
                assert_eq!(&data(&app), state, "seed {seed}, back");
            }
            assert!(app.undo(1_000).is_none());
            for state in states.iter().skip(1) {
                app.redo(1_000).unwrap();
                assert_eq!(&data(&app), state, "seed {seed}, forward");
            }
        }
    }
}

#[test]
fn a_full_history_of_a_big_calendar_stays_small() {
    let items: Vec<Value> = (0..2_000).map(|n| item(&format!("i{n}"), n % 23, 0, json!({}))).collect();
    let mut app = TokizoraEngine::from_snapshot(serde_json::from_value(json!({"version": 1, "items": items})).unwrap());
    let empty = format!("{app:?}").len();
    for n in 0..MAX_HISTORY_DEPTH {
        let edit = item(&format!("i{n}"), 5, 0, json!({"notes": "edited"}));
        app.apply(serde_json::from_value(json!({"kind": "updateItem", "item": edit})).unwrap(), 1_000).unwrap();
    }
    let full = format!("{app:?}").len();
    assert!(full < empty * 3 / 2, "{empty} bytes became {full}");
}
