import SwiftUI
import TokizoraCoreKit

/// Month on an iPad: whole weeks that share the screen, titles with their start times that open their own
/// event, and trips that open their plan. The month's name and arrows are in the calendar's header.
struct WideMonthView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let pickDay: (String) -> Void
    /// The chosen day is marked while a panel beside the month shows it.
    let isChosenMarked: Bool

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @ScaledMetric(relativeTo: .caption) private var scale = 1.0

    var body: some View {
        let month = CivilTime.month(store.selectedDay)
        let days = store.month(month)?.days ?? []
        let weeks = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(weeks.first ?? [], id: \.date) { day in
                    Text(CivilTime.title(day.date, "EEE")).font(.ui(13, .medium, relativeTo: .caption))
                        .foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity)
                }
            }
            .padding(.vertical, 8).accessibilityElement(children: .ignore).accessibilityLabel("Weekdays")
            .accessibilityValue(weeks.first.map { $0.map { CivilTime.title($0.date, "EEEE") }.joined(separator: ", ") } ?? "")
            .accessibilityIdentifier("month-weekdays")
            GeometryReader { geo in
                let height = max(geo.size.height / Double(max(weeks.count, 1)), 112)
                // The title keeps the room: times only where a column is wide enough for both.
                let hasTimes = geo.size.width / 7 >= 110
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(weeks, id: \.first?.date) { weekRow($0, month: month, height: height, hasTimes: hasTimes) }
                    }
                }
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    private func weekRow(_ days: [ProjectedDay], month: String, height: Double, hasTimes: Bool) -> some View {
        let trips = TripBars.trips(in: days)
        let cell = max(height - 1 - (trips.isEmpty ? 0 : 4) - Double(trips.count) * TripBars.height, 96)
        return VStack(spacing: 0) {
            theme.border.frame(height: 1)
            TripBars(days: days, openDraft: openDraft, openTrip: openTrip).padding(.top, trips.isEmpty ? 0 : 4)
            HStack(spacing: 0) {
                ForEach(days) { day in
                    dayCell(day, height: cell, hasTimes: hasTimes)
                        .opacity(day.date.prefix(7) == month.prefix(7) ? 1 : 0.45)
                        .overlay(alignment: .leading) { if day.date != days.first?.date { theme.border.frame(width: 1) } }
                }
            }
        }
    }

    private func dayCell(_ day: ProjectedDay, height: Double, hasTimes: Bool) -> some View {
        let isToday = day.date == store.today
        let count = day.allDayItems.count + day.timedItems.count
        let shown = WideMonthLayout.shown(count, room: height - WideMonthLayout.number - 4, scale: scale)
        let isShaded = store.settings.shadeBusyDays
        let phase = store.sky(day.date).flatMap { $0.moon.phase.isPrincipal ? $0 : nil }
        let items = count == 0 ? "nothing planned" : count == 1 ? "1 item" : "\(count) items"
        let words: [String?] = [CivilTime.title(day.date, "EEEE, MMMM d"), isToday ? "today" : nil, isShaded ? day.busyWord : nil, phase?.moon.name, noteCount(day.dayNotes.count), items]
        let spoken = words.compactMap { $0 }.joined(separator: ", ")
        // The day lies under its titles, so that each of them keeps its own tap.
        return ZStack(alignment: .top) {
            Button { pickDay(day.date) } label: {
                Rectangle().fill(isShaded ? theme.busyShade(day.busyLevel) : .clear).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel(spoken).accessibilityIdentifier("month-day-\(day.date)")
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(CivilTime.title(day.date, "d")).font(.ui(15, isToday ? .bold : .medium)).monospacedDigit()
                        .foregroundStyle(isToday ? theme.goldText : theme.textSecondary)
                        .frame(width: 28, height: 28).overlay { if isToday { Circle().strokeBorder(theme.gold, lineWidth: 1.5) } }
                    Spacer(minLength: 0)
                    if !day.dayNotes.isEmpty { Image(systemName: "pencil").font(.system(size: 10)).foregroundStyle(theme.textTertiary) }
                    if let phase { MoonView(moon: phase.moon, isSouthern: store.skyIsSouthern, size: 12) }
                }
                .frame(height: WideMonthLayout.number - 2).allowsHitTesting(false).accessibilityHidden(true)
                ForEach(day.allDayItems.prefix(shown)) { item in
                    pill(item.markedTitle, spoken: "\(item.spokenTitle), all day", time: nil, color: theme.accent(for: item), isDone: item.isCompleted) { openDraft(store.draft(item)) }
                }
                ForEach(day.timedItems.prefix(max(shown - day.allDayItems.count, 0))) { timed in
                    pill(timed.busyOnly ? "Busy" : timed.item.markedTitle, spoken: "\(timed.busyOnly ? "Busy" : timed.item.spokenTitle), \(timed.startLabel)",
                         time: hasTimes ? WideMonthLayout.time(timed.startLabel, hour12: store.locale.hour12) : nil, color: theme.accent(for: timed), isDone: timed.item.isCompleted) {
                        if !timed.busyOnly { openDraft(store.draft(timed.item)) }
                    }
                }
                if count > shown {
                    Text("+\(count - shown) more").font(.ui(12, .medium, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.goldText).padding(.leading, 6)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 4)
        }
        .frame(maxWidth: .infinity).frame(height: height, alignment: .top).clipped()
        .overlay { if isChosenMarked, day.date == store.selectedDay { RoundedRectangle(cornerRadius: 6).strokeBorder(theme.gold.opacity(0.7), lineWidth: 1.5).allowsHitTesting(false) } }
    }

    private func pill(_ title: String, spoken: String, time: String?, color: Color, isDone: Bool, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 5) {
                if let time { Text(time).monospacedDigit().foregroundStyle(theme.textSecondary).fixedSize() }
                Text(title).fontWeight(.medium).strikethrough(isDone).foregroundStyle(theme.textPrimary).truncationMode(.tail)
            }
            .font(.ui(12, relativeTo: .caption)).lineLimit(1)
            .padding(.leading, 8).padding(.trailing, 2)
            .frame(maxWidth: .infinity, alignment: .leading).frame(height: WideMonthLayout.pill * scale)
            .background(color.opacity(theme.isDark ? 0.22 : 0.16))
            .overlay(alignment: .leading) { color.frame(width: 3) }
            .clipShape(.rect(cornerRadius: 5)).contentShape(.rect).opacity(isDone ? 0.6 : 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken + (isDone ? ", done" : "")).accessibilityIdentifier("month-item")
    }
}

/// Trips as one bar each across the days they cover; a tap opens the plan.
struct TripBars: View {
    let days: [ProjectedDay]
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    static let height = 28.0

    static func trips(in days: [ProjectedDay]) -> [CalendarItem] {
        var seen = Set<String>()
        return days.flatMap(\.contextRibbons).filter { seen.insert($0.id).inserted }
    }

    var body: some View {
        let trips = Self.trips(in: days)
        GeometryReader { geo in
            let column = geo.size.width / Double(max(days.count, 1))
            ForEach(Array(trips.enumerated()), id: \.element.id) { index, trip in
                let covered = days.indices.filter { days[$0].contextRibbons.contains { $0.id == trip.id } }
                let (from, to) = (covered.first ?? 0, covered.last ?? 0)
                Button { trip.isTrip ? openTrip(trip.id) : openDraft(store.draft(trip)) } label: {
                    Text("✦ \(trip.shownTitle)" + (store.countdownPhrase(trip).map { " · \($0)" } ?? "")).font(.ui(13, .medium, relativeTo: .caption)).lineLimit(1)
                        .foregroundStyle(theme.goldText).padding(.horizontal, 8)
                        .frame(width: max(column * Double(to - from + 1) - 4, 0), height: Self.height - 4, alignment: .leading)
                        .background(theme.gold.opacity(0.16), in: .rect(cornerRadius: 6)).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel([trip.shownTitle, store.countdownPhrase(trip), "trip"].compactMap { $0 }.joined(separator: ", ")).accessibilityIdentifier("trip-bar")
                .offset(x: column * Double(from) + 2, y: Double(index) * Self.height)
            }
        }
        .frame(height: Double(trips.count) * Self.height)
    }
}
