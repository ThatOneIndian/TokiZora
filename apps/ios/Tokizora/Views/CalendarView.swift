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
    @State private var insightsOpen = false

    var body: some View {
        @Bindable var settings = store.settings
        VStack(spacing: 0) {
            header
            ViewSwitch(mode: $settings.calendarMode)
            switch settings.calendarMode {
            case .day: DayView(openDraft: openDraft, openTrip: openTrip)
            case .week: WeekView(openDraft: openDraft, openTrip: openTrip, openDay: showDay)
            case .month: MonthView(openDay: showDay)
            case .agenda: AgendaListView(openDraft: openDraft, openTrip: openTrip, openDay: showDay)
            case .year: YearView(openDay: showDay, openMonth: { store.selectedDay = $0; store.settings.calendarMode = .month })
            }
        }
    }

    private func showDay(_ day: String) {
        store.selectedDay = day
        store.settings.calendarMode = .day
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 10) {
            Text("時空").font(.system(.title2, design: .serif, weight: .medium)).foregroundStyle(theme.goldText).accessibilityHidden(true)
            Text(CivilTime.title(store.selectedDay, "MMMM yyyy"))
                .font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                .lineLimit(1).minimumScaleFactor(0.6)
                .accessibilityAddTraits(.isHeader).accessibilityIdentifier("month-title")
            Spacer(minLength: 4)
            if store.selectedDay != store.today {
                Button("Today") { store.selectedDay = store.today }
                    .font(.ui(15, .semibold)).foregroundStyle(theme.goldText)
                    .padding(.horizontal, 12).frame(minHeight: 44)
            }
            Button(action: openSearch) {
                Image(systemName: "magnifyingglass").font(.title3).foregroundStyle(theme.textSecondary).frame(width: 44, height: 44)
            }
            .accessibilityLabel("Search").accessibilityIdentifier("search")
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

/// The app is upright everywhere but in the week, which has room for seven days when turned.
final class OrientationDelegate: NSObject, UIApplicationDelegate {
    nonisolated(unsafe) static var allowed: UIInterfaceOrientationMask = .portrait

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask { Self.allowed }

    /// Lets the phone turn (or, with `false`, turns it back upright).
    @MainActor static func allowLandscape(_ isAllowed: Bool) {
        allowed = isAllowed ? [.portrait, .landscapeLeft, .landscapeRight] : .portrait
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
        scene.keyWindow?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        if !isAllowed, scene.effectiveGeometry.interfaceOrientation.isLandscape {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
    }
}

/// How many days the week shows: three upright and seven turned; fewer when the text is large.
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
