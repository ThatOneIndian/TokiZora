import SwiftUI
import TokizoraCoreKit
import UIKit

/// The calendar's four ways of looking, chosen with the switch under the header and remembered.
enum CalendarMode: String, CaseIterable, Identifiable {
    case day, week, month, agenda, year
    var id: Self { self }
    var label: String { rawValue.capitalized }
}

/// What the Calendar tab holds: one header for every view, the switch, and the view itself.
struct CalendarView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let openSearch: () -> Void
    let openFindTime: () -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.room) private var room
    @State private var insightsOpen = false

    /// Agenda already lists the days, and Year needs the room.
    private var canHavePanel: Bool { room == .panel && [.day, .week, .month].contains(store.settings.calendarMode) }
    private var hasPanel: Bool { canHavePanel && store.settings.sidePanel }

    var body: some View {
        @Bindable var settings = store.settings
        VStack(spacing: 0) {
            header
            if room != .panel { ViewSwitch(mode: $settings.calendarMode) }
            HStack(spacing: 0) {
                shown.frame(maxWidth: .infinity, maxHeight: .infinity)
                if hasPanel { SidePanel(openDraft: openDraft, openTrip: openTrip, openDay: showDay) }
            }
        }
    }

    @ViewBuilder private var shown: some View {
        switch store.settings.calendarMode {
        case .day: DayView(openDraft: openDraft, openTrip: openTrip)
        case .week: WeekView(openDraft: openDraft, openTrip: openTrip, openDay: pickDay, isChosenMarked: hasPanel)
        case .month:
            if room == .phone { MonthView(openDay: showDay) }
            else { WideMonthView(openDraft: openDraft, openTrip: openTrip, pickDay: pickDay, isChosenMarked: hasPanel) }
        case .agenda: AgendaListView(openDraft: openDraft, openTrip: openTrip, openDay: showDay).readableWidth()
        case .year: YearView(openDay: showDay, openMonth: { store.selectedDay = $0; store.settings.calendarMode = .month })
        }
    }

    /// Beside the panel the first tap on a day fills it and the second opens the day.
    private func pickDay(_ day: String) {
        if hasPanel, store.selectedDay != day { store.selectedDay = day } else { showDay(day) }
    }

    /// A week or a month back or on, from the header of an iPad.
    private func step(_ delta: Int) {
        store.selectedDay = store.settings.calendarMode == .week ? CivilTime.addDays(store.selectedDay, 7 * delta) : CivilTime.month(store.selectedDay, adding: delta)
    }

    @ViewBuilder private var arrows: some View {
        let mode = store.settings.calendarMode
        if room != .phone, mode == .week || mode == .month {
            let unit = mode == .week ? "week" : "month"
            Button { step(-1) } label: { Image(systemName: "chevron.left").font(.title3).frame(width: 44, height: 44) }
                .foregroundStyle(theme.goldText).accessibilityLabel("Previous \(unit)")
            Button { step(1) } label: { Image(systemName: "chevron.right").font(.title3).frame(width: 44, height: 44) }
                .foregroundStyle(theme.goldText).accessibilityLabel("Next \(unit)")
        }
    }

    private func showDay(_ day: String) {
        store.selectedDay = day
        store.settings.calendarMode = .day
    }

    private var header: some View {
        @Bindable var settings = store.settings
        return HStack(alignment: .center, spacing: 10) {
            Text("時空").font(.system(.title2, design: .serif, weight: .medium)).foregroundStyle(theme.goldText).accessibilityHidden(true)
            Text(CivilTime.title(store.selectedDay, "MMMM yyyy"))
                .font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                .lineLimit(1).minimumScaleFactor(0.6)
                .accessibilityAddTraits(.isHeader).accessibilityIdentifier("month-title")
            Spacer(minLength: 4)
            if room == .panel { ViewSwitch(mode: $settings.calendarMode).frame(minWidth: 320, maxWidth: 460) }
            if store.selectedDay != store.today {
                Button("Today") { store.selectedDay = store.today }
                    .font(.ui(15, .semibold)).foregroundStyle(theme.goldText)
                    .padding(.horizontal, 12).frame(minHeight: 44)
                    .keyboardShortcut("t")
            }
            arrows
            if canHavePanel {
                Button { withAnimation { settings.sidePanel.toggle() } } label: {
                    Image(systemName: "sidebar.right").font(.title3).foregroundStyle(settings.sidePanel ? theme.goldText : theme.textSecondary).frame(width: 44, height: 44)
                }
                .accessibilityLabel(settings.sidePanel ? "Hide side panel" : "Show side panel").accessibilityIdentifier("panel-toggle")
            }
            Button(action: openSearch) {
                Image(systemName: "magnifyingglass").font(.title3).foregroundStyle(theme.textSecondary).frame(width: 44, height: 44)
            }
            .accessibilityLabel("Search").accessibilityIdentifier("search").keyboardShortcut("f")
            Menu {
                Button("Find a time", systemImage: "calendar.badge.clock", action: openFindTime)
                if store.settings.insightsOn { Button("Insights", systemImage: "chart.bar") { insightsOpen = true }.accessibilityIdentifier("open-insights") }
                if store.settings.calendarMode == .day { Button("Add a note", systemImage: "pencil") { store.editingNote = "new" }.accessibilityIdentifier("add-note") }
                Button("Undo", systemImage: "arrow.uturn.backward") { store.undo() }.disabled(!store.canUndo)
                Button("Redo", systemImage: "arrow.uturn.forward") { store.redo() }.disabled(!store.canRedo)
                if !store.settings.quietHoursCollapsed {
                    Button("Fold quiet hours", systemImage: "moon.stars") { store.settings.quietHoursCollapsed = true }
                }
                Section("Running late?") {
                    ForEach([15, 30], id: \.self) { minutes in
                        Button("Running \(minutes) min late") { store.runLate(by: minutes) }
                    }
                }
                Section("Move everything") {
                    ForEach([15, 30, 60], id: \.self) { minutes in
                        Button("Move by \(minutes) min") { store.runningLate(by: minutes) }
                    }
                }
            } label: {
                Image(systemName: "ellipsis.circle").font(.title3).foregroundStyle(theme.textSecondary).frame(width: 44, height: 44)
            }
            .accessibilityLabel("More").accessibilityIdentifier("more")
            .sheet(isPresented: $insightsOpen) { NavigationStack { InsightsView().toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { insightsOpen = false } } } }.themed(theme) }
        }
        .padding(.horizontal, 16)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}

/// Day, Week, Month, Agenda, Year: five short words in one row, each 44 points to touch.
private struct ViewSwitch: View {
    @Binding var mode: CalendarMode
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 2) {
            ForEach(CalendarMode.allCases) { option in
                let isOn = option == mode
                Button { mode = option } label: {
                    Text(option.label).font(.ui(14, isOn ? .semibold : .medium)).lineLimit(1).minimumScaleFactor(0.7)
                        .foregroundStyle(isOn ? theme.goldText : theme.textSecondary)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background(isOn ? theme.gold.opacity(0.16) : .clear, in: .capsule)
                        .overlay(Capsule().strokeBorder(isOn ? theme.gold.opacity(0.5) : .clear))
                        .frame(minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isOn ? .isSelected : []).accessibilityIdentifier("view-\(option.rawValue)")
            }
        }
        .padding(.horizontal, 12)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .contain).accessibilityLabel("View")
    }
}

/// An iPad turns freely. On an iPhone the app is upright everywhere but in the week, which has room for seven days when turned.
final class OrientationDelegate: NSObject, UIApplicationDelegate {
    nonisolated(unsafe) static var allowed: UIInterfaceOrientationMask = .portrait

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask { Room.isPad ? .all : Self.allowed }

    /// Lets the phone turn (or, with `false`, turns it back upright).
    @MainActor static func allowLandscape(_ isAllowed: Bool) {
        if Room.isPad { return }
        allowed = isAllowed ? [.portrait, .landscapeLeft, .landscapeRight] : .portrait
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
        scene.keyWindow?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        if !isAllowed, scene.effectiveGeometry.interfaceOrientation.isLandscape {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
    }
}

/// How many days the week shows: three upright and seven turned or on an iPad; fewer when the text is large.
enum WeekLayout {
    static func days(isLandscape: Bool, size: DynamicTypeSize) -> Int {
        switch (isLandscape, size) {
        case (false, ...DynamicTypeSize.xxxLarge): 3
        case (false, ...DynamicTypeSize.accessibility2): 2
        case (false, _): 1
        case (true, ...DynamicTypeSize.xxxLarge): 7
        case (true, ...DynamicTypeSize.accessibility2): 3
        case (true, _): 2
        }
    }

    /// The first day shown: a full week starts on the week's first day, fewer days start on the chosen one.
    static func first(of selected: String, count: Int, weekStart: WeekStart) -> String {
        count == 7 ? CivilTime.weekStart(selected, startingOn: weekStart) : selected
    }
}
