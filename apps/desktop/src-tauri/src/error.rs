use std::fmt;

use serde::{Deserialize, Serialize};
use tokizora_core::CoreError;

/// Serialized IPC error matching `TokizoraWasmError` (`{ kind, message }`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub kind: String,
    pub message: String,
}

impl IpcError {
    pub fn new(kind: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            message: message.into(),
        }
    }

    pub fn invalid_argument(message: impl Into<String>) -> Self {
        Self::new("invalidArgument", message)
    }

    pub fn storage(message: impl Into<String>) -> Self {
        Self::new("serializationError", format!("storage: {}", message.into()))
    }

    pub fn poisoned<T>(err: std::sync::PoisonError<T>) -> Self {
        Self::new("serializationError", format!("lock poisoned: {err}"))
    }
}

impl fmt::Display for IpcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.kind, self.message)
    }
}

impl std::error::Error for IpcError {}

impl From<CoreError> for IpcError {
    fn from(err: CoreError) -> Self {
        let kind = match &err {
            CoreError::InvalidTimeZone(_) => "invalidTimeZone",
            CoreError::InvalidTimestamp(_) => "invalidTimestamp",
            CoreError::InvalidDateTime(_) => "invalidDateTime",
            CoreError::InvalidDate(_) => "invalidDate",
            CoreError::InvalidTimeRange(_) => "invalidTimeRange",
            CoreError::InvalidRecurrenceRule(_) => "invalidRecurrenceRule",
            CoreError::ItemNotFound(_) => "itemNotFound",
            CoreError::InvalidCommand(_) => "invalidCommand",
            CoreError::ParseError(_) => "parseError",
            CoreError::SerializationError(_) => "serializationError",
            CoreError::InvalidIcs(_) => "invalidIcs",
            CoreError::LayerReadOnly { .. } => "layerReadOnly",
            CoreError::LayerNotFound(_) => "layerNotFound",
            CoreError::InvalidLayer(_) => "invalidLayer",
            CoreError::SeriesDaysFixed(_) => "seriesDaysFixed",
            CoreError::InvalidBackup(_) => "invalidBackup",
        };
        Self {
            kind: kind.to_string(),
            message: err.to_string(),
        }
    }
}

impl From<rusqlite::Error> for IpcError {
    fn from(err: rusqlite::Error) -> Self {
        Self::storage(err.to_string())
    }
}

impl From<serde_json::Error> for IpcError {
    fn from(err: serde_json::Error) -> Self {
        Self::new("serializationError", err.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_every_core_error_variant_to_camel_case_kind_and_message() {
        let cases = [
            (CoreError::InvalidTimeZone("Bad/TZ".into()), "invalidTimeZone"),
            (CoreError::InvalidTimestamp("bad".into()), "invalidTimestamp"),
            (CoreError::InvalidDateTime("bad".into()), "invalidDateTime"),
            (CoreError::InvalidDate("bad".into()), "invalidDate"),
            (CoreError::InvalidTimeRange("bad".into()), "invalidTimeRange"),
            (
                CoreError::InvalidRecurrenceRule("bad".into()),
                "invalidRecurrenceRule",
            ),
            (CoreError::ItemNotFound("missing".into()), "itemNotFound"),
            (CoreError::InvalidCommand("bad".into()), "invalidCommand"),
            (CoreError::ParseError("bad".into()), "parseError"),
            (
                CoreError::SerializationError("bad".into()),
                "serializationError",
            ),
            (CoreError::InvalidIcs("bad".into()), "invalidIcs"),
            (
                CoreError::LayerReadOnly {
                    layer_id: "trip".into(),
                    role: tokizora_core::LayerRole::Viewer,
                },
                "layerReadOnly",
            ),
            (CoreError::LayerNotFound("trip".into()), "layerNotFound"),
            (CoreError::InvalidLayer("bad".into()), "invalidLayer"),
            (CoreError::SeriesDaysFixed("FREQ=WEEKLY".into()), "seriesDaysFixed"),
            (CoreError::InvalidBackup("the backup is damaged".into()), "invalidBackup"),
        ];

        for (err, expected_kind) in cases {
            let ipc: IpcError = err.into();
            let json = serde_json::to_value(&ipc).expect("serialize IpcError");
            assert_eq!(json["kind"], expected_kind);
            assert!(
                json["message"].as_str().is_some_and(|m| !m.is_empty()),
                "expected non-empty message for {expected_kind}"
            );
        }
    }

    #[test]
    fn sqlite_errors_map_to_serialization_error_with_storage_prefix() {
        let ipc: IpcError = rusqlite::Error::InvalidQuery.into();
        assert_eq!(ipc.kind, "serializationError");
        assert!(ipc.message.starts_with("storage: "));
    }
}
