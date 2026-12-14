//! Templates: what comes back each time with the same kind of plan (length, calendar, buffers, alert,
//! checklist). `/gym` in Quick Add applies one; whatever else is typed wins over it.

use jiff::civil::DateTime;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::engine::{require_writable, TokizoraEngine, Working};
use crate::model::{Buffers, CalendarItem, CoreError, ItemKind, TimeMode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TemplateTime {
    #[default]
    Fixed,
    Floating,
    AllDay,
    Unscheduled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemTemplate {
    pub id: String,
    /// What is typed after the slash, spaces included or as dashes. No two templates share one.
    pub name: String,
    pub title: String,
    pub kind: ItemKind,
    #[serde(default = "local_calendar")]
    pub calendar_id: String,
    #[serde(default)]
    pub time: TemplateTime,
    /// `None` for all-day and unscheduled templates, or to leave it to the kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_min: Option<u32>,
    #[serde(default)]
    pub buffers: Buffers,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alert_lead_min: Option<i32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_urgent: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checklist: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub location: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub notes: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

fn local_calendar() -> String {
    "local".to_string()
}

/// A template named in Quick Add text, by the bytes it takes there.
pub(crate) struct Named<'a> {
    pub start: usize,
    pub end: usize,
    pub template: &'a ItemTemplate,
}

impl ItemTemplate {
    /// Everything of `item` that does not belong to one day. Its name is the title.
    pub fn of(item: &CalendarItem) -> Self {
        let time = match &item.time_mode {
            TimeMode::FixedUtc { .. } => TemplateTime::Fixed,
            TimeMode::FloatingLocal { .. } => TemplateTime::Floating,
            TimeMode::AllDay { .. } => TemplateTime::AllDay,
            TimeMode::Unscheduled => TemplateTime::Unscheduled,
        };
        Self {
            id: String::new(),
            name: tidy(&item.title),
            title: item.title.trim().to_string(),
            kind: item.kind,
            calendar_id: item.calendar_id.clone(),
            time,
            duration_min: duration_minutes(&item.time_mode),
            buffers: item.buffers,
            alert_lead_min: item.alert_lead_min,
            is_urgent: item.is_urgent,
            checklist: item.checklist.iter().map(|c| c.label.clone()).collect(),
            location: item.location.clone(),
            notes: item.notes.clone(),
            color_hex: item.color_hex.clone(),
        }
    }

    /// How many of `words`, the first still with its slash, name this template.
    fn words_taken(&self, words: &[&str]) -> Option<usize> {
        let first = words.first()?.strip_prefix('/')?.to_lowercase();
        let name = self.name.to_lowercase();
        let parts: Vec<&str> = name.split(' ').collect();
        if first == parts.join("-") || first == parts.concat() {
            return Some(1);
        }
        let rest = words[1..].iter().map(|w| w.to_lowercase());
        let typed: Vec<String> = std::iter::once(first).chain(rest).take(parts.len()).collect();
        (typed == parts).then_some(parts.len())
    }
}

fn duration_minutes(time: &TimeMode) -> Option<u32> {
    let instant = |s: &str| s.parse::<Timestamp>().ok();
    let clock = |s: &str| s.parse::<DateTime>().ok();
    let minutes = match time {
        TimeMode::FixedUtc { start_utc, end_utc } => instant(end_utc)?.duration_since(instant(start_utc)?).as_mins(),
        TimeMode::FloatingLocal { start_local, end_local, .. } => {
            clock(end_local)?.duration_since(clock(start_local)?).as_mins()
        }
        TimeMode::AllDay { .. } | TimeMode::Unscheduled => return None,
    };
    u32::try_from(minutes).ok()
}

/// One space between words, and no slash in front.
fn tidy(name: &str) -> String {
    name.trim_start_matches(['/', ' ']).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The first `/name` in `input`; of several that fit, the longest.
pub(crate) fn find_named<'a>(input: &str, templates: &'a [ItemTemplate]) -> Option<Named<'a>> {
    let words: Vec<&str> = input.split_whitespace().collect();
    // Where a word begins; words are slices of `input`.
    let at = |w: &str| w.as_ptr() as usize - input.as_ptr() as usize;
    (0..words.len()).find_map(|i| {
        let (count, template) =
            templates.iter().filter_map(|t| Some((t.words_taken(&words[i..])?, t))).max_by_key(|(count, _)| *count)?;
        let last = words[i + count - 1];
        Some(Named { start: at(words[i]), end: at(last) + last.len(), template })
    })
}

pub(crate) fn upsert(w: &mut Working, mut template: ItemTemplate) -> Result<(String, Vec<String>), CoreError> {
    template.name = tidy(&template.name);
    if template.id.trim().is_empty() || template.name.is_empty() {
        return Err(CoreError::InvalidCommand("a template needs an id and a name".to_string()));
    }
    require_writable(&w.layers, &template.calendar_id)?;
    let label = format!("Save template \"{}\"", template.name);
    let name = template.name.to_lowercase();
    // Saving under a name that is taken replaces that one, like a file.
    w.templates.retain(|t| t.id == template.id || t.name.to_lowercase() != name);
    match w.templates.iter_mut().find(|t| t.id == template.id) {
        Some(existing) => *existing = template,
        None => w.templates.push(template),
    }
    w.templates.sort_by_cached_key(|t| t.name.to_lowercase());
    Ok((label, Vec::new()))
}

pub(crate) fn delete(w: &mut Working, id: &str) -> Result<(String, Vec<String>), CoreError> {
    let at = w.templates.iter().position(|t| t.id == id);
    let gone = w.templates.remove(at.ok_or_else(|| CoreError::ItemNotFound(id.to_string()))?);
    Ok((format!("Delete template \"{}\"", gone.name), Vec::new()))
}

impl TokizoraEngine {
    /// The template's calendar while it can still be written to, else the local one.
    pub(crate) fn calendar_of(&self, template: &ItemTemplate) -> String {
        let is_there = self.list_layers().iter().any(|l| l.id == template.calendar_id);
        let is_usable = is_there && require_writable(self.stored_layers(), &template.calendar_id).is_ok();
        if is_usable { template.calendar_id.clone() } else { local_calendar() }
    }
}
