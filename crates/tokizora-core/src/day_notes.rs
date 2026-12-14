//! Short notes about a day ("car battery replaced"): not plans, so they take no time and no room.

use jiff::civil::Date;
use serde::{Deserialize, Serialize};

use crate::engine::{TokizoraEngine, Working};
use crate::model::CoreError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayNote {
    pub id: String,
    /// `YYYY-MM-DD`
    pub date: String,
    pub text: String,
}

fn short(text: &str) -> String {
    let line = text.lines().next().unwrap_or_default();
    if line.chars().count() <= 40 { line.to_string() } else { line.chars().take(39).chain(['…']).collect() }
}

pub(crate) fn upsert(w: &mut Working, mut note: DayNote) -> Result<(String, Vec<String>), CoreError> {
    note.text = note.text.trim().to_string();
    if note.id.trim().is_empty() || note.text.is_empty() {
        return Err(CoreError::InvalidCommand("a day note needs an id and some text".to_string()));
    }
    note.date.parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{}: {e}", note.date)))?;
    let label = format!("Note \"{}\"", short(&note.text));
    match w.day_notes.iter_mut().find(|n| n.id == note.id) {
        Some(existing) => *existing = note,
        None => w.day_notes.push(note),
    }
    Ok((label, Vec::new()))
}

pub(crate) fn delete(w: &mut Working, id: &str) -> Result<(String, Vec<String>), CoreError> {
    let at = w.day_notes.iter().position(|n| n.id == id).ok_or_else(|| CoreError::ItemNotFound(id.to_string()))?;
    let gone = w.day_notes.remove(at);
    Ok((format!("Delete note \"{}\"", short(&gone.text)), Vec::new()))
}

impl TokizoraEngine {
    /// In the order they were written.
    pub fn day_notes(&self) -> &[DayNote] {
        &self.day_notes
    }

    pub(crate) fn notes_on(&self, date: &str) -> Vec<DayNote> {
        self.day_notes.iter().filter(|n| n.date == date).cloned().collect()
    }
}
