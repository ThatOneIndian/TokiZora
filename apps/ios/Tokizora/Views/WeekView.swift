import SwiftUI
import TokizoraCoreKit

/// Three days upright, seven turned (fewer in large text), side by side on one hour scale. The hour
/// gutter and the day headings stay in place; swiping pages by the number of days shown.
struct WeekView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let openDay: (String) -> Void
    /// The chosen day is marked while a panel beside the week shows it.
    var isChosenMarked = false

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.room) private var room
    @ScaledMetric(relativeTo: .body) private var hour = 64.0
    @ScaledMetric(relativeTo: .caption) private var gutter = 44.0
    @ScaledMetric(relativeTo: .caption) private var seam = 36.0
    @State private var position = ScrollPosition()
    @State private var dragging: DayDrag?
    @State private var lastDrag = Date.distantPast

    var body: some View {
        let count = WeekLayout.days(isLandscape: verticalSize == .compact || room != .phone, size: textSize)
        let first = WeekLayout.first(of: store.selectedDay, count: count, weekStart: store.weekStart)
        let days = (0..<count).map { CivilTime.addDays(first, $0) }
        let projected = days.compactMap { store.day($0, hourHeight: hour, seamHeight: seam) }
        VStack(spacing: 0) {
            if let quiet = projected.first?.quietHours {
                let scale = GridScale(quiet: quiet, hour: hour)
                headings(projected)
                allDay(projected)
                ScrollView {
                    ZStack(alignment: .topLeading) {
                        HStack(spacing: 0) {
                            HourGutter(scale: scale, width: gutter)
                            ForEach(Array(projected.enumerated()), id: \.element.id) { index, day in
                                DayColumn(day: day.date, projected: day, scale: scale, dragging: drag, reach: reach(from: index, of: projected.count), trailing: 2, openDraft: openDraft)
                                    .frame(maxWidth: .infinity)
                                    .overlay(alignment: .leading) { theme.gridLine.frame(width: 1) }
                            }
                        }
                        if quiet.collapsed {
                            SeamButton(quiet: quiet, hidden: projected.map(\.quietHours.hiddenItemCount).reduce(0, +), scale: scale, seam: seam)
                                .padding(.leading, gutter + 4).padding(.trailing, 4)
                        }
                    }
                    .frame(height: quiet.totalGridPx, alignment: .top)
                    .padding(.top, 10).padding(.bottom, 24)
                }
                .scrollPosition($position)
                .onAppear { position.scrollTo(y: firstOffset(projected, scale)) }
            } else {
                ContentUnavailableView("These days can’t be shown", systemImage: "calendar.badge.exclamationmark")
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .simultaneousGesture(swipe(by: count))
        .onAppear { OrientationDelegate.allowLandscape(true) }
        .onDisappear { OrientationDelegate.allowLandscape(false) }
        .accessibilityIdentifier("week-view")
    }

    /// How many days away an event of the column `index` can be dropped, still in view.
    private func reach(from index: Int, of count: Int) -> ClosedRange<Int> { (0 - index)...(count - 1 - index) }

    /// Notes the time as well: an event let go over another day must not also count as a swipe.
    private var drag: Binding<DayDrag?> {
        Binding(get: { dragging }, set: { next in
            dragging = next
            lastDrag = .now
        })
    }

    private func firstOffset(_ projected: [ProjectedDay], _ scale: GridScale) -> Double {
        let shownToday = projected.contains { $0.date == store.today }
        let now = CivilTime.minuteOfDay(.now, in: store.settings.viewZone)
        let first = projected.flatMap(\.timedItems).map(\.startMin).min() ?? 9 * 60
        return max(0, scale.y((shownToday ? now : first) - 60) - 10)
    }

    /// A quick sideways swipe moves by the days shown; a slow or mostly vertical one is the grid's.
    private func swipe(by count: Int) -> some Gesture {
        DragGesture(minimumDistance: 30).onEnded { drag in
            let (dx, dy) = (drag.translation.width, drag.translation.height)
            guard abs(dx) > 70, abs(dx) > abs(dy) * 2, dragging == nil, Date.now.timeIntervalSince(lastDrag) > 0.5 else { return }
            page(dx < 0 ? count : -count)
        }
    }

    private func page(_ days: Int) { store.selectedDay = CivilTime.addDays(store.selectedDay, days) }

    // MARK: Top

    private func headings(_ projected: [ProjectedDay]) -> some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: gutter, height: 1)
            ForEach(projected) { projectedDay in
                let day = projectedDay.date, notes = projectedDay.dayNotes.count
                let isToday = day == store.today
                Button { openDay(day) } label: {
                    VStack(spacing: 2) {
                        HStack(spacing: 3) {
                            Text(CivilTime.title(day, "EEE")).font(.ui(12, .medium, relativeTo: .caption)).foregroundStyle(isToday ? theme.goldText : theme.textTertiary)
                            if notes > 0 { Image(systemName: "pencil").font(.system(size: 9)).foregroundStyle(theme.textTertiary) }
                        }
                        Text(CivilTime.title(day, "d")).font(.ui(17, isToday ? .semibold : .regular)).monospacedDigit()
                            .foregroundStyle(isToday ? theme.goldText : theme.textPrimary)
                            .lineLimit(1).fixedSize().frame(minWidth: 34, minHeight: 34)
                            .background(isChosenMarked && day == store.selectedDay ? theme.gold.opacity(0.16) : .clear, in: .circle)
                            .overlay(Circle().strokeBorder(isToday ? theme.gold : .clear, lineWidth: 1.5))
                    }
                    .frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CivilTime.title(day, "EEEE, MMMM d") + (isToday ? ", today" : "") + (noteCount(notes).map { ", \($0)" } ?? "")).accessibilityHint("Shows this day")
                .accessibilityIdentifier("week-day-\(day)")
            }
        }
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Later days") { page(projected.count) }
        .accessibilityAction(named: "Earlier days") { page(-projected.count) }
    }

    /// Trips and all-day items of each day, above the hours. Two each, then one "+2 more" for the whole band.
    @ViewBuilder private func allDay(_ days: [ProjectedDay]) -> some View {
        // On an iPad a trip is one bar over its days; in a phone's narrow columns each day says it.
        let hasBars = room != .phone && !TripBars.trips(in: days).isEmpty
        let rows = days.map { (room == .phone ? $0.contextRibbons : []) + $0.allDayItems }
        if hasBars || rows.contains(where: { !$0.isEmpty }) {
            let isOpen = store.openAllDay.contains("week")
            let hidden = rows.map { $0.count - AllDayDrawer.visible($0.count, open: false) }.max() ?? 0
            VStack(spacing: 0) {
                if hasBars { TripBars(days: days, openDraft: openDraft, openTrip: openTrip).padding(.leading, gutter).padding(.top, 4) }
                HStack(alignment: .top, spacing: 0) {
                    Color.clear.frame(width: gutter, height: 1)
                    ForEach(Array(zip(days, rows)), id: \.0.date) { _, items in
                        VStack(spacing: 0) { ForEach(items.prefix(AllDayDrawer.visible(items.count, open: isOpen))) { pill($0) } }
                            .frame(maxWidth: .infinity)
                    }
                }
                if hidden > 0 {
                    AllDayToggle(hidden: hidden, isOpen: isOpen) {
                        if isOpen { store.openAllDay.remove("week") } else { store.openAllDay.insert("week") }
                    }
                }
            }
            .padding(.bottom, 2)
            .overlay(alignment: .bottom) { theme.border.frame(height: 1) }
        }
    }

    private func pill(_ item: CalendarItem) -> some View {
        let isTrip = item.kind == .context
        return Button { item.isTrip ? openTrip(item.id) : openDraft(store.draft(item)) } label: {
            Text((isTrip ? "✦ " : "") + item.shownTitle).font(.ui(11, .medium, relativeTo: .caption2)).lineLimit(1)
                .foregroundStyle(isTrip ? theme.goldText : theme.textPrimary)
                .padding(.horizontal, 5).frame(maxWidth: .infinity, minHeight: 26, alignment: .leading)
                .background((isTrip ? theme.gold : theme.accent(for: item)).opacity(theme.isDark ? 0.22 : 0.16), in: .rect(cornerRadius: 5))
                .padding(.horizontal, 1).frame(minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(([item.shownTitle] + [store.countdownPhrase(item), "all day"].compactMap { $0 }).joined(separator: ", "))
        .accessibilityIdentifier(item.isHoliday ? "holiday-banner" : "all-day-banner")
    }
}
