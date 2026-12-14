import SwiftUI
import TokizoraCoreKit

/// One day at a time: week strip and swipeable timelines, under the calendar's header.
struct DayView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    /// Days reachable by swiping are laid out around this one; it moves when a far day is picked.
    @State private var center = ""

    private static let reach = 60

    var body: some View {
        VStack(spacing: 0) {
            WeekStrip()
            SkyLine(day: store.selectedDay)
            pager
        }
        .onAppear { if center.isEmpty { center = store.selectedDay } }
        .onChange(of: store.selectedDay) { _, day in
            if abs(CivilTime.days(from: center, to: day)) > Self.reach - 7 { center = day }
        }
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
