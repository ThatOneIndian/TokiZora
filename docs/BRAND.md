# Tokizora (`時空`) — Hoshizora Brand & Design Language (`docs/BRAND.md`)

> **Single source of truth for visuals on every platform.** Web (React Native Web), Desktop (Tauri v2, reusing the web UI), iOS (SwiftUI), and Android (Jetpack Compose) must look identical. The authoritative token values are the ones shipped in [`apps/web/src/theme/tokens.ts`](../apps/web/src/theme/tokens.ts) (`YOZORA_TOKENS`, `ASAZORA_TOKENS`, `ThemeTokens`). If a native platform and `tokens.ts` ever disagree, `tokens.ts` wins and the native file is the bug.

## 1. Suite & Naming

| Item | Value |
| :--- | :--- |
| Studio | **Hoshizora** (`星空`, "starry sky"), site `hoshizora.app` |
| This app | **Tokizora** (`時空`, "time and space"), `tokizora.hoshizora.app` |
| Siblings | **Xpenzes** (money) and **Kotonoha** (words) — same palette, type, glass, and motion rules |
| Tagline | "Time with room to breathe." |
| Bundle / group ids | Phones: `com.hoshizora.tokizora.app` (the Xpenzes pattern), App Group `group.com.hoshizora.tokizora.app`; desktop: `app.hoshizora.tokizora` (see [IOS.md](./IOS.md)) |
| Written form | `Tokizora` in prose; `時空` only as a mark (top bar, tray icon, empty states), never as running text |
| Theme names | **Yozora** (`夜空`, night sky, default dark) and **Asazora** (`朝空`, morning sky, light) |

Each Hoshizora app is a calm, local-first tool: no badges-for-badges'-sake, no red-dot anxiety, no loud onboarding. The sky is the canvas; content is the star.

## 2. Theme Tokens (exact values)

Token names are the property names of `ThemeTokens` in `apps/web/src/theme/tokens.ts`. Use the same names (camelCase, or the idiomatic casing on each platform per the table in section 9).

### 2.1 Surfaces, lines, text

| Token | Yozora (dark, default) | Asazora (light) | Use |
| :--- | :--- | :--- | :--- |
| `sky` | `#0B0C1A` | `#F6F5F0` | App canvas ("midnight ink" / "warm alabaster") |
| `surface` | `#101224` | `#EFEDE6` | Grid well, drawers, input wells |
| `elevated` | `#171A33` | `#FFFFFF` | Popovers, menus, raised cards |
| `glass` | `rgba(21, 24, 48, 0.72)` | `rgba(255, 255, 255, 0.85)` | Event cards, drawers (with `blur(14px)` where the platform can) |
| `glassStrong` | `rgba(21, 24, 48, 0.88)` | `rgba(255, 255, 255, 0.96)` | Modals, toasts, quick-add |
| `border` | `rgba(255, 255, 255, 0.08)` | `rgba(20, 22, 43, 0.10)` | 1px hairline on every glass surface |
| `borderHover` | `rgba(232, 200, 122, 0.32)` | `rgba(181, 139, 46, 0.42)` | Hover / focus ring (gold-tinted) |
| `gridLine` | `rgba(255, 255, 255, 0.05)` | `rgba(20, 22, 43, 0.07)` | Hour lines |
| `gridHalfLine` | `rgba(255, 255, 255, 0.025)` | `rgba(20, 22, 43, 0.035)` | Half-hour lines |
| `textPrimary` | `#F3F4FA` | `#14162B` | Titles, times |
| `textSecondary` | `#9CA3C4` | `#525874` | Locations, labels |
| `textMuted` | `#5B6282` | `#8A90AB` | **Decorative only** (dividers, disabled glyphs) — below AA as text |
| `textTertiary` | `#8189B0` | `#5F6684` | Gutters, placeholders, captions (AA-safe replacement for `textMuted` as text) |

### 2.1a AA-safe accent text tokens

Spec accents (section 2.2) are for **fills, borders and indicators**. Any *text* drawn in an accent colour uses its `*Text` token, which is >= 4.5:1 on `sky`, `surface`, `elevated` and composited `glass` in that theme.

| Token | Yozora | Asazora |
| :--- | :--- | :--- |
| `goldText` | `#E8C87A` | `#7A5A10` |
| `blueText` | `#7C9EF8` | `#2F52C4` |
| `tealText` | `#64D2C5` | `#116A64` |
| `roseText` | `#E684A7` | `#A33A64` |
| `coralText` | `#F07178` | `#AE2F38` |

### 2.2 Accents (each has a `*Soft` tint for fills)

| Token | Yozora | Asazora | `*Soft` (Yozora / Asazora) | Name | Semantics |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gold` | `#E8C87A` | `#B58B2E` | `rgba(232, 200, 122, 0.14)` / `rgba(181, 139, 46, 0.14)` | Celestial Gold | Primary Tokizora accent: Today, current-time horizon and its `✦`, context ribbons, focus |
| `blue` | `#7C9EF8` | `#4A6FE0` | `rgba(124, 158, 248, 0.14)` / `rgba(74, 111, 224, 0.12)` | Starlight Periwinkle | `FixedUtc` / synced work meetings |
| `teal` | `#64D2C5` | `#1E8F85` | `rgba(100, 210, 197, 0.14)` / `rgba(30, 143, 133, 0.12)` | Moonlit Teal | `FloatingLocal` / travel events (carry the `LOCAL` badge) |
| `rose` | `#E684A7` | `#C7537F` | `rgba(230, 132, 167, 0.14)` / `rgba(199, 83, 127, 0.12)` | Sakura Rose | Personal / milestones |
| `coral` | `#F07178` | `#D94B54` | `rgba(240, 113, 120, 0.16)` / `rgba(217, 75, 84, 0.14)` | Warm Coral | Conflicts, sync warnings, destructive confirmation only |

Rules:
- Accent hue is **meaning**, never decoration. Do not use `coral` for anything but conflicts, sync warnings, and destructive confirms.
- Asazora accents are deliberately darker than Yozora accents so contrast holds on alabaster. Never reuse Yozora hexes in light mode.
- A per-item `colorHex` (on `CalendarItem`) may override the card accent; it never changes the `FixedUtc` / `FloatingLocal` indicator, which stays `blue` / `teal`.
- Conflict items get a `coral` outline plus a `coralSoft` wash; state is never conveyed by colour alone (add the `⚠` / `LOCAL` / `Conflict` text).

### 2.3 Discrepancies between `CLAUDE.md` / `SPEC.md` and `tokens.ts` (tokens.ts wins)

1. `CLAUDE.md` lists only the Yozora accent hexes. `tokens.ts` (and `SPEC.md`) define **different Asazora accents** (`gold #B58B2E`, `blue #4A6FE0`, `teal #1E8F85`, `rose #C7537F`, `coral #D94B54`). Native apps must ship the Asazora set above.
2. `CLAUDE.md` says Asazora "cards `#FFFFFF`". In code `#FFFFFF` is `elevated`; Asazora `glass` (event/drawer cards) is `rgba(255, 255, 255, 0.85)`. Use the token, not the literal.
3. `CLAUDE.md` calls `#101224` the "grid well"; in code that is `surface`. `CLAUDE.md` calls `#0B0C1A` the "canvas"; in code that is `sky`.
4. `tokens.ts` adds tokens not in `CLAUDE.md` / `SPEC.md`: `glassStrong`, `gridLine`, `gridHalfLine`, and all five `*Soft` tints. They are normative.
5. `SPEC.md` shows the `sky/surface/elevated/glass/border/borderHover/text*` and five accents only; treat the table above as the superset.
6. `CLAUDE.md` / `SPEC.md` say "`CoreBridge` TypeScript interface". At base, `CoreBridge` is a concrete **class** in `apps/web/src/bridge/CoreBridge.ts` (re-exported from `bridge/index.ts`). Resolved: `CoreBridge` is now a facade over the `CoreBridgeTransport` interface (`WasmCoreTransport` on web, `TauriCoreTransport` on desktop).

(Items 1-6 are for the Lead to reconcile in `CLAUDE.md` / `SPEC.md`; this file does not edit them.)

## 3. Typography

| Role | Family stack (`tokens.ts`) | Where |
| :--- | :--- | :--- |
| Editorial (`editorialFont`) | `'Cormorant Garamond', Georgia, 'Times New Roman', serif` | **Only** the Month/Year hero, the `時空` mark, and empty states. Never in a dense time slot, pill, or gutter. |
| UI (`uiFont`) | `'Outfit', 'Noto Sans JP', -apple-system, BlinkMacSystemFont, sans-serif` | Everything else: cards, pills, chips, buttons, drawers, widgets |
| Numerals (`tabularNumsStyle`) | `fontVariant: ['tabular-nums']` + `fontFeatureSettings: '"tnum"'` | **Mandatory** on hour gutters, start/end labels, durations, buffer badges (`+25m travel`), countdowns, the 5s grace bar label |

Scale used by the web app (match on native, in points / sp): event title 13 (11.5 compact), secondary line 10.5-11, buffer / badge captions 8.5-10, gutter 10. Weights: 500-600 for titles and labels, 600-700 for badges and small caps. Japanese text (`時空`, `Noto Sans JP`) uses the UI family; the mark uses Cormorant only for its Latin companion.

## 4. Iconography & Marks

- **App icon** (`TokizoraIcon.tsx`, 64x64 viewBox): `#0B0C1A` rounded square (`rx 14`), `#E8C87A` calendar frame (`rx 8`) with two top pill binding cutouts (`#0B0C1A`), `#151830` interior with three staggered horizontal bars (`#686C8E`, `#7C9EF8`, `#E8C87A`), and a pure `#FFFFFF` four-pointed sparkle at the upper right. Native platforms render the same SVG path data (`SVG` -> `Image` asset, Compose `ImageVector`, SF-style template asset for the macOS tray as a monochrome `時空`).
- **`✦` (four-pointed star)** is the Tokizora punctuation mark: the current-time horizon anchor in the gutter (gold), the quiet-hours seam label, and the sync-ready dot. Always the literal glyph `✦`; never an emoji star.
- **Feature icons** are 1.5px stroke, round caps, `textSecondary` by default, `gold` when active. Do not mix filled and outlined glyph sets.
- **Badges**: `LOCAL` (teal, `FloatingLocal`), buffer captions (`10m prep`, `25m travel`, `15m recovery`), sync pill (`Local-first · Ready`).

## 5. Layout Rules

1. **No mystery dots.** Month cells, widgets, and tray popovers show scannable, truncated **event title pills** (`maxLines = 1`, ellipsis) — never untitled coloured dots. Overflow reads `+N more`.
2. **Quiet hours seam.** Hours `00:00-06:00` (360 min, `QuietHoursConfig` defaults `startMin 0`, `endMin 360`) collapse into a single **28px** (`seamPx`) horizon seam labelled by the core (`QuietHoursSummary.label`): `✦ 6 quiet hours` (core emits `✦ {n}m quiet hours` for non-hour-multiple spans). The seam expands on tap; linear hour coordinates start at `06:00` (`gridStartMin`). Default `pxPerHour` is 64.
3. **Layered grid** (top to bottom): context ribbons (`gold`, frosted), all-day items, quiet-hours seam, timed grid.
4. **Event card**: glass fill, 1px `border`, solid **3px left accent bar** (`blue` `FixedUtc`, `teal` `FloatingLocal` + `LOCAL`, `rose` personal), flush diagonally hatched **buffer wings** (prep / travel above, recovery below) taken from the core `prepWing` / `travelWing` / `recoveryWing` spans; never recompute layout in the UI.
5. **Current-time horizon**: `1.5px` `gold` line with a `✦` anchor in the gutter, only on today's column.
6. **Radii**: cards 8, chips / pills 4-7, wings 3.5, icon 14/64. Spacing on a 4px grid.
7. **Glass**: `glass` fill + `border` hairline + `blur(14px)`. Where blur is unavailable (Android < 12 widgets, Glance), fall back to `glassStrong` with no blur — never to an opaque grey.
8. **Conflicts** use `coral` outline + `coralSoft`; sync warnings use `coral` text on `coralSoft`.

## 6. Motion

- Hover / focus transitions: `140ms ease` on `border-color` and `box-shadow` (as in `EventCard`). Keep all UI transitions between 120 and 220 ms with ease-out; no bouncing, no parallax.
- **5-second sync grace bar**: the Undo toast shows a linear countdown bar that drains over exactly `SYNC_GRACE_WINDOW_MS = 5000` ms (core constant), gold on `glassStrong`. Undo within the window cancels the pending outbound sync.
- Respect reduced motion (`prefers-reduced-motion`, iOS Reduce Motion, Android animator scale 0): the bar becomes a static label with a numeric countdown (`tabular-nums`).
- Do not add decorative animation. At most, the current-time `✦` may pulse gently; nowhere else.

## 7. Voice & Copy

- Calm, concrete, lower-case verbs; no exclamation marks, no guilt. Good: "Nothing planned. Room to breathe." Bad: "You have no events!".
- Tagline: **"Time with room to breathe."**
- Status pill: `Local-first · Ready` (SPEC.md). Future sync states follow the same shape (for example `Syncing in 5s`, `Synced`, `Conflict — pick a version`); these are proposals, not shipped strings.
- Undo toasts name the action using the core `undoLabel` (`Undid: <label>` on undo).
- Errors speak plainly and never expose `CoreErrorKind` strings (`invalidTimeZone` -> "That time zone isn't available.").
- Empty states are the one place for `Cormorant Garamond` + `✦` (the web TBD drawer already uses "Room to breathe").
- Dates in UI are locale-aware; wire/storage formats stay ISO 8601 (see [SYNC.md](./SYNC.md)).

## 8. Time-Mode Visual Language (product-critical)

| `timeMode.kind` | Accent | Marker | Behaviour on time-zone switch |
| :--- | :--- | :--- | :--- |
| `fixedUtc` | `blue` | none | Block moves to the new zone's wall clock |
| `floatingLocal` | `teal` | `LOCAL` badge | Wall clock pinned (19:00 stays 19:00) |
| `allDay` | `gold` ribbon / `rose` personal | date chip | Date-only, no zone |
| `unscheduled` | dashed `border` | `TBD` / checkbox | Lives in the TBD & Tasks drawer |

Multi-time-zone gutters show the primary `viewTz` plus up to `MAX_SECONDARY_TIMEZONES = 3` secondary zones side by side (web `UserPreferences.secondaryTimeZones`).

## 9. Per-Platform Token Mapping

| Concept | Web (RN Web, `apps/web`) | Desktop (Tauri v2) | iOS (SwiftUI) | Android (Compose) |
| :--- | :--- | :--- | :--- | :--- |
| Token source | `theme/tokens.ts` `ThemeTokens` via `ThemeContext` | Same web bundle (no remap) | `TokizoraTheme` struct mirroring `ThemeTokens` field names; `Color(hex:)` assets in an asset catalog with Light/Dark appearances | `TokizoraColors` data class + `LocalTokizoraColors` `CompositionLocal` ([ANDROID.md](./ANDROID.md)) |
| Theme switch | `ThemeMode = 'yozora' \| 'asazora'`, persisted in `UserPreferences.theme` | Same; optionally follow OS appearance on first run | `ColorScheme` -> Yozora / Asazora, user override persisted | `isSystemInDarkTheme()` default, user override persisted |
| Glass | `backgroundColor: glass` + `backdropFilter: blur(14px)` (`glassBlurStyle()`) | Same CSS; window `transparent` + macOS vibrancy for quick-add / tray | `.background(.ultraThinMaterial)` tinted with `glass`, plus 1px `border` overlay | No `Modifier.blur` (it blurs the node's own content, not what is behind it): `glass` fill + `border`; window-level / `RenderEffect` backdrop blur only on API 31+ |
| Hairline | `borderWidth: 1, borderColor: border` | same | `.overlay(RoundedRectangle().stroke(border, lineWidth: 1))` | `Modifier.border(1.dp, border)` |
| Editorial font | `editorialFont` | same | `Font.custom("Cormorant Garamond", size:)` | `FontFamily(Font(R.font.cormorant_garamond_*))` |
| UI font | `uiFont` | same | `Font.custom("Outfit", size:)` with `Noto Sans JP` fallback via `UIFontDescriptor` cascade | `FontFamily(Outfit, NotoSansJP)` |
| Tabular numerals | `tabularNumsStyle` | same | `.monospacedDigit()` | `fontFeatureSettings = "tnum"` |
| Accent semantics | `blue` / `teal` / `gold` / `rose` / `coral` | same | `.fixed` / `.floating` / `.context` / `.personal` / `.conflict` aliases onto the same five | same aliases on `TokizoraColors` |
| Horizon seam | `TimeGrid` seam (28px) | same | 28pt `Rectangle` + `✦` label from `quietHours.label` | 28.dp `Box` + label |
| Widgets | n/a | tray / menu-bar agenda (monochrome `時空` template icon) | WidgetKit (pills, no dots) | Glance (pills, no dots) |
| Motion | CSS `transition: 140ms ease` | same | `.animation(.easeOut(duration: 0.14))` | `tween(140, easing = FastOutSlowInEasing)` |

## 10. Checklist for Any New Surface

1. Uses only `ThemeTokens` names; no literal hex outside the icon and this file.
2. Both themes verified; Asazora uses the Asazora accents.
3. `tabular-nums` on every number; Cormorant only on editorial anchors.
4. No untitled dots; truncated title pills instead.
5. Layout (`columnIndex`, `coreSpan`, wings, `quietHours`) comes from the core projection; the UI paints, it does not compute.
6. Copy follows section 7.
