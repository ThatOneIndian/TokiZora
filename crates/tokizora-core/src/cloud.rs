//! Keeping one account's devices the same (`docs/SYNC.md` section 11).
//!
//! The engine remembers, for every record, the version this device last had in common with the
//! server. What differs from it is what has to be sent, so there is no queue to keep: edits made
//! offline, undone edits and restarts all come out right. What arrives is merged field by field
//! against that same version. Hosts only carry the JSON to the server and back.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::commands::{Command, EngineMutationResult, SYNC_GRACE_WINDOW_MS};
use crate::day_notes::DayNote;
use crate::engine::{validate_item, TokizoraEngine};
use crate::model::{CalendarItem, CoreError, EnginePreferences, Layer, SyncState};
use crate::templates::ItemTemplate;
use crate::trash::TrashEntry;

type Doc = Map<String, Value>;
type Key = (CloudKind, String);

/// Most changes in one [`CloudPush`], and about how large it may get.
const PUSH_COUNT: usize = 200;
const PUSH_BYTES: usize = 1_000_000;
/// Larger records stay on the device; the server refuses them. Only a deleted calendar gets there.
const RECORD_BYTES: usize = 500_000;
/// The id of the one record of preferences.
const ONLY: &str = "me";

/// Fields that only make sense together: changed on two devices, one side is taken whole.
const GROUPS: [&[&str]; 3] = [
    &["timeMode", "rrule", "originTz", "recurrenceTzMode", "repeatAfterDays", "bucket"],
    &["isCompleted", "completedAt"],
    &["tripId", "tripRole"],
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CloudKind {
    /// Calendars come before the items in them.
    Layer,
    Item,
    Preferences,
    Template,
    DayNote,
    Trash,
    /// From a newer version; passed over.
    #[serde(other)]
    Unknown,
}

/// A record as the server has it. `body` is `None` when it was deleted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudRecord {
    pub kind: CloudKind,
    pub id: String,
    /// Counts up over the whole account, so it orders records too.
    pub revision: i64,
    #[serde(default)]
    pub body: Option<Value>,
}

/// A record to send. The server takes it only while its own revision is still `base_revision`
/// (0: it has none, or a deleted one).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudChange {
    pub kind: CloudKind,
    pub id: String,
    pub base_revision: i64,
    /// `None` deletes it.
    #[serde(default)]
    pub body: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPush {
    pub changes: Vec<CloudChange>,
    /// Ask again after these are sent.
    pub has_more: bool,
    /// Nothing yet: the last edit may still be undone. Ask again then.
    pub not_before_ms: Option<i64>,
}

/// The server took a change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudReceipt {
    pub kind: CloudKind,
    pub id: String,
    pub revision: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudApplied {
    /// Something on this device is different now: show and save it.
    pub changed: bool,
    /// Items that were changed here and elsewhere in ways that could not be combined.
    pub conflict_ids: Vec<String>,
}

/// The same item, changed on two devices. The other version is on the calendar; this one waits for
/// the user's word. Only on the device where it was written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudConflict {
    pub item_id: String,
    pub mine: CalendarItem,
    pub at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CloudKeep {
    Mine,
    Theirs,
    Both,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    /// The account this calendar syncs with; `None` when it stays on the device.
    pub user_id: Option<String>,
    /// Ask the server for records above this revision.
    pub cursor: i64,
    pub pending_count: usize,
    pub conflicts: Vec<CloudConflict>,
}

/// What is common with the server, as stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudSnapshot {
    pub user_id: String,
    #[serde(default)]
    pub cursor: i64,
    #[serde(default)]
    pub records: Vec<StoredBase>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<CloudConflict>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredBase {
    pub kind: CloudKind,
    pub id: String,
    pub revision: i64,
    /// Left out while the device has the very same, which is nearly always.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<Value>,
    /// This version could not read it when it came.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub held: bool,
}

#[derive(Debug, Clone)]
struct Base {
    revision: i64,
    /// As the server has it, with fields of newer versions this one does not know.
    raw: Doc,
    /// As this version reads it. `None`: it can't, so the record is left alone.
    known: Option<Doc>,
}

impl Base {
    fn new(kind: CloudKind, id: &str, revision: i64, body: Value) -> Self {
        let known = normalize(kind, id, &body);
        let raw = match body {
            Value::Object(map) => map,
            _ => Doc::new(),
        };
        Self { revision, raw, known }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct CloudState {
    user_id: String,
    cursor: i64,
    bases: BTreeMap<Key, Base>,
    conflicts: Vec<CloudConflict>,
}

impl CloudState {
    fn new(user_id: String) -> Self {
        Self { user_id, cursor: 0, bases: BTreeMap::new(), conflicts: Vec::new() }
    }
}

fn doc_of<T: Serialize>(value: &T) -> Doc {
    match serde_json::to_value(value) {
        Ok(Value::Object(map)) => map,
        _ => Doc::new(),
    }
}

fn typed<T: DeserializeOwned>(doc: &Doc) -> Option<T> {
    serde_json::from_value(Value::Object(doc.clone())).ok()
}

/// The sync state is the device's own.
fn item_doc(item: &CalendarItem) -> Doc {
    let mut doc = doc_of(item);
    doc.remove("syncState");
    doc
}

/// Auto travel (addresses, plans) stays on the device: Settings promises that.
fn trash_doc(entry: &TrashEntry) -> Doc {
    let mut doc = doc_of(entry);
    doc.remove("travelPlans");
    doc
}

fn read_item(id: &str, doc: &Doc) -> Option<CalendarItem> {
    let mut item: CalendarItem = typed(doc)?;
    item.id = id.to_string();
    item.sync_state = SyncState::default();
    let item = item.without_shown_parts();
    validate_item(&item).ok()?;
    Some(item)
}

/// The body as this version would write it; `None` when it can't be read.
fn normalize(kind: CloudKind, id: &str, body: &Value) -> Option<Doc> {
    let doc = body.as_object()?;
    match kind {
        CloudKind::Item => read_item(id, doc).map(|item| item_doc(&item)),
        CloudKind::Layer => typed::<Layer>(doc).filter(|l| l.id == id).map(|l| doc_of(&l)),
        CloudKind::Preferences => typed::<EnginePreferences>(doc).map(|p| doc_of(&p)),
        CloudKind::Template => typed::<ItemTemplate>(doc).filter(|t| t.id == id).map(|t| doc_of(&t)),
        CloudKind::DayNote => typed::<DayNote>(doc).filter(|n| n.id == id).map(|n| doc_of(&n)),
        CloudKind::Trash => typed::<TrashEntry>(doc).filter(|e| e.id == id).map(|e| trash_doc(&e)),
        CloudKind::Unknown => None,
    }
}

/// What a record is before anybody changed it.
fn blank(kind: CloudKind) -> Doc {
    match kind {
        CloudKind::Preferences => doc_of(&EnginePreferences::default()),
        _ => Doc::new(),
    }
}

fn is_single(kind: CloudKind) -> bool {
    kind == CloudKind::Preferences
}

fn put(doc: &mut Doc, key: &str, value: Option<&Value>) {
    match value {
        Some(v) => {
            doc.insert(key.to_string(), v.clone());
        }
        None => {
            doc.remove(key);
        }
    }
}

/// Combines two changes of `base`. Where both changed the same thing `theirs` wins, or `ours` with
/// `prefer_ours`; the flag says whether that happened.
fn merge(base: &Doc, ours: &Doc, theirs: &Doc, prefer_ours: bool) -> (Doc, bool) {
    let mut out = theirs.clone();
    let mut clashed = false;
    let mut done: HashSet<&str> = HashSet::new();
    for key in base.keys().chain(ours.keys()).chain(theirs.keys()).map(String::as_str) {
        if done.contains(key) {
            continue;
        }
        let group = GROUPS.iter().copied().find(|g| g.contains(&key));
        let single = [key];
        let fields: &[&str] = group.unwrap_or(&single);
        done.extend(GROUPS.iter().copied().find(|g| g.contains(&key)).into_iter().flatten().copied());
        done.insert(key);
        let same = |a: &Doc, b: &Doc| fields.iter().all(|f| a.get(*f) == b.get(*f));
        if same(base, ours) || same(ours, theirs) {
            continue;
        }
        if !same(base, theirs) {
            // Ticked off on two devices is no disagreement, whatever the clocks said.
            clashed |= fields.iter().any(|f| *f != "completedAt" && ours.get(*f) != theirs.get(*f));
            if !prefer_ours {
                continue;
            }
        }
        for field in fields {
            put(&mut out, field, ours.get(*field));
        }
    }
    (out, clashed)
}

/// `raw` with what changed from `known` to `now`: fields this version does not know survive.
fn write_over(raw: &Doc, known: &Doc, now: &Doc) -> Doc {
    let mut out = raw.clone();
    for key in known.keys().chain(now.keys()) {
        if known.get(key) != now.get(key) {
            put(&mut out, key, now.get(key));
        }
    }
    out
}

/// Takes a value one history step from `from` to `to`, keeping what else changed in it since.
pub(crate) fn step_value<T: Serialize + DeserializeOwned + PartialEq>(current: &mut T, from: &T, to: T) {
    if current == from {
        *current = to;
    } else if from != &to {
        let (merged, _) = merge(&doc_of(from), &doc_of(&to), &doc_of(current), true);
        *current = typed(&merged).unwrap_or(to);
    }
}

/// The same for a list of records.
pub(crate) fn step_list<T>(current: &mut Vec<T>, from: &[T], to: Vec<T>, id: fn(&T) -> &String)
where
    T: Serialize + DeserializeOwned + PartialEq + Clone,
{
    if current.as_slice() == from {
        *current = to;
        return;
    }
    let old: HashMap<&String, &T> = from.iter().map(|v| (id(v), v)).collect();
    let kept: HashSet<String> = to.iter().map(|v| id(v).clone()).collect();
    current.retain(|v| kept.contains(id(v)) || !old.contains_key(id(v)));
    for next in to {
        let before = old.get(id(&next)).copied();
        if before == Some(&next) {
            continue;
        }
        match (current.iter_mut().find(|v| id(v) == id(&next)), before) {
            (Some(now), Some(before)) => step_value(now, before, next),
            (Some(now), None) => *now = next,
            (None, None) => current.push(next),
            // Deleted on another device since: an edit of it can't be stepped.
            (None, Some(_)) => {}
        }
    }
}

impl TokizoraEngine {
    /// Starts syncing with an account. What is on the device joins what the account has.
    pub fn cloud_link(&mut self, user_id: &str) -> Result<CloudStatus, CoreError> {
        if user_id.trim().is_empty() {
            return Err(CoreError::InvalidCommand("an account needs an id".to_string()));
        }
        match &self.cloud {
            Some(cloud) if cloud.user_id == user_id => {}
            Some(_) => {
                return Err(CoreError::InvalidCommand("this calendar syncs with another account".to_string()));
            }
            None => {
                self.cloud = Some(CloudState::new(user_id.to_string()));
                self.cloud_steps += 1;
            }
        }
        Ok(self.cloud_status())
    }

    /// Stops syncing. The calendar stays on the device.
    pub fn cloud_unlink(&mut self) {
        self.cloud = None;
        self.cloud_steps += 1;
    }

    /// Changes whenever what [`TokizoraEngine::cloud_snapshot`] says changed by itself, not through an
    /// edit: a host that saves in parts looks here.
    pub fn cloud_steps(&self) -> u64 {
        self.cloud_steps
    }

    pub fn cloud_status(&self) -> CloudStatus {
        match &self.cloud {
            Some(cloud) => CloudStatus {
                user_id: Some(cloud.user_id.clone()),
                cursor: cloud.cursor,
                pending_count: self.cloud_changes(cloud).len(),
                conflicts: cloud.conflicts.clone(),
            },
            None => CloudStatus { user_id: None, cursor: 0, pending_count: 0, conflicts: Vec::new() },
        }
    }

    /// What to send. Ask only after everything new was fetched, or most of it is refused.
    pub fn cloud_push(&self, now_ms: i64) -> CloudPush {
        let mut push = CloudPush { changes: Vec::new(), has_more: false, not_before_ms: None };
        let Some(cloud) = &self.cloud else { return push };
        let mut bytes = 0;
        for change in self.cloud_changes(cloud) {
            let size = change.body.as_ref().map_or(0, |b| b.to_string().len());
            if push.changes.len() == PUSH_COUNT || (bytes > 0 && bytes + size > PUSH_BYTES) {
                push.has_more = true;
                break;
            }
            bytes += size;
            push.changes.push(change);
        }
        if let Some(at) = self.changed_at_ms {
            // A clock set back must not hold the push up.
            if !push.changes.is_empty() && (at..at.saturating_add(SYNC_GRACE_WINDOW_MS)).contains(&now_ms) {
                let not_before_ms = Some(at.saturating_add(SYNC_GRACE_WINDOW_MS));
                return CloudPush { changes: Vec::new(), has_more: false, not_before_ms };
            }
        }
        push
    }

    /// The server took these of the `sent` changes. Edits made since stay to be sent.
    pub fn cloud_pushed(&mut self, sent: Vec<CloudChange>, taken: &[CloudReceipt]) -> Result<(), CoreError> {
        let cloud = self.cloud.as_mut().ok_or_else(not_linked)?;
        self.cloud_steps += 1;
        for change in sent {
            let Some(receipt) = taken.iter().find(|r| r.kind == change.kind && r.id == change.id) else { continue };
            let key = (change.kind, change.id);
            // The record may have come back from the server in the meantime.
            if cloud.bases.get(&key).is_some_and(|b| b.revision >= receipt.revision) {
                continue;
            }
            match change.body {
                Some(body) => {
                    let base = Base::new(key.0, &key.1, receipt.revision, body);
                    cloud.bases.insert(key, base);
                }
                None => {
                    cloud.bases.remove(&key);
                }
            }
        }
        Ok(())
    }

    /// Merges what the server has. `cursor` is the revision everything was fetched up to, or `None`
    /// for records that came some other way. Undo is not touched: it only takes back what was done here.
    pub fn cloud_apply(&mut self, records: Vec<CloudRecord>, cursor: Option<i64>, now_ms: i64) -> Result<CloudApplied, CoreError> {
        let mut cloud = self.cloud.take().ok_or_else(not_linked)?;
        self.cloud_steps += 1;
        let mut applied = CloudApplied::default();
        let mut local = self.cloud_docs();
        for record in records {
            let key = (record.kind, record.id);
            let base = cloud.bases.get(&key);
            if key.0 == CloudKind::Unknown || base.is_some_and(|b| b.revision >= record.revision) {
                continue;
            }
            let ours = local.get(&key);
            let is_same_here = match base {
                Some(b) => b.known.as_ref() == ours || b.known.is_none(),
                None => ours.is_none_or(|o| is_single(key.0) && *o == blank(key.0)),
            };
            let Some(body) = record.body else {
                if is_same_here && ours.is_some() {
                    self.take_out(&key);
                    local.remove(&key);
                    applied.changed = true;
                }
                // Edited here since: the edit wins and is sent as new.
                cloud.bases.remove(&key);
                continue;
            };
            let theirs = Base::new(key.0, &key.1, record.revision, body);
            let Some(known) = &theirs.known else {
                cloud.bases.insert(key, theirs);
                continue;
            };
            let next = match ours {
                _ if is_same_here => Some(known.clone()),
                Some(ours) => {
                    let common = base.and_then(|b| b.known.clone()).unwrap_or_else(|| blank(key.0));
                    let (merged, clashed) = merge(&common, ours, known, false);
                    let readable = normalize(key.0, &key.1, &Value::Object(merged));
                    if key.0 == CloudKind::Item && (clashed || readable.is_none()) {
                        if let Some(mine) = self.get_item(&key.1).cloned() {
                            cloud.conflicts.retain(|c| c.item_id != key.1);
                            cloud.conflicts.push(CloudConflict { item_id: key.1.clone(), mine, at_ms: now_ms });
                            applied.conflict_ids.push(key.1.clone());
                        }
                    }
                    Some(readable.unwrap_or_else(|| known.clone()))
                }
                // Deleted here: that stands unless it was changed elsewhere.
                None => (base.and_then(|b| b.known.as_ref()) != Some(known)).then(|| known.clone()),
            };
            if let Some(next) = next {
                if local.get(&key) != Some(&next) {
                    self.put_in(&key, &next);
                    local.insert(key.clone(), next);
                    applied.changed = true;
                }
            }
            cloud.bases.insert(key, theirs);
        }
        if let Some(cursor) = cursor {
            cloud.cursor = cloud.cursor.max(cursor);
        }
        self.cloud = Some(cloud);
        applied.changed |= self.settle_template_names();
        Ok(applied)
    }

    /// Settles a conflict. `Mine` and `Both` are ordinary edits that can be undone. `new_id` names the
    /// second item for `Both`.
    pub fn cloud_resolve(&mut self, item_id: &str, keep: CloudKeep, new_id: &str, now_ms: i64) -> Result<Option<EngineMutationResult>, CoreError> {
        let conflicts = &self.cloud.as_ref().ok_or_else(not_linked)?.conflicts;
        let conflict = conflicts.iter().find(|c| c.item_id == item_id).cloned();
        let mut mine = conflict.ok_or_else(|| CoreError::ItemNotFound(item_id.to_string()))?.mine;
        let result = match keep {
            CloudKeep::Theirs => None,
            CloudKeep::Mine if self.get_item(item_id).is_some() => Some(self.apply(Command::UpdateItem { item: mine }, now_ms)?),
            CloudKeep::Mine => Some(self.apply(Command::CreateItem { item: mine }, now_ms)?),
            CloudKeep::Both => {
                mine.id = new_id.to_string();
                mine.external_id = None;
                Some(self.apply(Command::CreateItem { item: mine }, now_ms)?)
            }
        };
        if let Some(cloud) = &mut self.cloud {
            cloud.conflicts.retain(|c| c.item_id != item_id);
        }
        self.cloud_steps += 1;
        Ok(result)
    }

    /// Common ground with the server, to be stored together with the calendar it belongs to.
    pub fn cloud_snapshot(&self) -> Option<CloudSnapshot> {
        let cloud = self.cloud.as_ref()?;
        let local = self.cloud_docs();
        let records = cloud.bases.iter().map(|(key, base)| StoredBase {
            kind: key.0,
            id: key.1.clone(),
            revision: base.revision,
            body: (base.known.is_none() || local.get(key) != Some(&base.raw)).then(|| Value::Object(base.raw.clone())),
            held: base.known.is_none(),
        });
        Some(CloudSnapshot {
            user_id: cloud.user_id.clone(),
            cursor: cloud.cursor,
            records: records.collect(),
            conflicts: cloud.conflicts.clone(),
        })
    }

    pub(crate) fn restore_cloud(&mut self, stored: CloudSnapshot) {
        let local = self.cloud_docs();
        let mut cloud = CloudState { cursor: stored.cursor, conflicts: stored.conflicts, ..CloudState::new(stored.user_id) };
        let mut held = Vec::new();
        for StoredBase { kind, id, revision, body, held: was_held } in stored.records {
            if was_held {
                held.push(CloudRecord { kind, id, revision, body });
                continue;
            }
            let key = (kind, id);
            match body.or_else(|| local.get(&key).cloned().map(Value::Object)) {
                Some(body) => {
                    let base = Base::new(kind, &key.1, revision, body);
                    cloud.bases.insert(key, base);
                }
                // Damaged: fetch everything again rather than take it for a deletion.
                None => cloud.cursor = 0,
            }
        }
        self.cloud = Some(cloud);
        // An update of the app may read them now: then they come in like anything new.
        let _ = self.cloud_apply(held, None, 0);
    }

    /// Everything that syncs, as it is now.
    fn cloud_docs(&self) -> BTreeMap<Key, Doc> {
        let mut docs = BTreeMap::new();
        for layer in self.stored_layers() {
            docs.insert((CloudKind::Layer, layer.id.clone()), doc_of(layer));
        }
        for item in self.list_items() {
            docs.insert((CloudKind::Item, item.id.clone()), item_doc(item));
        }
        docs.insert((CloudKind::Preferences, ONLY.into()), doc_of(self.preferences()));
        for template in self.templates() {
            docs.insert((CloudKind::Template, template.id.clone()), doc_of(template));
        }
        for note in &self.day_notes {
            docs.insert((CloudKind::DayNote, note.id.clone()), doc_of(note));
        }
        for entry in &self.trash {
            docs.insert((CloudKind::Trash, entry.id.clone()), trash_doc(entry));
        }
        docs
    }

    fn cloud_changes(&self, cloud: &CloudState) -> Vec<CloudChange> {
        let local = self.cloud_docs();
        let mut changes = Vec::new();
        for (key, now) in &local {
            let (base_revision, body) = match cloud.bases.get(key) {
                Some(base) => match &base.known {
                    Some(known) if known != now => (base.revision, write_over(&base.raw, known, now)),
                    _ => continue,
                },
                None if is_single(key.0) && *now == blank(key.0) => continue,
                None => (0, now.clone()),
            };
            let body = Value::Object(body);
            if key.0 == CloudKind::Trash && body.to_string().len() > RECORD_BYTES {
                continue;
            }
            changes.push(CloudChange { kind: key.0, id: key.1.clone(), base_revision, body: Some(body) });
        }
        for (key, base) in &cloud.bases {
            if base.known.is_some() && !local.contains_key(key) {
                changes.push(CloudChange { kind: key.0, id: key.1.clone(), base_revision: base.revision, body: None });
            }
        }
        changes
    }

    /// Stores a record that `normalize` has read.
    fn put_in(&mut self, key: &Key, doc: &Doc) {
        fn put_one<T: DeserializeOwned>(list: &mut Vec<T>, doc: &Doc, same: impl Fn(&T, &T) -> bool) {
            let Some(next) = typed::<T>(doc) else { return };
            match list.iter_mut().find(|old| same(old, &next)) {
                Some(old) => *old = next,
                None => list.push(next),
            }
        }
        match key.0 {
            CloudKind::Item => {
                let Some(mut item) = read_item(&key.1, doc) else { return };
                match self.items.iter_mut().find(|i| i.id == item.id) {
                    Some(old) => {
                        item.sync_state = old.sync_state;
                        *old = item;
                    }
                    None => self.items.push(item),
                }
            }
            CloudKind::Layer => put_one::<Layer>(&mut self.layers, doc, |a, b| a.id == b.id),
            CloudKind::Preferences => self.prefs = typed(doc).unwrap_or_default(),
            CloudKind::Template => put_one::<ItemTemplate>(&mut self.templates, doc, |a, b| a.id == b.id),
            CloudKind::DayNote => put_one::<DayNote>(&mut self.day_notes, doc, |a, b| a.id == b.id),
            CloudKind::Trash => put_one::<TrashEntry>(&mut self.trash, doc, |a, b| a.id == b.id),
            CloudKind::Unknown => {}
        }
    }

    fn take_out(&mut self, key: &Key) {
        match key.0 {
            CloudKind::Item => {
                self.items.retain(|i| i.id != key.1);
                self.travel_plans.remove(&key.1);
            }
            CloudKind::Layer => self.layers.retain(|l| l.id != key.1),
            CloudKind::Template => self.templates.retain(|t| t.id != key.1),
            CloudKind::DayNote => self.day_notes.retain(|n| n.id != key.1),
            CloudKind::Trash => self.trash.retain(|e| e.id != key.1),
            CloudKind::Preferences | CloudKind::Unknown => {}
        }
    }

    /// Two devices may have given a template the same name. Every device keeps the same one of them.
    fn settle_template_names(&mut self) -> bool {
        let ids: Vec<(String, String)> = self.templates.iter().map(|t| (t.name.to_lowercase(), t.id.clone())).collect();
        let before = self.templates.len();
        self.templates.retain(|t| !ids.iter().any(|(name, id)| *name == t.name.to_lowercase() && *id < t.id));
        self.templates.sort_by_cached_key(|t| t.name.to_lowercase());
        self.templates.len() != before
    }
}

fn not_linked() -> CoreError {
    CoreError::InvalidCommand("this calendar does not sync with an account".to_string())
}
