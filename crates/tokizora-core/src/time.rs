use std::borrow::Cow;
use std::collections::HashSet;

use jiff::civil::{Date, DateTime, Time};
use jiff::tz::TimeZone;
use jiff::Timestamp;

use crate::model::{
    CalendarItem, CoreError, ItemKind, LayoutSpan, ProjectedDay, ProjectedRange,
    ProjectedTimedItem, QuietHoursConfig, QuietHoursSummary, TimeMode,
};
use crate::recurrence::expand_for_visible_range;

/// Projects all items onto a single local calendar day in `view_tz`.
pub fn project_day_items(
    items: &[CalendarItem],
    date_str: &str,
    view_tz: &str,
    quiet_hours: QuietHoursConfig,
) -> Result<ProjectedDay, CoreError> {
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let target_date = parse_date(date_str)?;

    let source_items: Cow<'_, [CalendarItem]> = if items.iter().any(|i| i.rrule.is_some()) {
        Cow::Owned(expand_for_visible_range(
            items,
            target_date,
            target_date,
            view_tz,
        )?)
    } else {
        Cow::Borrowed(items)
    };

    project_day_expanded(&source_items, target_date, view_tz, &tz, quiet_hours)
}

/// Projects all items across an inclusive `[start_date, end_date]` range in `view_tz`.
pub fn project_range(
    items: &[CalendarItem],
    start_date: &str,
    end_date: &str,
    view_tz: &str,
    quiet_hours: QuietHoursConfig,
) -> Result<ProjectedRange, CoreError> {
    let tz = TimeZone::get(view_tz)
        .map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
    let start_d = parse_date(start_date)?;
    let end_d = parse_date(end_date)?;
    if end_d < start_d {
        return Err(CoreError::InvalidTimeRange(format!(
            "end_date ({end_date}) precedes start_date ({start_date})"
        )));
    }

    let source_items: Cow<'_, [CalendarItem]> = if items.iter().any(|i| i.rrule.is_some()) {
        Cow::Owned(expand_for_visible_range(items, start_d, end_d, view_tz)?)
    } else {
        Cow::Borrowed(items)
    };

    let mut days = Vec::new();
    let mut range_contexts = Vec::new();
    let mut seen_context_ids = HashSet::new();

    let mut cur = start_d;
    while cur <= end_d {
        let day = project_day_expanded(&source_items, cur, view_tz, &tz, quiet_hours)?;
        for ctx in &day.context_ribbons {
            if seen_context_ids.insert(ctx.id.clone()) {
                range_contexts.push(ctx.clone());
            }
        }
        days.push(day);
        if cur == end_d {
            break;
        }
        cur = cur.tomorrow().map_err(|e| {
            CoreError::InvalidDate(format!("date overflow advancing from {cur}: {e}"))
        })?;
    }

    Ok(ProjectedRange {
        start_date: start_d.to_string(),
        end_date: end_d.to_string(),
        view_tz: view_tz.to_string(),
        days,
        context_ribbons: range_contexts,
    })
}

/// Computes conflict flags and baseline single-column layout metadata on day timed items.
///
/// Stream 2 (`layout.rs`) builds multi-column effective-span collision packing on top of
/// these projected spans.
pub fn pack_day_timed_items(timed_items: &mut Vec<ProjectedTimedItem>) {
    timed_items.sort_by(|a, b| {
        a.effective_start_min
            .cmp(&b.effective_start_min)
            .then_with(|| a.start_min.cmp(&b.start_min))
            .then_with(|| a.end_min.cmp(&b.end_min))
            .then_with(|| a.item.id.cmp(&b.item.id))
    });

    for item in timed_items.iter_mut() {
        item.column_index = 0;
        item.column_count = 1;
        item.has_core_conflict = false;
        item.has_buffer_conflict = false;
    }

    let len = timed_items.len();
    for i in 0..len {
        for j in (i + 1)..len {
            let (left, right) = {
                let (head, tail) = timed_items.split_at_mut(j);
                (&mut head[i], &mut tail[0])
            };

            let core_overlap = left.start_min < right.end_min && right.start_min < left.end_min;
            if core_overlap {
                left.has_core_conflict = true;
                right.has_core_conflict = true;
            }

            let left_pre_overlaps_right = left.effective_start_min < left.start_min
                && left.effective_start_min < right.effective_end_min
                && right.effective_start_min < left.start_min;
            let left_post_overlaps_right = left.end_min < left.effective_end_min
                && left.end_min < right.effective_end_min
                && right.effective_start_min < left.effective_end_min;
            let right_pre_overlaps_left = right.effective_start_min < right.start_min
                && right.effective_start_min < left.effective_end_min
                && left.effective_start_min < right.start_min;
            let right_post_overlaps_left = right.end_min < right.effective_end_min
                && right.end_min < left.effective_end_min
                && left.effective_start_min < right.effective_end_min;

            if left_pre_overlaps_right
                || left_post_overlaps_right
                || right_pre_overlaps_left
                || right_post_overlaps_left
            {
                left.has_buffer_conflict = true;
                right.has_buffer_conflict = true;
            }
        }
    }
}

fn project_day_expanded(
    items: &[CalendarItem],
    target_date: Date,
    view_tz: &str,
    tz: &TimeZone,
    quiet_hours: QuietHoursConfig,
) -> Result<ProjectedDay, CoreError> {
    let qh_end = quiet_hours.end_min.min(1440);
    let qh_start = quiet_hours.start_min.min(qh_end);
    let px_per_hour = if quiet_hours.px_per_hour.is_finite() && quiet_hours.px_per_hour > 0.0 {
        quiet_hours.px_per_hour
    } else {
        64.0
    };
    let seam_px = if quiet_hours.collapsed
        && qh_end > qh_start
        && quiet_hours.seam_px.is_finite()
        && quiet_hours.seam_px >= 0.0
    {
        quiet_hours.seam_px
    } else {
        0.0
    };

    let normalized_qh = QuietHoursConfig {
        start_min: qh_start,
        end_min: qh_end,
        collapsed: quiet_hours.collapsed,
        seam_px,
        px_per_hour,
    };

    let total_grid_px = if normalized_qh.collapsed {
        (normalized_qh.start_min as f64 / 60.0) * normalized_qh.px_per_hour
            + normalized_qh.seam_px
            + ((1440 - normalized_qh.end_min) as f64 / 60.0) * normalized_qh.px_per_hour
    } else {
        24.0 * normalized_qh.px_per_hour
    };

    let day_start_dt = target_date.to_datetime(Time::MIN);
    let next_date = target_date.tomorrow().map_err(|e| {
        CoreError::InvalidDate(format!("date overflow advancing from {target_date}: {e}"))
    })?;
    let next_day_dt = next_date.to_datetime(Time::MIN);

    let day_start_ts = day_start_dt
        .to_zoned(tz.clone())
        .map_err(|e| CoreError::InvalidDateTime(format!("{day_start_dt} in {view_tz}: {e}")))?
        .timestamp();
    let day_end_ts = next_day_dt
        .to_zoned(tz.clone())
        .map_err(|e| CoreError::InvalidDateTime(format!("{next_day_dt} in {view_tz}: {e}")))?
        .timestamp();

    let date_string = target_date.to_string();
    let mut context_ribbons = Vec::new();
    let mut all_day_items = Vec::new();
    let mut timed_items = Vec::new();

    for item in items {
        if item.is_cancelled {
            continue;
        }

        match &item.time_mode {
            TimeMode::Unscheduled => continue,
            TimeMode::AllDay {
                start_date,
                end_date,
            } => {
                let s = parse_date(start_date)?;
                let e = parse_date(end_date)?;
                if e < s {
                    return Err(CoreError::InvalidTimeRange(format!(
                        "end_date ({end_date}) precedes start_date ({start_date})"
                    )));
                }
                if target_date >= s && target_date <= e {
                    if item.kind == ItemKind::Context {
                        context_ribbons.push(item.clone());
                    } else {
                        all_day_items.push(item.clone());
                    }
                }
            }
            TimeMode::FixedUtc { start_utc, end_utc } => {
                let start_ts = parse_timestamp(start_utc)?;
                let end_ts = parse_timestamp(end_utc)?;
                if end_ts < start_ts {
                    return Err(CoreError::InvalidTimeRange(format!(
                        "end_utc ({end_utc}) precedes start_utc ({start_utc})"
                    )));
                }

                let intersects = if start_ts == end_ts {
                    start_ts >= day_start_ts && start_ts < day_end_ts
                } else {
                    start_ts < day_end_ts && end_ts > day_start_ts
                };
                if !intersects {
                    continue;
                }

                if item.kind == ItemKind::Context {
                    context_ribbons.push(item.clone());
                    continue;
                }

                let start_z = start_ts.to_zoned(tz.clone());
                let end_z = end_ts.to_zoned(tz.clone());

                let (start_min, start_label) = if start_ts <= day_start_ts {
                    (0u16, "00:00".to_string())
                } else {
                    let m = (start_z.hour() as u16) * 60 + (start_z.minute() as u16);
                    let lbl = format!("{:02}:{:02}", start_z.hour(), start_z.minute());
                    (m, lbl)
                };

                let (end_min, end_label) = if end_ts >= day_end_ts {
                    (1440u16, "24:00".to_string())
                } else {
                    let raw_m = (end_z.hour() as u16) * 60 + (end_z.minute() as u16);
                    let m = raw_m.max(start_min);
                    let lbl = format!("{:02}:{:02}", end_z.hour(), end_z.minute());
                    (m, lbl)
                };

                timed_items.push(build_projected_timed_item(
                    item,
                    &date_string,
                    false,
                    start_min,
                    end_min,
                    start_label,
                    end_label,
                    &normalized_qh,
                    total_grid_px,
                ));
            }
            TimeMode::FloatingLocal {
                start_local,
                end_local,
                ..
            } => {
                let start_dt = parse_datetime(start_local)?;
                let end_dt = parse_datetime(end_local)?;
                if end_dt < start_dt {
                    return Err(CoreError::InvalidTimeRange(format!(
                        "end_local ({end_local}) precedes start_local ({start_local})"
                    )));
                }

                let intersects = if start_dt == end_dt {
                    start_dt >= day_start_dt && start_dt < next_day_dt
                } else {
                    start_dt < next_day_dt && end_dt > day_start_dt
                };
                if !intersects {
                    continue;
                }

                if item.kind == ItemKind::Context {
                    context_ribbons.push(item.clone());
                    continue;
                }

                let (start_min, start_label) = if start_dt <= day_start_dt {
                    (0u16, "00:00".to_string())
                } else {
                    let m = (start_dt.hour() as u16) * 60 + (start_dt.minute() as u16);
                    let lbl = format!("{:02}:{:02}", start_dt.hour(), start_dt.minute());
                    (m, lbl)
                };

                let (end_min, end_label) = if end_dt >= next_day_dt {
                    (1440u16, "24:00".to_string())
                } else {
                    let raw_m = (end_dt.hour() as u16) * 60 + (end_dt.minute() as u16);
                    let m = raw_m.max(start_min);
                    let lbl = format!("{:02}:{:02}", end_dt.hour(), end_dt.minute());
                    (m, lbl)
                };

                timed_items.push(build_projected_timed_item(
                    item,
                    &date_string,
                    true,
                    start_min,
                    end_min,
                    start_label,
                    end_label,
                    &normalized_qh,
                    total_grid_px,
                ));
            }
        }
    }

    pack_day_timed_items(&mut timed_items);

    let hidden_item_count = timed_items
        .iter()
        .filter(|t| {
            if t.start_min == t.end_min {
                t.start_min >= normalized_qh.start_min && t.start_min < normalized_qh.end_min
            } else {
                t.start_min < normalized_qh.end_min && t.end_min > normalized_qh.start_min
            }
        })
        .count();

    let quiet_span_min = normalized_qh.end_min.saturating_sub(normalized_qh.start_min);
    let label = if quiet_span_min > 0 && quiet_span_min % 60 == 0 {
        format!("✦ {} quiet hours", quiet_span_min / 60)
    } else if quiet_span_min > 0 {
        format!("✦ {quiet_span_min}m quiet hours")
    } else {
        "✦ 0 quiet hours".to_string()
    };

    Ok(ProjectedDay {
        date: date_string,
        view_tz: view_tz.to_string(),
        context_ribbons,
        all_day_items,
        timed_items,
        quiet_hours: QuietHoursSummary {
            start_min: normalized_qh.start_min,
            end_min: normalized_qh.end_min,
            collapsed: normalized_qh.collapsed,
            seam_px: normalized_qh.seam_px,
            grid_start_min: if normalized_qh.collapsed && normalized_qh.start_min == 0 {
                normalized_qh.end_min
            } else {
                0
            },
            total_grid_px,
            hidden_item_count,
            label,
        },
    })
}

#[allow(clippy::too_many_arguments)]
fn build_projected_timed_item(
    item: &CalendarItem,
    date_string: &str,
    is_floating: bool,
    start_min: u16,
    end_min: u16,
    start_label: String,
    end_label: String,
    qh: &QuietHoursConfig,
    total_grid_px: f64,
) -> ProjectedTimedItem {
    let raw_travel_start = start_min.saturating_sub(item.buffers.travel_min);
    let raw_prep_start = raw_travel_start.saturating_sub(item.buffers.prep_min);
    let effective_start_min = raw_prep_start;
    let effective_end_min = end_min.saturating_add(item.buffers.recovery_min).min(1440);

    let core_span = make_span(start_min, end_min, qh, total_grid_px);
    let prep_wing = if item.buffers.prep_min > 0 && raw_prep_start < raw_travel_start {
        Some(make_span(raw_prep_start, raw_travel_start, qh, total_grid_px))
    } else {
        None
    };
    let travel_wing = if item.buffers.travel_min > 0 && raw_travel_start < start_min {
        Some(make_span(raw_travel_start, start_min, qh, total_grid_px))
    } else {
        None
    };
    let recovery_wing = if item.buffers.recovery_min > 0 && effective_end_min > end_min {
        Some(make_span(end_min, effective_end_min, qh, total_grid_px))
    } else {
        None
    };

    let is_recurring = item.rrule.is_some() || item.recurrence_master_id.is_some();

    ProjectedTimedItem {
        item: item.clone(),
        occurrence_id: item.id.clone(),
        date: date_string.to_string(),
        start_label,
        end_label,
        is_floating,
        is_recurring,
        start_min,
        end_min,
        effective_start_min,
        effective_end_min,
        column_index: 0,
        column_count: 1,
        core_span,
        prep_wing,
        travel_wing,
        recovery_wing,
        has_buffer_conflict: false,
        has_core_conflict: false,
    }
}

fn make_span(start_min: u16, end_min: u16, qh: &QuietHoursConfig, total_grid_px: f64) -> LayoutSpan {
    let top_px = map_min_to_px(start_min, qh);
    let bottom_px = map_min_to_px(end_min, qh);
    let height_px = (bottom_px - top_px).max(0.0);
    let (top_norm, height_norm) = if total_grid_px > 0.0 {
        (top_px / total_grid_px, height_px / total_grid_px)
    } else {
        (0.0, 0.0)
    };
    LayoutSpan {
        start_min,
        end_min,
        duration_min: end_min.saturating_sub(start_min),
        top_px,
        height_px,
        top_norm,
        height_norm,
    }
}

fn map_min_to_px(min: u16, qh: &QuietHoursConfig) -> f64 {
    let clamped = min.min(1440);
    if !qh.collapsed {
        return (clamped as f64 / 60.0) * qh.px_per_hour;
    }
    if clamped <= qh.start_min {
        (clamped as f64 / 60.0) * qh.px_per_hour
    } else {
        let pre_px = (qh.start_min as f64 / 60.0) * qh.px_per_hour;
        if clamped <= qh.end_min {
            let span = (qh.end_min - qh.start_min) as f64;
            pre_px + ((clamped - qh.start_min) as f64 / span) * qh.seam_px
        } else {
            pre_px + qh.seam_px + ((clamped - qh.end_min) as f64 / 60.0) * qh.px_per_hour
        }
    }
}

fn parse_timestamp(s: &str) -> Result<Timestamp, CoreError> {
    s.trim()
        .parse::<Timestamp>()
        .map_err(|e| CoreError::InvalidTimestamp(format!("{s}: {e}")))
}

fn parse_datetime(s: &str) -> Result<DateTime, CoreError> {
    s.trim()
        .parse::<DateTime>()
        .map_err(|e| CoreError::InvalidDateTime(format!("{s}: {e}")))
}

fn parse_date(s: &str) -> Result<Date, CoreError> {
    s.trim()
        .parse::<Date>()
        .map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Buffers, SyncState};

    fn make_event(id: &str, title: &str, time_mode: TimeMode, buffers: Buffers) -> CalendarItem {
        CalendarItem {
            id: id.to_string(),
            calendar_id: "local".to_string(),
            external_id: None,
            ical_uid: None,
            kind: ItemKind::Event,
            title: title.to_string(),
            notes: String::new(),
            location: String::new(),
            time_mode,
            buffers,
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state: SyncState::LocalOnly,
        }
    }

    #[test]
    fn dual_time_la_vs_tokyo_fixed_shifts_floating_stays_pinned() {
        // FixedUtc: 2026-04-10T16:00:00Z .. 2026-04-10T17:00:00Z
        // In America/Los_Angeles (PDT, UTC-7): 09:00 .. 10:00 on 2026-04-10
        // In Asia/Tokyo (JST, UTC+9): 01:00 .. 02:00 on 2026-04-11 (shifts date & hour!)
        let fixed_call = make_event(
            "call-1",
            "Design Sync",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T16:00:00Z".to_string(),
                end_utc: "2026-04-10T17:00:00Z".to_string(),
            },
            Buffers::default(),
        );

        // FloatingLocal: 19:00 .. 20:30 on 2026-04-10 (pinned at 19:00 in both LA and Tokyo)
        let floating_dinner = make_event(
            "dinner-1",
            "Sushi Dinner",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T19:00:00".to_string(),
                end_local: "2026-04-10T20:30:00".to_string(),
                origin_tz: Some("Asia/Tokyo".to_string()),
            },
            Buffers::default(),
        );

        let items = [fixed_call, floating_dinner];

        let la_day = project_day_items(
            &items,
            "2026-04-10",
            "America/Los_Angeles",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(la_day.timed_items.len(), 2);
        assert_eq!(la_day.timed_items[0].item.id, "call-1");
        assert_eq!(la_day.timed_items[0].start_label, "09:00");
        assert_eq!(la_day.timed_items[0].end_label, "10:00");
        assert!(!la_day.timed_items[0].is_floating);

        assert_eq!(la_day.timed_items[1].item.id, "dinner-1");
        assert_eq!(la_day.timed_items[1].start_label, "19:00");
        assert_eq!(la_day.timed_items[1].end_label, "20:30");
        assert!(la_day.timed_items[1].is_floating);

        // In Tokyo on 2026-04-10: only the floating dinner appears at 19:00!
        let tokyo_apr10 = project_day_items(
            &items,
            "2026-04-10",
            "Asia/Tokyo",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(tokyo_apr10.timed_items.len(), 1);
        assert_eq!(tokyo_apr10.timed_items[0].item.id, "dinner-1");
        assert_eq!(tokyo_apr10.timed_items[0].start_label, "19:00");
        assert_eq!(tokyo_apr10.timed_items[0].start_min, 1140);

        // In Tokyo on 2026-04-11: the FixedUtc call shifts to 01:00..02:00!
        let tokyo_apr11 = project_day_items(
            &items,
            "2026-04-11",
            "Asia/Tokyo",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(tokyo_apr11.timed_items.len(), 1);
        assert_eq!(tokyo_apr11.timed_items[0].item.id, "call-1");
        assert_eq!(tokyo_apr11.timed_items[0].start_label, "01:00");
        assert_eq!(tokyo_apr11.timed_items[0].end_label, "02:00");
        assert_eq!(tokyo_apr11.timed_items[0].start_min, 60);
        assert_eq!(tokyo_apr11.timed_items[0].end_min, 120);
        assert_eq!(tokyo_apr11.quiet_hours.hidden_item_count, 1);
    }

    #[test]
    fn us_dst_spring_forward_and_fall_back_projection() {
        // Spring forward in America/Los_Angeles: 2026-03-08 (PST -> PDT at 02:00 -> 03:00)
        // 2026-03-08T17:00:00Z is 10:00 PDT (vs 09:00 PST the day before).
        // 2026-03-08T09:00:00Z is 01:00 PST; 2026-03-08T10:00:00Z is 03:00 PDT.
        let spring_morning = make_event(
            "spring-1",
            "Morning Flight",
            TimeMode::FixedUtc {
                start_utc: "2026-03-08T17:00:00Z".to_string(),
                end_utc: "2026-03-08T18:30:00Z".to_string(),
            },
            Buffers::default(),
        );
        let spring_across_jump = make_event(
            "spring-jump",
            "Overnight Ops",
            TimeMode::FixedUtc {
                start_utc: "2026-03-08T09:00:00Z".to_string(),
                end_utc: "2026-03-08T10:00:00Z".to_string(),
            },
            Buffers::default(),
        );

        let spring_day = project_day_items(
            &[spring_morning, spring_across_jump],
            "2026-03-08",
            "America/Los_Angeles",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(spring_day.timed_items.len(), 2);
        assert_eq!(spring_day.timed_items[0].start_label, "01:00");
        assert_eq!(spring_day.timed_items[0].end_label, "03:00");
        assert_eq!(spring_day.timed_items[1].start_label, "10:00");
        assert_eq!(spring_day.timed_items[1].end_label, "11:30");

        // Fall back in America/Los_Angeles: 2026-11-01 (PDT -> PST at 02:00 -> 01:00)
        // 2026-11-01T16:00:00Z is 08:00 PST (after fall-back).
        // 2026-11-01T08:00:00Z is 01:00 PDT (first 01:00).
        let fall_first_1am = make_event(
            "fall-1",
            "Early Check",
            TimeMode::FixedUtc {
                start_utc: "2026-11-01T08:00:00Z".to_string(),
                end_utc: "2026-11-01T09:30:00Z".to_string(),
            },
            Buffers::default(),
        );
        let fall_morning = make_event(
            "fall-2",
            "Sunday Brunch",
            TimeMode::FixedUtc {
                start_utc: "2026-11-01T16:00:00Z".to_string(),
                end_utc: "2026-11-01T17:00:00Z".to_string(),
            },
            Buffers::default(),
        );

        let fall_day = project_day_items(
            &[fall_first_1am, fall_morning],
            "2026-11-01",
            "America/Los_Angeles",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(fall_day.timed_items.len(), 2);
        assert_eq!(fall_day.timed_items[0].start_label, "01:00");
        assert_eq!(fall_day.timed_items[0].end_label, "01:30");
        assert_eq!(fall_day.timed_items[1].start_label, "08:00");
        assert_eq!(fall_day.timed_items[1].end_label, "09:00");
    }

    #[test]
    fn quiet_hours_collapsed_vs_expanded_and_buffer_wing_tiling() {
        // 08:00 .. 09:00 (480 .. 540) with 15m prep, 30m travel, 15m recovery
        // Effective: 07:15 (435) .. 09:15 (555)
        let ev = make_event(
            "dentist",
            "Dentist",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T08:00:00".to_string(),
                end_local: "2026-04-10T09:00:00".to_string(),
                origin_tz: None,
            },
            Buffers {
                prep_min: 15,
                travel_min: 30,
                recovery_min: 15,
            },
        );

        // Collapsed default: 0..360 => 28px seam, px_per_hour = 64.0
        // Total grid = 28.0 + 18 * 64.0 = 1180.0
        let collapsed = project_day_items(
            std::slice::from_ref(&ev),
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(collapsed.quiet_hours.seam_px, 28.0);
        assert_eq!(collapsed.quiet_hours.grid_start_min, 360);
        assert_eq!(collapsed.quiet_hours.total_grid_px, 1180.0);
        assert_eq!(collapsed.quiet_hours.label, "✦ 6 quiet hours");

        let t = &collapsed.timed_items[0];
        assert_eq!(t.effective_start_min, 435);
        assert_eq!(t.effective_end_min, 555);
        // 08:00 is 2h after 06:00 => 28 + 2*64 = 156.0
        assert!((t.core_span.top_px - 156.0).abs() < 1e-6);
        assert!((t.core_span.height_px - 64.0).abs() < 1e-6);

        let prep = t.prep_wing.expect("prep wing");
        let travel = t.travel_wing.expect("travel wing");
        let recovery = t.recovery_wing.expect("recovery wing");

        // Flush tiling: prep -> travel -> core -> recovery
        assert_eq!(prep.start_min, 435);
        assert_eq!(prep.end_min, 450);
        assert!((prep.height_px - 16.0).abs() < 1e-6);
        assert!((prep.top_px + prep.height_px - travel.top_px).abs() < 1e-6);

        assert_eq!(travel.start_min, 450);
        assert_eq!(travel.end_min, 480);
        assert!((travel.height_px - 32.0).abs() < 1e-6);
        assert!((travel.top_px + travel.height_px - t.core_span.top_px).abs() < 1e-6);

        assert_eq!(recovery.start_min, 540);
        assert_eq!(recovery.end_min, 555);
        assert!((recovery.height_px - 16.0).abs() < 1e-6);
        assert!((t.core_span.top_px + t.core_span.height_px - recovery.top_px).abs() < 1e-6);

        // Expanded: seam_px = 0.0, total = 24 * 64 = 1536.0, 08:00 => 8*64 = 512.0
        let expanded = project_day_items(
            &[ev],
            "2026-04-10",
            "UTC",
            QuietHoursConfig {
                collapsed: false,
                ..QuietHoursConfig::default()
            },
        )
        .unwrap();
        assert_eq!(expanded.quiet_hours.seam_px, 0.0);
        assert_eq!(expanded.quiet_hours.grid_start_min, 0);
        assert_eq!(expanded.quiet_hours.total_grid_px, 1536.0);
        assert!((expanded.timed_items[0].core_span.top_px - 512.0).abs() < 1e-6);
    }

    #[test]
    fn context_ribbons_all_day_and_range_projection() {
        let ctx_trip = CalendarItem {
            id: "ctx-1".to_string(),
            calendar_id: "local".to_string(),
            external_id: None,
            ical_uid: None,
            kind: ItemKind::Context,
            title: "Tokyo Sprint".to_string(),
            notes: String::new(),
            location: String::new(),
            time_mode: TimeMode::AllDay {
                start_date: "2026-04-10".to_string(),
                end_date: "2026-04-12".to_string(),
            },
            buffers: Buffers::default(),
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state: SyncState::LocalOnly,
        };
        let all_day_holiday = CalendarItem {
            id: "ad-1".to_string(),
            kind: ItemKind::Event,
            title: "Spring Holiday".to_string(),
            time_mode: TimeMode::AllDay {
                start_date: "2026-04-11".to_string(),
                end_date: "2026-04-11".to_string(),
            },
            ..ctx_trip.clone()
        };

        let range = project_range(
            &[ctx_trip, all_day_holiday],
            "2026-04-10",
            "2026-04-12",
            "Asia/Tokyo",
            QuietHoursConfig::default(),
        )
        .unwrap();

        assert_eq!(range.days.len(), 3);
        assert_eq!(range.context_ribbons.len(), 1);
        assert_eq!(range.days[0].context_ribbons.len(), 1);
        assert!(range.days[0].all_day_items.is_empty());
        assert_eq!(range.days[1].all_day_items.len(), 1);
        assert_eq!(range.days[1].all_day_items[0].id, "ad-1");
    }

    #[test]
    fn buffer_conflict_and_invalid_tz_handling() {
        let err = project_day_items(
            &[],
            "2026-04-10",
            "Mars/Olympus_Mons",
            QuietHoursConfig::default(),
        )
        .unwrap_err();
        assert!(matches!(err, CoreError::InvalidTimeZone(_)));

        let a = make_event(
            "a",
            "Meeting A",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T13:00:00".to_string(),
                end_local: "2026-04-10T14:00:00".to_string(),
                origin_tz: None,
            },
            Buffers {
                prep_min: 0,
                travel_min: 0,
                recovery_min: 15,
            },
        );
        let b = make_event(
            "b",
            "Meeting B",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T14:30:00".to_string(),
                end_local: "2026-04-10T15:00:00".to_string(),
                origin_tz: None,
            },
            Buffers {
                prep_min: 0,
                travel_min: 30,
                recovery_min: 0,
            },
        );
        let day = project_day_items(&[a, b], "2026-04-10", "UTC", QuietHoursConfig::default()).unwrap();
        assert!(!day.timed_items[0].has_core_conflict);
        assert!(day.timed_items[0].has_buffer_conflict);
        assert!(!day.timed_items[1].has_core_conflict);
        assert!(day.timed_items[1].has_buffer_conflict);
    }

    #[test]
    fn cross_midnight_fixed_and_floating_clamping() {
        let overnight = make_event(
            "red-eye",
            "Red-Eye Flight",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T22:30:00".to_string(),
                end_local: "2026-04-11T06:15:00".to_string(),
                origin_tz: None,
            },
            Buffers::default(),
        );
        let range = project_range(
            &[overnight],
            "2026-04-10",
            "2026-04-11",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();

        assert_eq!(range.days[0].timed_items.len(), 1);
        assert_eq!(range.days[0].timed_items[0].start_min, 22 * 60 + 30);
        assert_eq!(range.days[0].timed_items[0].end_min, 1440);
        assert_eq!(range.days[0].timed_items[0].end_label, "24:00");

        assert_eq!(range.days[1].timed_items.len(), 1);
        assert_eq!(range.days[1].timed_items[0].start_min, 0);
        assert_eq!(range.days[1].timed_items[0].start_label, "00:00");
        assert_eq!(range.days[1].timed_items[0].end_min, 6 * 60 + 15);
    }

    #[test]
    fn non_zero_quiet_hours_start_min_piecewise_mapping() {
        // Quiet hours 02:00..06:00 (120..360) collapsed to 28px seam, px_per_hour = 64.0:
        // [0, 120] => 2 * 64 = 128px
        // [120, 360] => 28px
        // [360, 1440] => 18 * 64 = 1152px
        // Total => 1308.0px, grid_start_min => 0
        let qh = QuietHoursConfig {
            start_min: 120,
            end_min: 360,
            collapsed: true,
            seam_px: 28.0,
            px_per_hour: 64.0,
        };
        let early = make_event(
            "early",
            "Late Night",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T00:30:00".to_string(),
                end_local: "2026-04-10T01:30:00".to_string(),
                origin_tz: None,
            },
            Buffers::default(),
        );
        let seam_item = make_event(
            "seam",
            "Sleep",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T02:00:00".to_string(),
                end_local: "2026-04-10T06:00:00".to_string(),
                origin_tz: None,
            },
            Buffers::default(),
        );
        let morning = make_event(
            "morning",
            "Standup",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T08:00:00".to_string(),
                end_local: "2026-04-11T00:00:00".to_string(),
                origin_tz: None,
            },
            Buffers::default(),
        );

        let day = project_day_items(&[early, seam_item, morning], "2026-04-10", "UTC", qh).unwrap();
        assert!((day.quiet_hours.total_grid_px - 1308.0).abs() < 1e-6);
        assert_eq!(day.quiet_hours.grid_start_min, 0);
        assert_eq!(day.quiet_hours.label, "✦ 4 quiet hours");

        // 00:30..01:30 -> top 32.0, height 64.0
        assert!((day.timed_items[0].core_span.top_px - 32.0).abs() < 1e-6);
        assert!((day.timed_items[0].core_span.height_px - 64.0).abs() < 1e-6);

        // 02:00..06:00 -> top 128.0, height 28.0
        assert!((day.timed_items[1].core_span.top_px - 128.0).abs() < 1e-6);
        assert!((day.timed_items[1].core_span.height_px - 28.0).abs() < 1e-6);

        // 08:00..24:00 -> top 128 + 28 + 128 = 284.0, bottom == total_grid_px (1308.0)
        assert!((day.timed_items[2].core_span.top_px - 284.0).abs() < 1e-6);
        assert!(
            (day.timed_items[2].core_span.top_px + day.timed_items[2].core_span.height_px
                - 1308.0)
                .abs()
                < 1e-6
        );
        assert!(
            (day.timed_items[2].core_span.top_norm + day.timed_items[2].core_span.height_norm - 1.0)
                .abs()
                < 1e-6
        );

        // Zero-width quiet hours (start_min == end_min) normalizes seam_px to 0.0
        let zero_qh = QuietHoursConfig {
            start_min: 120,
            end_min: 120,
            collapsed: true,
            seam_px: 28.0,
            px_per_hour: 64.0,
        };
        let zero_day = project_day_items(&[], "2026-04-10", "UTC", zero_qh).unwrap();
        assert_eq!(zero_day.quiet_hours.seam_px, 0.0);
        assert!((zero_day.quiet_hours.total_grid_px - 1536.0).abs() < 1e-6);
    }

    #[test]
    fn floating_local_in_dst_gap_and_fold_zero_panic_exact_wall_clock() {
        // Spring forward gap in America/Los_Angeles: 2026-03-08 02:30 (non-existent in local TZ, valid wall clock)
        let gap_event = make_event(
            "gap",
            "Gap Floating",
            TimeMode::FloatingLocal {
                start_local: "2026-03-08T02:30:00".to_string(),
                end_local: "2026-03-08T03:15:00".to_string(),
                origin_tz: Some("America/Los_Angeles".to_string()),
            },
            Buffers::default(),
        );
        let spring = project_day_items(
            &[gap_event],
            "2026-03-08",
            "America/Los_Angeles",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(spring.timed_items.len(), 1);
        assert_eq!(spring.timed_items[0].start_min, 150);
        assert_eq!(spring.timed_items[0].end_min, 195);
        assert_eq!(spring.timed_items[0].start_label, "02:30");
        assert_eq!(spring.timed_items[0].end_label, "03:15");

        // Fall back fold in America/Los_Angeles: 2026-11-01 01:30
        let fold_event = make_event(
            "fold",
            "Fold Floating",
            TimeMode::FloatingLocal {
                start_local: "2026-11-01T01:30:00".to_string(),
                end_local: "2026-11-01T02:15:00".to_string(),
                origin_tz: Some("America/Los_Angeles".to_string()),
            },
            Buffers::default(),
        );
        // FixedUtc crossing the 2am->1am fold: 01:30 PDT (08:30Z) to 01:15 PST (09:15Z)
        let fixed_across_fold = make_event(
            "fold-fixed",
            "Fold Fixed",
            TimeMode::FixedUtc {
                start_utc: "2026-11-01T08:30:00Z".to_string(),
                end_utc: "2026-11-01T09:15:00Z".to_string(),
            },
            Buffers::default(),
        );
        let fall = project_day_items(
            &[fold_event, fixed_across_fold],
            "2026-11-01",
            "America/Los_Angeles",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(fall.timed_items.len(), 2);
        let fixed_item = fall
            .timed_items
            .iter()
            .find(|i| i.item.id == "fold-fixed")
            .unwrap();
        assert!(fixed_item.end_min >= fixed_item.start_min);
        let floating_item = fall
            .timed_items
            .iter()
            .find(|i| i.item.id == "fold")
            .unwrap();
        assert_eq!(floating_item.start_min, 90);
        assert_eq!(floating_item.end_min, 135);
        assert_eq!(floating_item.start_label, "01:30");
        assert_eq!(floating_item.end_label, "02:15");
    }

    #[test]
    fn zero_duration_midnight_clamped_buffers_and_bad_inputs() {
        // Zero-duration events (FixedUtc & FloatingLocal)
        let zero_fixed = make_event(
            "zf",
            "Instant Ping",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T10:00:00Z".to_string(),
                end_utc: "2026-04-10T10:00:00Z".to_string(),
            },
            Buffers::default(),
        );
        let zero_local = make_event(
            "zl",
            "Midnight Ping",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T00:10:00".to_string(),
                end_local: "2026-04-10T00:10:00".to_string(),
                origin_tz: None,
            },
            Buffers {
                prep_min: 15,
                travel_min: 30,
                recovery_min: 0,
            },
        );
        let late_night = make_event(
            "ln",
            "Late Wrap",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T23:30:00".to_string(),
                end_local: "2026-04-10T23:50:00".to_string(),
                origin_tz: None,
            },
            Buffers {
                prep_min: 0,
                travel_min: 0,
                recovery_min: 30,
            },
        );

        let day = project_day_items(
            &[zero_fixed, zero_local, late_night],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(day.timed_items.len(), 3);

        // 00:10 with 30m travel + 15m prep -> clamped to 00:00 (prep clipped completely, travel 0..10)
        assert_eq!(day.timed_items[0].item.id, "zl");
        assert_eq!(day.timed_items[0].effective_start_min, 0);
        assert!(day.timed_items[0].prep_wing.is_none());
        let travel = day.timed_items[0].travel_wing.expect("clamped travel wing");
        assert_eq!(travel.start_min, 0);
        assert_eq!(travel.end_min, 10);
        assert_eq!(travel.duration_min, 10);
        assert_eq!(day.timed_items[0].core_span.duration_min, 0);
        assert_eq!(day.timed_items[0].core_span.height_px, 0.0);

        // 10:00 zero-duration FixedUtc
        assert_eq!(day.timed_items[1].item.id, "zf");
        assert_eq!(day.timed_items[1].core_span.duration_min, 0);

        // 23:50 end with 30m recovery -> clamped to 24:00 (1430..1440)
        assert_eq!(day.timed_items[2].item.id, "ln");
        assert_eq!(day.timed_items[2].effective_end_min, 1440);
        let rec = day.timed_items[2].recovery_wing.expect("clamped recovery wing");
        assert_eq!(rec.start_min, 1430);
        assert_eq!(rec.end_min, 1440);
        assert_eq!(rec.duration_min, 10);

        // Invalid dates & inverted ranges
        let bad_date = project_day_items(&[], "2026-02-30", "UTC", QuietHoursConfig::default())
            .unwrap_err();
        assert!(matches!(bad_date, CoreError::InvalidDate(_)));

        let bad_range = project_range(
            &[],
            "2026-04-12",
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap_err();
        assert!(matches!(bad_range, CoreError::InvalidTimeRange(_)));

        let inverted_fixed = make_event(
            "inv-f",
            "Inverted",
            TimeMode::FixedUtc {
                start_utc: "2026-04-10T12:00:00Z".to_string(),
                end_utc: "2026-04-10T11:00:00Z".to_string(),
            },
            Buffers::default(),
        );
        assert!(matches!(
            project_day_items(
                &[inverted_fixed],
                "2026-04-10",
                "UTC",
                QuietHoursConfig::default()
            )
            .unwrap_err(),
            CoreError::InvalidTimeRange(_)
        ));

        let inverted_local = make_event(
            "inv-l",
            "Inverted",
            TimeMode::FloatingLocal {
                start_local: "2026-04-10T12:00:00".to_string(),
                end_local: "2026-04-10T11:00:00".to_string(),
                origin_tz: None,
            },
            Buffers::default(),
        );
        assert!(matches!(
            project_day_items(
                &[inverted_local],
                "2026-04-10",
                "UTC",
                QuietHoursConfig::default()
            )
            .unwrap_err(),
            CoreError::InvalidTimeRange(_)
        ));
    }
}
