# Tokizora (`時空`) — Native iOS & iPadOS (`docs/IOS.md`)

> **Status:** first version built 2026-12-12 (`apps/ios`, iPhone); iPad layouts and account sync since 2026-12-22. Sections 1 and 2 describe what exists. Sections 3 and 4 are still blueprint: the widgets and the EventKit reading that exist are described in section 1; writing to EventKit is not built.
> Visual rules: [BRAND.md](./BRAND.md).

## 1. What exists

| Piece | Where | Notes |
| :--- | :--- | :--- |
| Bridge crate | `crates/tokizora-uniffi` | UniFFI 0.33. `TokizoraFfiEngine`: `new`, `fromSnapshotJson`, `dispatchJson(request, nowMs)`, `canUndo`, `canRedo`. `nowMs` defaults to the system clock. |
| Swift package | `apps/ios/TokizoraCoreKit` | `Models.swift` mirrors the JSON types; `Engine.swift` is the typed wrapper. The xcframework and `Generated/` are build output and not committed. |
| App | `apps/ios/Tokizora` | SwiftUI, iOS 18+, iPhone (portrait) and iPad. Day, Month, To do, Settings, Quick Add, editor. |
| Widget | `apps/ios/TokizoraWidget`, `apps/ios/Shared` | Agenda for the home and lock screen, Month for the home screen. `Shared` is compiled into both the app and the widget. |
| Tests | `apps/ios/TokizoraTests`, `TokizoraUITests` | Model and storage tests, and runs through the UI: Quick Add → edit → undo, choosing a time by dragging, moving, resizing and searching, and automatic travel with the month. |

**Choosing a time by dragging** (`Views/HoldAndDrag.swift`): hold, then drag. It is a UIKit recogniser because a SwiftUI drag inside a scroll view stops the day from scrolling and the days from paging.

**Moving and resizing events** uses the same recogniser on each card (`DayTimeline.drag`). In Week a card can also land in another day: the columns share one `DayDrag`, and a drag just let go does not count as a swipe to the next days. `EventCard` is not a `Button`: a button takes the touch first and the hold then scrolls the day instead.

**Decisions that differ from the first blueprint**
- **JSON instead of typed UniFFI records.** Swift calls the core's existing `dispatch_json` (`EngineRequest` in `crates/tokizora-core/src/api.rs`), so there is one wire contract and no second set of Rust types to keep in step. `testEveryEngineFieldSurvivesASwiftEdit` fails if a field is lost in Swift: a new `CalendarItem` field in Rust must also be added to `Models.swift`.
- **One snapshot file instead of SQLite.** The engine snapshot is written atomically, with file protection, to Application Support (`tokizora.json`). A damaged file is set aside, never overwritten. Section 3 is the plan for when widgets need shared storage.
- **Repeating items:** edits go through the core's `editSeries` and `deleteFollowing`; saving or deleting a single occurrence goes through `saveItem` and `removeItem`, which store it as an exception the same way on every app.

**Fonts:** `Shared/Fonts` holds the variable Outfit and Cormorant Garamond files from `google/fonts` (SIL Open Font License, stated inside each file), listed in `Info.plist` and `Widget-Info.plist` under `UIAppFonts`. `時空` uses the system serif because Cormorant has no kanji. Tab labels, date buttons and toolbar buttons keep Apple's font.

**Event alerts** (`Model/Alerts.swift`, off by default): which alerts exist and when is decided by `tokizora_core::alerts` (request `upcomingAlerts`), the same rules as the Mac. iOS delivers them while the app is closed, so the next 60 (up to 60 days ahead) are scheduled and rescheduled after every change and whenever the app opens. If there are more than 60, a last notification asks the user to open the app. The text says "Starts in 30m", not a clock time, because it is written ahead and the phone may change time zone; floating events use a wall-clock trigger so they move with it. Opening an alert opens its event. Keep the delegate's completion-handler methods: the `async` versions crash UIKit.

**Alert for one event:** the form's Alert row (`alertLeadMin`) overrides the notice from Settings or turns it off for that event. An alert set for a moment that has already passed is not shown.

**Running late on an alert:** press and hold an alert for "Running 15 min late" and "Running 30 min late". They move that event and everything after it that day, with the phone unlocked but the app closed, and a banner says how many moved.

**Calendars and files** (`Views/CalendarsView.swift`, in Settings): make, rename and color calendars, choose which show, and import and export `.ics` files. An item's calendar is chosen in its form; repeating items stay where they were made. A file opened from another app is offered, never added without a yes. **Find a time** (`FindTimeView.swift`) is in the ⋯ menu; **Copy as text** and **Share** send the times shown, with the other zone when one is chosen (`formatSlots`); a **trip** opens as a plan by day (`TripView.swift`). The rules for all three are in the core.

**Agenda widget** (small, medium, large, lock screen): what is left of today, then tomorrow; same rules as Android's. The calendar file stays in the app's own storage. After every change the app writes a copy with the theme and time zone to the App Group `group.com.hoshizora.tokizora.app` (`Shared/WidgetData.swift`), which the widget only reads. It redraws after a change, when something ends and at midnight, without the app being opened. The App Group must be registered to the developer account before a release.

**Month widget** (large, `MonthWidget.swift`): the current month with titles on each day, one trip bar per week and `+N` for what does not fit. A tap on a day opens it. It redraws after a change and at midnight.

**Automatic travel time:** the settings, the plan of each event and the estimates are the shared ones from [TRAVEL.md](./TRAVEL.md). `CalendarStore.refreshTravel` asks the core for its built-in demo estimates (`refreshDemoTravel`) after a change, on opening a day and twice a minute. An event and its plan are saved as one undo step (command `batch`).

**The iPhone's own calendars** (`Model/DeviceCalendars.swift`, off by default): reads EventKit for a year back and two years ahead and hands the events to the engine with `setDeviceCalendars`; ids start with `device:`. The engine shows them read-only and leaves them out of the saved file, undo, exports, alerts and travel. A tap opens Apple's own event page, where they can be edited. They are read again when EventKit reports a change or the app comes forward; the widgets show what was read last.

**Backup and restore** (`Views/BackupSection.swift`, `Model/Backups.swift`, Settings → Backup): the core's `exportBackup`, `inspectBackup` and `restoreBackup` make and read one JSON file, `Tokizora 2026-12-13 1830.json`, with everything stored (settings of the app are not in it). *Back up now* writes into the chosen folder, or opens the system save dialog when there is none. *Choose folder…* takes any folder from the Files picker, iCloud Drive included, and keeps it as a security-scoped bookmark (a stale one is renewed; a folder that is gone is reported in coral and has to be chosen again). With a folder, a copy is made when the last good one is 7 days old or more, checked when the app opens, becomes active or goes to the background (inside a background task), and after an import of 20 items or more; a failed copy is retried at the next check and never shows a toast. An empty calendar is never copied automatically, nor on choosing a folder, so a reinstall can't push good copies out. Only files named exactly `Tokizora yyyy-MM-dd HHmm.json` that are regular files are listed or deleted; the newest 8 stay. Folder access is off the main actor through `NSFileCoordinator`. *Restore…* picks a `.json` (100 MB at most), shows the engine's own message if it is not a backup, and otherwise asks first. `CalendarStore.restore` works on a copy of the engine, writes what was replaced to `<calendar>-before-restore/before-restore-<ms>.json` (newest 5 kept), then the new calendar, and only then swaps the engine in (`adopt`, shared with `load`): a failure at any step changes nothing on screen or disk. Undo is empty afterwards. *Bring back* restores the newest of those through the same question.

**Not verified for backups:** iCloud Drive and its latency, bookmarks to folders on other providers, and the background task on a real phone. Most tests use temporary folders (a bookmark of one) and, in UI tests, `-uiTestingBackups`, which stands in for the picker; one drives the real Files picker to a folder on the simulator. Saving and opening through it was tried there once with a throwaway UI test.

**Week start and clock** (`Shared/DeviceLocale.swift`): the phone's first weekday (Sunday, Saturday, anything else Monday) and its 12/24-hour clock are read fresh and sent to the engine with `setDeviceLocale` as soon as any engine is created, and again when the app comes forward or the locale changes (then the screens and widgets redraw). The widget process reads its own. The clock follows the 24-Hour Time switch, not only the region: its two flags (`AppleICUForce24HourTime`, `AppleICUForce12HourTime`) are read first, then the `j` hour template. Settings has **Week starts on** (As on this device, Sunday, Monday, Saturday), stored as the engine preference `weekStart` by read-modify-write; it is an ordinary command with no toast. Month, the week strip, the Month widget and the editor's date pickers start on that day; Month and the widget ask the core once with `projectMonth`. Every time Swift writes itself (hour gutter as `2 PM`, now-line, drag labels, second zone, search, Quick Add, find a time, quiet-hours note, agenda time column) goes through `DeviceLocale.clock`; machine text built for the engine stays 24-hour (`CivilTime.hhmm`). Not verified on a real iPhone: the Settings switch itself (the simulator is forced with the same flags through launch arguments) and widget layout with the longest 12-hour labels (only the app was looked at).

**Holidays** (`Views/HolidayView.swift`, off by default): Calendars has a **Holidays** card with a switch for Japan and for the United States (engine preference `holidays`, so a switch is an undo step, and the choice is saved with the calendar). The engine adds them to each day's all-day items, ids starting `holidays:`; they are never saved in the file, a backup or an `.ics`, never alerted or counted in the calendars' item counts. `CalendarItem.isShownOnly` (the phone's events and holidays) names what cannot be changed; the engine refuses writes to it too. Day shows the English name with the Japanese one smaller underneath (VoiceOver reads both); month pills and widgets show the English title. A tap, from Day, search or an Agenda widget line, opens a read-only medium sheet (names, date, calendar) because `RootView.edit` sends every item there first. Holidays are all-day, so hold-and-drag, resize and the cards' accessibility actions never see them. Not verified: the widget tap on a real iPhone (only the link's lookup is tested) and Japanese glyph rendering in widgets.

**First-run setup** (`Views/SetupView.swift`): one sheet, "Make it yours", with Theme, Week starts on, Holidays (Japan, United States, none preselected), Show your phone’s calendars, Alert me before events, and Done or Skip. It is offered only when the app opens with no calendar file (a damaged or locked file counts as data) and `setupSeen` is not in the defaults; an older install gets `setupSeen` set silently on its first launch, and a new one gets it set before the sheet appears. Nothing is applied until Done; Skip and swiping away apply nothing. Done changes the app's settings and puts every engine preference in one change made on a copy: the calendar is saved and continues from a fresh engine, so there is no undo step and no toast. The phone's calendars switch asks for permission when turned on and goes back off quietly when refused; alerts use the usual setting and permission flow. The sheet waits while anything else has the screen (an item, Quick Add, search, a Backup picker or question, an offered file); an offered file's question waits until the sheet is closed. Debug launch arguments: `-uiTesting` starts past it, `-uiTestingSetup` shows it and keeps its storage between launches (`-uiTestingWipe` starts that storage over, `-uiTestingLight` starts in Asazora). Not verified: the real permission dialogs (the simulator tests do not answer system prompts) and a widget or alert tap arriving while the sheet is open (only the gate's rule is tested).

**Alert per calendar, and counting down:** The calendar editor (CalendarsView.swift) has an Alert row that writes `subscription.alertLeadMin`; the event form's first Alert choice is named by `AlertLead.inherited` (AlertLead.swift), and both rows share `AlertPicker` and `AlertLead.choices`. The form's Count down the days switch (`ItemDraft.countsDown`) writes `countdown` as nil when it equals the default (trips yes, others no) and is hidden for daily repeats and undated items.

**Countdowns:** Trips show their countdown through CalendarStore.countdownPhrase (cached per revision and day) in TripView, the Day banner (DayTimeline) and the month ribbon (MonthView); Shared/Countdowns.swift holds CountdownLine, the date-based day count and the wording; TokizoraWidget/CountdownWidget.swift is the small and lock-screen widget with a timeline entry per midnight, registered in the widget bundle.

**Busy days:** Month cells and the Month widget are tinted by ProjectedDay.busyLevel through Theme.busyShade (gold at 14% scaled by level/3); AppSettings.shadeBusyDays (default on) is set in Settings and handed to the widget as the optional WidgetData.shadeBusy (absent means on); ProjectedDay.busyWord in Shared/MonthWeeks.swift gives the spoken "busy" and "very busy".

**Shortcuts, the control, sharing and ticking in the widget:** Shortcuts: Tokizora/Intents/Shortcuts.swift has AddEventIntent, ShowTodayIntent and RunningLateIntent (each opens the app; `IntentRouter` in Shared/QuickAddIntent.swift hands the request to RootView, which opens Quick Add filled in, shows today, or runs Running late with its Undo); TokizoraWidget has `QuickAddControl` (ControlWidget running OpenQuickAddIntent). TokizoraShare is a Share extension (text and links, `ShareView` in Shared) that reviews the words with Quick Add's live preview and, on Add to calendar, appends to `Shared/Outbox.swift` (outbox.json in the app group); a link goes into the notes. The app takes the outbox in at launch and when it comes forward (`CalendarStore.takeInOutbox`: new items as one undo step with a toast, ticks set done, entries removed only after saving, items never added twice). The agenda widget ticks tasks with `TickTaskIntent` through the same outbox and applies it to its own copy when it draws.

**Templates:** Templates (TemplatesView.swift): the form's Save as template… asks for a name (the title is suggested) and saves `templateFromItem`; Quick Add shows chips while the field is empty or starts with `/` and its preview says "From the template"; Calendars has a Templates page to rename, change the basics (type, time, length, calendar, prep/travel/recovery, alert, location, notes) and delete, with Undo. `CalendarStore.templates/saveTemplate/removeTemplate` wrap the engine; the toast offers Undo although templates have no item ids.

**Day, Week, Month, Agenda:** The Calendar tab (CalendarView.swift) holds the shared header and a ViewSwitch over DayView, WeekView, MonthView and AgendaListView; AppSettings.calendarMode keeps the choice and RootView.showDay (widget tap, search hit, trip day) selects Day. DayTimeline.swift is split into DayTimeline, DayColumn (one day's grid, cards and drag), HourGutter and SeamButton; WeekView pages by WeekLayout.days (3, 7 turned, 2 or 1 and 3 or 2 in large text) and OrientationDelegate (TokizoraApp adaptor; Info orientations include landscape) allows landscape only while Week is showing. Shared/Agenda.swift has AgendaList.blocks, quietLine and heading for the list.

**Scanning a flyer:** Quick Add (QuickAddSheet.swift) has Photo (`PhotosPicker`, no permission) and Scan (`VNDocumentCameraViewController` when supported; NSCameraUsageDescription in Info.plist). `TextRecognizer` (Model/FlyerScan.swift) reads English and Japanese with Vision on the device, `CalendarStore.findEvents(in:)` calls the engine's `findEventsInText`, and `FlyerResultsView` lists the drafts with a tick and Edit each (Edit is the normal EditorView with a `collect` closure that hands the draft back to the list); Add puts the ticked ones in with `CalendarStore.add` as one undo step. None found says "No date found in this picture." Tests use `-uiTestingPicture flyer|blank`, a picture drawn in code in place of the picker.

**Moon and sun:** Tokizora/Views/SkyViews.swift holds MoonView (Canvas), SkyLine under the week strip in Day, and SkySettingsSection and CityPicker in Settings; CalendarStore.sky(_:) caches the engine's sky for the weeks around a day (reset when the city changes) so cells never ask the engine, skyCities lists the cities, and setSkyCity writes EnginePreferences.skyCity.

**Apple Maps travel times:** Travel settings has Use Apple Maps (`AppSettings.useAppleMaps`, off by default; off is today's demo estimates). On, `CalendarStore.lookUpTravel` takes the engine's `planTravelRequests`, asks `TravelLookup` (Model/AppleMaps.swift: at most three at once, a pause after `loadingThrottled`, failures remembered by fingerprint for ten minutes, cycling and unknown starts not asked) which uses a `TravelEstimator` (`MapKitEstimator` with MKLocalSearch and MKDirections.calculateETA arriving by `arriveByUtc`, provider `apple_mapkit`) and stores the answers with `applyTravel`; older demo ("mock") estimates are asked for again. The "demo estimate" wording shows only when an estimate's provider is "mock". `TravelLookup.standard` uses `FakeTravelEstimator` under XCTest and `-uiTesting`, so no test reaches Apple.

**Golden and blue hour:** SkyLine opens SkyCard (SkyViews.swift); AppSettings.showSkyBands draws SkyBandMarks.marks as thin bars at the gutter edge of DayColumn; CalendarStore.setGoldenAboveHorizon writes EnginePreferences.goldenAboveHorizon and the sky cache is keyed by city and that flag; CalendarStore.sendLocale sends the device zone and refreshLocale resends it when the zone changes. DayTimeline draws the band marks from the sky city's day and the days either side, clipped by `SkyBandMarks.marks` to the day shown in the view zone.

**Dynamic sky:** Appearance has a fourth case, dynamic (AppSettings.swift); CalendarStore.light/isDaylight read skyLight and refreshToday updates it; DayTimeline.shade draws the hourly background; Theme.readable(on:) keeps labels at 4.5:1.

**All-day drawer:** The all-day area of Day and Week shows two items, then "+n more" / "Show less" (AllDayDrawer.swift: visible(count, open) and AllDayToggle); the Week band has one drawer for all its days.

**Tentative:** The form's Tentative switch writes `isTentative`; the Quick Add preview says "Tentative". `CalendarItem.markedTitle` (title plus " ?") and `spokenTitle` (", tentative") sit next to `shownTitle` in Shared/Agenda.swift and are used by EventCard (dashed border, softer fill), month pills, the agenda and month widgets.

**Softer repeating events:** AppSettings.softenRepeating (Settings, next to Shade busy days) makes EventCard draw repeating items paler through CardSoftening (CardSoftening.swift); the L2.4 branch can fold it into its card look.

**Running late:** The form has "Can move if I’m late" (ItemDraft.movesWhenLate, nil at the default: tasks yes, events no); the ⋯ menu in CalendarView offers Running 15/30 min late through CalendarStore.runLate (toast = summary, Undo when something moved) and then Move everything; Alerts.runningLate uses runLate and its banner shows the summary.

**After it is done, and years:** The repeat picker gains "Days after it is done…" for tasks (ItemDraft.repeatChoice, repeatAfterDays, never with rrule) with a day stepper; yearly items get "Counts from" (startYear); CalendarStore.toggleDone adds "Next: 27 Dec" to the toast, read from the new item in affectedIds. CalendarStore.taskBuckets and setBucket are the base for the To do sections.

**This week and this month:** To do is sectioned This week / This month / Later (folded at first) / Someday from taskBuckets, plus a folded "Done earlier" for finished ones that left their period; each section folds, This week, This month and Someday have a + that creates the task there; each row has Move to… in its context menu and as accessibility actions (CalendarStore.setBucket); Schedule is as before (TodoView.swift). In TodoView a row's Schedule button sits under the title at accessibility text sizes and never wraps.

**Alarm-style alerts:** The form (and the template editor) has "Ring like an alarm" (isUrgent) under Alert; Alerts.swift sends an urgent alert as time-sensitive with the ringtone, in its own "urgent" category with Snooze 5 min, Dismiss and Running 15 min late; it is sent again each minute up to 5 times (ids "<key>~again1…5") within the 64-notification limit; any answer cancels the repeats, and a sync (app opened, event changed) drops the repeats of alerts that already fired. Snooze schedules "snooze-<key>" in 5 min, which sync leaves alone. Tokizora.entitlements gains com.apple.developer.usernotifications.time-sensitive. No critical alerts, no AlarmKit.

**Trips:** The trip plan (TripView.swift, TripAddView.swift) shows stays, zoneLabel, Before and after, Add to this trip and a Share menu from tripText; the item form's Trip rows live in TripFields.swift; CalendarStore.trips/tripCandidates/addToTrip/tripText back them.

**Day notes:** Day notes (DayNotesStrip.swift, CalendarStore.saveNote/editingNote) show in Day under the all-day banners, in Agenda under the heading, as a pencil in Week and in Month's spoken label; a day with only a note is not folded into the quiet line.

**When did I last:** SearchView (SearchView.swift, CalendarStore.lifeLog) shows Last time, Coming up and Open from searchLog; the first past hit is large; opening a note goes to its day in Day view.

**Year:** CalendarMode has year; YearView.swift draws projectYear (CalendarStore.year, yearFilter) and YearLayout.swift holds the pure week, bar-segment and mark rules.

**Duplicate to:** The form has "Duplicate to…" beside Duplicate: a small sheet (DuplicateToSheet in EditorView.swift) with a date and, for timed items, a time; CalendarStore.duplicate(_:to:startMin:) runs engine.duplicate then saves, closes the form and the toast offers Undo. The template editor has "Ring like an alarm" (L2.9 commit).

**Trash:** Calendars has a Trash page (TrashView.swift): "Kept for 30 days", each line with title, kind, deletion date and days left; Restore, Delete for good and Empty trash (the last two ask first, no undo). CalendarStore.trash, restoreFromTrash and purgeTrash wrap the engine; purgeTrash() runs once in load(). The toast after any deletion says "Moved to Trash" with Undo.

**Insights:** AppSettings.insightsOn gates InsightsView.swift (CalendarStore.insights), reached from Settings and the more menu; weeks follow the week start; month bars drop their labels at the largest text. InsightsView names each calendar through `Layer.displayName`, so the main calendar reads "Personal" as on the Calendars page.

**Copies shown once:** The core merges the same event across calendars; CopiesViews.swift draws CopiesStrip on EventCard and CopiesNote in the form; the Calendars page switch Show every copy calls CalendarStore.setShowEveryCopy.

**iPad** (`Views/Room.swift`, `WideMonthView.swift`, `SidePanel.swift`): only the window's size counts (`Room.of`, set in `RootView`, read as `@Environment(\.room)`), so a narrow iPad window gets the iPhone's layout. From 700 points wide (`.wide`, an iPad upright) Week has seven days with a bar per trip, the header has arrows, Year is four across, and Month's cells hold as many titles as fit, each opening its own event, with start times where a column is 110 points or more. From 1000 points (`.panel`, an iPad on its side) the view switch moves into the header and Day, Week and Month get a 320-point panel: a small month (not beside Month), the chosen day (not beside Day) and what waits this week. With the panel a tap on a day in Month or Week chooses it and a second tap opens it; the header's panel button hides it (`AppSettings.sidePanel`). To do, Settings and Agenda stay 720 points wide, and an iPad turns freely in every view. With a keyboard: ⌘N Quick Add, ⌘F search, ⌘T today. Texts name the device through `Device.name`. `PadUITests` runs on an iPad simulator in the `Mobile` workflow's iPad job, which uploads its pictures. Not verified: a real iPad, Stage Manager, an Apple Pencil, VoiceOver.

**Account sync** ([SYNC.md](./SYNC.md) section 11), off until the user signs in and turns it on in Settings, Sync. `Tokizora/Cloud/` holds the account (Supabase Auth over REST; Apple with the native button; Google in the system's sign-in window with PKCE), the server calls with the change feed, `SyncRunner`, the Swift twin of the web's, and `CloudSync`, which joins them to the store. It listens while the app is on screen and asks iOS for a few more seconds when an edit was made just before leaving. The sign-in is in this device's Keychain only, never in a backup. Passkeys are not on iPhone yet: they need the app's domain association file on the website.

**Not in this version:** writing to EventKit, sharing calendars. Never run on a physical iPhone: none is available, so the simulator is the test target. Have a tester try it on a real one before any release.

## 2. Build and test

Needs Xcode and the Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim`. Run the first command after cloning and after every Rust change:

```bash
npm run build:ios-core
```

```bash
open apps/ios/Tokizora.xcodeproj
```

```bash
npm run test:ios
```

`test:ios` uses the `iPhone 17 Pro` simulator; set `IOS_SIMULATOR` to use another. The debug launch argument `-uiTesting` starts with an empty calendar kept apart from the real one.

### TestFlight

Each target (app, widget, share extension) ships its own `PrivacyInfo.xcprivacy`: no tracking, no data collected, and one required-reason API, UserDefaults for the app's own settings (`CA92.1`). Add a new reason there if the code starts using another API on Apple's list (file dates, system boot time, disk space, keyboards). The team ID is not in the project: in Xcode choose the team under Signing for all three targets, which registers the bundle IDs and the App Group `group.app.hoshizora.tokizora`. Raise `CURRENT_PROJECT_VERSION` for each upload, then Product › Archive and Distribute App › TestFlight & App Store. `ITSAppUsesNonExemptEncryption` is already false, so no export question comes up.

---

## 3. App Group Shared SQLite Container & WidgetKit

Widgets must render **immediately with zero network calls** and stay strictly consistent with local edits made in the main app or interactive widget intents.

### Shared Storage Layout
- **App Group ID:** `group.com.hoshizora.tokizora.app`
- **Database Path:** `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.hoshizora.tokizora.app")!.appendingPathComponent("tokizora.sqlite")`
- **Concurrency:** Open SQLite with `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` (using GRDB.swift or `SQLite.swift`). Wrap multi-step snapshot or migration writes inside `NSFileCoordinator` when crossing between app and extension processes.
- **Invalidation:** Whenever `apply_command`, `bulk_shift_remaining`, `undo`, `redo`, or background sync commits to SQLite, call `WidgetCenter.shared.reloadAllTimelines()`.

### WidgetKit Extensions (No Mystery Dots!)
Per Hoshizora design rules, **never render untitled colored dots** in month/multi-week widgets:
1. **Today Agenda Widget (`systemSmall`, `systemMedium`, `systemLarge`):**
   - Reads `calendar_items` from the App Group SQLite database into `TokizoraFfiEngine`, calls `projectDay(dateStr: today, viewTz: activeTz, quietHours: nil)`, and renders `contextRibbons`, the seam text from `quietHours.label` (`✦ 6 quiet hours`; `hiddenItemCount` says how many timed items sit inside the collapsed range), and `timedItems` with buffer pills (`25m travel`).
   - Interactive iOS 17+ `AppIntent` buttons for `+15m Running Late` (calling `bulkShiftRemaining`) and task completion (`UpdateItem`).
2. **Scannable Rolling Month / Multi-Week Widget (`systemLarge`, `systemExtraLarge` on iPadOS):**
   - Calls `projectRange(startDate, endDate, viewTz, quietHours: nil)` and renders **compact, scannable truncated event title pills** inside each day cell—coloured `blue` (Starlight Periwinkle) for `fixedUtc`, `teal` (Moonlit Teal) with a crisp `LOCAL` tag for `floatingLocal`, `gold` (Celestial Gold) for `context` ribbons, and `rose` (Sakura Rose) for personal events, using the active theme's token values.
3. **Typography & Theme Tokens:**
   - Implement a `TokizoraTheme` Swift struct whose fields are exactly the `ThemeTokens` names (`sky`, `surface`, `elevated`, `glass`, `glassStrong`, `border`, `borderHover`, `gridLine`, `gridHalfLine`, `textPrimary`, `textSecondary`, `textMuted`, `gold`, `blue`, `teal`, `rose`, `coral`, plus the `*Soft` tints) with the **Yozora** and **Asazora** values from [BRAND.md](./BRAND.md) section 2 (Asazora accents are the darker set, for example `gold #B58B2E`). Widgets read the active theme from App Group `UserDefaults` (`theme = yozora | asazora`).
   - `Cormorant Garamond` strictly on the Month/Year header and `時空` mark; `Outfit` / `Noto Sans JP` for event pills; `.monospacedDigit()` (`tabular-nums`) on all timestamps and buffer durations (BRAND.md section 3).

---

## 4. Two-Way EventKit Bridge (`EKEventStore`) & Sidecar Pattern

iOS users frequently have local iOS calendars (Exchange MDM, subscribed feeds, iCloud) accessible only via `EventKit`.

### Permissions & Reactivity
- Declare `NSCalendarsFullAccessUsageDescription` (iOS 17+ full access; `NSCalendarsWriteOnlyAccessUsageDescription` fallback is insufficient for two-way reads) in `Info.plist`.
- Observe `NotificationCenter.default.publisher(for: .EKEventStoreChanged)` on an async background actor, debouncing bursts (300ms) before diffing changed events within the rolling window (`visible_range ± 14 days`).

### Mapping `EKEvent` ↔ `CalendarItem` (Strict Sidecar Isolation)
**Rule:** Never serialize Tokizora metadata (`Buffers`, `ItemKind`, `ChecklistItem[]`, the `FloatingLocal` flag, `colorHex`) into `EKEvent.notes` or `EKEvent.url`.

| `CalendarItem` Field | `EKEvent` Target | Tokizora SQLite Sidecar (`calendar_items`) |
| :--- | :--- | :--- |
| `id` | — | Primary key (`id`, `TEXT`: core ids are free-form strings, not UUIDs) |
| `externalId` | `ekEvent.eventIdentifier` (device-local; may change after a calendar resync, so re-match by `icalUid` on a miss) | `external_id` (unique per calendar) |
| `icalUid` | `ekEvent.calendarItemExternalIdentifier` (server-side iCalendar UID for CalDAV/iCloud/Exchange) | `ical_uid` |
| `title`, `location`, `notes` | `ekEvent.title`, `location`, `notes` (user notes only!) | Mirrored in SQLite |
| `timeMode` (`FixedUtc`) | `startDate`, `endDate`, `timeZone = TimeZone(identifier: viewTz)` | `time_mode = 'fixed_utc'`, `start_utc`, `end_utc` |
| `timeMode` (`FloatingLocal`) | `startDate`, `endDate`, **`ekEvent.timeZone = nil`** (iOS native floating representation!) | `time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz` |
| `timeMode` (`AllDay`) | `isAllDay = true`, `startDate`, `endDate` (EventKit all-day `endDate` is the last day and core `AllDay.endDate` is inclusive too, so no +1 day conversion on iOS) | `time_mode = 'all_day'`, `start_date`, `end_date` |
| `buffers` (`prepMin`, `travelMin`, `recoveryMin`) | Optional `EKAlarm(relativeOffset: -(travelMin + prepMin) * 60)` only | **`prep_min`, `travel_min`, `recovery_min`** |
| `kind` (`Context`, `Task`, `TbdDraft`) | Only `Event` (or promoted `TbdDraft`) pushes to `EKEventStore` | **`item_kind` (`context`/`task`/`tbd_draft`)** |
| `checklist` | Never written to `EKEvent` | **`checklist` JSON column** |
| `rrule` | `EKRecurrenceRule` | `rrule` |
| `recurrenceMasterId`, `originalStartUtc`, `isCancelled` (exception overrides) | detached occurrence (`isDetached`, `occurrenceDate`); a cancelled occurrence is a removed instance | `recurrence_master_id`, `original_start_utc`, `is_cancelled` |
| `syncState` | — | `sync_state` (`local_only` / `clean` / `pending_push` / `conflict`) |
| `colorHex` | — (calendar colour only) | `color_hex` |

When `EKEventStoreChanged` fires, match incoming `EKEvent`s by `(calendar_id, external_id)` first, then `ical_uid`. Merge standard calendar fields (`title`, `location`, `notes`, `start`/`end`) while **preserving** the local SQLite sidecar columns (`prep_min`, `travel_min`, `recovery_min`, `checklist`, `item_kind`, `origin_tz`).

### Local Storage Note (ids)

The local SQLite tables follow the schema in [DESKTOP.md](./DESKTOP.md) section 5.1 (`TEXT` ids, snake_case enums, `calendar_items` + `sync_outbox` + preferences). Core ids are free-form strings, while the reference Postgres schema uses `uuid`; read the gap list in [SYNC.md](./SYNC.md) section 3.1 before wiring cloud sync.
