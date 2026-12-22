//! Items the calendar can't show because their dates, zone or rule make no sense (damaged or
//! hand-edited data). The projection leaves them out, so they are listed here instead.

use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::recurrence::check_readable;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnreadableItem {
    pub id: String,
    pub title: String,
    /// What is wrong, for a log or a bug report rather than for the user.
    pub reason: String,
}

impl TokizoraEngine {
    /// Stored items that appear on no day until they are repaired or deleted.
    pub fn unreadable_items(&self) -> Vec<UnreadableItem> {
        self.list_items()
            .iter()
            .filter(|i| !i.is_cancelled)
            .filter_map(|i| {
                let error = check_readable(i).err()?;
                Some(UnreadableItem { id: i.id.clone(), title: i.title.clone(), reason: error.to_string() })
            })
            .collect()
    }
}
