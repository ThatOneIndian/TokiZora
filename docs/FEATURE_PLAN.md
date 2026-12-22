# Tokizora (`時空`) — Feature Plan (`docs/FEATURE_PLAN.md`)

> Written 2026-12-13 from a review of the repo at `67c6683` and a survey of about 20 calendar apps (Google, Apple, Outlook, Fantastical, Notion Calendar, TimeTree, Howbout, Structured, Amie, Morgen, Reclaim, Motion, Sunsama, Akiflow, Vimcal, HEY, Timepage, Proton, Cal.com, Cozi/Skylight, Jorte). Research doc: https://claude.ai/artifact/HvPpawYJWrqvSSLzoViiWs
>
> This file is the backlog of **new features**. `ROADMAP.md` stays the record of what is done and of engineering follow-ups. Work top to bottom.

## How to use this file

- Logic goes in `tokizora-core` behind a new `EngineRequest` or `Command`, so the web, Mac, iPhone and Android apps stay thin and agree (CLAUDE.md invariants 1 and 2).
- A new `CalendarItem` or preference field must be mirrored in `Models.swift` and `Models.kt`; the field-survival tests catch misses.
- New features are calm and off by default where they need a permission: no badges, no streaks, copy in the BRAND.md voice.
- When an item ships: move it to `ROADMAP.md` section 1, update `SPEC.md` and the platform docs, and run the CLAUDE.md verification list.
- Sizes are for one developer: **S** = days, **M** = 1–3 weeks, **L** = a month or more.
- **Decision** marks an item that needs Darshan's answer first. The recommended answer is written down so work can start once he agrees.

## 0. Already built — do not rebuild

Measured against the apps surveyed, Tokizora already has: natural-language Quick Add (English) with repeats, spans, places and buffers; fixed vs floating time and a companion zone; Find a time across two zones; prep, travel and recovery buffers with demo travel estimates; Running late, also from phone alerts; trips as day-by-day plans; tasks, TBD drafts and checklists; Day, Week (web and Mac) and Month views with title pills; agenda and month widgets on both phones; per-event alerts that count from travel; the phone's own calendars, read-only; `.ics` import and export carrying Tokizora's extras (`X-TOKIZORA-ITEM`); undo and redo; search; duplicate; the Mac menu-bar agenda and system-wide Quick Add; an offline web app.

Everything below is what competitors have and Tokizora lacks, filtered for a calm, local-first app.

## 0.5 Housekeeping — do first (S) — done 2026-12-13

1. **`AGENTS.md` contradicts `CLAUDE.md`.** It still says not to scaffold Xcode, Android or UniFFI projects and lists five build-now items instead of eight. Tools that read `AGENTS.md` (Codex and others) will refuse or undo phone work. Replace it with the current `CLAUDE.md` text, or a one-line pointer to it.
2. **`SPEC.md` sections 1 and 2 are out of date.** The table still marks Desktop as "document only" and iOS as blueprint; the layout tree lacks `apps/ios`, `apps/android`, `apps/desktop`, `crates/tokizora-uniffi` and the newer core files (`alerts.rs`, `find_time.rs`, `series.rs`, `search.rs`, `trip.rs`, `travel.rs`, `ics_export.rs`). Refresh them so a new session reads the right map.
3. **CI** (ROADMAP item 9) before the work below multiplies across four apps: GitHub Actions running `cargo test --workspace`, clippy, the WASM Node test and the web Vitest suite on every push. A macOS job for `test:ios` can follow.

## 1. Before a public release

### 1.1 Automatic backup and restore — M — **done 2026-12-13**

**Why.** Nothing syncs yet, and Android deliberately leaves the calendar out of cloud backup (`res/xml/backup.xml`). A lost or reset phone loses everything unless the user remembered to export. Silent sync failures and data loss are the most common one-star complaints in the apps reviewed.

**What.**
- Core: `exportBackup` and `restoreBackup` requests built on `ExportSnapshot`: versioned, with a summary (item and calendar counts, date range) shown before a restore. A restore keeps the replaced data as a file, like the web's `tokizora.v1.snapshot.backup.<ms>`.
- iPhone: a folder the user picks in Files (iCloud Drive works), kept as a security-scoped bookmark; a copy weekly and after large imports; "Back up now" and "Restore…" in Settings.
- Android: the same with a folder from `ACTION_OPEN_DOCUMENT_TREE`, scheduled with the existing alarm code, no new dependency, still no internet permission.
- Mac: a daily copy next to the SQLite store (keep 14) and an optional chosen folder.
- Web: a gentle monthly reminder to download a backup; no automatic downloads.

**Done when.** A backup from any app restores on any other with every field intact (a core round-trip test plus both phone field-survival tests), and a restore asks first and keeps the old data.

### 1.2 Week start and clock style — S — **done 2026-12-13**

**Why.** Month view is fixed Monday-first. Most US calendars and many Japanese ones start on Sunday, and a calendar that disagrees with the wall calendar feels wrong every day.

**What.** A `weekStart` preference (Sunday, Monday or Saturday; default from the device locale) in engine preferences, used by month projection, the web Week view, both widgets, Find a time and Quick Add's "next week". Check every app follows the system 12/24-hour setting.

**Done when.** Month, week, widgets and "next week" agree for each start day, with core tests and one UI test per phone.

### 1.3 Built-in holidays, offline — M — **done 2026-12-13**

**Why.** People expect holidays without setting anything up (Google, Jorte). The web and Mac apps have no phone calendars to borrow them from, and Tokizora's identity is Japanese.

**What.** `holidays.rs` in core computes holidays by rule, with no download:
- Japan: fixed days, Happy Monday days, the spring and autumn equinox days by the standard formula, 振替休日 (substitute holidays) and 国民の休日 (citizens' holidays).
- United States: federal holidays with their observed days.

They appear as read-only virtual calendars, "Holidays · Japan" and "Holidays · United States", switched on in Calendars, and are treated like the phone's calendars: never saved, exported, alerted or used for travel. Japanese holidays show the Japanese name under the English one.

**Done when.** Tests match the official lists for 2024–2027 (Cabinet Office for Japan, OPM for the US). The equinox days are announced a year ahead, so note the formula's range in the code. More countries are a later data question.

### 1.4 First-run setup — S — **done 2026-12-13**

**Why.** Alerts, the phone's calendars and automatic travel are all off by default, so new users never meet Tokizora's best features. The brand rules out loud onboarding, so keep it to one calm sheet.

**What.** On first open: theme, week start, holidays country, "Show your phone's calendars?" and "Alert me before events?", each skippable and all in Settings later.

**Done when.** It shows once per install and never again after being skipped; one UI test per phone.

### 1.5 Real-device check — process

Both phone apps have only run in simulators. Before release, use TestFlight and an internal Play track to check alerts, widgets, the phone's calendars and dragging on real phones (ROADMAP section 4).

## 2. First updates — high value, small or medium

### 2.1 Copy free times as text — S — **done 2026-12-14**

**Why.** Most plans are made in a chat, not through booking links; Vimcal's "copy availability" is its most praised feature, and it costs little here because Find a time exists.
**What.** A Copy button on Find a time results. A core request `formatSlots` returns one line per slot, e.g. `Tue 16 Dec · 2:00–3:30 pm PT (Wed 7:00–8:30 am JST)`, adding the companion zone when one is set.
**Done when.** The copied text matches core tests in one and two zones, on every app.

### 2.2 Default alert per calendar — S — **done 2026-12-14**

**Why.** Work meetings and birthdays need different notice; Fantastical sets default alerts per calendar.
**What.** An optional `alertLeadMin` on a calendar (layer); `alerts.rs` uses item, then calendar, then the app setting.
**Done when.** Alert tests cover all three levels.

### 2.3 Countdowns — S — **done 2026-12-14**

**Why.** HEY and Jorte have them, Tokizora already has trips, and people count down to trips.
**What.** A `countdown` flag on any item (on by default for trips); a small and lock-screen widget ("12 days · Japan trip"); trips show "in 12 days".
**Done when.** Widgets update at midnight; tests cover all-day, floating and past items.

### 2.4 Busy shading in Month — S — **done 2026-12-14**

**Why.** Timepage's month heatmap shows free days at a glance. Tokizora's pills say what is on a day; shading says how full it is, without adding mystery dots.
**What.** `ProjectRange` returns busy minutes within waking hours per day; month cells and the month widget tint their background in `goldSoft` at three levels. A switch turns it off.
**Done when.** Core tests for the levels; checked in both themes for contrast.

### 2.5 Phone capture shortcuts — M — **done 2026-12-14**

**Why.** On a phone, how fast Quick Add opens decides whether people use it.
**What.**
- iPhone: App Intents (Add with text, Show today, Running late), which also give Siri, Shortcuts and Spotlight; a Control Center control and Action Button entry (iOS 18 `ControlWidget`) that opens Quick Add; a Share extension that sends selected text or a link into Quick Add for review; ticking tasks off from the agenda widget (interactive widget).
- Android: a Quick Settings tile, app shortcuts on a long press of the icon, and a share target for text.
**Done when.** Each entry point opens Quick Add filled in, and nothing is added without the user confirming.

### 2.6 Templates — M — **done 2026-12-14**

**Why.** Recurring kinds of plans (gym, class, shifts) carry the same length, calendar, buffers, alert and checklist; Fantastical has event and task templates.
**What.** `ItemTemplate` in the snapshot (title, duration, kind, calendar, buffers, alert, checklist, time mode). "Save as template" in the form; templates as chips in Quick Add, and `/name` applies one while the rest of the text is parsed as usual.
**Done when.** A template plus Quick Add text is one undo step, and templates survive export and backup.

### 2.7 Week view on phones and an agenda list — M — **done 2026-12-14**

**Why.** The phones have Day and Month only, while the web has Week. Apple's landscape week and Fantastical's scrolling list are what people reach for to see "this week".
**What.** A 3-day and week view (landscape, or a switch) reusing the day timeline, and an agenda list of upcoming items like the widget. iPad and tablet layouts are a separate later item.
**Done when.** Dragging, resizing and Running late work in the new views.

### 2.8 Scan an image to an event — M — **done 2026-12-14**

**Why.** Apple added screenshot-to-event in iOS 26 and flyer scanning in iOS 27, and TimeTree scans images. School and event flyers are common.
**What.** Pick or share a photo; recognise its text on the device (Vision on iPhone; on Android, ML Kit's bundled model, which adds a dependency, so do iPhone first); a new core request `findEventsInText` finds dates, times and places in a block of text, reusing `nlp.rs`, and returns drafts to review. Everything stays on the device, so Android's no-internet rule holds.
**Done when.** Core tests on sample flyer texts give the right drafts, and nothing is saved without review.

### 2.9 Moon and sun — S — **done 2026-12-14**

**Why.** It fits 時空 and the star motifs, and no mainstream calendar does it well.
**What.** Core computes the moon phase for each day and sunrise and sunset for a chosen city (a picker; no GPS, no network). Shown small in Day and Month headers, optionally in widgets. Off by default.
**Done when.** Within a minute of published times for a few cities in tests.

### 2.10 Real travel times on the iPhone — M — **done 2026-12-14**

**Why.** Travel estimates are demo values everywhere. Apple MapKit's ETA runs on the device, needs no API key and no billing decision.
**What.** An `apple_mapkit` provider on iOS behind the existing `TravelTimeProvider` contract (TRAVEL.md section 6); the "(demo)" label goes away where it is used. Android, web and Mac still wait for the Google Routes decision (ROADMAP item 4).

## 3. Your calendar on every device (sync) — L — **Decision**

**Why.** Each app keeps its own data. Someone with Tokizora on an iPhone and a Mac sees two different calendars, joined only by exporting `.ics` files. This is the largest gap against every app surveyed, and the shared calendars already modelled on web and Mac depend on it.

Two paths, which can both happen:
- **A. Tokizora-to-Tokizora sync** through a Hoshizora account and Supabase, per SYNC.md (the outbox, the 5-second grace window and schema `0001`–`0003` exist). Carries everything (buffers, floating time, checklists, calendars) to all four apps and unlocks shared calendars and invites. Costs: sign-in, a privacy policy, server cost, and network access for the Android app.
- **B. Writing to the phone's calendars** (EventKit and CalendarContract), so Tokizora events land in the user's Google, iCloud or Exchange calendar. No server or OAuth, and it works with everyone else's calendars. But it is phones only, and Tokizora's extras stay on that phone.

**Recommendation.** A first, opt-in and off by default, because four apps that do not share data do not feel like one product. Then B, for people who live in Google Calendar. Direct Google and Microsoft adapters last. Consider encrypting item details on the device so the server sees only ids, times and revisions (Proton's model): it fits the local-first promise and is much cheaper to decide now than later.

This lifts CLAUDE.md's "do not wire live Supabase/OAuth yet" rule, so update CLAUDE.md when the decision is made. After A: shared calendars by link (the web and Mac model, plus the phones), subscriptions to `.ics` URLs (`calendar_subscriptions`) and invites.

## 4. Later

- **Plan the day, close the day — M.** A short morning sheet (pick from To do and TBD, place them with Find a time) and an evening one (move what is left). Sunsama's core idea, and it fits "room to breathe".
- **Insights — M.** Week and month time by calendar, and "room to breathe": free hours within waking hours. A calm card, no scores.
- **Local MCP server on the Mac — M.** Lets Claude and other assistants search, find time, create and run "Running late" through the desktop app's engine, on that computer only. Reclaim, Vimcal and Akiflow ship MCP.
- **Japanese — L.** Japanese UI text in all apps and a Japanese Quick Add grammar (`明日15時 歯医者`, `来週の月曜`). Rokuyō and Japanese era years as optional display. Fantastical parses Japanese.
- **Calendar sets — S.** Named groups of visible calendars (Work, Personal, Trip), switched with one tap.
- **iPad and Android tablet layouts — L.** First version done 2026-12-22 (IOS.md, ANDROID.md).
- **Focus timer, and a Live Activity for the current event or Running late — M.**
- **Habits — M.** Simple tracking, not auto-scheduling.
- **Booking links and meeting polls — L,** after sync.
- **Apple Watch and Wear OS — L.**

## 5. Deliberately not planned

- **Full auto-scheduling (Motion and Reclaim style).** Users complain about AI rearranging their week, and it cuts against the calm brand. Suggest-and-approve features (Plan the day) cover the need.
- **Family chores and meal plans (Cozi, Skylight), a friends feed (Howbout), public calendars (TimeTree).** Different products.
- **Weather, until sync exists.** It needs network on every app (Android has none on purpose) and a provider (WeatherKit is Apple-only). Revisit with section 3.

## 6. Order

0.5 → 1.1 → 1.2 → 1.3 → 1.4 → 2.1 → 2.2 → 2.3 → 2.4 → 2.5 → 2.6 → 2.7 → 2.8 → 2.9 → 2.10 → section 3 once decided → section 4.

Ship each numbered item as its own commit (or small series) on every platform it names, with its tests, before starting the next.
