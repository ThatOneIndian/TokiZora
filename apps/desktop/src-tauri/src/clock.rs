use std::time::{SystemTime, UNIX_EPOCH};

/// Returns the current wall-clock epoch time in milliseconds.
///
/// Desktop hosts own the clock so omitted `nowMs` IPC arguments always resolve to
/// real wall-clock time (never `0`).
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_clock_is_positive_epoch_ms() {
        // Must be past 2024-01-01T00:00:00Z
        assert!(now_ms() > 1_704_067_200_000);
    }
}
