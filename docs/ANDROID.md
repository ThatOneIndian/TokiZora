# Tokizora (`時空`) — Native Android Blueprint (`docs/ANDROID.md`)

> **Status:** first version built 2026-12-12 (`apps/android`, phones, local only). Section 1 describes what exists. Sections 2 to 5 are the original blueprint: the Glance widgets, two-way CalendarContract bridge and sync in them are not built, and where they disagree with section 1, section 1 is right.
> Visual rules: [BRAND.md](./BRAND.md).

## 1. What exists

| Piece | Where | Notes |
| :--- | :--- | :--- |
| Bridge crate | `crates/tokizora-uniffi` | Shared with iOS ([IOS.md](./IOS.md) section 1): whole JSON requests through `dispatchJson`. |
| Build script | `scripts/build-android.sh` | Builds the engine for `arm64-v8a` and `x86_64` with the NDK's own compiler (no `cargo-ndk`), aligned for 16 KB pages, plus a copy for this computer that the unit tests use. `jniLibs/` and `kotlin/uniffi/` are build output and not committed. |
| Engine wrapper | `core/` in `apps/android/app/src/main/kotlin/app/hoshizora/tokizora` | `Models.kt` mirrors the JSON types of the calendar, `Extras.kt` those of templates, countdowns, the sky, the year, the trash and the like; `Engine.kt` is the typed wrapper. The saved file is the engine's own snapshot, so parts Kotlin does not know are kept. |
| App | `model/`, `ui/` in the same folder | Compose, Android 9+ (UniFFI calls a method older versions lack). Day, Month, To do, Settings, Quick Add, editor. |
| Tests | `app/src/test`, `app/src/androidTest` | Model, storage and alert tests run the real engine without an emulator; four runs through the screens (Quick Add → edit → undo, hold-and-drag to choose a time, moving, resizing and searching, and automatic travel with the month). |

**Decisions that differ from the blueprint below**
- **JSON, one snapshot file, no Room or Hilt**, for the same reasons as iOS. The file (`tokizora.json` in the app's private storage) is replaced in one step; a damaged one is set aside, never overwritten. `everyEngineFieldSurvivesAKotlinEdit` fails if a field is lost in Kotlin.
- **No internet permission**, and cloud backup is switched off, so the calendar cannot leave the phone through the app. Copying to a new phone directly still works.
- `minSdk` 28, `targetSdk` 36. The application id is `app.hoshizora.tokizora`, as on iOS.

**Fonts:** `res/font` holds the same variable Outfit and Cormorant Garamond files as iOS (SIL Open Font License, stated inside each file). `時空` uses the phone's serif because Cormorant has no kanji.

**Event alerts** (`model/Alerts.kt`, off by default): which alerts exist and when is decided by `tokizora_core::alerts`, as on the Mac and iPhone. Android runs our code when an alarm goes off, so only the *next* alert is set (`setExactAndAllowWhileIdle`, allowed for calendar apps through `USE_EXACT_ALARM`); when it fires, the calendar file is read again, what is due is shown and the following alert is set. The same check runs after every change, when the app opens, and after a restart, an app update, or a clock or time-zone change. Alerts missed while the phone was off still appear if the event has not started. Force-stopping the app silences alerts until it is opened again; that is Android's rule. In deep sleep Android may space alarms of one app about nine minutes apart.

**Choosing a time by dragging** (`HourGrid` in `ui/DayTimeline.kt`): hold, then drag. The drag detector comes after the tap detector in the modifier chain so that a hold does not also count as a tap. Moving and resizing events (`dragEvent`) shares the detector, `detectHoldAndDrag`.

**Checked in an emulator** (Pixel 6a, Android 16): all screens, both themes, the largest text size, turning the phone mid-edit, an alert with the app closed, after a restart, opening its event, and a floating alert following a time-zone change. Not run on a physical phone yet.

**Alert for one event:** the form's Alert row (`alertLeadMin`) overrides the notice from Settings or turns it off for that event. An alert set for a moment that has already passed is not shown.

**Backup and restore** (`model/Backups.kt`, `model/BackupFolders.kt`, `ui/BackupCard.kt`; core: `tokizora_core::backup`): Settings has a Backup card. *Back up now* writes one JSON file (`Tokizora 2026-12-13 1830.json`) into the chosen folder, or through the file picker (`ACTION_CREATE_DOCUMENT`) when there is none; the file is made again when the picker answers, so nothing big is kept while the picker is open. *Restore…* (`ACTION_OPEN_DOCUMENT`, up to 100 MB) reads the file, asks "Replace your calendar with this backup?" with what is in it, and only then restores. The restore runs on a second engine made from the current snapshot: what it replaces is written to `tokizora.before-restore.json` first, then the new calendar is saved, and only then does it take over (undo is cleared, alerts and widgets follow, device events are sent to the new engine). If keeping or saving fails, memory and both files stay as they were. *Bring back* restores the kept file through the same question. A damaged or newer file changes nothing and shows the core's message. The question is held by the store, so it survives turning the phone.
*Keep copies in* uses `ACTION_OPEN_DOCUMENT_TREE` with a persisted read and write permission (released when the folder is replaced or stopped). A copy is made when none exists in that folder yet (choosing one makes it at once) or the last is a week old, or the last try failed; it is checked when the app opens or goes to the background, by its own inexact daily alarm (a separate `PendingIntent` with its own action on `AlertReceiver`, so it works with the app closed and with event alerts off), after a restart, update or clock change, and after an import of 20 items or more. It runs on its own thread against the saved calendar file, one at a time, and never while the calendar is empty (a reset phone must not push good copies out). Only files named exactly like ours are ever pruned (newest 8, the copy just written always stays; other files and sub-folders are untouched). A revoked or deleted folder, a full disk or an unreadable calendar is shown in the card (coral, with what to do) and retried at the next check; nothing is thrown out of the worker. The folder is reached with `DocumentsContract` and `ContentResolver` only (no AndroidX documentfile); there is no new dependency or permission. Tests: `BackupTest` (JVM, real engine and real folders: the core's fixture restores with every field and exports identically, damaged files, Bring back twice, failed keep or save, pruning with foreign files, wrong clocks, due rules, question wording); `BackupScreenTest` runs back up, change, Restore… and Bring back through the real screens with the pickers answered by the test; `BackupFolderTest` runs `TreeFolder` against a real `DocumentsProvider` (`src/debug/.../TestDocumentsProvider.kt`, debug builds only, no roots listed so no picker shows it; it cannot live in the test APK because Android refuses a `MANAGE_DOCUMENTS` provider to another uid). Checked by hand in the emulator: a folder made and chosen in the system picker (a file appeared), the folder deleted (the coral problem, no crash), the question with the phone turned, both themes and the largest text. Not checked: a cloud provider, a physical phone, an alarm firing with the app closed after a week (the schedule is set and the receiver path is the alert one), and Android killing the app while a picker is open.

**Running late on an alert:** "15 min late" and "30 min late" move that event and everything after it that day, with the app closed, and a follow-up says how many moved. An alert cannot be used twice: pressing a button removes it.

**Agenda widget** (`model/AgendaWidget.kt`): what is left of today, then tomorrow, with titles and times; each line opens its event and + opens Quick Add. Settings has a row that places it. It is plain `RemoteViews`, not Glance, to avoid another dependency. It is redrawn after every change, when the app is left, when the next event ends, at midnight and hourly. It follows the app's theme, but home screens ignore an app's own fonts.

**Calendars and files** (`ui/CalendarsScreen.kt`, in Settings): make, rename and color calendars, choose which show, and import and export `.ics` files. An item's calendar is chosen in its form; repeating items stay where they were made. A file from another app is offered, never added without a yes. **Find a time** (`ui/FindTimeScreen.kt`) is in the ⋮ menu; a **trip** opens as a plan by day (`ui/TripScreen.kt`). The rules for all three are in the core.

**Month widget** (`model/MonthWidget.kt`): the current month with titles on each day, one trip bar per week and `+N` for what does not fit; a tap on a day opens it. It is redrawn together with the agenda. `RemoteViews` cannot set widths on Android 11 and older, so the trip bar takes its place through `weightSum`.

**Busy shading** (`Theme.busyShade`, Settings card **Calendar** in `ui/ViewSettings.kt`): a Month cell, and a cell of the month widget, gets a wash of gold behind it by the core's `busyLevel` (1 to 3: about 4, 7 and 11 % in Yozora, 5, 9 and 12 % in Asazora), under the today ring, pills and trip ribbons; days of other months keep their fading. The strengths were tuned so that day numbers, `+2`, gold text and pill text keep 4.5:1 on every level in both themes (`BusyShadeTest` composes the colours and checks). **Shade busy days** (on) is read by the widget on every redraw and redraws it when turned. Levels 2 and 3 are spoken in the day's label as "busy" and "very busy", also with the switch off. Looked at on the emulator in both themes and at 200 % text; the widget itself was not looked at on a home screen.

**Week and Agenda** (`ui/CalendarScreen.kt`, `ui/WeekScreen.kt`, `ui/AgendaScreen.kt`, `model/DayFeed.kt`): the bar is **Calendar**, **To do**, **Settings**; Calendar has a quiet switch **Day / Week / Month / Agenda** (34 dp to look at, 48 dp to touch, room for a Year) under one shared title area (時空, month and year, Today, search, menu; Month keeps its arrows). The last view is kept in `AppSettings.calendarView`; opening a day from Month, search, a widget or a notification still means `Tab.Day`. When the window is lower than 480 dp the bar becomes a `NavigationRail` and the switch moves into the header row. Week shows 3 days (7 when the window is 600 dp wide or more) and reuses the day timeline, now split into `Timeline` (hour gutter, one scroll, one seam of folded hours) and one `DayColumn` per day with drag, resize, long press, now line and buffers; seven days begin on the week start, three on the chosen day, and swiping pages by the number of days shown. Day names open that day, trips are one bar over their days, all-day items sit above (three per day, then `+N`). Dragging keeps an event in its own day: there is no sideways move between days in this version. A card shows its time only when it fits whole; the `LOCAL` pill the spec mentions does not exist on Android cards. Agenda is a `LazyColumn` of days from two weeks ago on (opening at today), grown by four weeks as you scroll and backwards the same way, empty runs folded to "Nothing planned · Dec 14 – 17", each direction stopping after two years of nothing; Today in the header and pulling down both go to today. Paging, folding and the week's page arithmetic are plain code with unit tests. Looked at on the emulator in both themes, at 200 % text and on its side (rail, seven days). Not verified: a real foldable or tablet, and a very long scroll through the agenda.

**Moon and sun** (`ui/Sky.kt`, `ui/ViewSettings.kt`): Settings has **Moon and sun**, "Off" or a city, which opens a searchable list of `engine.cities()` (city, country; "Off" first; "Worked out on this phone." at its end). The choice is `skyCity` in the engine's preferences, set by the same read-modify-write as the week start, so it is undoable and kept with the calendar, without a toast. With a city, Day shows under the week strip a drawn moon (14 dp, a faint disc with a hairline and the lit part over it, mirrored south of the equator, from the pure `litOutline`) and `6:47 ↑ 16:44 ↓` (the core's labels, so 12 or 24 hours as the phone says; the `polar` text when the sun does not rise or set), read as one label such as "Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44." Month shows a 10 dp moon in the cell's corner on the four principal phases only and adds "full moon" and the like to the day's label; the sky is read once per shown month. Not in the widgets. Looked at on the emulator in both themes and at 200 % text. Not verified: the outline of the moon on a real phone's screen at its smallest size, and a southern city (covered by a unit test of the shape only).

**Sky card, golden and blue hour** (`ui/SkyCard.kt`): the sky line under the Day header opens a small card with the city, the moon drawn at 56 dp with its name and lit share, sunrise, sunset and the core's `bands` in time order ("Golden hour · 6:20–7:15", in the city's own clock). With a city chosen, Settings gets **Show golden and blue hour** (off, an app setting) and **Golden hour ends at the horizon** (`goldenAboveHorizon`, an engine preference, undoable). The first draws 2.5 dp marks at the left edge of each day's hour grid, in gold, periwinkle and dim for astronomical twilight, only while the city's clock offset equals the zone on screen at that band (`sameClock`), cut where the quiet hours are folded, and silent for TalkBack, which gets the same bands from the card. Not verified: a city whose clock differs by minutes from the zone on screen is treated as not matching, and the marks in Week were only looked at in a single zone.

**Dynamic sky** (`ui/DynamicSky.kt`): Theme gains a fourth choice, **Dynamic sky** (two rows of two, in Settings and the setup sheet). The theme is Asazora while `skyLight` at this minute is at least 0.5, else Yozora, checked on the existing half-minute refresh (`CalendarStore.isDaylightNow`; `skyLight` is read once per day, zone and city) and again at each widget redraw. Only with this choice the timelines of Day and Week are drawn on a vertical gradient through the 97 stops between the two canvases, laid out through the grid's own minute-to-y mapping (so folded quiet hours are squeezed with it); `skyShade` passes the middle greys quickly. Hour labels, grid lines, the now line and its clock take `skyInk`/`skyAccent`: the better of the two palettes' inks on the colour behind, pushed towards black or white only where neither reaches 4.5:1. Cards keep their opaque surface (`cardWash` over `surface`) and the hatched wings get one on the gradient; unit tests walk the 97 stops and every thousandth of light for the ink, and every accent for the cards. Not verified: the gradient at dawn on the emulator (looked at at dusk and in daylight only) and the widgets' flip across sunset.

**All-day drawer** (`ui/AllDayDrawer.kt`): Day and each Week band show at most two all-day items in the core's order, then **+n more**, which opens the rest in place and turns into **Show less**; with three items all three show, never a lone "+1 more". Trips (ribbons) are not counted. Which drawers are open is kept per day (Day) or per band (Week: one button for the whole band, opening every day's rest) in a process-wide list, not saved. All-day items carry no conflict flag in the core, so nothing is pinned open; if the core adds one, `allDaySplit` is the place. Not verified: the open state in Week on the emulator (the open drawer was only looked at in a UI test).

**Tentative** (`ui/CardLook.kt`, form switch **Tentative** with the other quiet options): `cardLook` and `bannerLook` are the one place that decides how a card looks (fill strength and a dashed border); Day, Week and Agenda cards and all-day rows use them, so a tentative item has a softer fill in its own colour, a dashed edge, a "?" after the title (`markedTitle`) and is spoken "tentative". Month pills and the agenda and month widgets only add " ?". The look is a small data class so that later looks can add to it. Tests: `FormsTwoTest`, `Forms2UiTest`. Looked at on the emulator in both themes and at 200 % text (Day, Agenda); the widgets were not looked at on a home screen.

**Soften repeating events** (`ui/CardLook.kt`): a switch in Settings' Calendar card (off, an app setting). With it on, a timeline card of an item that repeats (`rrule`, `recurrenceMasterId` or the core's `isRecurring`) is drawn at about half the fill and with its edge bar at 60 %; it is never dashed because of this, and the text is checked against the lighter fill in a unit test. `cardLook(isDark, isTentative, isSoft)` knows the numbers for both looks: a tentative repeating card is dashed and softened, its dashes at the lighter edge. Not in the widgets. Not verified: Week cards at 200 % text.

**Running late, second round** (`CalendarStore.runLate`, `Alerts.runningLate`, form row **Can move if I’m late**): the form has a switch for anything with a clock time (tasks on, events off; switching back to what the kind does anyway stores `null`, `isMovable`/`withMovable`). The calendar's ⋮ menu has **Move by 15 min** and **Move by 30 min** under "Running late?", through the core's `runLate` from now in the view zone; the undo toast is the core's `summary` (it says what stayed and why), with Undo when something moved and a plain note otherwise. **Move everything…** opens a small dialog with 15, 30 and 60 min and the old `bulkShiftRemaining` ("Fixed plans move too."). The notification buttons "15 min late" and "30 min late" use `runLate` from the earlier of now and the event's start on its day, and the follow-up notification shows `summary`; the alert's own event moves only if the core counts it as movable, which is why an alert for a fixed event may answer "Nothing moved". Tests: `StoreTest` (flexible moves, fixed stays, alert path, undo, plain note), `FormsTwoTest`, `Forms2UiTest`. Looked at on the emulator (menu, dialog entry, form) in dark and at 200 % text; the notification buttons were covered by the unit test, not pressed on the notification shade.

**After it is done, and years** (`ItemDraft.repeatAfter`, `CalendarStore.toggleDone`, `EditorScreen.RepeatRows`): for tasks and to-be-decided items the Repeats choice gains **Days after it is done…**, with or without a date; it shows a number field "Days" (1 to 365, default 7; a bad number blocks saving with a sentence) stored in `repeatAfterDays` with `rrule` null, and any other repeat clears it. Ticking such a task off lets the core make the next one; the store finds it by comparing the item ids before and after and the toast says "Next: Dec 27" with Undo (for an undated task the day its week or month starts from); one undo takes both back. Yearly items get **Counts from** (digits only, 1800 to this year, may be empty; dropped when the item stops being yearly) with the plain note "Adds the number to the title: 25th Birthday."; the real title ("25th Birthday", "Walk · 5 years") comes from the core as `displayTitle`, which every view already shows through `shownTitle` (grepped: only the title field, the template name and the Quick Add preview use `title`). Tests: `FormsTwoTest`, `Forms2UiTest`. Not verified: the note does not preview the exact title the core will make.

**This week and this month** (`ui/TodoScreen.kt`, `model/TaskSections.kt`; core `taskBuckets`, `setBucket`): To do is now the core's four sections **This week**, **This month**, **Later** and **Someday**, each with its count and a fold arrow in the heading (Later is folded at first; folds are kept in `AppSettings.foldedTodo`). The three real places always show their heading, even when empty, so a + stays within reach; Later shows only when something waits there. Everything that is unscheduled is in a section (plans to decide and done items too, the core keeps done ones until the period is over), so the old "Plans to decide / Tasks" split is gone. Each row keeps its tick and has a ⋮ menu with **Schedule** (the form with a time, as before) and **Move to…** (the other places, through `setBucket`, undoable). The + in a heading opens Quick Add with that section as its target: what has no typed day becomes an undated task there (`placed`), and a typed day, or "this month", wins. The form shows **Waits in** for an undated item (Later only for what already waits there); scheduling an item clears its bucket. Tests: `FormsTwoTest`, `Forms2UiTest`. Looked at in dark, light and at 200 % text; not verified: dragging between sections (not offered).

**Ring like an alarm.** An event can ask to ring instead of a quiet notice: under Alert the Editor offers "Ring like an alarm" (only while an alert is set). When it is due, the app posts a full-screen notification on its own "Alarms" channel (alarm sound and vibration, `FLAG_INSISTENT`, gives up after 5 minutes) that opens `AlarmActivity` over the lock screen with the title, time and place and two buttons, Snooze 5 min and Dismiss. The next urgent alert is armed with `setAlarmClock`, so it shows in the clock's corner and survives Doze. A snooze is stored in settings (`alarmSnoozed`) and rings again even if the event has begun, but not if the item was deleted or completed. On Android 14 and later the first switch-on asks once to open the full-screen permission page. If the phone is in use, Android shows the alarm as a heads-up notice instead of the full screen. Checked by unit tests and `AlarmUiTest`, and watched on the emulator with the screen off (wakes and shows the alarm screen in both themes and at 200 % text; Snooze 5 min re-arms and rings again; Dismiss ends sound, vibration and the notice) and with the app open (heads-up notice with sound). The loud notice is cancelled when the alarm screen takes over, so only one sound plays. Doze and a real phone's speaker and motor are not checked.

**Trips** (`ui/TripScreen.kt`, `ui/TripAdd.kt`, `ui/TripForm.kt`, `ui/TripJoin.kt`): the plan has **Add to this trip**, a page with "New…" (the form with `tripId` set, on the trip's first day with nothing on it, at 10:00) and a searchable list of what could join (`canJoin`: dated, upcoming or from the last year, not a trip, not already on it, not read-only), one tap each with the undo toast. The form gets a **Trip** row when there are trips not over (the current one always), **This is** (Neither, Stay, Journey) and, for a journey, **Leaves in** and **Arrives in** through the existing zone picker; both zones or none are stored, and a stay with a clock time is left as the user made it. The plan shows each day's `stays` as a thin line with the core's `displayTitle`, `zoneLabel` in place of times (also on timeline cards, Week cards where it fits, and in the agenda), and **Before and after** from `outside` with their dates. **Share** in the plan: Copy as text, Save as text… and Save as Markdown… (`ACTION_CREATE_DOCUMENT`, file name from the core) and Share the text. Removing an item from a trip is done in its form. A tentative entry ends in "?" as in Month. Looked at in dark, light and at 200 % text. Not verified: saving to a real file provider (the picker was not driven) and a journey across the date line.

**Day notes** (`ui/DayNotes.kt`): a day's `dayNotes` show in Day as slim lines under the all-day area, a drawn pencil mark and small secondary text (two lines at most), no pill. A tap turns the line into a text field in place with Done on the keyboard (Compose has no Save key) and **Delete** beside it; emptying it deletes the note, and the undo toast takes either back. **Add a note** is in the calendar's ⋮ menu in Day only and opens an empty field with **Cancel**. Text is one trimmed line, up to 200 characters (`cleanNote`). Week shows a small pencil mark beside the day name and speaks "1 note"; the Agenda lists the notes under the day heading (a day with only a note now counts as a day with something in it) and a tap opens that day; Month has no mark and only its spoken label adds "1 note". Not verified: the keyboard on the real device and TalkBack.

**Automatic travel time:** as on the iPhone ([IOS.md](./IOS.md) section 1), in `CalendarStore.refreshTravel`.

**The phone's own calendars** (`model/DeviceCalendars.kt`, off by default): `READ_CALENDAR` is asked for when the switch is turned on. `CalendarContract.Instances` gives repeating events one by one, for a year back and two years ahead; cancelled and declined ones are left out. They are read again when the phone reports a change or the app comes forward, and by the widgets themselves on every redraw. The engine treats them as on the iPhone. A tap opens the event in the phone's calendar app. In the emulator Google Calendar received the event but closed again, because it shows nothing without a signed-in account; still to be seen on a phone with one.

**Week start and clock** (`model/DeviceLocales.kt`, `core/Preferences.kt`): the phone's 12/24-hour setting and first weekday (`LocalePreferences.getFirstDayOfWeek()`, else the language's habit; anything but Sunday or Saturday counts as Monday) are sent to every engine right after it is made (`CalendarStore.start`, `TokizoraApp.engine` for widgets and alerts) and again when `refreshToday` sees a change, or `LOCALE_CHANGED` / `TIME_SET` reaches the widgets and alerts. Settings has **Week starts on** (As on this device, Sunday, Monday, Saturday), stored in the engine's preferences by a read-modify-write that keeps the other fields (`Engine.editPreferences`), so it is undoable and kept with the calendar. Month, the Day week strip, the month widget and Quick Add's "next week" follow it; the grid itself comes from the core's `projectMonth`. Kotlin's own times (`clock`, `clockOfMinute`, `hourLabel`, `LocalHour12`) read `2:30 PM` or `14:30`, gutters `2 PM`; core labels are shown as they come and never parsed. The agenda widget has a wider time column for 12-hour text, whose size stops growing at 17 dp so that titles keep their room. The Material date picker gets the week start through a `-u-fw-` locale keyword (checked on the emulator, `WeekAndClockUiTest`). Both widgets were placed on the emulator’s home screen and read at 12 hours, the agenda also at 200 % text. Not verified: the first-day setting of a phone whose region differs from its language.

**Copy free times** (`FindTimeScreen`, `CalendarStore.freeTimesText`): above the results, **Copy as text** and **Share** send what the screen shows (every result, with the comparison zone as `otherTz`) as the core's `formatSlots` text. Copy puts it on the clipboard and the button itself reads "Copied" for two seconds (a polite live region), because the toast bar is not on this screen; Share is the normal `ACTION_SEND` text chooser. Nothing is written to disk. Checked on the emulator in both themes and at 200 % text (`FormsUiTest`); not verified: what other apps do with the shared text.

**Alert per calendar** (`model/AlertChoices.kt`, `CalendarForm`, `EditorScreen`): the calendar's form has an **Alert** row with the same choices as an event's (first: "As in Settings"), saved with the name and colour in the one `upsertLayer` (one undo step) as `subscription.alertLeadMin`. In the event form the first choice says whose notice applies and follows the calendar picked there: "As in Settings: 5 min before", "As in Work: 30 min before", "As in Work: no alert" (`AlertChoices.inherited`, unit-tested). With alerts off in Settings both rows still work and a note says so. The core already announces an event by its calendar's notice when it has none; the notice survives renaming and hiding. The phone's calendars and holidays have no row. While here, the Starts/Ends rows of the event form wrap their buttons under the label at 200 % text instead of squeezing it letter by letter. Checked on the emulator in both themes and at 200 % text (`FormsUiTest`).

**Countdowns** (`core/Extras.kt` `countdownText`, `model/CountdownWidget.kt`): the event form has **Count down the days**, with the quieter options after Location, Notes and Color; it follows the core's rule (a trip counts down unless told not to), stores `countdown` only when the choice differs from that, and is hidden for what has no date or repeats every day. `countdownText` says "Today", "Tomorrow", "in 12 days" and nothing once it has begun. The trip plan's summary uses the same words ("starts in 12 days", "starts tomorrow") and says nothing about distance when the countdown is off; the Day banner of a trip that has not begun adds "· in 12 days" quietly after its title and says it aloud. The **Countdown** widget (2x2, resizable down to one row) shows the first of `engine.countdowns`: the number big in gold with "days" beside it, "Today" or "Tomorrow" as a word, the title under it (two lines, one in a short widget), or "Nothing to count down to". Days are worked out from the date, it is redrawn with the other widgets after each change and at midnight (the agenda's alarm), a tap opens the trip's plan or the item's form, and text sizes follow the phone setting up to a cap like the agenda's. Settings has a row to place it. Checked on the emulator: picker preview, placed widget in dark at normal size, the tap (`FormsUiTest`, `FormsTest`). Not verified on a screen: the number state, light theme and 200 % text of the placed widget (the emulator's home screen was reset by another run).

**Shortcuts** (`model/Shortcuts.kt`, `res/xml/shortcuts.xml`): a Quick Settings tile "Add event" (the same star as the notification) opens Quick Add, after unlocking when the phone is locked (`unlockAndRun`; on Android 14 and later `startActivityAndCollapse` gets a `PendingIntent`). Long-pressing the launcher icon offers **Add**, **Today** and **Find a time**. Other apps can share text to Tokizora: it opens Quick Add filled in, with line breaks as spaces, trimmed and cut at 300 characters, and a bare link placed after the share's subject; nothing is added until **Add** is pressed. Every way in goes through `MainActivity.open`, on a cold start and in `onNewIntent`, and it is not repeated after a turn of the phone. A form being written is never closed for them: the user sees "Finish what you are writing first." and the form stays; Quick Add already open simply takes the new text. Share and Add come before the first-run sheet, which waits behind Quick Add. No permission was added. Checked on the emulator: the tile (added with `cmd statusbar add-tile`), share in dark and at 200 % text, Today and Find a time by intent. Not verified: the tile on a locked phone, Android 14 or later, and other apps' share sheets.

**Templates** (`model/Templates.kt`, `ui/TemplatesScreen.kt`; core: `tokizora_core::templates`): an event form's menu has **Save as template…**, which suggests the title as the name and says when a name is taken. Quick Add shows the templates as chips under the field while it is empty or starts with `/` (filtered by what follows); a tap puts `/name ` in the field, and the preview says which template is used. Settings has a **Templates** page: name, title, length, calendar, alert, delete; what the form does not show (buffers, checklist, place, notes, color) is kept. Saving, replacing and deleting can be undone. Tests: `FormsTest`, `FormsUiTest`.

**Holidays** (`ui/CalendarsScreen.kt` card **Holidays**, `ui/HolidayDialog.kt`): Japan and the United States, worked out by the core's rules with nothing to download, switched on per country with `setPreferences.holidays` (the same read-modify-write as the week start; undoable, kept with the calendar). They arrive in `allDayItems` with ids starting `holidays:`, are shown on Day (English name, with the Japanese one as a second, smaller line that TalkBack reads too), as month pills and in both widgets, and are never saved, exported, backed up, alerted about, counted in a calendar or offered as a calendar to move an item to. `CalendarItem.isOutside` (phone's events or holidays) is the one check: `Screens.edit` opens a holiday in a small read-only dialog (names, date, calendar; Back or Close dismisses it, and it survives turning the phone), and `CalendarStore` refuses to save, complete, move or delete one. Not verified: the agenda widget tap on a holiday on a real home screen.

**First-run setup** (`ui/SetupSheet.kt`, `model/FirstRun.kt`): one bottom sheet, "Make it yours", on the very first open and never again. `FirstRun.isDue` is a pure rule: never marked, no saved calendar, no stored settings, and the app was not updated (`firstInstallTime == lastUpdateTime`), so an update over older data stays quiet. `MainActivity` decides it before anything is saved and writes the mark first, so a crash never brings it back; a file another app handed over is asked about before the sheet. Rows: Theme (previews live), Week starts on, Holidays (None, Japan, United States; None clears the others), phone calendars and alerts. The switches ask for their permission through the same `rememberAsk` as Settings, and a refusal turns the switch back off without a word. Done applies the choices through `CalendarStore.applySetup`: at most one `setPreferences`, then a fresh engine from its own snapshot takes over through the same `takeOver` as a restore, so there is no toast and nothing to undo; Skip, Back and swiping away change nothing. Not verified: the permission dialogs on the sheet by hand, and TalkBack.

**Not in this version:** writing to the phone's calendars, sharing calendars, a tablet layout, sync, release signing.

### Build and test

Needs the Android SDK with NDK 27.1.12297006, and the Rust targets `aarch64-linux-android` and `x86_64-linux-android`. `ANDROID_HOME` (or `apps/android/local.properties`) says where the SDK is. Run the first command after cloning and after every Rust change:

```bash
npm run build:android-core
```

```bash
npm run test:android
```

With an emulator or phone connected (Android removes the app and its calendar from that device afterwards):

```bash
npm run test:android:ui
```

---

## 2. Jetpack Compose UI & Hoshizora Design Tokens

Tokizora Android implements the Hoshizora Design System natively in **Jetpack Compose** (`Material3` base with custom `TokizoraTheme` `CompositionLocalProvider`)—supporting **Yozora** (default dark) and **Asazora** (light) dynamically:

```kotlin
// Mirrors apps/web/src/theme/tokens.ts (ThemeTokens) field for field. Alpha bytes: round(a * 255).
// Generate this file from tokens.ts in CI rather than editing by hand (see BRAND.md section 9).
data class TokizoraColors(
    val sky: Color, val surface: Color, val elevated: Color,
    val glass: Color, val glassStrong: Color,
    val border: Color, val borderHover: Color,
    val gridLine: Color, val gridHalfLine: Color,
    val textPrimary: Color, val textSecondary: Color, val textMuted: Color,
    val gold: Color,  val goldSoft: Color,   // Primary accent, Today, current-time horizon + ✦, context ribbons
    val blue: Color,  val blueSoft: Color,   // FixedUtc / synced work meetings
    val teal: Color,  val tealSoft: Color,   // FloatingLocal / travel events
    val rose: Color,  val roseSoft: Color,   // Personal / milestones
    val coral: Color, val coralSoft: Color,  // Conflicts / sync warnings
)

val YozoraColors = TokizoraColors(
    sky = Color(0xFF0B0C1A), surface = Color(0xFF101224), elevated = Color(0xFF171A33),
    glass = Color(0xB8151830),                 // rgba(21, 24, 48, 0.72)
    glassStrong = Color(0xE0151830),           // rgba(21, 24, 48, 0.88)
    border = Color(0x14FFFFFF),                // rgba(255, 255, 255, 0.08)
    borderHover = Color(0x52E8C87A),           // rgba(232, 200, 122, 0.32)
    gridLine = Color(0x0DFFFFFF),              // rgba(255, 255, 255, 0.05)
    gridHalfLine = Color(0x06FFFFFF),          // rgba(255, 255, 255, 0.025)
    textPrimary = Color(0xFFF3F4FA), textSecondary = Color(0xFF9CA3C4), textMuted = Color(0xFF5B6282),
    gold = Color(0xFFE8C87A),  goldSoft = Color(0x24E8C87A),   // 0.14
    blue = Color(0xFF7C9EF8),  blueSoft = Color(0x247C9EF8),   // 0.14
    teal = Color(0xFF64D2C5),  tealSoft = Color(0x2464D2C5),   // 0.14
    rose = Color(0xFFE684A7),  roseSoft = Color(0x24E684A7),   // 0.14
    coral = Color(0xFFF07178), coralSoft = Color(0x29F07178),  // 0.16
)

val AsazoraColors = TokizoraColors(
    sky = Color(0xFFF6F5F0), surface = Color(0xFFEFEDE6), elevated = Color(0xFFFFFFFF),
    glass = Color(0xD9FFFFFF),                 // rgba(255, 255, 255, 0.85)
    glassStrong = Color(0xF5FFFFFF),           // rgba(255, 255, 255, 0.96)
    border = Color(0x1A14162B),                // rgba(20, 22, 43, 0.10)
    borderHover = Color(0x6BB58B2E),           // rgba(181, 139, 46, 0.42)
    gridLine = Color(0x1214162B),              // rgba(20, 22, 43, 0.07)
    gridHalfLine = Color(0x0914162B),          // rgba(20, 22, 43, 0.035)
    textPrimary = Color(0xFF14162B), textSecondary = Color(0xFF525874), textMuted = Color(0xFF8A90AB),
    gold = Color(0xFFB58B2E),  goldSoft = Color(0x24B58B2E),   // 0.14
    blue = Color(0xFF4A6FE0),  blueSoft = Color(0x1F4A6FE0),   // 0.12
    teal = Color(0xFF1E8F85),  tealSoft = Color(0x1F1E8F85),   // 0.12
    rose = Color(0xFFC7537F),  roseSoft = Color(0x1FC7537F),   // 0.12
    coral = Color(0xFFD94B54), coralSoft = Color(0x24D94B54),  // 0.14
)
```

### Typography & Grid Fidelity
- **Fonts:** Bundle `Cormorant Garamond` (`res/font/cormorant_garamond_*.ttf`, strictly for Month/Year hero, `時空` mark, and empty states) and `Outfit` + `Noto Sans JP` for UI and event cards.
- **Tabular Figures:** Apply `fontFeatureSettings = "tnum"` on every `TextStyle` used in hour gutters, `startLabel`/`endLabel` timestamps, buffer wings, and countdown badges.
- **Layered Canvas Rendering:**
  - Read `ProjectedDay.quietHours` (`gridStartMin`, `totalGridPx`, `seamPx`, `hiddenItemCount`, `label`; the core emits `"✦ 6 quiet hours"` for the default 00:00-06:00 range) to render the collapsible `28.dp` quiet-hours horizon seam above `06:00`.
  - Render `ProjectedTimedItem.prepWing`, `travelWing`, and `recoveryWing` as flush diagonally-hatched `Canvas` strips directly above/below `coreSpan` with `3.dp` left accent bars (`blue` for `FixedUtc`, `teal` + `LOCAL` pill for `FloatingLocal`).
  - Render month cells with **scannable event title pills** (`maxLines = 1, overflow = TextOverflow.Ellipsis`)—never untitled colored dots.
  - Render `QuickAddModal` as a `ModalBottomSheet` invoking `parseQuickAdd` on every character change to display live `ParsedToken` chips (`Kind`, `Title`, `Date`, `Time`, `Duration`, `Buffer`, `TimeMode`, `Location`).

---

## 3. `CalendarContract` Local Sync Bridge & Sidecar Isolation

Android devices often carry corporate Work Profile calendars (MDM-managed Exchange/Google) or local device calendars accessible only via `android.provider.CalendarContract`.

### Permissions & Reactivity
- Request runtime `Manifest.permission.READ_CALENDAR` and `Manifest.permission.WRITE_CALENDAR`.
- Register a `ContentObserver` on `CalendarContract.Events.CONTENT_URI` via a foreground-aware observer / `WorkManager` `ContentUriTrigger` (`Constraints.Builder().addContentUriTrigger(CalendarContract.Events.CONTENT_URI, true)`) so external edits trigger incremental re-reads.

### Mapping `CalendarContract.Events` ↔ `CalendarItem` (Sidecar Pattern)
Tokizora stores all data in its local **Room** (SQLite WAL) database whose `calendar_items` table follows the local schema in [DESKTOP.md](./DESKTOP.md) section 5.1 (same columns as `supabase/migrations/0001_initial_schema.sql`, but `TEXT` ids because core ids are free-form strings; see [SYNC.md](./SYNC.md) section 3.1), keeping `CalendarContract.Events.DESCRIPTION` clean of Tokizora metadata:

| `CalendarItem` Field | `CalendarContract.Events` Column | Tokizora Room Sidecar (`calendar_items`) |
| :--- | :--- | :--- |
| `externalId` | `_ID` (as string) | `external_id` |
| `icalUid` | `UID_2445` (verify the minimum API level for this column against the Android reference when choosing `minSdk`; fall back to the sync adapter's `_SYNC_ID`) | `ical_uid` |
| `title`, `location`, `notes` | `TITLE`, `EVENT_LOCATION`, `DESCRIPTION` (plain notes only) | Mirrored in Room |
| `timeMode` (`FixedUtc`) | `DTSTART`, `DTEND` (epoch ms UTC), `EVENT_TIMEZONE = viewTz` | `time_mode = 'fixed_utc'`, `start_utc`, `end_utc` |
| `timeMode` (`FloatingLocal`) | `DTSTART`, `DTEND`, `EVENT_TIMEZONE = originTz ?: viewTz` (local wall-clock preserved in sidecar) | **`time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz`** |
| `timeMode` (`AllDay`) | `ALL_DAY = 1`, `EVENT_TIMEZONE = "UTC"`, UTC-midnight `DTSTART` / **exclusive** `DTEND` (core `AllDay.endDate` is inclusive: add one day on write, subtract on read) | `time_mode = 'all_day'`, inclusive `start_date`/`end_date` |
| `buffers` | Never stuffed in `DESCRIPTION` (optional `Reminders` row at `prep_min + travel_min`) | **`prep_min`, `travel_min`, `recovery_min`** |
| `kind`, `checklist` | Only `Event` syncs to `CalendarContract` | **`item_kind`, `checklist` JSON** |
| `rrule` | `RRULE` | `rrule` |
| `recurrenceMasterId`, `originalStartUtc`, `isCancelled` (exception overrides) | `ORIGINAL_ID` / `ORIGINAL_SYNC_ID`, `ORIGINAL_INSTANCE_TIME`, `STATUS_CANCELED` | `recurrence_master_id`, `original_start_utc`, `is_cancelled` |
| `syncState`, `colorHex` | — (`CALENDAR_COLOR` / `EVENT_COLOR` at most) | `sync_state`, `color_hex` |

---

## 4. Jetpack Glance Home-Screen Widgets

Using `androidx.glance:glance-appwidget`:
1. **`AgendaGlanceWidget`:** Reads Room `calendar_items` directly on-device, constructs/queries `TokizoraFfiEngine.projectDay(...)`, and renders today's context ribbons + timed cards with buffer departure indicators (`tabular-nums` via remote-view bitmap/custom typography or system tabular font). Includes an `ActionCallback` button for `+15m Running Late` (`bulkShiftRemaining`) and task completion checkboxes.
2. **`MonthGlanceWidget`:** Calls `projectRange(...)` for the weeks of the month and renders **scannable truncated event title pills** inside each cell (**zero mystery dots**), respecting `Yozora` / `Asazora` color tokens.
3. **Refresh Hook:** Every repository mutation (`applyCommand`, `bulkShiftRemaining`, `undo`, `redo`, sync pull) invokes `GlanceAppWidgetManager(context).updateAll(...)`.

---

## 5. `WorkManager` Background Sync & Buffer Departure Alarms

### `SyncOutboxWorker` (`CoroutineWorker`)
- **Debounce Alignment:** When `applyCommand` runs, `TokizoraFfiEngine` sets `deadlineMs = nowMs + 5_000` (`SYNC_GRACE_WINDOW_MS`). Enqueue a `OneTimeWorkRequest` with `setInitialDelay(5, TimeUnit.SECONDS)` and `ExistingWorkPolicy.REPLACE` keyed by `"tokizora-outbox-flush"`. If the user hits `undo()` within 5 seconds, `cancelUniqueWork("tokizora-outbox-flush")` or `flushDueSync` finds 0 due ops and `sync_outbox.cancelled_at_ms` is stamped (local schema, DESKTOP.md section 5.1)—preventing wasted network calls.
- **Constraints:** `NetworkType.CONNECTED` on both workers; `setRequiresBatteryNotLow(true)` only on the periodic pull. The debounced flush is a plain delayed request with no battery constraint (do not make it expedited: expedited work cannot have an initial delay, and `OutOfQuotaPolicy` only applies to expedited requests).
- **Backoff:** `BackoffPolicy.EXPONENTIAL` starting at `30s` (`WorkRequest.DEFAULT_BACKOFF_DELAY_MILLIS`; `MIN_BACKOFF_MILLIS` is 10s, the lowest allowed) for transient `429` / `5xx` errors, tracking `attempt_count` and `last_error` in `sync_outbox`.
- **Periodic Delta Sync:** `PeriodicWorkRequest` every 15 minutes (`PeriodicWorkRequest.MIN_PERIODIC_INTERVAL_MILLIS`) calling `tokizora-sync` incremental `syncToken` / `deltaLink` / `caldav_ctag` pulls.

### Buffer Departure Alerts (`AlarmManager`)
Because `WorkManager` is unsuitable for exact-minute departure notifications, schedule exact alerts via `AlarmManager.setAndAllowWhileIdle` (or `setExactAndAllowWhileIdle` with `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` for calendar apps) at `effective_start_min = start_min - (prep_min + travel_min)`. Notifications include a quick-action `PendingIntent` to trigger `bulkShiftRemaining(+15m)` without opening the app.
