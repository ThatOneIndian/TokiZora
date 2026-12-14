//! The same event in several calendars, shown once. Nothing stored changes.

use crate::busy::{busy_level, busy_minutes};
use crate::engine::{TokizoraEngine, DEVICE_PREFIX};
use crate::holidays::{is_holiday_calendar, HolidayCountry};
use crate::layout::pack_day_timed_items;
use crate::model::{CalendarItem, ItemCopy, LayerRole, ProjectedDay, QuietHoursConfig, TimeMode};

fn plain(title: &str) -> String {
    let words: Vec<String> = title
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_lowercase)
        .collect();
    words.join(" ")
}

impl TokizoraEngine {
    /// Own calendars come first, then what else can be changed, each in the order of the list.
    fn copy_rank(&self, item: &CalendarItem) -> (u8, usize) {
        let kind = match self.layer(&item.calendar_id) {
            Some(l) if !l.is_writable() => 2,
            _ if is_holiday_calendar(&item.calendar_id) => 2,
            _ if item.calendar_id.starts_with(DEVICE_PREFIX) => 1,
            _ => 0,
        };
        (kind, self.stored_layers().iter().position(|l| l.id == item.calendar_id).map_or(0, |at| at + 1))
    }

    /// Which entries of a list are shown. `when` is an entry's start and end in a form that can be
    /// compared. Copies share the start and the invitation's id, or the title and both times, and are
    /// in different calendars.
    fn merged<T>(&self, list: Vec<T>, item: impl Fn(&mut T) -> &mut CalendarItem, when: impl Fn(&T) -> (String, String)) -> Vec<T> {
        let mut shown: Vec<(T, (String, String), Vec<CalendarItem>)> = Vec::with_capacity(list.len());
        for mut one in list {
            let at = when(&one);
            let own = item(&mut one).clone();
            let is_busy = self.role_of(&own.calendar_id) == Some(LayerRole::FreeBusy);
            let title = plain(&own.title);
            let same = shown.iter_mut().find(|(_, other_at, others)| {
                let first = &others[0];
                let by_id = own.ical_uid.is_some() && own.ical_uid == first.ical_uid && at.0 == other_at.0;
                let by_text = !title.is_empty() && at == *other_at && title == plain(&first.title);
                !is_busy
                    && (by_id || by_text)
                    && self.role_of(&first.calendar_id) != Some(LayerRole::FreeBusy)
                    && others.iter().all(|o| o.calendar_id != own.calendar_id)
            });
            match same {
                Some((kept, kept_at, others)) => {
                    if self.copy_rank(&own) < self.copy_rank(item(kept)) {
                        (*kept, *kept_at) = (one, at);
                    }
                    others.push(own);
                }
                None => shown.push((one, at, vec![own])),
            }
        }
        shown
            .into_iter()
            .map(|(mut kept, _, others)| {
                let kept_item = item(&mut kept);
                let copies = others.iter().filter(|o| o.id != kept_item.id).map(|o| self.copy_of(o)).collect();
                kept_item.copies = copies;
                kept
            })
            .collect()
    }

    fn copy_of(&self, item: &CalendarItem) -> ItemCopy {
        let layer = self.layer(&item.calendar_id);
        ItemCopy {
            item_id: item.id.clone(),
            calendar_id: item.calendar_id.clone(),
            calendar_name: layer
                .map(|l| l.name.clone())
                .or_else(|| HolidayCountry::named(&item.calendar_id).map(str::to_string))
                .unwrap_or_else(|| item.calendar_id.clone()),
            color_hex: layer.and_then(|l| l.effective_color()).map(str::to_string).or_else(|| item.color_hex.clone()),
        }
    }

    /// Items of any kind, each already an occurrence.
    pub(crate) fn merge_items(&self, items: Vec<CalendarItem>) -> Vec<CalendarItem> {
        if self.preferences().show_every_copy {
            return items;
        }
        self.merged(items, |i| i, |i| times(&i.time_mode))
    }

    pub(crate) fn merge_day(&self, day: &mut ProjectedDay, quiet: &QuietHoursConfig) {
        if self.preferences().show_every_copy {
            return;
        }
        let before = day.timed_items.len();
        day.all_day_items = self.merge_items(std::mem::take(&mut day.all_day_items));
        day.context_ribbons = self.merge_items(std::mem::take(&mut day.context_ribbons));
        let timed = std::mem::take(&mut day.timed_items);
        day.timed_items = self.merged(timed, |t| &mut t.item, |t| (t.start_min.to_string(), t.end_min.to_string()));
        if day.timed_items.len() == before {
            return;
        }
        pack_day_timed_items(&mut day.timed_items);
        day.busy_min = busy_minutes(&day.timed_items, quiet);
        day.busy_level = busy_level(day.busy_min);
        let (from, to) = (day.quiet_hours.start_min, day.quiet_hours.end_min);
        day.quiet_hours.hidden_item_count =
            day.timed_items.iter().filter(|t| t.start_min < to && t.end_min.max(t.start_min + 1) > from).count();
    }
}

fn times(mode: &TimeMode) -> (String, String) {
    let instant = |s: &str| s.parse::<jiff::Timestamp>().map_or_else(|_| s.to_string(), |t| t.to_string());
    match mode {
        TimeMode::FixedUtc { start_utc, end_utc } => (instant(start_utc), instant(end_utc)),
        TimeMode::FloatingLocal { start_local, end_local, .. } => (start_local.clone(), end_local.clone()),
        TimeMode::AllDay { start_date, end_date } => (start_date.clone(), end_date.clone()),
        TimeMode::Unscheduled => (String::new(), String::new()),
    }
}
