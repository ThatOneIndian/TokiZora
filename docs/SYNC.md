# Tokizora (`時空`) — Multi-Provider Sync & Privacy Mirroring Blueprint (`docs/SYNC.md`)

> **Status:** Blueprint only (deferred beyond Phase 1). Reference Postgres DDL lives in [`supabase/migrations/0001_initial_schema.sql`](../supabase/migrations/0001_initial_schema.sql). Do not scaffold `crates/tokizora-sync` or live OAuth flows during Phase 1.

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
1. When the user mutates an item in `TokizoraEngine`, `apply()` transitions synced items from `SyncState::Clean` (or `SyncState::Conflict`) to `SyncState::PendingPush` (leaving `SyncState::LocalOnly` items untouched) and sets `pending_sync_deadline_ms = now_ms + SYNC_GRACE_WINDOW_MS` (`5_000` ms).
2. The host persists the affected `calendar_items` row and writes a staged `public.sync_outbox` record (`target_item_id`, nullable `item_id`, `operation`: `'upsert'` | `'delete'`, `not_before_at = now_ms + 5000`, `idempotency_key`).
3. **Undo Cancellation:** If `engine.undo(now_ms)` restores the item to its exact pre-queue baseline within 5 seconds, `TokizoraEngine` removes the item from its internal `pending_sync` map and restores its baseline `SyncState` (`Clean` or `LocalOnly`). The host marks matching active `sync_outbox` rows (looked up via `(user_id, target_item_id)` on `sync_outbox_active_target_item_idx`, even if `item_id` was nulled on delete) with `cancelled_at = NOW()`—so **zero external API calls ever fire for undone edits**.
4. Once `now_ms >= next_sync_deadline_ms()`, the host calls `engine.flush_due_sync(now_ms)`, receives `Vec<PendingSyncOperation>` (`SyncOperationKind::Upsert` | `SyncOperationKind::Delete`), and hands them to `OutboxDispatcher`, which updates `sync_outbox.processed_at` upon remote `2xx` confirmation (or increments `attempt_count` and sets `last_error` on failure).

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

## 3. Canonical Postgres Schema & Security (`supabase/migrations/0001_initial_schema.sql`)

All multi-device cloud state and server-side sync metadata live in 7 Postgres tables with **Row-Level Security (RLS) enabled on every table** and explicit `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies `TO authenticated` enforcing `(select auth.uid()) = user_id`:

1. **`public.connected_accounts`**: `id`, `user_id`, `provider` (`'google'` | `'microsoft'` | `'icloud'` | `'caldav'`), `provider_account_id`, `account_email`, `display_name`, `vault_secret_id` (UUID pointer into Supabase Vault for encrypted OAuth refresh tokens / app-specific passwords—never stored in plaintext columns), `scopes`, `status` (`'active'` | `'needs_reauth'` | `'paused'` | `'error'`), `last_synced_at`, `last_error`.
2. **`public.calendars`**: `id`, `user_id`, `connected_account_id`, `external_calendar_id`, `name`, `description`, `color_hex`, `default_time_zone`, `is_primary`, `is_visible`, `is_read_only`, `google_sync_token`, `google_channel_id`, `google_channel_expiration`, `ms_delta_link`, `ms_subscription_id`, `ms_subscription_expiration`, `caldav_url`, `caldav_ctag`, `last_synced_at`.
3. **`public.calendar_items`**: `id`, `user_id`, `calendar_id`, `external_id`, `ical_uid`, `etag`, `item_kind` (`'context'` | `'event'` | `'task'` | `'tbd_draft'`), `title`, `notes`, `location`, `time_mode` (`'fixed_utc'` | `'floating_local'` | `'all_day'` | `'unscheduled'`), `start_utc`, `end_utc`, `start_local`, `end_local`, `origin_tz`, `start_date`, `end_date`, `prep_min`, `travel_min`, `recovery_min`, `checklist`, `color_hex`, `rrule`, `recurrence_master_id`, `original_start_utc`, `is_cancelled`, `is_completed`, `sync_state` (`'local_only'` | `'clean'` | `'pending_push'` | `'conflict'`), `mirror_origin_item_id`, `mirror_origin_key`, `fuzzy_dedup_hash`.
4. **`public.item_dedup_links`**: `id`, `user_id`, `primary_item_id`, `duplicate_item_id`, `match_reason` (`'ical_uid'` | `'fuzzy_title_time'` | `'manual'`), `confidence`.
5. **`public.privacy_mirror_rules`**: `id`, `user_id`, `source_calendar_id`, `target_calendar_id`, `visibility_mode` (`'busy_only'` | `'masked_title'` | `'full'`), `masked_title_template`, `sync_buffers`, `include_tentative`, `enabled`.
6. **`public.mirror_instances`**: `id`, `user_id`, `rule_id`, `source_item_id`, `target_item_id`, `target_external_id`, `mirror_origin_key`, `last_mirrored_hash`, `last_mirrored_at`.
7. **`public.sync_outbox`**: `id`, `user_id`, `calendar_id`, `item_id`, `target_item_id`, `operation` (`'upsert'` | `'delete'`), `payload`, `idempotency_key`, `not_before_at`, `attempt_count`, `last_error`, `processed_at`, `cancelled_at`.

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
3. **Persistence & Rendering:** Record matches in `public.item_dedup_links` (`match_reason`: `'ical_uid'` | `'fuzzy_title_time'` | `'manual'`, `confidence`). `TokizoraEngine` merges linked duplicates visually into a single card with a subtle multi-account badge—**without deleting or mutating either remote calendar**.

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
2. **Surface in UI:** Cards with `sync_state == 'conflict'` highlight in **Warm Coral** (`#F07178` in Yozora / `#D94B54` in Asazora) and pause automated outbound pushes for that item until resolved.
3. **Three-Way Resolution:** Present side-by-side Local vs. Remote diff (`title`, `time_mode`, `location`, `notes`):
   - **Keep Local:** Fetch current remote `etag`, apply `Command::UpdateItem` with refreshed `etag`, and push via `sync_outbox`.
   - **Accept Remote:** Overwrite local fields from remote while preserving non-conflicting sidecar columns (`buffers`, `checklist`) if desired, setting `sync_state = 'clean'`.
   - **Keep Both:** Fork local changes into a new `LocalOnly` item (`id = new_uuid()`, `external_id = None`) and accept remote on the synced row.
