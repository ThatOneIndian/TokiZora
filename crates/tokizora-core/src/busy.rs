//! How full a day is, for shading the month.

use crate::model::{ProjectedTimedItem, QuietHoursConfig};

/// From this many busy minutes on a day is shaded, darker and darkest.
const LEVELS: [u16; 3] = [60, 180, 360];

/// Minutes taken outside quiet hours, with buffers; overlapping items count once and finished ones
/// not at all.
pub(crate) fn busy_minutes(items: &[ProjectedTimedItem], quiet: &QuietHoursConfig) -> u16 {
    let mut spans: Vec<(u16, u16)> = items
        .iter()
        .filter(|t| !t.item.is_completed && !t.item.is_cancelled)
        .flat_map(|t| {
            let (from, to) = (t.effective_start_min, t.effective_end_min);
            [(from, to.min(quiet.start_min)), (from.max(quiet.end_min), to)]
        })
        .filter(|(from, to)| from < to)
        .collect();
    spans.sort_unstable();
    let (mut total, mut reached) = (0, 0);
    for (from, to) in spans {
        total += to.saturating_sub(from.max(reached));
        reached = reached.max(to);
    }
    total
}

/// 0 (open) to 3 (full).
pub(crate) fn busy_level(minutes: u16) -> u8 {
    LEVELS.iter().filter(|from| minutes >= **from).count() as u8
}
