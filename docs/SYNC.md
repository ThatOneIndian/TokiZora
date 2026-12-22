# Tokizora (`時空`) — Multi-Provider Sync & Privacy Mirroring Blueprint (`docs/SYNC.md`)

> **Status:** Account sync (one person's devices, [section 11](#11-account-sync-implemented)) is implemented in `tokizora-core` and the apps, against the hosted Supabase project ([SUPABASE.md](./SUPABASE.md)). Everything about calendar providers, the outbox, mirroring, email and shared calendars (sections 1 to 10) is still a blueprint: do not scaffold `crates/tokizora-sync` or live calendar-provider OAuth flows yet. Visual treatment of sync states follows [BRAND.md](./BRAND.md).

## 1. Crate Architecture (`crates/tokizora-sync`)

`crates/tokizora-core` is strictly `#![forbid(unsafe_code)]` with **zero I/O, network, or SQLite dependencies**. All network transport, SQLite outbox durability, Supabase Postgres replication, and external calendar provider adapters live in a separate workspace crate: **`crates/tokizora-sync`**.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ crates/tokizora-core (Pure Rust, #![forbid(unsafe_code)], Zero I/O)  │
│  ├─ TokizoraEngine::apply / undo / redo / bulk_shift_remaining       │
│  ├─ SYNC_GRACE_WINDOW_MS = 5_000                                     │
│  ├─ EngineMutationResult { pending_sync_deadline_ms, affected_ids }  │
│  ├─ next_sync_deadline_ms() -> Option<i64>                           │
│  └─ flush_due_sync(now_ms) -> Vec<PendingSyncOperation>              │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │ PendingSyncOperation (Upsert | Delete)
┌────────────────────────────────▼─────────────────────────────────────┐
│ crates/tokizora-sync (Tokio async + reqwest + sqlx/rusqlite)         │
│  ├─ OutboxDispatcher (5s debounce, idempotency_key, exp. backoff)    │
│  ├─ SidecarMerger (separates remote VEVENT fields from local sidecar)│
│  ├─ DedupEngine (ical_uid + fuzzy_dedup_hash -> item_dedup_links)    │
│  ├─ PrivacyMirrorEngine (privacy_mirror_rules + mirror_instances)    │
│  └─ Provider Adapters:                                               │
│      ├─ GoogleCalendarAdapter (syncToken, ETag, events.watch)        │
│      ├─ MicrosoftGraphAdapter (deltaLink, @odata.etag, subscriptions)│
│      └─ CalDavAdapter (iCloud / Fastmail PROPFIND + REPORT multiget) │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │ TLS + RLS ((select auth.uid()) = user_id)
┌────────────────────────────────▼─────────────────────────────────────┐
│ Supabase Cloud (Postgres + Vault + Edge Functions for OAuth/Webhooks)│
└──────────────────────────────────────────────────────────────────────┘
```

### 5-Second Debounce & Outbox Alignment
1. When the user mutates an item in `TokizoraEngine` (`apply`, `undo`, `redo`, `bulk_shift_remaining`), the engine transitions synced items from `SyncState::Clean` (or `SyncState::Conflict`) to `SyncState::PendingPush` (leaving `SyncState::LocalOnly` items untouched) and **(re)sets that item's deadline to `now_ms + SYNC_GRACE_WINDOW_MS`** (`5_000` ms): a trailing debounce, so rapid edits to one item push once. `EngineMutationResult.pendingSyncDeadlineMs` is the *earliest* deadline across all queued items (`next_sync_deadline_ms()`), not necessarily this item's. Hosts must pass a real wall-clock `nowMs` (core's non-wasm default is `0`; see DESKTOP.md section 3).
2. The host persists the affected `calendar_items` row and writes a staged `public.sync_outbox` record (`target_item_id`, nullable `item_id`, `operation`: `'upsert'` | `'delete'`, `not_before_at = now_ms + 5000`, `idempotency_key`).
3. **Undo Cancellation:** If `engine.undo(now_ms)` restores the item to its exact pre-queue baseline (compared ignoring `syncState`) within the window, `TokizoraEngine` removes the item from its internal `pending_sync` map and restores its baseline `SyncState` (`Clean` or `LocalOnly`). The host detects the cancellation by diffing: any active outbox row whose `item_id` is no longer in `pending_sync_operations()` is cancelled. Undoing an edit that was **already flushed** is a new change and queues a fresh `upsert` (baseline = the post-flush item). The host marks matching active `sync_outbox` rows (looked up via `(user_id, target_item_id)` on `sync_outbox_active_target_item_idx`, even if `item_id` was nulled on delete) with `cancelled_at = NOW()`—so **zero external API calls ever fire for undone edits**.
4. Once `now_ms >= next_sync_deadline_ms()`, the host calls `engine.flush_due_sync(now_ms)`, receives `Vec<PendingSyncOperation>` (`{ itemId, kind: upsert | delete, item, deadlineMs }`; `delete` when the item no longer exists), and hands them to `OutboxDispatcher`. Note the engine flips `PendingPush` to `Clean` **at flush time, before the remote confirms**; the outbox row, not `sync_state`, is the source of truth for delivery until `processed_at` is set, which updates `sync_outbox.processed_at` upon remote `2xx` confirmation (or increments `attempt_count` and sets `last_error` on failure).

---

### User-Decided Sync & Timezone Defaults (configurable in Settings)
- **Local-only stays local.** Core `EnginePreferences.syncLocalOnlyItems` (default `false`, changed via the reversible `Command::SetPreferences`). While off, edits to `SyncState::LocalOnly` items are never queued, and any already-queued local-only entries are dropped at flush. When on, they queue `upsert`/`delete` ops but **keep** `sync_state = localOnly` (the badge still reads LOCAL). Toggling never retro-flushes edits made while it was off. Server mirror: `public.user_engine_preferences.sync_local_only_items` (`0003`).
- **Recurring `FixedUtc` events anchor to their origin timezone.** Items carry optional `originTz` + `recurrenceTzMode: origin | followCurrent`. Effective mode = the item's mode, else `origin`; legacy masters without `originTz` keep pre-r3 behaviour, so **existing series never move**. `EnginePreferences.defaultRecurrenceTzMode` (default `origin`) is **stamped only onto new recurring `FixedUtc` masters** at create/import time; changing it never re-anchors existing series. Hosts must pass `originTz` = the current view tz when creating a series; `.ics` import takes it from `DTSTART;TZID`. The Item Inspector's "Fluid timezone" switch sets `followCurrent`. Server mirror: `calendar_items.recurrence_origin_tz` / `recurrence_tz_mode` and `user_engine_preferences.default_recurrence_tz_mode` (`0003`; distinct from 0001's FloatingLocal `origin_tz`).

---

## 2. Sidecar Metadata Pattern

External calendar protocols (Google Calendar, Microsoft Graph, CalDAV/iCalendar) have no native schema for Tokizora's layered semantics. **Tokizora MUST NEVER stuff metadata into external `description`/`notes` fields.**

| Layer / Field | Synced to External Provider? | Canonical Storage (`public.calendar_items`) |
| :--- | :--- | :--- |
| `title`, `notes` (user text), `location` | Yes (subject to Privacy Mirror masking) | `title`, `notes`, `location` |
| `FixedUtc` (`start_utc`, `end_utc`) | Yes (RFC 3339 / ISO 8601 UTC or zoned) | `time_mode = 'fixed_utc'`, `start_utc`, `end_utc` |
| `FloatingLocal` (`start_local`, `end_local`, `origin_tz`) | CalDAV: floating `DTSTART` (no `Z`, no `TZID`). Google/MS: projected `origin_tz` fallback + sidecar flag | `time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz` |
| `AllDay` (`start_date`, `end_date`) | Yes (`VALUE=DATE`; convert inclusive `end_date` → exclusive `+1 day` for iCal/Google/MS!) | `time_mode = 'all_day'`, `start_date`, `end_date` |
| `Buffers` (`prep_min`, `travel_min`, `recovery_min`) | **No** (Sidecar only; optional provider reminder offset) | `prep_min`, `travel_min`, `recovery_min` |
| `checklist` (`ChecklistItem[]`) | **No** (Sidecar only) | `checklist` (`jsonb`) |
| `item_kind` (`context`, `event`, `task`, `tbd_draft`) | Only `event` (and optionally `context` all-day spans) push to external calendars; `tbd_draft` and `Unscheduled` stay local/Supabase-only | `item_kind` |
| Loop-guard marker | **Yes** (opaque hidden property only) | `mirror_origin_key` |

---

## 3. Canonical Postgres Schema & Security (`supabase/migrations/20261222023615_initial_schema.sql`)

All multi-device cloud state and server-side sync metadata live in 7 Postgres tables with **Row-Level Security (RLS) enabled on every table** and explicit `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies `TO authenticated` enforcing `(select auth.uid()) = user_id`:

1. **`public.connected_accounts`**: `id`, `user_id`, `provider` (`'google'` | `'microsoft'` | `'icloud'` | `'caldav'`), `provider_account_id`, `account_email`, `display_name`, `vault_secret_id` (UUID pointer into Supabase Vault for encrypted OAuth refresh tokens / app-specific passwords—never stored in plaintext columns), `scopes`, `status` (`'active'` | `'needs_reauth'` | `'paused'` | `'error'`), `last_synced_at`, `last_error`.
2. **`public.calendars`**: `id`, `user_id`, `connected_account_id`, `external_calendar_id`, `name`, `description`, `color_hex`, `default_time_zone`, `is_primary`, `is_visible`, `is_read_only`, `google_sync_token`, `google_channel_id`, `google_channel_expiration`, `ms_delta_link`, `ms_subscription_id`, `ms_subscription_expiration`, `caldav_url`, `caldav_ctag`, `last_synced_at`.
3. **`public.calendar_items`**: `id`, `user_id`, `calendar_id`, `external_id`, `ical_uid`, `etag`, `item_kind` (`'context'` | `'event'` | `'task'` | `'tbd_draft'`), `title`, `notes`, `location`, `time_mode` (`'fixed_utc'` | `'floating_local'` | `'all_day'` | `'unscheduled'`), `start_utc`, `end_utc`, `start_local`, `end_local`, `origin_tz`, `start_date`, `end_date`, `prep_min`, `travel_min`, `recovery_min`, `checklist`, `color_hex`, `rrule`, `recurrence_master_id`, `original_start_utc`, `is_cancelled`, `is_completed`, `sync_state` (`'local_only'` | `'clean'` | `'pending_push'` | `'conflict'`), `mirror_origin_item_id`, `mirror_origin_key`, `fuzzy_dedup_hash`.
4. **`public.item_dedup_links`**: `id`, `user_id`, `primary_item_id`, `duplicate_item_id`, `match_reason` (`'ical_uid'` | `'fuzzy_title_time'` | `'manual'`), `confidence`.
5. **`public.privacy_mirror_rules`**: `id`, `user_id`, `source_calendar_id`, `target_calendar_id`, `visibility_mode` (`'busy_only'` | `'masked_title'` | `'full'`), `masked_title_template`, `sync_buffers`, `include_tentative`, `enabled`.
6. **`public.mirror_instances`**: `id`, `user_id`, `rule_id`, `source_item_id`, `target_item_id`, `target_external_id`, `mirror_origin_key`, `last_mirrored_hash`, `last_mirrored_at`.
7. **`public.sync_outbox`**: `id`, `user_id`, `calendar_id`, `item_id`, `target_item_id`, `operation` (`'upsert'` | `'delete'`), `payload`, `idempotency_key`, `not_before_at`, `attempt_count`, `last_error`, `processed_at`, `cancelled_at`.

### 3.1 Schema vs Core Model: Gap List

Compared against `crates/tokizora-core/src/model.rs` at the base commit (`CalendarItem` and friends). Full per-field coverage: every core field has a column except those listed below.

| # | Gap | Impact | Resolution |
| :-- | :--- | :--- | :--- |
| 1 | **Id types.** Core `id`, `calendarId`, `recurrenceMasterId` are free-form strings (seed data: `seed-ctx-q4-sprint`; default calendar `"local"` for every user). | Ids are unique per user, not globally. | **Decided (2026-12-20):** `calendars` and `calendar_items` use `text` ids with primary key `(id, user_id)`, matching the local stores. Every lookup by calendar id also matches the owner: `is_calendar_member(p_owner_id, p_calendar_id, p_min_role)`, `calendar_busy_blocks(p_owner_id, p_calendar_id, ...)`, `calendar_member_roster(p_owner_id, p_calendar_id)`. |
| 2 | **Buffer caps.** Core `u16` (0..65535) vs `CHECK ... <= 1440` per buffer. | Core can persist a buffer the cloud rejects. | Clamp to 1440 in the command layer (a buffer over 24h is a UI error) or relax the CHECK. Documented, not changed. |
| 3 | **Zero-length items.** Core accepts `end == start` (it rejects only `end < start`). The original DDL required `end > start`. | Zero-length reminders failed to sync. | **Fixed in the migration:** CHECKs now use `>=` for `fixed_utc` and `floating_local`. |
| 4 | **Recurring + unscheduled.** Core rejects an active (non-cancelled) `rrule` on an `Unscheduled` item (`InvalidRecurrenceRule`; a cancelled item skips that validation). DDL did not. | Schema allowed states the engine forbids. | **Fixed in the migration:** `calendar_items_rrule_requires_schedule_chk` (`rrule IS NULL OR is_cancelled OR time_mode <> 'unscheduled'`). |
| 5 | **Runtime-only state.** `EngineSnapshot.version`, undo/redo history, and the pending-sync map are not stored. | None by design: runtime state is rebuilt from `calendar_items` + `sync_outbox`. | Documented. |
| 6 | **Preferences.** Web `UserPreferences` (`theme`, `viewTz`, `secondaryTimeZones`, `viewMode`, `quietHoursCollapsed`, `tbdDrawerOpen`) has no table. | Cross-device prefs do not roam. | Stay device-local in R2 (SQLite `preferences` table on desktop, localStorage on web). A future `user_preferences` table is optional. |
| 7 | **Sync-state transitions.** Core has no dedicated "mark synced / mark conflict" command: `Command` is `createItem | updateItem | deleteItem | scheduleItem | bulkShift`, and `flush_due_sync` flips `pendingPush` to `clean` itself. Setting `conflict` from the sync layer needs `updateItem` (whose dirtying logic turns `conflict` back into `pendingPush`). | Conflict state cannot be recorded cleanly via the current API. | Core change needed (LATER): add a `SetSyncState`-style engine method that does not enter undo history. Flagged for the core owner. |
| 8 | **Checklist shape.** Core `ChecklistItem { id, label, done }`. DDL stores `jsonb` array without shape validation. | Malformed rows possible. | Optional CHECK on elements; app-level validation suffices for now. |
| 9 | **Core-less columns.** `etag`, `mirror_origin_item_id`, `mirror_origin_key`, `fuzzy_dedup_hash`, `created_at`, `updated_at` have no core field. | None: they are sync sidecar columns, preserved across `UpdateItem` by the sync layer. | By design (sidecar pattern). |
| 10 | **Enum spelling.** Core JSON is camelCase (`tbdDraft`, `fixedUtc`, `pendingPush`); Postgres is snake_case (`tbd_draft`, `fixed_utc`, `pending_push`). | Naive copy fails CHECKs. | Convert at the storage boundary (mapping table in DESKTOP.md section 5.2). |
| 11 | **`AllDay` end date.** Core `endDate` is **inclusive** (`end_date >= start_date` in both core and DDL). Wire formats (iCalendar, Google, Microsoft, Android `DTEND`) are exclusive. | Off-by-one-day on all-day spans. | Convert only at the provider-adapter boundary (+1 day on push, -1 on pull). |
| 12 | **Alert per item.** Core `alertLeadMin` has no column. | A chosen alert does not reach other devices. | Personal to each member, so it belongs in a per-user table rather than on the shared item. Decide with sync. |

**Relational Integrity & Indexing Guarantees:**
- **Tenant-Scoped Composite FKs:** Child and self-referential foreign keys pair `(col, user_id)` against `(id, user_id)` unique keys (`calendars_connected_account_user_fk`, `calendar_items_calendar_user_fk`, `calendar_items_recurrence_master_user_fk`, `item_dedup_links_*_user_fk`, `privacy_mirror_rules_*_user_fk`, `mirror_instances_*_user_fk`, `sync_outbox_calendar_user_fk`), preventing cross-tenant references. Nullable back-pointers use PostgreSQL 15+ column-scoped `ON DELETE SET NULL (mirror_origin_item_id)` on `calendar_items`, `ON DELETE SET NULL (target_item_id)` on `mirror_instances`, and `ON DELETE SET NULL (item_id)` on `sync_outbox` so `user_id` stays `NOT NULL`.
- **Viewport, Outbox & Dedup Indexes:** Every FK and `user_id` column has an explicit B-tree index, alongside partial viewport indexes (`calendar_items_viewport_{fixed_utc,floating_local,all_day,unscheduled}_idx`, `calendar_items_recurrence_masters_idx`), dedup/mirror partial indexes, `sync_outbox_active_due_idx` (`(user_id, not_before_at)`), and `sync_outbox_active_target_item_idx` (`(user_id, target_item_id)`) for O(1) Undo cancellation (`WHERE processed_at IS NULL AND cancelled_at IS NULL`).

---

## 4. Provider Adapter Specifications

### 4.1 Google Calendar API v3
- **Incremental Pull:** `GET /calendar/v3/calendars/{external_calendar_id}/events?syncToken={google_sync_token}&singleEvents=false` (`singleEvents=false` preserves master `rrule` + exception overrides for `tokizora-core` viewport expansion). Persist `nextSyncToken` into `calendars.google_sync_token`.
- **410 Gone Recovery:** When Google returns `HTTP 410 Gone` (`Sync token is no longer valid`), clear `calendars.google_sync_token = NULL`, perform a paginated full list (`timeMin = now - 90d` or full archive), reconcile deletions by comparing returned `external_id`s against local `calendar_items` for that `calendar_id`, and store the fresh `nextSyncToken`.
- **Optimistic Concurrency:** Send `If-Match: {etag}` on `PATCH`/`PUT`/`DELETE`; store updated `etag` on success. `412 Precondition Failed` transitions `sync_state` to `Conflict`.
- **Push Webhooks:** Register `POST /events/watch` storing `google_channel_id` and `google_channel_expiration` (renewed via cron 24h before expiry). Webhook Edge Function triggers an incremental `syncToken` pull.
- **Mirror Marker:** Store `mirror_origin_key` in `extendedProperties.private['x-tokizora-mirror-origin']`.

### 4.2 Microsoft Graph Calendar API
- **Incremental Pull:** `GET /v1.0/me/calendars/{external_calendar_id}/calendarView/delta?startDateTime=...&endDateTime=...` (or `/events/delta`), persisting `@odata.deltaLink` in `calendars.ms_delta_link`. On `410 SyncStateNotFound`, reset `ms_delta_link` and re-seed.
- **Optimistic Concurrency:** Send `If-Match: {@odata.etag}` on `PATCH`/`DELETE`; handle `412` as `SyncState::Conflict`.
- **Change Notifications:** `POST /v1.0/subscriptions` storing `ms_subscription_id` and `ms_subscription_expiration` (renewing well inside Microsoft's ~4,230-minute calendar subscription ceiling).
- **Mirror Marker:** Store `mirror_origin_key` in a named `singleValueExtendedProperties` entry (`String {66f5a359-4659-4830-9070-00047ec6ac6e} Name x-tokizora-mirror-origin`).

### 4.3 CalDAV / iCloud Calendar (RFC 4791 & RFC 5545)
- **Change Detection:** Issue `PROPFIND` (Depth: 0) requesting `<cs:getctag/>`. If `caldav_ctag` matches `calendars.caldav_ctag`, short-circuit with zero event downloads. Otherwise `PROPFIND` (Depth: 1) for `<D:getetag/>`, diff ETags locally, and batch-fetch changed `.ics` resources using `REPORT` `<cal:calendar-multiget>`.
- **Optimistic Concurrency:** `PUT` / `DELETE` with `If-Match: "{etag}"` (or `If-None-Match: *` on create).
- **RFC 5545 `VEVENT` Mapping:**
  - `FixedUtc` → `DTSTART:20260410T160000Z` / `DTEND:20260410T170000Z`
  - `FloatingLocal` → `DTSTART:20260410T190000` (strictly **no `Z` and no `TZID` parameter** per RFC 5545 §3.3.5)
  - `AllDay` → `DTSTART;VALUE=DATE:20260410` and `DTEND;VALUE=DATE:20260413` (**exclusive** end date on the wire, converted to/from Tokizora's **inclusive** `AllDay { start_date, end_date }`).
- **Mirror Marker:** Custom iCalendar property `X-TOKIZORA-MIRROR-ORIGIN:{mirror_origin_key}`.

---

## 5. Cross-Account Deduplication

Users often receive the same meeting invite on both a corporate Google account and a personal iCloud account.
1. **Deterministic Pass (`ical_uid`):** Group non-cancelled items sharing the same normalized `ical_uid` across distinct `calendar_id`s. Pick the primary item (preferring writable primary calendar or earliest `external_id`).
2. **Fuzzy Fallback (`fuzzy_dedup_hash`):** When providers rewrite `UID`s (common in forwarded invites or Microsoft Teams bridges), compute `SHA-256(normalize(title) || "|" || floor_minute(start_utc) || "|" || duration_min)` into `calendar_items.fuzzy_dedup_hash`.
3. **Persistence & Rendering:** Record matches in `public.item_dedup_links` (`match_reason`: `'ical_uid'` | `'fuzzy_title_time'` | `'manual'`, `confidence`). The host/UI layer (not `tokizora-core`, which has no dedup logic at base) collapses linked duplicates into a single card with a subtle multi-account badge—**without deleting or mutating either remote calendar**.

---

## 6. Privacy Mirroring & Loop-Guard Algorithm

`public.privacy_mirror_rules` enables blocking time on a work calendar for personal events (or vice versa) without leaking private details:
- `visibility_mode`:
  - `'busy_only'` → Remote title becomes `"Busy"` (or `masked_title_template`), empty `notes`/`location`.
  - `'masked_title'` → Renders `masked_title_template` (e.g., `"Personal Appointment"`).
  - `'full'` → Copies title and location while stripping Tokizora-only sidecar fields (`checklist`) unless `sync_buffers = true` expands the mirrored block span by `prep_min + travel_min` / `recovery_min`.
- `include_tentative` controls whether unconfirmed/TBD items project into the target calendar.

### `x-tokizora-mirror-origin` Loop Guard
Even if a user configures **bidirectional** mirror rules (`Calendar A -> Calendar B` AND `Calendar B -> Calendar A`), Tokizora guarantees zero echo loops:
1. Before pushing a mirrored event from `source_item_id` under `rule_id`, generate a deterministic `mirror_origin_key = "{rule_id}:{source_item_id}"`, record it in `public.mirror_instances` (with `last_mirrored_hash`), and write `x-tokizora-mirror-origin: {mirror_origin_key}` to the target provider's extended property / `X-TOKIZORA-MIRROR-ORIGIN`.
2. On **every** inbound provider pull, inspect the remote item's `x-tokizora-mirror-origin` property:
   - If present and matching an active `mirror_instances.mirror_origin_key` (or matching `mirror_origin_key` prefix), **tag the pulled item with `mirror_origin_key` and NEVER treat it as a candidate source for any outbound `privacy_mirror_rules`**—and hide it from the primary grid when the original `source_item_id` is already visible in Tokizora.
   - If the `source_item_id` is deleted or `rule.enabled = false`, enqueue a `Delete` in `sync_outbox` for `mirror_instances.target_external_id`.

---

## 7. Conflict Detection & Resolution Flow

1. **Detection:** On `sync_outbox` push, an `HTTP 412 Precondition Failed` (ETag mismatch) or a remote delta pull whose `etag` changed while local `calendar_items.sync_state == 'pending_push'` transitions the item to `SyncState::Conflict` (`sync_state = 'conflict'`).
2. **Surface in UI:** Cards with `sync_state == 'conflict'` highlight in **Warm Coral** (theme token `coral`: `#F07178` in Yozora / `#D94B54` in Asazora, see BRAND.md) and pause automated outbound pushes for that item until resolved.
3. **Three-Way Resolution:** Present side-by-side Local vs. Remote diff (`title`, `time_mode`, `location`, `notes`):
   - **Keep Local:** Fetch current remote `etag`, apply `Command::UpdateItem` (the refreshed `etag` is kept in the sync sidecar column `calendar_items.etag`, since core's `CalendarItem` has no etag field), and push via `sync_outbox`.
   - **Accept Remote:** Overwrite local fields from remote while preserving non-conflicting sidecar columns (`buffers`, `checklist`) if desired, setting `sync_state = 'clean'`.
   - **Keep Both:** Fork local changes into a new `LocalOnly` item (`id = new_uuid()`, `external_id = None`) and accept remote on the synced row.

---

## 8. Provider Import & Sync Matrix (Tiered Architecture)

> Schema: [`supabase/migrations/20261222023839_sync_email_social.sql`](../supabase/migrations/20261222023839_sync_email_social.sql) (Part A). Offline `.ics` parsing is already implemented in `crates/tokizora-core/src/ics.rs` (`parse_ics` / `TokizoraEngine::import_ics` / `WasmEngine.importIcs`).

Tokizora separates calendar ingestion into four clean tiers so users can bring in any calendar immediately without OAuth friction, while keeping external provider state isolated from Tokizora's Sidecar Metadata:

| Tier | Mechanism | Direction | Storage & State (`0001` + `0002`) | Sidecar Safety |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0 — Offline `.ics` Import** | `tokizora-core::import_ics` (Google, Apple/iCloud, Outlook, Proton, Fastmail exports) | One-shot import (idempotent re-import) | `import_batches` + `item_provenance` (`UNIQUE (calendar_id, ical_uid, recurrence_id)`). `CalendarItem.import_source` in core. | One undoable command (`CommandHistory`); re-import preserves local `buffers`, `checklist`, and `color_hex`. |
| **Tier 1 — ICS / `webcal://` Subscriptions** | Periodic conditional HTTP `GET` (`If-None-Match` / `If-Modified-Since` + `content_sha256`) | Read-only pull | `calendar_subscriptions` (`url_vault_secret_id` in Vault; only `display_host` in plain text; `poll_interval_min` 15–1440). Enforced read-only via `enforce_subscription_calendar_read_only()`. | Local-only layer; never emits `sync_outbox` pushes. |
| **Tier 2 — Two-Way Provider Sync** | Google (`syncToken` + `google_channel_token_hash`), MS Graph (`deltaLink` + `ms_client_state_hash`), CalDAV/iCloud (`caldav_server_url`, `caldav_ctag`, RFC 6578 `caldav_sync_token`) | Bidirectional | `connected_accounts` (`vault_secret_id`, `read_only`), `calendars` (`full_resync_requested_at`), `sync_outbox` (5s grace debounce). | Sidecar columns (`buffers`, `checklist`, `floating_local`) stay in Tokizora; never written into remote descriptions. |
| **Tier 3 — Inbound Email & Share Target** | Forwarding address + iMIP / JSON-LD / NLP extraction | Pull into draft inbox | `inbound_email_addresses` + `inbound_email_drafts` (requires explicit user confirmation). | Drafts never enter `calendar_items` or `sync_outbox` until confirmed. |

### Webhook Authenticity & Resync Recovery
- **Webhook Secrets:** Google's `X-Goog-Channel-Token` and Microsoft's `clientState` are stored strictly as 64-char SHA-256 hex hashes (`google_channel_token_hash`, `ms_client_state_hash`), verified in constant time inside the webhook Edge Function before scheduling a delta pull.
- **Expired Cursor Recovery:** When a provider returns `HTTP 410 Gone` (Google `syncToken` / MS `deltaLink` / CalDAV `valid-sync-token`), the sync worker stamps `calendars.full_resync_requested_at = now()`, performs a windowed full pull, reconciles by `(calendar_id, external_id)` and `ical_uid`, and clears `full_resync_requested_at` on completion.
- **Provenance & Idempotency:** Every Tier 0/1/3 import creates one `import_batches` row (`created_count`, `updated_count`, `skipped_count`, `undone_at`) and links each resulting item in `item_provenance`. Re-importing an `.ics` file or polling a feed matches on `(calendar_id, ical_uid, recurrence_id)` and updates in place while preserving user-added Tokizora buffers and checklists.

---

## 9. Email-to-Calendar Pipeline

> Schema: [`supabase/migrations/20261222023839_sync_email_social.sql`](../supabase/migrations/20261222023839_sync_email_social.sql) (Part B: `inbound_email_addresses`, `inbound_email_drafts`, `purge_expired_inbound_drafts()`).

Users forward flight confirmations, restaurant reservations, or `.ics` invites to a personal revocable address (`add+<token>@in.tokizora.hoshizora.app`) without granting Tokizora OAuth read access to their inbox:

1. **Address & Token Hygiene (`inbound_email_addresses`):**
   - At most one active address per user (`inbound_email_addresses_one_active_uidx`).
   - Plaintext `<token>` is displayed once at creation; the database stores only SHA-256 `token_hash` and a short `token_hint` (`<= 6` chars). Rotation = revoke existing row (`status = 'revoked'`, `revoked_at = now()`) + mint new row.
   - Inbound guardrails enforce `sender_policy` (`'verified_only'` or `'allow_list'` against `allowed_senders`), `max_message_bytes` (default 10 MB, max 25 MB), and `daily_limit` (default 50/day).
2. **Layered Extraction Order (Zero Raw-Email Storage):**
   - Raw MIME payloads are parsed **in memory only and discarded immediately**—never written to Postgres or object storage.
   - Extraction runs deterministically in priority order, tagging `inbound_email_drafts.parser`:
     1. `'imip'` — RFC 6047 `text/calendar` part (`imip_method`: `REQUEST` | `CANCEL` | `PUBLISH` | `REPLY`) parsed via `tokizora-core::parse_ics`.
     2. `'json_ld'` — Schema.org `Event` / `FlightReservation` / `FoodEstablishmentReservation` JSON-LD blocks (common in airlines, OpenTable, hotels; maps local venue times to `FloatingLocal` and flight legs to `FixedUtc`).
     3. `'nlp'` — Deterministic subject/body extraction via `tokizora-core::parse_quick_add`.
     4. `'llm'` — Optional structured extraction **only** when `inbound_email_addresses.llm_extraction_opt_in = true` (guarded by `llm_opt_in_at IS NOT NULL`).
3. **Human-in-the-Loop Confirmation & Retention (`inbound_email_drafts`):**
   - Extracted events land in `inbound_email_drafts` (`status = 'pending'`, `draft` JSONB matching `tokizora-core` camelCase `CalendarItem`, `confidence` 0–100, idempotent on `(user_id, message_id_hash, draft_index)`).
   - **Never silently added to the calendar:** Drafts surface in the TBD / Inbox review queue. Confirming runs `Command::CreateItem` in `TokizoraEngine` (respecting Undo + 5s sync debounce), links `confirmed_item_id`, and sets `status = 'confirmed'`.
   - `public.purge_expired_inbound_drafts()` (service-role scheduled job) deletes drafts past `expires_at` (30 days default) or resolved (`confirmed`/`dismissed`/`expired`) for more than 7 days.

---

## 10. Friends & Shared Calendars (Hoshizora Social Layer)

> Schema: [`supabase/migrations/20261222023839_sync_email_social.sql`](../supabase/migrations/20261222023839_sync_email_social.sql) (Part C: `hoshizora_profiles`, `friendships`, `calendar_members`, `member_calendar_settings`, `calendar_invites`, `calendar_items` authorship/visibility, `calendar_busy_blocks()`, `calendar_member_roster()`, `shared_calendars_blocking_deletion()`).

### 10.1 Suite-Wide Identity (`hoshizora_profiles`)
- One profile per `auth.users` row (`handle` `^[a-z0-9_]{3,24}$`, `display_name`, `avatar_url`, `discoverable`, `home_time_zone`) shared across **Tokizora**, **Xpenzes**, and **Kotonoha** on the same Supabase auth project.
- RLS limits direct `SELECT` to self, accepted friends, and pending friend-request counterparts. Strangers can never enumerate users—exact handle lookup runs exclusively through `public.find_profile_by_handle(p_handle)` (`SECURITY DEFINER`, returns only `discoverable = true` rows and hides users who blocked the caller).

### 10.2 Friendships (`friendships`)
- Single row per unordered user pair enforced by `friendships_pair_uidx` on `(LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id))`.
- Valid transitions are enforced in `public.friendships_enforce_transition()`: `requested -> accepted | declined` (addressee only), `any -> blocked` (sets `blocked_by = auth.uid()`). Blocked rows are invisible to the blocked user and deletable (unblock) only by `blocked_by`.

### 10.3 Shared Layers & Membership (`calendar_members`, `member_calendar_settings`)
- A shared calendar is simply a local, writable Tokizora layer (`calendars.connected_account_id IS NULL AND NOT is_read_only`). `public.calendar_members_guard()` blocks sharing provider-linked or read-only layers so remote OAuth sync cursors and external IDs never leak across accounts.
- Role hierarchy (`public.calendar_role_rank()`): `free_busy (1) < viewer (2) < editor (3) < owner (4)` (where `calendars.user_id` is the implicit owner).
- Membership checks run through `public.is_calendar_member(p_owner_id, p_calendar_id, p_min_role)` (`STABLE`, `SECURITY DEFINER`, `SET search_path = ''`) to prevent RLS recursion.
- Per-member display preferences (`show_on_home`, `color_override`, `notifications`, `hide_from_busy`) live in `member_calendar_settings`, strictly readable/writable only by that member and automatically removed by `calendar_members_cleanup_settings()` when a member leaves or is removed.

### 10.4 Invites (`calendar_invites`)
- Supports three invite kinds: `'friend'` (requires an accepted friendship with `invitee_user_id`; accepted via `public.accept_calendar_invite(p_invite_id)`), `'email'`, and `'link'` (128+ bit random token stored only as SHA-256 `token_hash`; redeemed via `public.redeem_calendar_invite(p_token)` with row-level `FOR UPDATE` locking and uniform generic error on invalid/expired/revoked/exhausted tokens).
- Plaintext tokens and invitee email addresses are never stored in Postgres (`invitee_email_hash` only).

### 10.5 Per-Event Visibility & `free_busy` Isolation
- `calendar_items.visibility` (`'default'` | `'private'` | `'busy_only'`) is enforced by a **`RESTRICTIVE`** RLS policy (`calendar_items_visibility_author_only`) that ANDs with all permissive owner/member policies: `'private'` and `'busy_only'` rows are directly selectable only by their `created_by` author.
- `free_busy` members have zero direct `SELECT` access to `calendar_items`. Instead, they query `public.calendar_busy_blocks(p_owner_id, p_calendar_id, p_from, p_to)` which returns **time columns only** (`time_mode`, `start_utc`/`end_utc`, `start_local`/`end_local`/`origin_tz`, `start_date`/`end_date`, `rrule`, `recurrence_master_id`, `original_start_utc`, `is_cancelled`)—never titles, notes, locations, checklists, or buffers—leaving viewport RRULE expansion in `tokizora-core`.
- Roster display uses `public.calendar_member_roster(p_owner_id, p_calendar_id)` so members see co-member names/handles/timezones without widening `hoshizora_profiles` RLS.

### 10.6 Authorship & Conflict Ordering (`revision`)
- `public.calendar_items_track_authorship()` sets immutable `created_by` on `INSERT`, updates `last_modified_by` from `auth.uid()`, and monotonically increments server-assigned `revision` on every `UPDATE`.
- Shared-calendar sync uses `revision` as the authoritative last-writer-wins (LWW) ordering key: clients send their expected `revision` on optimistic updates, detect concurrent edits when `server_revision > expected_revision`, and surface conflicts through the same `SyncState::Conflict` flow (Section 7). `calendar_items.user_id` remains the calendar owner (tenant) so `0001`'s composite tenant FKs continue to hold for editor-authored rows.

### 10.7 Realtime Delivery
- `0002` guards adding `public.calendar_items` and `public.calendar_members` to `supabase_realtime` (`IF EXISTS ... pg_publication`). Clients subscribe per shared calendar using `calendar_id=eq.<id>` filters; Supabase Realtime evaluates each subscriber's RLS policies before dispatching changes.

### 10.8 Privacy & Multi-Timezone Behavior on Shared Layers
- Shared trip layers (e.g., a group Japan itinerary) use the exact same dual-time model: `FloatingLocal` bookings stay pinned to destination wall-clock time for all members regardless of where each friend currently lives, while `FixedUtc` calls project into each member's local timezone and companion gutters.

### 10.8a Local Engine Semantics for Shared Layers (implemented in `tokizora-core`)
- Types: `Layer { id, name, colorHex?, sharing?: LayerSharing { ownerId, ownerDisplayName, myRole, members: LayerMember { memberId, displayName, role, handle? }[], remoteId? }, subscription: LayerSubscription { showOnHome, colorOverride?, muted } }`, roles `owner | editor | viewer | free_busy` (same spellings as `calendar_members.role`). `muted` maps to `member_calendar_settings.notifications = 'none'`.
- Commands: `UpsertLayer`, `DeleteLayer { cascade }`, `SetLayerSubscription` (all reversible). `ListLayers` returns stored plus implicit layers (ids referenced by items). Projections accept `includeHiddenLayers`; otherwise `showOnHome = false` layers are omitted.
- Mutating an item in a `viewer` / `free_busy` layer returns `CoreError::LayerReadOnly`; overrides in a writable layer may not alter a series that lives in a read-only layer; bulk shift skips read-only layers.
- `free_busy` projections render as untitled "Busy" blocks with notes, location, checklist, buffers, external ids **and** zone hints (`originTz`) stripped. The server's `calendar_busy_blocks()` still returns zones; clients must not display them.
- Leaving a `viewer` / `free_busy` layer (`DeleteLayer { cascade: true }`) is a **local unsubscribe**: it never queues remote deletes of other members' events.
- `UpsertLayer` is deliberately **not role-gated in core**, because it is the path the future sync layer uses to apply server membership changes; the UI enforces owner-only member/role editing.
- Member "handle or email" values are stored locally in plain text today; when sync lands, invites must hash emails into `calendar_invites.invitee_email_hash` (`0002`).

### 10.9 Account Deletion & Ownership Transfer
- Before deleting an `auth.users` account that owns shared calendars with active members, the client calls `public.shared_calendars_blocking_deletion()` to list `(calendar_id, name, member_count)`. The user must explicitly transfer ownership or confirm deletion (with member notice) so shared calendars are never silently orphaned or wiped without consent.

## 11. Account Sync (implemented)

Keeps one account's web, Mac, iPhone and Android calendars the same. The merging is in [`crates/tokizora-core/src/cloud.rs`](../crates/tokizora-core/src/cloud.rs), so every app behaves alike; hosts only carry JSON to the server and back.

### 11.1 No outbox: what differs is what is sent
- For each record the engine remembers the version it last had in common with the server (its *base*). A record that differs from its base has to be sent. Edits made offline, undone edits, restarts and restored backups all follow from that, with no queue that could disagree with the calendar.
- The bases are saved in the same write as the calendar (`EngineSnapshot.cloud`; on the Mac `meta` key `cloud`). A backup file leaves them out. Restoring a backup keeps the account, so the other devices get the restored calendar.
- `cloudPush` answers nothing until 5 seconds after the last edit (`notBeforeMs`), so an edit undone from its toast is never sent.

### 11.2 What syncs
- Records: `layer`, `item`, `preferences` (the engine's), `template`, `dayNote`, `trash`. Each body is the core's own JSON.
- Not synced: `syncState`, undo history, the view (theme, zone, view mode), alerts, **auto travel settings, addresses and plans** (Settings promises that), built-in holidays, and a phone's own calendars.
- Signing in sends nothing. Turning on "Sync this calendar" is the user's explicit choice that `LocalOnly` items may leave the device; `syncLocalOnlyItems` keeps its meaning for calendar providers later.

### 11.3 Merging
- What arrives is merged field by field against the base. Fields that only make sense together (time and repeat rule; done and when; trip and role) are taken whole from one side.
- The same field changed on two devices: the server's version goes on the calendar, and this device's version of an item is kept as a conflict until the user picks *mine*, *theirs* or *both*. Other records take the server's version.
- An edit wins over a deletion made elsewhere.
- Undo and redo step only what they changed, so they never take back what came from another device.
- Fields a version does not know are kept and sent back unchanged. A record it cannot read at all is left alone and read again after an update.

### 11.4 Server
- `sync_records(user_id, kind, id, revision, body)` and `sync_accounts(user_id, revision)`; the revision counts up over the whole account, so "everything above my cursor, in order" is the whole download. `body` is `NULL` for a deleted record; the row stays so that devices that were offline hear of it.
- Clients read directly (RLS: own rows) and write only through `sync_push(p_changes)`, which takes a change only while the record still has the `baseRevision` it was made from, and answers with what it took. Pushes of one account take turns, so no revision appears after a higher one.
- `sync_accounts` is in the Realtime publication: one small event for each push.
- `delete_my_account()` removes the user and, by cascade, everything stored for them.

### 11.5 What a host does
1. `cloudLink { userId }` when the user turns sync on, `cloudUnlink` when they turn it off or sign out.
2. One round: fetch records above `cloudStatus.cursor` in pages and give each page to `cloudApply { records, cursor }`; then send `cloudPush` with `sync_push` and report `cloudPushed { sent, taken }`. If something was not taken, go round again. Save after each step.
3. Run it at the start, after an edit, on a Realtime event, when the app comes forward or gets a connection, and again later (5 s up to 5 min) after a failure.

Web and Mac: [`apps/web/src/cloud/syncRunner.ts`](../apps/web/src/cloud/syncRunner.ts).
