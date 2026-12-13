# Tokizora (`時空`) — Auto Travel Time Blueprint (`docs/TRAVEL.md`)

> **Status:** Core model, commands, request planner, a `MockTravelProvider`, and the UI of all four apps are implemented. The phones have no runner of their own: the request `refreshDemoTravel` plans and applies the same demo estimates inside the core (`demo_minutes` in `travel.rs`; keep it in step with `mockTravelMinutes` on the web). Live map providers (Google Routes, Apple MapKit, Mapbox/OSRM) are **design only** until network integrations are in scope (see `CLAUDE.md`).

## 1. Goal

Every event already has a travel buffer (`buffers.travelMin`), drawn as the commute block before it. **Auto travel time** fills that number from a maps provider: the user opts in per event and Tokizora estimates how long it takes to get there from where they will be, arriving by the event's start.

User-facing rules:
- **Off by default**, globally and per event (privacy: locations leave the device only when enabled). Matches the "local stays local" default in [SYNC.md](./SYNC.md).
- **Personal, never shared.** Estimates and home/work addresses live in a local travel sidecar, not on the event, so they are never pushed to Google/Outlook/iCloud and never sent to other members of a shared calendar. On a shared "Japan Trip" calendar each member gets their own estimate, including on view-only calendars.
- **Undo-friendly.** Turning auto travel on/off, changing its mode, or pressing "Refresh" is one undoable step. Background refreshes do not enter the Undo history (so Undo keeps meaning "my last action").

## 2. Architecture

```text
            ┌──────────────────────────── tokizora-core (pure, no network) ───────────────────────────┐
            │ TravelSettings (global)   TravelPlan per item (sidecar)   plan_travel_requests(range)    │
            │ SetTravelSettings / SetTravelPlan / ApplyTravelEstimates  ──► effective travel buffer   │
            └──────────────▲───────────────────────────────────────────────┬──────────────────────────┘
                           │ TravelEstimate[]                              │ TravelRequest[]
            ┌──────────────┴───────────────────────────────────────────────▼──────────────────────────┐
            │ Host TravelRunner  ──►  TravelTimeProvider (pluggable)                                   │
            │   web:     MockTravelProvider now; later Supabase Edge Function → Google Routes API      │
            │   desktop: MockTravelProvider now; later Tauri Rust → Google Routes (key in OS keychain) │
            │   iOS:     demo now; later MKDirections           Android: demo now; later Google Routes   │
            └──────────────────────────────────────────────────────────────────────────────────────────┘
```

The core decides **what** to ask (which events, from where, to where, arrive-by when, which mode) and applies answers; hosts only perform the lookup. Provider API keys never ship in the web bundle.

## 3. Core Model (`tokizora-core`, all serde `camelCase`, additive)

```rust
pub enum TravelMode { Driving, Transit, Walking, Cycling }            // snake/camel per serde rules

pub struct TravelSettings {                 // engine-level, persisted in EngineSnapshot.travelSettings
    pub enabled: bool,                      // master switch, default false
    pub default_mode: TravelMode,           // default Driving
    pub home_address: Option<String>,       // personal; never synced
    pub work_address: Option<String>,
}

pub enum TravelOrigin {                     // how to resolve "where am I coming from"
    Auto,                                   // previous located event that day, else home (default)
    Home, Work,
    Custom { address: String },
}

pub struct TravelPlan {                     // per item id, persisted in EngineSnapshot.travelPlans
    pub mode: TravelMode,
    pub origin: TravelOrigin,
    pub estimate: Option<TravelEstimateValue>,
}

pub struct TravelEstimateValue {
    pub minutes: u16,                       // clamped 0..=1440 like other buffers
    pub provider: String,                   // "mock", "google_routes", "apple_mapkit", ...
    pub computed_at_ms: i64,
    pub origin_label: String,               // e.g. "From Hoshizora Design Review" / "From home"
    pub input_fingerprint: String,          // hash of origin address|destination|mode|arrive_by
}
```

**Effective travel buffer.** Projection uses `plan.estimate.minutes` when `settings.enabled` and the item has a plan with an estimate; otherwise the item's own `buffers.travelMin`. The stored item is never modified, so turning auto travel off restores the manual value exactly. Projected items carry `travelAuto: { minutes, provider, originLabel, stale }` so UIs can badge it ("~24 min by transit · From home").

## 4. Commands (reversible, through `Command` / `EngineRequest` / WASM / Tauri IPC)

| Command | Effect | History |
| :--- | :--- | :--- |
| `SetTravelSettings { settings }` | Replace global travel settings | Undoable |
| `SetTravelPlan { itemId, plan: Option<TravelPlan> }` | Enable/configure (`Some`) or disable (`None`) auto travel for an item | Undoable |
| `ApplyTravelEstimates { estimates: TravelEstimate[], recordHistory: bool }` | Store provider answers (`TravelEstimate { itemId, minutes, provider, originLabel, inputFingerprint, computedAtMs }`). Estimates whose fingerprint no longer matches the current request are rejected as stale (ignored, reported back). | Undoable only when `recordHistory` (the user pressed Refresh). The automatic lookup after enabling or reconfiguring passes `false`, so enabling stays one Undo step |

`ApplyTravelEstimates` is an `EngineRequest` / engine method rather than a `Command` variant, because it returns the accepted and rejected item ids.

None of these queue provider sync (sidecar-only), and none are blocked on read-only (`viewer` / `free_busy`) layers because they never alter the shared item. Unknown item ids return `ItemNotFound`; deleting an item drops its plan in the same undoable step.

## 5. Request Planner

`plan_travel_requests(start_date, end_date, view_tz, now_ms, force_item_id: Option<String>) -> Vec<TravelRequest>`

`force_item_id` also returns that item's request when its estimate is still fresh (reason `Stale`); only the Inspector's Refresh button uses it.

```rust
pub struct TravelRequest {
    pub item_id: String,
    pub destination: String,                // item.location (trimmed); items without one are skipped
    pub origin_address: Option<String>,     // None => cannot plan (e.g. Auto with no prior event and no home)
    pub origin_label: String,
    pub mode: TravelMode,
    pub arrive_by_utc: String,              // occurrence start (FixedUtc instant / FloatingLocal resolved in its origin tz)
    pub input_fingerprint: String,
    pub reason: TravelRequestReason,        // Missing | InputsChanged | Stale
}
```

- Only when `settings.enabled`; only items with a plan, a non-empty location, a timed start in the window (viewport-only, same `± 14 days` rule as recurrence), and not cancelled/completed.
- **Origin `Auto`:** the latest located, non-cancelled timed item that ends at or before this item's start on the same local day; else `home_address`; else unplannable (`origin_address: None`, UI shows "Add a home address").
- **Staleness:** re-request when there is no estimate, the fingerprint changed (event moved, location/mode/origin changed, previous event changed), or the estimate is older than 24 h for events more than a day away, 6 h for events 3 to 24 h away, or 30 min for events within the next 3 h (live traffic).
- **Recurring series:** v1 keys the plan by the master id and estimates for the next upcoming occurrence in the window; per-occurrence traffic is a follow-up.
- Pure and deterministic: no clock reads beyond `now_ms`, no network.

## 6. Providers

```ts
interface TravelTimeProvider {
  readonly id: string;                                   // 'mock' | 'google_routes' | 'apple_mapkit' | ...
  estimate(requests: TravelRequest[], signal?: AbortSignal): Promise<TravelEstimate[]>;
}
```

- **`MockTravelProvider` (implemented):** deterministic minutes from a stable hash of `origin|destination|mode` (walking > transit > cycling > driving), no network. Used by tests, demos and until a live provider is enabled. UIs label its results "estimated (demo)".
- **Google Routes API (design):** `computeRouteMatrix` with `travelMode`, `arrivalTime` (transit) / `departureTime` + `TRAFFIC_AWARE` (driving), batched per refresh. Called from a Supabase Edge Function (web) or the Tauri process (desktop) so the key is never in the client. Billed per element: cache by fingerprint, batch, and respect the staleness rules above.
- **Apple MapKit (design):** `MKDirections.calculateETA` on iOS/macOS (on device, no key in our code); MapKit JS is possible on web.
- **Mapbox / OSRM (design):** cheaper or self-hosted fallback; weaker live traffic and transit.

## 7. Host Runner (web now, same contract on desktop/mobile)

1. On load, view change, and every 10 min while visible: `planTravelRequests(visible range)`.
2. Drop requests with no origin (surface a hint), dedupe by fingerprint, batch to the provider (abortable).
3. `applyTravelEstimates(results, recordHistory: false)`, including the first lookup after enabling or changing mode/origin/address; only an explicit Refresh passes `true`.
4. Errors never block the UI: keep the previous estimate, mark it stale, retry with backoff.

## 8. UI (Hoshizora)

- **Settings:** "Auto travel time" master switch (off), default mode, home and work address fields, provider line ("Demo estimates — live maps coming soon").
- **Item Inspector:** "Auto travel time" switch, mode chips (Drive / Transit / Walk / Cycle), origin picker (Auto / Home / Work / Custom), and a line like "~24 min by transit · From Hoshizora Design Review · estimated (demo)" with a Refresh button. The manual travel minutes field is shown read-only while auto is on.
- **Grid:** the travel block keeps the existing buffer style; an auto value adds a small `✦ auto` caption with `tabular-nums` minutes. Conflicts caused by a longer travel time use the standard coral conflict treatment.

## 9. Sync, Schema & Privacy

- Travel settings and plans are device/user-local sidecar data. When cloud sync lands they belong to a per-user table (e.g. `user_travel_plans (user_id, item_id, mode, origin, …)` with own-row RLS), never to `calendar_items`, so shared-calendar members never see each other's origins.
- Addresses and destinations are sent to the chosen provider only when the user enables auto travel; the provider line in Settings names who receives them.
- Retain only the latest estimate per item; no location history.

## 10. Follow-ups

Leave-by notifications (desktop/mobile), per-occurrence estimates for recurring series, geocoding/autocomplete for addresses, "arrive N minutes early" padding, live provider adapters, and a shared-trip "meet-up point" origin.
