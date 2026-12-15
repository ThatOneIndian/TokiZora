# TokiZora — Feature & Enhancement Plan

> **Architecture Principles:** Local-first, offline-capable by default, zero unnecessary external APIs, and user-controlled flexibility (no forced auto-scheduling or cluttered UI).

---

## Phase 1: Sky, Atmosphere & Visual Clarity

### 1. Golden Hour, Blue Hour & Astronomical Twilight — **done 2026-12-14**
* **Goal:** Extend the planned moon phases and sunrise/sunset times with full solar elevation math to turn the calendar into a practical planning layer for outdoor outings, runs, and photography.
* **Implementation:**
  * Compute solar depression/elevation angles locally using the user's latitude/longitude (NOAA/Jean Meeus solar position equations—no external API required):
    * **Golden Hour:** Sun between $+6^\circ$ and $-4^\circ$ (or $+6^\circ$ to $0^\circ$ depending on preference).
    * **Blue Hour:** Sun between $-4^\circ$ and $-6^\circ$.
    * **Astronomical Twilight:** Sun between $-12^\circ$ and $-18^\circ$.
  * Surface as subtle timeline markers, an expandable "Sky" pill in the day header, or an optional overlay layer.

### 2. Dynamic Sky Timeline — **done 2026-12-14**
* **Goal:** Replace a purely static theme toggle with an optional live-shifting day timeline that reflects real local solar position.
* **Implementation:**
  * Interpolate the timeline background gradient and/or "now" indicator subtly between the existing **Asazora** (morning/day) and **Yozora** (night) palettes across dawn, midday, sunset, and night.
  * Tie transitions directly to the local solar elevation math from Feature #1.
  * Include a setting to lock to static Asazora, static Yozora, or Dynamic Sky.

### 3. Collapsible All-Day Drawer — **done 2026-12-14**
* **Goal:** Prevent multi-day trips, holidays, and birthdays from crowding out the main timeline in day and week views.
* **Implementation:**
  * Display up to 2–3 all-day pills by default at the top of the grid.
  * Auto-collapse overflow into a compact `+N more` toggle pill that expands inline on tap/click.
  * Prioritize pinned Trip Mode banners (see Feature #10) at the top of the drawer.

### 4. Dated "Tentative / Soft Hold" State — **done 2026-12-14**
* **Goal:** Complement undated TBD drafts by allowing dated events to hold a time slot without looking locked in.
* **Implementation:**
  * Add a `status` flag (`confirmed` | `tentative`) to events.
  * Render tentative events with a dashed border, muted opacity, and a subtle `?` or soft-hold badge.
  * Still count the slot as occupied for conflict warnings so users don't accidentally double-book, while making it visually obvious the plan is flexible.

### 5. Visual De-emphasis for Recurring Events *(Opt-In)* — **done 2026-12-14**
* **Goal:** Reduce visual exhaustion across busy weeks by letting one-off appointments stand out against daily routines and weekly standups.
* **Implementation:**
  * Add a user-configurable toggle in Settings (and/or a quick view filter): **"Soften recurring events"**.
  * When enabled, recurring series render with lower contrast, lighter borders, or muted fill compared to single-instance events.
  * Ensure this styling stays visually distinct from the dashed **Tentative / Soft Hold** state.

---

## Phase 2: Flexible Time, Tasks & Alerts

### 6. "Running Late" Cascade — **done 2026-12-14**
* **Goal:** Expand the existing Running Late feature with a one-tap ripple that gracefully shifts flexible blocks without breaking hard commitments.
* **Implementation:**
  * Add an `immovable` / `hard` vs. `flexible` flag to personal blocks and tasks (defaulting external invites/appointments to `hard`).
  * Provide a one-tap **"+15m"** or **"+30m"** ripple action from the Running Late control.
  * Push subsequent `flexible` blocks forward in sequence, automatically stopping when a `hard` appointment (or its existing pre-event travel/buffer block) is reached, and surface a brief summary of what shifted.

### 7. "After Completion" Repeats & Annual Counters — **done 2026-12-14**
* **Goal:** Support real-world maintenance tasks and milestone tracking without manual math.
* **Implementation:**
  * **After-Completion Recurrence:** Add a recurrence mode (`from_completion`) alongside fixed schedules—e.g., *"14 days after I mark this done"*—which generates the next instance only upon completion.
  * **Annual Counters:** Allow an optional `start_year` field on annual recurring events (birthdays, anniversaries, milestones) to automatically compute and render ordinal labels (e.g., *"25th Birthday"*, *"3rd Anniversary"*).

### 8. Unscheduled "This Week / This Month" Task Buckets — **done 2026-12-14**
* **Goal:** Give users a paper-planner style tray for tasks that need to happen *eventually* this week or month without forcing them onto brittle timestamps.
* **Implementation:**
  * Add a collapsible side/bottom tray with **This Week** and **This Month** buckets alongside undated TBD drafts.
  * Support drag-and-drop (or quick-schedule) from the bucket directly onto open timeline gaps when the user is ready.
  * Integrate smoothly with **After Completion** repeats so flexible tasks can land in a weekly bucket instead of a specific hour.

### 9. Urgent / Alarm-Style Alerts — **done 2026-12-14**
* **Goal:** Eliminate the need to set separate phone alarms for critical appointments.
* **Implementation:**
  * Add an alert tier per event: `standard` (default notification) vs. `urgent / alarm`.
  * Use native platform alarm/critical notification APIs (e.g., exact alarms / full-screen intent on Android, Time Sensitive / Critical alerts on iOS, persistent sound/modal on desktop) with a clear snooze/dismiss action.

---

## Phase 3: Travel, Life Logging & Macro Planning

### 10. Trip Mode Containers — **done 2026-12-14**
* **Goal:** Upgrade "trips as day plans" into a dedicated multi-day wrapper that handles lodging, cross-timezone transit, and offline sharing.
* **Implementation:**
  * **Container Object:** Group linked events (flights, trains, hotels, activities) under a single Trip record with start/end dates and destination timezone(s).
  * **Pinned Lodging Banners:** Pin hotel check-in/out and stay info to the top of each day within the trip range.
  * **Split-Timezone Transit Blocks:** Render flights/trains with departure time in origin timezone and arrival time in destination timezone cleanly on the card without distorting the timeline.
  * **Offline Export:** Generate a clean, shareable plain-text or Markdown itinerary for travel companions who don't use TokiZora.

### 11. Lightweight "Day Notes" / Non-Appointment Pins — **done 2026-12-14**
* **Goal:** Let users log brief life milestones (*"car battery replaced"*, *"started new meds"*, *"caught a cold"*) without creating fake all-day events.
* **Implementation:**
  * Store Day Notes as lightweight date-keyed entries separate from timed/all-day events.
  * Display as a compact, subtle note indicator or collapsible strip on the day view so the **all-day drawer** stays uncluttered.
  * Index Day Notes in search so they power **Reverse Search** (Feature #12).

### 12. "When Did I Last...?" Reverse Search — **done 2026-12-14**
* **Goal:** Turn calendar history into a practical, instant life log.
* **Implementation:**
  * When searching, split results into **Most Recent Past** (pinned at the top) and **Upcoming**.
  * Display relative time + exact date for past matches (e.g., searching `"dentist"` or `"oil change"` surfaces *"4 months ago — Aug 12"* immediately).
  * Search across events, completed tasks, and **Day Notes**.

### 13. 12-Month / Macro Year View — **done 2026-12-14**
* **Goal:** Support long-term planning without clicking month-by-month.
* **Implementation:**
  * Provide a scrollable or grid 12-month overview showing multi-day bars for **Trip Mode containers**, holidays, and major deadlines.
  * Color-code density or highlight specific categories/tags for quick visual scanning.
  * Tap any month or day to jump directly into the detailed view.

---

## Phase 4: Power Utilities, Insights & Data Safety

### 14. One-Tap Event Duplication & Local Templates — **done 2026-12-14**
* **Goal:** Speed up entry for follow-up visits, irregular shifts, and repeatable routines.
* **Implementation:**
  * **Duplicate Action:** Add a one-tap *"Duplicate to…"* option in the event detail sheet/context menu to clone an event onto a new date/time.
  * **Local Templates:** Let users save reusable templates in SQLite storing preset title, duration, category/color, buffer settings, and alert tier.

### 15. 30-Day Trash Bin — **done 2026-12-14**
* **Goal:** Complement full backup/restore snapshots with granular, single-item recovery.
* **Implementation:**
  * Soft-delete events, recurring series, and Day Notes by setting a `deleted_at` timestamp instead of immediately purging rows.
  * Provide a **Trash** view where users can restore individual items or entire recurring series, or empty trash manually.
  * Run a lightweight local cleanup job on app launch to permanently purge items older than 30 days.

### 16. Local Time-Spent Insights *(Optional View)* — **done 2026-12-14**
* **Goal:** Offer lightweight time-allocation awareness without requiring a separate time-tracking app or adding pressure to the main calendar.
* **Implementation:**
  * Keep tucked away in an opt-in **Insights** tab (hidden if disabled in settings).
  * Compute weekly/monthly breakdowns locally from SQLite event durations and categories/tags—zero telemetry or cloud processing.

### 17. Visual Multi-Calendar Deduplication — **done 2026-12-14**
* **Goal:** Keep the grid clean when users sync multiple accounts (e.g., work + personal + shared) that contain copies of the same invite.
* **Implementation:**
  * Perform read-only visual merging on the client when events across synced calendars share matching `UID`s (or identical start/end times and normalized titles).
  * Render merged events as a single card with dual-color stripes/badges indicating which calendars they belong to, with an option to expand/inspect individual source copies.