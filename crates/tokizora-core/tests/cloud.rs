//! Devices of one account, against a server that behaves like `sync_push` / `sync_pull` in
//! `supabase/migrations`.

use std::collections::BTreeMap;

use serde_json::{json, Value};
use tokizora_core::{
    CalendarItem, CloudChange, CloudKeep, CloudKind, CloudReceipt, CloudRecord, Command, EnginePreferences, TimeMode, TokizoraEngine,
    WeekStart,
};

const NOW: i64 = 1_800_000_000_000;

#[derive(Default)]
struct Server {
    revision: i64,
    records: BTreeMap<(CloudKind, String), CloudRecord>,
}

impl Server {
    fn pull(&self, after: i64, limit: usize) -> Vec<CloudRecord> {
        let mut new: Vec<_> = self.records.values().filter(|r| r.revision > after).cloned().collect();
        new.sort_by_key(|r| r.revision);
        new.truncate(limit);
        new
    }

    fn push(&mut self, changes: &[CloudChange]) -> Vec<CloudReceipt> {
        let mut taken = Vec::new();
        for c in changes {
            let key = (c.kind, c.id.clone());
            let current = self.records.get(&key).filter(|r| r.body.is_some()).map_or(0, |r| r.revision);
            if current != c.base_revision && !(c.body.is_none() && current == 0) {
                continue;
            }
            self.revision += 1;
            self.records.insert(key, CloudRecord { kind: c.kind, id: c.id.clone(), revision: self.revision, body: c.body.clone() });
            taken.push(CloudReceipt { kind: c.kind, id: c.id.clone(), revision: self.revision });
        }
        taken
    }
}

fn pull(e: &mut TokizoraEngine, server: &Server, now: i64) -> Vec<String> {
    let mut conflicts = Vec::new();
    loop {
        let page = server.pull(e.cloud_status().cursor, 3);
        let Some(last) = page.last().map(|r| r.revision) else { return conflicts };
        conflicts.extend(e.cloud_apply(page, Some(last), now).unwrap().conflict_ids);
    }
}

/// What every host does; long after the last edit.
fn sync(e: &mut TokizoraEngine, server: &mut Server) -> Vec<String> {
    let now = NOW + 1_000_000;
    let mut conflicts = Vec::new();
    for _ in 0..10 {
        conflicts.extend(pull(e, server, now));
        let push = e.cloud_push(now);
        if push.changes.is_empty() {
            // A restart at any point changes nothing.
            let stored = e.export_snapshot_json().unwrap();
            assert_eq!(TokizoraEngine::from_snapshot_json(&stored).unwrap().export_snapshot_json().unwrap(), stored);
            return conflicts;
        }
        let taken = server.push(&push.changes);
        e.cloud_pushed(push.changes, &taken).unwrap();
    }
    panic!("does not settle");
}

fn device() -> TokizoraEngine {
    let mut e = TokizoraEngine::new();
    e.cloud_link("user").unwrap();
    e
}

fn event(id: &str, title: &str) -> CalendarItem {
    CalendarItem {
        id: id.into(),
        title: title.into(),
        time_mode: TimeMode::FixedUtc { start_utc: "2026-12-24T10:00:00Z".into(), end_utc: "2026-12-24T11:00:00Z".into() },
        ..CalendarItem::default()
    }
}

fn create(e: &mut TokizoraEngine, item: CalendarItem) {
    e.apply(Command::CreateItem { item }, NOW).unwrap();
}

fn edit(e: &mut TokizoraEngine, id: &str, change: impl FnOnce(&mut CalendarItem)) {
    let mut item = e.get_item(id).unwrap().clone();
    change(&mut item);
    e.apply(Command::UpdateItem { item }, NOW).unwrap();
}

fn delete(e: &mut TokizoraEngine, id: &str) {
    e.apply(Command::DeleteItem { item_id: id.into() }, NOW).unwrap();
}

/// Everything stored that is not about this device alone, without order.
fn content(e: &TokizoraEngine) -> Value {
    let mut v = serde_json::to_value(e.export_snapshot()).unwrap();
    let map = v.as_object_mut().unwrap();
    map.remove("cloud");
    map.remove("pendingSync");
    for list in map.values_mut().filter_map(Value::as_array_mut) {
        list.sort_by_key(|r| r["id"].to_string());
    }
    v
}

/// Two devices that both have "Lunch".
fn pair() -> (TokizoraEngine, TokizoraEngine, Server) {
    let (mut a, mut b, mut server) = (device(), device(), Server::default());
    create(&mut a, event("lunch", "Lunch"));
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    assert_eq!(content(&a), content(&b));
    assert_eq!(b.get_item("lunch").unwrap().title, "Lunch");
    (a, b, server)
}

#[test]
fn everything_stored_reaches_the_other_device() {
    let (mut a, mut b, mut server) = pair();
    for command in [
        json!({"kind": "upsertLayer", "layer": {"id": "work", "name": "Work", "colorHex": "#7C9EF8"}}),
        json!({"kind": "upsertDayNote", "note": {"id": "n", "date": "2026-12-24", "text": "New battery"}}),
        json!({"kind": "upsertTemplate", "template": {"id": "t", "name": "gym", "title": "Gym", "kind": "event"}}),
        json!({"kind": "setTravelSettings", "settings": {"enabled": true, "defaultMode": "transit", "homeAddress": "Shibuya 1", "workAddress": null}}),
        json!({"kind": "setTravelPlan", "itemId": "lunch", "plan": {"mode": "walking", "origin": {"kind": "auto"}}}),
        json!({"kind": "setPreferences", "preferences": {"weekStart": "sunday"}}),
    ] {
        a.apply(serde_json::from_value(command.clone()).unwrap_or_else(|e| panic!("{command}: {e}")), NOW).unwrap();
    }
    create(&mut a, event("gone", "Gone"));
    delete(&mut a, "gone");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    assert!(!format!("{:?}", server.records).contains("Shibuya"), "addresses stay on the device");
    assert!(b.travel_plans().is_empty() && !b.travel_settings().enabled);
    a.apply(serde_json::from_value(json!({"kind": "setTravelSettings", "settings": {"enabled": false, "defaultMode": "driving", "homeAddress": null, "workAddress": null}})).unwrap(), NOW).unwrap();
    a.apply(serde_json::from_value(json!({"kind": "setTravelPlan", "itemId": "lunch", "plan": null})).unwrap(), NOW).unwrap();
    assert_eq!(content(&a), content(&b));
    assert_eq!((b.stored_layers().len(), b.day_notes().len(), b.templates().len(), b.trash().len()), (1, 1, 1, 1));
    assert_eq!(b.preferences().week_start, Some(WeekStart::Sunday));
}

#[test]
fn a_new_device_changes_nothing_by_joining() {
    let (mut a, _, mut server) = pair();
    a.apply(Command::SetPreferences { preferences: EnginePreferences { show_every_copy: true, ..Default::default() } }, NOW).unwrap();
    sync(&mut a, &mut server);
    let before = server.revision;
    let mut c = device();
    sync(&mut c, &mut server);
    assert_eq!(server.revision, before);
    assert!(c.preferences().show_every_copy);
}

#[test]
fn what_was_on_a_device_before_joins_the_account() {
    let (mut a, _, mut server) = pair();
    let mut c = TokizoraEngine::with_items(vec![event("mine", "Mine")]);
    c.cloud_link("user").unwrap();
    sync(&mut c, &mut server);
    sync(&mut a, &mut server);
    assert_eq!(c.list_items().len(), 2);
    assert_eq!(content(&a), content(&c));
}

#[test]
fn nothing_is_sent_while_it_can_still_be_undone() {
    let mut a = device();
    create(&mut a, event("x", "X"));
    let push = a.cloud_push(NOW + 4_999);
    assert_eq!((push.changes.len(), push.not_before_ms), (0, Some(NOW + 5_000)));
    assert_eq!(a.cloud_push(NOW + 5_000).changes.len(), 1);
    a.undo(NOW + 100);
    let push = a.cloud_push(NOW + 9_000);
    assert_eq!((push.changes.len(), push.not_before_ms), (0, None));
    // A clock that was set back does not hold it up for long.
    a.redo(NOW);
    assert_eq!(a.cloud_push(NOW - 86_400_000).changes.len(), 1);
}

#[test]
fn edits_of_different_fields_are_combined() {
    let (mut a, mut b, mut server) = pair();
    edit(&mut a, "lunch", |i| i.title = "Lunch with Aki".into());
    edit(&mut b, "lunch", |i| i.location = "Ginza".into());
    sync(&mut a, &mut server);
    assert!(sync(&mut b, &mut server).is_empty());
    sync(&mut a, &mut server);
    assert_eq!(content(&a), content(&b));
    let item = a.get_item("lunch").unwrap();
    assert_eq!((item.title.as_str(), item.location.as_str()), ("Lunch with Aki", "Ginza"));
}

#[test]
fn a_real_conflict_keeps_both_versions_until_settled() {
    for (keep, title, count) in [(CloudKeep::Theirs, "A", 1), (CloudKeep::Mine, "B", 1), (CloudKeep::Both, "A", 2)] {
        let (mut a, mut b, mut server) = pair();
        edit(&mut a, "lunch", |i| i.title = "A".into());
        edit(&mut b, "lunch", |i| i.title = "B".into());
        sync(&mut a, &mut server);
        assert_eq!(sync(&mut b, &mut server), ["lunch"]);
        assert_eq!(b.get_item("lunch").unwrap().title, "A");
        assert_eq!(b.cloud_status().conflicts[0].mine.title, "B");
        b = TokizoraEngine::from_snapshot_json(&b.export_snapshot_json().unwrap()).unwrap();

        b.cloud_resolve("lunch", keep, "lunch-2", NOW).unwrap();
        assert!(b.cloud_status().conflicts.is_empty());
        sync(&mut b, &mut server);
        sync(&mut a, &mut server);
        assert_eq!(content(&a), content(&b));
        assert_eq!((a.get_item("lunch").unwrap().title.as_str(), a.list_items().len()), (title, count));
    }
}

#[test]
fn an_edit_wins_over_a_deletion_either_way_round() {
    for a_deletes in [true, false] {
        let (mut a, mut b, mut server) = pair();
        let (deleter, editor) = if a_deletes { (&mut a, &mut b) } else { (&mut b, &mut a) };
        delete(deleter, "lunch");
        edit(editor, "lunch", |i| i.title = "Kept".into());
        for _ in 0..2 {
            sync(&mut a, &mut server);
            sync(&mut b, &mut server);
        }
        assert_eq!(content(&a), content(&b));
        assert_eq!(a.get_item("lunch").unwrap().title, "Kept");
    }
}

#[test]
fn a_deletion_travels_and_can_be_restored_elsewhere() {
    let (mut a, mut b, mut server) = pair();
    delete(&mut a, "lunch");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    assert!(b.list_items().is_empty());
    let trash_id = b.trash()[0].id.clone();
    b.apply(Command::RestoreFromTrash { trash_id }, NOW).unwrap();
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    assert_eq!(content(&a), content(&b));
    assert_eq!(a.list_items().len(), 1);
}

#[test]
fn undo_takes_back_only_what_was_done_here() {
    let (mut a, mut b, mut server) = pair();
    edit(&mut a, "lunch", |i| i.title = "Brunch".into());
    create(&mut b, event("theirs", "Theirs"));
    edit(&mut b, "lunch", |i| i.notes = "Bring cake".into());
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);

    a.undo(NOW).unwrap();
    let lunch = a.get_item("lunch").unwrap();
    assert_eq!((lunch.title.as_str(), lunch.notes.as_str()), ("Lunch", "Bring cake"));
    assert!(a.get_item("theirs").is_some());
    a.redo(NOW).unwrap();
    assert_eq!(a.get_item("lunch").unwrap().title, "Brunch");

    // Something deleted elsewhere does not come back by undoing an old edit of it.
    delete(&mut b, "lunch");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    delete(&mut b, "lunch");
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    a.undo(NOW).unwrap();
    assert!(a.get_item("lunch").is_none());
    assert!(a.get_item("theirs").is_some());
}

#[test]
fn an_edit_made_while_sending_is_sent_next() {
    let (mut a, mut b, mut server) = pair();
    edit(&mut a, "lunch", |i| i.title = "One".into());
    let push = a.cloud_push(NOW + 5_000);
    let taken = server.push(&push.changes);
    edit(&mut a, "lunch", |i| i.title = "Two".into());
    a.cloud_pushed(push.changes, &taken).unwrap();
    assert_eq!(a.cloud_status().pending_count, 1);
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    assert_eq!(b.get_item("lunch").unwrap().title, "Two");
}

#[test]
fn a_lost_answer_does_no_harm() {
    let (mut a, mut b, mut server) = pair();
    edit(&mut a, "lunch", |i| i.title = "One".into());
    create(&mut a, event("new", "New"));
    server.push(&a.cloud_push(NOW + 5_000).changes);
    assert!(sync(&mut a, &mut server).is_empty());
    sync(&mut b, &mut server);
    assert_eq!(content(&a), content(&b));
    assert_eq!(a.list_items().len(), 2);
}

#[test]
fn fields_and_records_of_a_newer_version_survive() {
    let (mut a, _, mut server) = pair();
    let key = (CloudKind::Item, "lunch".to_string());
    server.revision += 2;
    let record = server.records.get_mut(&key).unwrap();
    record.revision = server.revision - 1;
    record.body.as_mut().unwrap()["mood"] = json!("sunny");
    let strange = json!({"id": "strange", "title": "?", "kind": "hologram"});
    server.records.insert((CloudKind::Item, "strange".into()), CloudRecord { kind: CloudKind::Item, id: "strange".into(), revision: server.revision, body: Some(strange.clone()) });

    sync(&mut a, &mut server);
    assert_eq!(a.list_items().len(), 1);
    a = TokizoraEngine::from_snapshot_json(&a.export_snapshot_json().unwrap()).unwrap();
    edit(&mut a, "lunch", |i| i.title = "Later".into());
    sync(&mut a, &mut server);
    let body = server.records[&key].body.as_ref().unwrap();
    assert_eq!((&body["mood"], &body["title"]), (&json!("sunny"), &json!("Later")));
    assert_eq!(server.records[&(CloudKind::Item, "strange".into())].body, Some(strange));
}

#[test]
fn two_templates_of_one_name_settle_on_the_same_one() {
    let (mut a, mut b, mut server) = pair();
    for (e, id) in [(&mut a, "t2"), (&mut b, "t1")] {
        let command = json!({"kind": "upsertTemplate", "template": {"id": id, "name": "Gym", "title": id, "kind": "event"}});
        e.apply(serde_json::from_value(command).unwrap(), NOW).unwrap();
    }
    for _ in 0..2 {
        sync(&mut a, &mut server);
        sync(&mut b, &mut server);
    }
    assert_eq!(content(&a), content(&b));
    assert_eq!(a.templates().len(), 1);
}

#[test]
fn accounts_do_not_mix_and_backups_know_no_account() {
    let (mut a, _, mut server) = pair();
    assert!(a.cloud_link("someone else").is_err());
    let backup = a.export_backup("UTC", NOW).unwrap();
    assert!(!backup.text.contains("cloud"));
    create(&mut a, event("later", "Later"));
    sync(&mut a, &mut server);
    a.restore_backup(&backup.text, "UTC", NOW).unwrap();
    assert_eq!(a.cloud_status().user_id.as_deref(), Some("user"));
    sync(&mut a, &mut server);
    assert!(server.records[&(CloudKind::Item, "later".into())].body.is_none());

    a.cloud_unlink();
    assert_eq!((a.list_items().len(), a.cloud_status().user_id), (1, None));
    assert!(a.cloud_apply(Vec::new(), None, NOW).is_err());
    a.cloud_link("someone else").unwrap();
}

#[test]
fn a_clean_calendar_is_stored_once() {
    let (a, _, _) = pair();
    assert_eq!(a.export_snapshot_json().unwrap().matches("Lunch").count(), 1);
}

#[test]
fn requests_speak_json() {
    let mut e = TokizoraEngine::new();
    let mut ask = |request: Value| -> Value { serde_json::from_str(&e.dispatch_json(&request.to_string(), NOW).unwrap()).unwrap() };
    assert_eq!(ask(json!({"method": "cloudStatus"}))["userId"], Value::Null);
    ask(json!({"method": "cloudLink", "userId": "u"}));
    let body = json!({"id": "x", "kind": "event", "title": "From the server"});
    let records = json!([{"kind": "item", "id": "x", "revision": 4, "body": body}, {"kind": "dayNote", "id": "gone", "revision": 5}]);
    assert_eq!(ask(json!({"method": "cloudApply", "records": records, "cursor": 5})), json!({"changed": true, "conflictIds": []}));
    assert_eq!(ask(json!({"method": "cloudStatus"}))["cursor"], 5);
    assert_eq!(ask(json!({"method": "cloudPush"}))["changes"], json!([]));
}

#[test]
fn records_that_become_readable_with_an_update_are_not_taken_for_deletions() {
    let (mut a, _, mut server) = pair();
    server.revision += 1;
    let strange = json!({"id": "strange", "title": "New", "kind": "hologram"});
    server.records.insert((CloudKind::Item, "strange".into()), CloudRecord { kind: CloudKind::Item, id: "strange".into(), revision: server.revision, body: Some(strange) });
    sync(&mut a, &mut server);
    // The next version of the app knows holograms.
    let stored = a.export_snapshot_json().unwrap().replace("hologram", "event");
    let mut a = TokizoraEngine::from_snapshot_json(&stored).unwrap();
    assert_eq!(a.get_item("strange").unwrap().title, "New");
    assert!(a.cloud_push(NOW * 2).changes.is_empty());
    let mut e = device();
    let kinds = json!({"method": "cloudApply", "records": [{"kind": "hologram", "id": "x", "revision": 1, "body": {}}], "cursor": 1});
    e.dispatch_json(&kinds.to_string(), NOW).unwrap();
    assert!(a.cloud_link("user").is_ok());
}

/// Random edits on three devices that are online now and then always end up the same everywhere.
#[test]
fn devices_always_agree_in_the_end() {
    for seed in 0..150u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut roll = |n: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % n
        };
        let mut server = Server::default();
        let mut devices = [device(), device(), device()];
        for step in 0..60 {
            let e = &mut devices[roll(3) as usize];
            let id = format!("i{}", roll(5));
            let there = e.get_item(&id).is_some();
            match roll(9) {
                0 | 1 if !there => create(e, event(&id, &format!("new {step}"))),
                0..=2 if there => edit(e, &id, |i| i.title = format!("title {step}")),
                3 if there => edit(e, &id, |i| i.notes = format!("notes {step}")),
                4 if there => delete(e, &id),
                5 => {
                    e.undo(NOW);
                }
                6 => {
                    e.redo(NOW);
                }
                7 | 8 => {
                    sync(e, &mut server);
                }
                _ => {}
            }
        }
        for _ in 0..3 {
            for e in &mut devices {
                sync(e, &mut server);
            }
        }
        assert_eq!(content(&devices[0]), content(&devices[1]), "seed {seed}");
        assert_eq!(content(&devices[1]), content(&devices[2]), "seed {seed}");
    }
}
