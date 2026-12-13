use std::cmp::Reverse;

use crate::model::ProjectedTimedItem;

/// Computes occupancy interval `[occ_start, occ_end)` for effective-span packing.
///
/// Zero-duration items (`effective_start_min == effective_end_min`) occupy a 1-minute
/// synthetic slot so simultaneous markers are placed in separate columns, while non-zero
/// spans use exact half-open `[effective_start_min, effective_end_min)` intervals so
/// touching adjacency produces zero false-positive overlaps.
fn effective_occupancy(item: &ProjectedTimedItem) -> (u16, u16) {
    let start = item.effective_start_min;
    let end = if item.effective_start_min == item.effective_end_min {
        item.effective_start_min.saturating_add(1)
    } else {
        item.effective_end_min
    };
    (start, end)
}

/// Returns true if two projected timed items overlap on their core `[start_min, end_min)` spans.
fn has_core_overlap(left: &ProjectedTimedItem, right: &ProjectedTimedItem) -> bool {
    let non_zero_overlap = left.start_min < right.end_min && right.start_min < left.end_min;
    let both_zero_same_min = left.start_min == left.end_min
        && right.start_min == right.end_min
        && left.start_min == right.start_min;
    non_zero_overlap || both_zero_same_min
}

/// Returns true if two projected timed items overlap on their effective spans and at least
/// one item's attached buffer wing (prep, travel, or recovery) overlaps the other's effective span.
fn has_buffer_overlap(left: &ProjectedTimedItem, right: &ProjectedTimedItem) -> bool {
    let effective_overlap = left.effective_start_min < right.effective_end_min
        && right.effective_start_min < left.effective_end_min;
    if !effective_overlap {
        return false;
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

    left_pre_overlaps_right
        || left_post_overlaps_right
        || right_pre_overlaps_left
        || right_post_overlaps_left
}

/// Packs overlapping timed items into non-overlapping columns using their effective spans
/// (including prep, travel, and recovery buffers) and annotates core and buffer conflicts.
pub fn pack_day_timed_items(timed_items: &mut [ProjectedTimedItem]) {
    timed_items.sort_by(|a, b| {
        a.effective_start_min
            .cmp(&b.effective_start_min)
            .then_with(|| a.start_min.cmp(&b.start_min))
            .then_with(|| Reverse(a.effective_end_min).cmp(&Reverse(b.effective_end_min)))
            .then_with(|| a.item.id.cmp(&b.item.id))
            .then_with(|| a.occurrence_id.cmp(&b.occurrence_id))
    });

    for item in timed_items.iter_mut() {
        item.column_index = 0;
        item.column_count = 1;
        item.has_core_conflict = false;
        item.has_buffer_conflict = false;
    }

    let len = timed_items.len();
    if len == 0 {
        return;
    }

    // Partition into connected overlap clusters and greedily pack columns within each cluster.
    let mut cluster_start = 0usize;
    while cluster_start < len {
        let (_, mut cluster_max_end) = effective_occupancy(&timed_items[cluster_start]);
        let mut cluster_end = cluster_start + 1;

        while cluster_end < len {
            let (next_occ_start, next_occ_end) = effective_occupancy(&timed_items[cluster_end]);
            if next_occ_start < cluster_max_end {
                cluster_max_end = cluster_max_end.max(next_occ_end);
                cluster_end += 1;
            } else {
                break;
            }
        }

        let mut col_ends: Vec<u16> = Vec::new();
        for item in &mut timed_items[cluster_start..cluster_end] {
            let (occ_start, occ_end) = effective_occupancy(item);
            let assigned = col_ends
                .iter()
                .position(|&col_end| col_end <= occ_start);

            let col_idx = match assigned {
                Some(c) => {
                    col_ends[c] = occ_end;
                    c
                }
                None => {
                    col_ends.push(occ_end);
                    col_ends.len() - 1
                }
            };
            item.column_index = col_idx;
        }

        let total_cols = col_ends.len().max(1);
        for item in &mut timed_items[cluster_start..cluster_end] {
            item.column_count = total_cols;
        }

        cluster_start = cluster_end;
    }

    // Compute accurate core and buffer conflict flags across sorted items.
    for i in 0..len {
        for j in (i + 1)..len {
            let (left, right) = {
                let (head, tail) = timed_items.split_at_mut(j);
                (&mut head[i], &mut tail[0])
            };

            if right.effective_start_min > left.effective_end_min {
                break;
            }

            if has_core_overlap(left, right) {
                left.has_core_conflict = true;
                right.has_core_conflict = true;
            }

            if has_buffer_overlap(left, right) {
                left.has_buffer_conflict = true;
                right.has_buffer_conflict = true;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::pack_day_timed_items;
    use crate::model::{Buffers, CalendarItem, ItemKind, QuietHoursConfig, SyncState, TimeMode};
    use crate::time::project_day_items;

    fn make_event(id: &str, title: &str, start: &str, end: &str, buffers: Buffers) -> CalendarItem {
        CalendarItem {
            id: id.to_string(),
            calendar_id: "local".to_string(),
            external_id: None,
            ical_uid: None,
            kind: ItemKind::Event,
            title: title.to_string(),
            notes: String::new(),
            location: String::new(),
            time_mode: TimeMode::FloatingLocal {
                start_local: format!("2026-04-10T{start}"),
                end_local: format!("2026-04-10T{end}"),
                origin_tz: None,
            },
            buffers,
            rrule: None,
            recurrence_master_id: None,
            original_start_utc: None,
            is_cancelled: false,
            is_completed: false,
            checklist: Vec::new(),
            color_hex: None,
            sync_state: SyncState::LocalOnly,
            import_source: None,
            origin_tz: None,
            recurrence_tz_mode: None,
            alert_lead_min: None,
        }
    }

    #[test]
    fn spec_test_3_buffer_collision_and_exact_adjacency() {
        // Event A: 13:00-14:00 with 15m recovery (effective end 14:15)
        // Event B: 14:30-15:00 with 30m travel (effective start 14:00)
        let ev_a = make_event(
            "ev-a",
            "Design Review",
            "13:00:00",
            "14:00:00",
            Buffers {
                prep_min: 0,
                travel_min: 0,
                recovery_min: 15,
            },
        );
        let ev_b = make_event(
            "ev-b",
            "Dentist",
            "14:30:00",
            "15:00:00",
            Buffers {
                prep_min: 0,
                travel_min: 30,
                recovery_min: 0,
            },
        );

        let day = project_day_items(
            &[ev_b.clone(), ev_a.clone()],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();

        assert_eq!(day.timed_items.len(), 2);
        assert_eq!(day.timed_items[0].item.id, "ev-a");
        assert_eq!(day.timed_items[0].column_index, 0);
        assert_eq!(day.timed_items[0].column_count, 2);
        assert!(!day.timed_items[0].has_core_conflict);
        assert!(day.timed_items[0].has_buffer_conflict);

        assert_eq!(day.timed_items[1].item.id, "ev-b");
        assert_eq!(day.timed_items[1].column_index, 1);
        assert_eq!(day.timed_items[1].column_count, 2);
        assert!(!day.timed_items[1].has_core_conflict);
        assert!(day.timed_items[1].has_buffer_conflict);

        // Case 1 exact adjacency: A has 0m recovery (effective end 14:00), B starts 14:30 with 30m travel (effective start 14:00)
        let ev_a_no_rec = make_event("ev-a", "Design Review", "13:00:00", "14:00:00", Buffers::default());
        let adj1 = project_day_items(
            &[ev_a_no_rec, ev_b],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        for item in &adj1.timed_items {
            assert_eq!(item.column_count, 1);
            assert_eq!(item.column_index, 0);
            assert!(!item.has_buffer_conflict);
            assert!(!item.has_core_conflict);
        }

        // Case 2 exact adjacency: A has 15m recovery (effective end 14:15), B starts 14:45 with 30m travel (effective start 14:15)
        let ev_b_later = make_event(
            "ev-b2",
            "Dentist Later",
            "14:45:00",
            "15:15:00",
            Buffers {
                prep_min: 0,
                travel_min: 30,
                recovery_min: 0,
            },
        );
        let adj2 = project_day_items(
            &[ev_a, ev_b_later],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        for item in &adj2.timed_items {
            assert_eq!(item.column_count, 1);
            assert_eq!(item.column_index, 0);
            assert!(!item.has_buffer_conflict);
            assert!(!item.has_core_conflict);
        }
    }

    #[test]
    fn multi_column_three_way_overlap_and_disjoint_clusters() {
        // Cluster 1: 3 overlapping events at 09:00..11:00
        // c1: 09:00..11:00 (long)
        // c2: 09:30..10:15 (short)
        // c3: 09:45..10:45
        // c4: 10:15..11:00 (reuses c2's column 1!)
        let c1 = make_event("c1", "Workshop", "09:00:00", "11:00:00", Buffers::default());
        let c2 = make_event("c2", "Standup", "09:30:00", "10:15:00", Buffers::default());
        let c3 = make_event("c3", "1:1", "09:45:00", "10:45:00", Buffers::default());
        let c4 = make_event("c4", "Sync", "10:15:00", "11:00:00", Buffers::default());

        // Cluster 2 (disjoint): 16:00..17:00
        let d1 = make_event("d1", "Evening Review", "16:00:00", "17:00:00", Buffers::default());

        let day = project_day_items(
            &[d1, c4, c3, c2, c1],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();

        assert_eq!(day.timed_items.len(), 5);
        // c1 -> col 0, count 3
        assert_eq!(day.timed_items[0].item.id, "c1");
        assert_eq!(day.timed_items[0].column_index, 0);
        assert_eq!(day.timed_items[0].column_count, 3);
        assert!(day.timed_items[0].has_core_conflict);
        assert!(!day.timed_items[0].has_buffer_conflict);

        // c2 -> col 1, count 3
        assert_eq!(day.timed_items[1].item.id, "c2");
        assert_eq!(day.timed_items[1].column_index, 1);
        assert_eq!(day.timed_items[1].column_count, 3);

        // c3 -> col 2, count 3
        assert_eq!(day.timed_items[2].item.id, "c3");
        assert_eq!(day.timed_items[2].column_index, 2);
        assert_eq!(day.timed_items[2].column_count, 3);

        // c4 -> reuses col 1, count 3
        assert_eq!(day.timed_items[3].item.id, "c4");
        assert_eq!(day.timed_items[3].column_index, 1);
        assert_eq!(day.timed_items[3].column_count, 3);

        // d1 -> separate cluster, col 0, count 1, no conflicts
        assert_eq!(day.timed_items[4].item.id, "d1");
        assert_eq!(day.timed_items[4].column_index, 0);
        assert_eq!(day.timed_items[4].column_count, 1);
        assert!(!day.timed_items[4].has_core_conflict);
        assert!(!day.timed_items[4].has_buffer_conflict);
    }

    #[test]
    fn simultaneous_zero_duration_items_pack_into_distinct_columns() {
        let z1 = make_event("z1", "Ping 1", "12:00:00", "12:00:00", Buffers::default());
        let z2 = make_event("z2", "Ping 2", "12:00:00", "12:00:00", Buffers::default());
        let after = make_event("a1", "Touch", "12:01:00", "12:30:00", Buffers::default());

        let day = project_day_items(
            &[z2, z1, after],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();

        assert_eq!(day.timed_items[0].item.id, "z1");
        assert_eq!(day.timed_items[0].column_index, 0);
        assert_eq!(day.timed_items[0].column_count, 2);
        assert!(day.timed_items[0].has_core_conflict);

        assert_eq!(day.timed_items[1].item.id, "z2");
        assert_eq!(day.timed_items[1].column_index, 1);
        assert_eq!(day.timed_items[1].column_count, 2);
        assert!(day.timed_items[1].has_core_conflict);

        assert_eq!(day.timed_items[2].item.id, "a1");
        assert_eq!(day.timed_items[2].column_index, 0);
        assert_eq!(day.timed_items[2].column_count, 1);
        assert!(!day.timed_items[2].has_core_conflict);

        let mut empty = Vec::new();
        pack_day_timed_items(&mut empty);
        assert!(empty.is_empty());
    }

    #[test]
    fn qa_chained_buffer_collisions_reuse_column_and_boundary_zero_duration() {
        // 3-event chain:
        // A: 09:00..10:00 (540..600) + 30m recovery -> eff 540..630
        // B: 10:30..11:30 (630..690) + 15m travel (615..630) + 30m recovery (690..720) -> eff 615..720
        //    (A's recovery overlaps B's travel)
        // C: 11:50..12:30 (710..750) + 15m prep (695..710) -> eff 695..750
        //    (B's recovery overlaps C's prep; A and C do NOT overlap -> C reuses col 0!)
        let ev_a = make_event(
            "chain-a",
            "Event A",
            "09:00:00",
            "10:00:00",
            Buffers {
                prep_min: 0,
                travel_min: 0,
                recovery_min: 30,
            },
        );
        let ev_b = make_event(
            "chain-b",
            "Event B",
            "10:30:00",
            "11:30:00",
            Buffers {
                prep_min: 0,
                travel_min: 15,
                recovery_min: 30,
            },
        );
        let ev_c = make_event(
            "chain-c",
            "Event C",
            "11:50:00",
            "12:30:00",
            Buffers {
                prep_min: 15,
                travel_min: 0,
                recovery_min: 0,
            },
        );

        let day = project_day_items(
            &[ev_c, ev_a.clone(), ev_b],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(day.timed_items.len(), 3);
        assert_eq!(day.timed_items[0].item.id, "chain-a");
        assert_eq!(day.timed_items[0].column_index, 0);
        assert_eq!(day.timed_items[0].column_count, 2);
        assert!(day.timed_items[0].has_buffer_conflict);
        assert!(!day.timed_items[0].has_core_conflict);

        assert_eq!(day.timed_items[1].item.id, "chain-b");
        assert_eq!(day.timed_items[1].column_index, 1);
        assert_eq!(day.timed_items[1].column_count, 2);
        assert!(day.timed_items[1].has_buffer_conflict);
        assert!(!day.timed_items[1].has_core_conflict);

        assert_eq!(day.timed_items[2].item.id, "chain-c");
        assert_eq!(day.timed_items[2].column_index, 0);
        assert_eq!(day.timed_items[2].column_count, 2);
        assert!(day.timed_items[2].has_buffer_conflict);
        assert!(!day.timed_items[2].has_core_conflict);

        // Simultaneous zero-duration items at 00:00 (0) and 23:59 (1439) via project_day_items
        let z0_a = make_event("z0-a", "Midnight A", "00:00:00", "00:00:00", Buffers::default());
        let z0_b = make_event("z0-b", "Midnight B", "00:00:00", "00:00:00", Buffers::default());
        let z2359_a = make_event("z2359-a", "End A", "23:59:00", "23:59:00", Buffers::default());
        let z2359_b = make_event("z2359-b", "End B", "23:59:00", "23:59:00", Buffers::default());

        let boundary_day = project_day_items(
            &[z2359_b, z0_b, z0_a, z2359_a],
            "2026-04-10",
            "UTC",
            QuietHoursConfig::default(),
        )
        .unwrap();
        assert_eq!(boundary_day.timed_items.len(), 4);
        assert_eq!(boundary_day.timed_items[0].start_min, 0);
        assert_eq!(boundary_day.timed_items[0].column_index, 0);
        assert_eq!(boundary_day.timed_items[0].column_count, 2);
        assert!(boundary_day.timed_items[0].has_core_conflict);
        assert_eq!(boundary_day.timed_items[1].start_min, 0);
        assert_eq!(boundary_day.timed_items[1].column_index, 1);
        assert_eq!(boundary_day.timed_items[1].column_count, 2);
        assert!(boundary_day.timed_items[1].has_core_conflict);

        assert_eq!(boundary_day.timed_items[2].start_min, 1439);
        assert_eq!(boundary_day.timed_items[2].column_index, 0);
        assert_eq!(boundary_day.timed_items[2].column_count, 2);
        assert!(boundary_day.timed_items[2].has_core_conflict);
        assert_eq!(boundary_day.timed_items[3].start_min, 1439);
        assert_eq!(boundary_day.timed_items[3].column_index, 1);
        assert_eq!(boundary_day.timed_items[3].column_count, 2);
        assert!(boundary_day.timed_items[3].has_core_conflict);

        // Simultaneous zero-duration items directly at 24:00 (1440) via pack_day_timed_items
        let mut at_1440 = vec![
            boundary_day.timed_items[2].clone(),
            boundary_day.timed_items[3].clone(),
        ];
        for item in &mut at_1440 {
            item.start_min = 1440;
            item.end_min = 1440;
            item.effective_start_min = 1440;
            item.effective_end_min = 1440;
        }
        pack_day_timed_items(&mut at_1440);
        assert_eq!(at_1440[0].column_index, 0);
        assert_eq!(at_1440[0].column_count, 2);
        assert!(at_1440[0].has_core_conflict);
        assert_eq!(at_1440[1].column_index, 1);
        assert_eq!(at_1440[1].column_count, 2);
        assert!(at_1440[1].has_core_conflict);
    }
}
