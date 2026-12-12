//! UniFFI bridge for mobile hosts.
//!
//! Like `tokizora-wasm` and the desktop's `tokizora_dispatch_json`, it forwards whole requests to
//! `TokizoraEngine::dispatch_json`, so every platform shares one wire contract (`EngineRequest` in
//! `tokizora-core/src/api.rs`) and no type is declared twice in Rust.

use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use tokizora_core::{CoreError, TokizoraEngine};

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum FfiError {
    /// `kind` is the camelCase `CoreError` name, as on web and desktop (`itemNotFound`, ...).
    /// `message` is reserved by Kotlin's `Throwable`, hence `detail`.
    #[error("{kind}: {detail}")]
    Engine { kind: String, detail: String },
}

impl From<CoreError> for FfiError {
    fn from(err: CoreError) -> Self {
        let kind = serde_json::to_value(&err)
            .ok()
            .and_then(|v| v["kind"].as_str().map(str::to_owned))
            .unwrap_or_else(|| "unknown".to_owned());
        FfiError::Engine { kind, detail: err.to_string() }
    }
}

#[derive(uniffi::Object)]
pub struct TokizoraFfiEngine {
    inner: Mutex<TokizoraEngine>,
}

impl TokizoraFfiEngine {
    fn lock(&self) -> Result<MutexGuard<'_, TokizoraEngine>, FfiError> {
        // A panic mid-change may have left half-applied state: refuse rather than save it.
        self.inner.lock().map_err(|_| FfiError::Engine {
            kind: "invalidArgument".to_owned(),
            detail: "the calendar engine stopped after an internal error".to_owned(),
        })
    }
}

#[uniffi::export]
impl TokizoraFfiEngine {
    /// An engine with no items.
    #[uniffi::constructor]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self { inner: Mutex::new(TokizoraEngine::new()) }
    }

    /// Restores the JSON produced by an `exportSnapshot` request.
    #[uniffi::constructor]
    pub fn from_snapshot_json(json: String) -> Result<Self, FfiError> {
        Ok(Self { inner: Mutex::new(TokizoraEngine::from_snapshot_json(&json)?) })
    }

    /// Runs one `EngineRequest` (JSON) and returns its JSON result. `now_ms` defaults to the
    /// system clock, never 0: the sync grace window is measured from it.
    pub fn dispatch_json(&self, request: String, now_ms: Option<i64>) -> Result<String, FfiError> {
        let now = now_ms.unwrap_or_else(system_now_ms);
        Ok(self.lock()?.dispatch_json(&request, now)?)
    }

    pub fn can_undo(&self) -> bool {
        self.lock().is_ok_and(|e| e.can_undo())
    }

    pub fn can_redo(&self) -> bool {
        self.lock().is_ok_and(|e| e.can_redo())
    }
}

#[uniffi::export]
pub fn core_version() -> String {
    tokizora_core::core_version().to_string()
}

fn system_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn create() -> String {
        json!({"method": "applyCommand", "command": {"kind": "createItem", "item": {
            "id": "a", "kind": "event", "title": "Dentist",
            "timeMode": {"kind": "fixedUtc", "startUtc": "2026-12-12T18:00:00Z", "endUtc": "2026-12-12T19:00:00Z"}
        }}})
        .to_string()
    }

    #[test]
    fn create_undo_redo_and_snapshot_round_trip() {
        let engine = TokizoraFfiEngine::new();
        engine.dispatch_json(create(), Some(1_000)).unwrap();
        assert!(engine.can_undo());
        engine.dispatch_json(r#"{"method":"undo"}"#.into(), None).unwrap();
        assert!(!engine.can_undo() && engine.can_redo());
        engine.dispatch_json(r#"{"method":"redo"}"#.into(), None).unwrap();

        let snapshot = engine.dispatch_json(r#"{"method":"exportSnapshot"}"#.into(), None).unwrap();
        let restored = TokizoraFfiEngine::from_snapshot_json(snapshot).unwrap();
        let items: Value =
            serde_json::from_str(&restored.dispatch_json(r#"{"method":"listItems"}"#.into(), None).unwrap()).unwrap();
        assert_eq!(items[0]["title"], "Dentist");
    }

    #[test]
    fn errors_carry_the_shared_kind_names() {
        let engine = TokizoraFfiEngine::new();
        let kind = |request: &str| match engine.dispatch_json(request.into(), None).unwrap_err() {
            FfiError::Engine { kind, .. } => kind,
        };
        assert_eq!(kind(r#"{"method":"applyCommand","command":{"kind":"deleteItem","itemId":"x"}}"#), "itemNotFound");
        assert_eq!(kind(r#"{"method":"projectDay","date":"2026-12-12","viewTz":"Mars/Base"}"#), "invalidTimeZone");
        assert_eq!(kind("not json"), "serializationError");
        assert!(TokizoraFfiEngine::from_snapshot_json("{".into()).is_err());
    }

    #[test]
    fn omitted_clock_is_now_not_1970() {
        assert!(system_now_ms() > 1_700_000_000_000);
    }
}
