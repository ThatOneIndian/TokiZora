import EventKit
import SwiftUI
import TokizoraCoreKit

struct RootView: View {
    enum Tab: Hashable {
        case calendar, todo, settings
        /// Day is the first of the Calendar's views; `showDay` also switches to it.
        static let day = calendar
    }

    @Environment(CalendarStore.self) private var store
    @Environment(Alerts.self) private var alerts
    @Environment(DeviceCalendars.self) private var device
    @Environment(Backups.self) private var backups
    @Environment(CloudSync.self) private var sync
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.scenePhase) private var scenePhase
    @State private var tab = Tab.calendar
    @State private var room = Room.of(UIScreen.main.bounds.size, isPad: Room.isPad)
    @State private var draft: ItemDraft?
    @State private var quickAddOpen = false
    @State private var quickAddText = ""
    @State private var router = IntentRouter.shared
    @State private var searchOpen = false
    @State private var findTimeOpen = false
    @State private var found: ItemDraft?
    @State private var offered: URL?
    @State private var trip: OpenTrip?
    @State private var deviceEvent: OpenDeviceEvent?
    @State private var holiday: CalendarItem?
    @State private var setupOpen = false

    private struct OpenTrip: Identifiable { let id: String }
    private struct OpenDeviceEvent: Identifiable {
        let id: String
        let event: EKEvent
    }

    private var theme: Theme {
        let base: Theme = switch store.settings.appearance {
        case .yozora: .yozora
        case .asazora: .asazora
        case .system: systemScheme == .dark ? .yozora : .asazora
        case .dynamic: store.isDaylight ? .asazora : .yozora
        }
        return base.with(layerColors: store.layerColors)
    }

    /// In three steps, because the compiler gives up on all of it as one expression.
    var body: some View { following(presenting(tabs)) }

    private var tabs: some View {
        TabView(selection: $tab) {
            page { CalendarView(openDraft: edit, openTrip: { trip = OpenTrip(id: $0) }, openSearch: { searchOpen = true }, openFindTime: { findTimeOpen = true }) }
                .tabItem { Label("Calendar", systemImage: "calendar") }.tag(Tab.calendar)
            page { TodoView(openDraft: { draft = $0 }).readableWidth() }
                .tabItem { Label("To do", systemImage: "checklist") }.tag(Tab.todo)
            SettingsView().readableWidth().background(theme.sky.ignoresSafeArea())
                .tabItem { Label("Settings", systemImage: "gearshape") }.tag(Tab.settings)
        }
        .tint(theme.goldText)
        // The whole window, so that the keyboard does not turn an iPad into a phone.
        .background { Color.clear.onGeometryChange(for: CGSize.self) { $0.size } action: { room = .of($0, isPad: Room.isPad) }.ignoresSafeArea() }
        .environment(\.room, room)
    }

    private func presenting(_ content: some View) -> some View {
        content
            .sheet(isPresented: $quickAddOpen) { QuickAddSheet(text: quickAddText).themed(theme) }
            .sheet(isPresented: $searchOpen, onDismiss: openFound) {
                SearchView { hit in
                    if let day = hit.date { showDay(day) }
                    found = hit.item.map { store.draft($0) } // A note only goes to its day.
                }
                .themed(theme)
            }
            .sheet(isPresented: $findTimeOpen, onDismiss: openFound) {
                FindTimeView { time, options in
                    showDay(time.date)
                    var item = CalendarItem(id: Engine.newId())
                    item.timeMode = .fixedUtc(startUtc: time.startUtc, endUtc: time.endUtc)
                    item.buffers = options.buffers
                    found = ItemDraft(item: item, isNew: true, viewZone: store.settings.viewZone)
                }
                .themed(theme)
            }
            .sheet(item: $trip) { trip in
                TripView(id: trip.id, openDay: showDay)
                .themed(theme)
            }
            .sheet(isPresented: $setupOpen) { SetupView().themed(theme) }
            .sheet(item: $holiday) { HolidayView(item: $0).themed(theme) }
            .sheet(item: $deviceEvent) { open in
                DeviceEventView(event: open.event) { deviceEvent = nil }.ignoresSafeArea().tint(theme.goldText)
            }
            .task(id: deviceTrigger) { await device.sync(store) }
            .sheet(item: $draft) { EditorView(draft: $0).themed(theme) }
            .environment(\.theme, theme)
            .onOpenURL { open($0) }
            .onChange(of: [store.settings.appearance.rawValue, store.settings.fixedZone, String(store.settings.shadeBusyDays), String(store.isDaylight)], initial: true) { store.updateWidget() }
            .alert("Add this calendar?", isPresented: Binding(get: { offered != nil && !setupOpen }, set: { if !$0 { offered = nil } }), presenting: offered) { url in
                Button("Add") { if store.importFile(url) { tab = .calendar } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("Everything in “\($0.lastPathComponent)” is copied into Tokizora. You can undo it.") }
    }

    private func following(_ content: some View) -> some View {
        content
            .preferredColorScheme(store.settings.appearance == .system ? nil : theme.isDark ? .dark : .light)
            .onChange(of: store.settings.appearance, initial: true) { store.refreshToday() }
            .onChange(of: scenePhase) {
                if scenePhase == .active {
                    refresh()
                    sync.listen()
                }
                if scenePhase == .background { sync.stopListening() }
                if scenePhase != .inactive { Task { await backups.check(store) } }
            }
            .task { await backups.check(store) }
            // Not every start tells of the change to active.
            .task { if scenePhase == .active { sync.listen() } }
            .task { showSetupIfDue() }
            .onChange(of: isBusy) { showSetupIfDue() }
            .onChange(of: offered) { showSetupIfDue() }
            .onChange(of: store.lastImport) { Task { await backups.afterImport(items: store.lastImport.items, store) } }
            .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in refresh() }
            .onReceive(NotificationCenter.default.publisher(for: NSLocale.currentLocaleDidChangeNotification)) { _ in store.refreshLocale() }
            .onReceive(Timer.publish(every: 30, on: .main, in: .common).autoconnect()) { _ in store.refreshToday() }
            .task(id: alertTrigger) { await alerts.sync(store) }
            .onChange(of: alerts.opened, initial: true) { showOpenedAlert() }
            .onChange(of: router.quickAdd, initial: true) { runIntents() }
            .onChange(of: router.showToday, initial: true) { runIntents() }
            .onChange(of: router.late, initial: true) { runIntents() }
            .onChange(of: quickAddOpen) { if !quickAddOpen { quickAddText = "" } }
            .task { store.takeInOutbox() }
    }

    private var alertTrigger: Alerts.Trigger {
        let settings = store.settings
        return .init(revision: store.revision, isOn: settings.alertsOn, lead: settings.alertLead,
                     zone: settings.viewZone.identifier, followsPhone: settings.fixedZone == nil, isActive: scenePhase == .active)
    }

    private struct DeviceTrigger: Equatable {
        var isOn: Bool
        var hidden: Set<String>
        var changes: Int
        var isActive: Bool
        var zone: String
        var today: String
    }

    /// Read again when anything that decides what is shown changes, and when coming back to the app.
    private var deviceTrigger: DeviceTrigger {
        let settings = store.settings
        return .init(isOn: settings.deviceCalendarsOn, hidden: settings.hiddenDeviceCalendars, changes: device.changes,
                     isActive: scenePhase == .active, zone: settings.deviceZone.identifier, today: store.today)
    }

    private func openFound() {
        guard let next = found else { return }
        found = nil
        edit(next)
    }

    /// The form, Apple's own page for an event that lives in the phone's calendar, or the read-only page
    /// of a holiday. Every way to open an item ends here, so nothing shown-only reaches the form.
    private func edit(_ next: ItemDraft?) {
        if let next, next.item.isHoliday { return holiday = next.item }
        guard let next, next.item.isFromDevice else { return draft = next }
        deviceEvent = device.event(next.item.id).map { OpenDeviceEvent(id: next.item.id, event: $0) }
        if deviceEvent == nil { store.toast = .init(text: "That event is no longer in your \(Device.name)’s calendar.", isError: true) }
    }

    /// What a shortcut or the Control Center control asked for.
    private func runIntents() {
        if let text = router.quickAdd {
            router.quickAdd = nil
            if !isBusy { (quickAddText, quickAddOpen) = (text, true) }
        }
        if router.showToday {
            router.showToday = false
            store.selectedDay = store.today
            tab = .day
        }
        if let minutes = router.late {
            router.late = nil
            store.runLate(by: minutes)
        }
    }

    private func showOpenedAlert() {
        guard let opened = alerts.opened else { return }
        alerts.opened = nil
        show(opened.occurrenceId, near: opened.start)
    }

    /// A calendar file, or a tap on the widget.
    private func open(_ url: URL) {
        if url.isFileURL {
            offered = url
        } else if url == WidgetLink.add {
            if !isBusy { quickAddOpen = true }
        } else if let day = WidgetLink.day(from: url) {
            showDay(day)
        } else if let event = WidgetLink.event(from: url) {
            show(event.id, near: event.start)
        }
    }

    /// A tap on the widget, a search result or a trip day: that day, in the Calendar's Day view.
    private func showDay(_ day: String) {
        store.selectedDay = day
        store.settings.calendarMode = .day
        tab = .calendar
    }

    private func show(_ occurrenceId: String, near start: Date) {
        refresh()
        let event = store.occurrence(occurrenceId, near: start)
        showDay(event?.date ?? CivilTime.day(start, in: store.settings.viewZone))
        if let event, !isBusy { edit(store.draft(event.item)) }
        // An all-day line of the widget: a holiday opens its page.
        else if event == nil, !isBusy, let day = store.holiday(occurrenceId, near: start) { holiday = day }
    }

    /// The first-run sheet comes once, and only when nothing else has the screen: a file offered from
    /// another app, an alert or widget tap that opened something, or a Backup question. It waits for them.
    private func showSetupIfDue() {
        let backupsOpen = backups.isPicking || backups.exporting != nil || backups.pending != nil || backups.isBusy
        guard SetupGate.canShow(pending: store.setupPending, isBusy: isBusy, hasOfferedFile: offered != nil, backupsOpen: backupsOpen) else { return }
        store.beginSetup()
        setupOpen = true
    }

    /// Never replace something being written.
    private var isBusy: Bool { setupOpen || draft != nil || trip != nil || deviceEvent != nil || holiday != nil || quickAddOpen || searchOpen || findTimeOpen }

    private func refresh() {
        store.settings.refreshDeviceZone()
        store.refreshLocale()
        store.refreshToday()
        store.takeInOutbox()
    }

    private func page(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(alignment: .bottom, spacing: 12) {
                    ToastView()
                    Spacer(minLength: 0)
                    Button { quickAddOpen = true } label: {
                        Image(systemName: "plus").font(.title2.weight(.semibold)).frame(width: 56, height: 56)
                            .background(theme.gold, in: .circle)
                            .foregroundStyle(theme.isDark ? theme.sky : .white)
                            .shadow(color: .black.opacity(0.3), radius: 10, y: 4)
                    }
                    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                    .accessibilityLabel("Quick add").keyboardShortcut("n")
                    .accessibilityIdentifier("quick-add")
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 10)
            }
            .background(theme.sky.ignoresSafeArea())
    }
}

extension View {
    /// Sheets do not inherit a custom environment value on every OS version, so pass it on.
    func themed(_ theme: Theme) -> some View {
        environment(\.theme, theme).tint(theme.goldText).presentationBackground(theme.sky)
    }
}

/// What just happened, with a way back.
struct ToastView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            if let toast = store.toast {
                HStack(spacing: 12) {
                    Text(toast.text).font(.ui(14, .medium)).lineLimit(3)
                        .foregroundStyle(toast.isError ? theme.coralText : theme.textPrimary)
                    if let action = toast.action {
                        Button(action == .undo ? "Undo" : "Redo") { action == .undo ? store.undo() : store.redo() }
                            .font(.ui(14, .semibold)).foregroundStyle(theme.goldText)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("toast-action")
                    }
                }
                .padding(.horizontal, 16).frame(minHeight: 56)
                .background(theme.elevated, in: .rect(cornerRadius: 18))
                .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(theme.border))
                .shadow(color: .black.opacity(0.25), radius: 12, y: 4)
                .onTapGesture { store.toast = nil }
                .transition(.opacity)
                .task(id: toast.id) {
                    AccessibilityNotification.Announcement(toast.text).post()
                    try? await Task.sleep(for: .seconds(toast.isError ? 10 : 5))
                    if !Task.isCancelled, store.toast?.id == toast.id { store.toast = nil }
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: store.toast)
    }
}
