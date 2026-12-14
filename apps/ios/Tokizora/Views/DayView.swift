import SwiftUI
import TokizoraCoreKit

/// One day at a time: month hero, week strip, and swipeable timelines.
struct DayView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let openSearch: () -> Void
    let openFindTime: () -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    /// Days reachable by swiping are laid out around this one; it moves when a far day is picked.
    @State private var center = ""

    private static let reach = 60

    var body: some View {
        VStack(spacing: 0) {
            header
            WeekStrip()
            pager
        }
        .onAppear { if center.isEmpty { center = store.selectedDay } }
        .onChange(of: store.selectedDay) { _, day in
            if abs(CivilTime.days(from: center, to: day)) > Self.reach - 7 { center = day }
        }
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 10) {
            Text("時空").font(.system(.title2, design: .serif, weight: .medium)).foregroundStyle(theme.goldText).accessibilityHidden(true)
            Text(CivilTime.title(store.selectedDay, "MMMM yyyy"))
                .font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                .lineLimit(1).minimumScaleFactor(0.6)
                .accessibilityAddTraits(.isHeader)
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
                Button("Undo", systemImage: "arrow.uturn.backward") { store.undo() }.disabled(!store.canUndo)
                Button("Redo", systemImage: "arrow.uturn.forward") { store.redo() }.disabled(!store.canRedo)
                if !store.settings.quietHoursCollapsed {
                    Button("Fold quiet hours", systemImage: "moon.stars") { store.settings.quietHoursCollapsed = true }
                }
                Section("Running late? Move the rest of today") {
                    ForEach([15, 30, 60], id: \.self) { minutes in
                        Button("Move by \(minutes) min") { store.runningLate(by: minutes) }
                    }
                }
            } label: {
                Image(systemName: "ellipsis.circle").font(.title3).foregroundStyle(theme.textSecondary).frame(width: 44, height: 44)
            }
            .accessibilityLabel("More").accessibilityIdentifier("more")
        }
        .padding(.horizontal, 16)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private var pager: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 0) {
                ForEach(center.isEmpty ? [] : (-Self.reach...Self.reach).map { CivilTime.addDays(center, $0) }, id: \.self) { day in
                    DayTimeline(day: day, openDraft: openDraft, openTrip: openTrip).containerRelativeFrame(.horizontal)
                        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: Binding(get: { store.selectedDay }, set: { if let day = $0 { store.selectedDay = day } }))
        .scrollIndicators(.hidden)
        .id(center)
    }
}

struct WeekStrip: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        let first = CivilTime.weekStart(store.selectedDay, startingOn: store.weekStart)
        HStack(spacing: 0) {
            ForEach((0..<7).map { CivilTime.addDays(first, $0) }, id: \.self) { day in
                let (selected, isToday) = (day == store.selectedDay, day == store.today)
                Button { store.selectedDay = day } label: {
                    VStack(spacing: 4) {
                        Text(CivilTime.title(day, "EEE")).font(.ui(12, .medium, relativeTo: .caption)).foregroundStyle(theme.textTertiary)
                        Text(CivilTime.title(day, "d")).font(.ui(17, selected || isToday ? .semibold : .regular)).monospacedDigit()
                            .foregroundStyle(isToday || selected ? theme.goldText : theme.textPrimary)
                            .frame(width: 38, height: 38)
                            .background(selected ? theme.gold.opacity(0.16) : .clear, in: .circle)
                            .overlay(Circle().strokeBorder(selected ? theme.gold : .clear, lineWidth: 1.5))
                    }
                    .frame(maxWidth: .infinity).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CivilTime.title(day, "EEEE, MMMM d") + (isToday ? ", today" : ""))
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, 8).padding(.bottom, 8)
        .overlay(alignment: .bottom) { theme.border.frame(height: 1) }
    }
}
