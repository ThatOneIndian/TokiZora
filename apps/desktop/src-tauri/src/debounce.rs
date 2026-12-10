use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use tokizora_core::PendingSyncOperation;

use crate::clock;
use crate::state::DesktopState;

pub const SYNC_FLUSHED_EVENT: &str = "tokizora://sync-flushed";

/// Outbound sync sink invoked when the 5-second debounce window expires.
///
/// In Round 2 this is wired to [`NoopSink`]; `tokizora-sync`'s `OutboxDispatcher` plugs in later.
pub trait SyncSink: Send + Sync {
    fn dispatch(&self, ops: Vec<PendingSyncOperation>);
}

#[derive(Debug, Default)]
pub struct NoopSink;

impl SyncSink for NoopSink {
    fn dispatch(&self, _ops: Vec<PendingSyncOperation>) {}
}

/// Manages the trailing 5-second sync-debounce timer inside the Tauri runtime.
#[derive(Default)]
pub struct DebounceHandle {
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl DebounceHandle {
    pub fn new() -> Self {
        Self::default()
    }

    /// Cancels any previously scheduled flush task and, if `deadline_ms` is `Some`,
    /// arms a new task waking `max(25, deadline - now + 30)` ms from now.
    pub fn rearm(&self, app: &AppHandle, deadline_ms: Option<i64>) {
        let mut slot = match self.task.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(prev) = slot.take() {
            prev.abort();
        }
        let Some(deadline) = deadline_ms else {
            return;
        };

        let now = clock::now_ms();
        let delay_ms = (deadline.saturating_sub(now).saturating_add(30)).max(25) as u64;
        let app_handle = app.clone();

        *slot = Some(tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            if let Some(state) = app_handle.try_state::<DesktopState>() {
                let flush_now = clock::now_ms();
                if let Ok((flushed, next_deadline)) = state.flush_due_sync_inner(flush_now) {
                    if !flushed.is_empty() {
                        let _ = app_handle.emit(SYNC_FLUSHED_EVENT, &flushed);
                    }
                    if next_deadline.is_some() {
                        state.debounce.rearm(&app_handle, next_deadline);
                    }
                }
            }
        }));
    }

    pub fn cancel(&self) {
        if let Ok(mut slot) = self.task.lock() {
            if let Some(prev) = slot.take() {
                prev.abort();
            }
        }
    }
}
