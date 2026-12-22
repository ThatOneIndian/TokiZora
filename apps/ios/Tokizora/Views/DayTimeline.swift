import SwiftUI
import TokizoraCoreKit

/// Minutes to points, with the quiet hours folded into one seam. Mirrors minuteToGridY /
/// gridYToMinute in apps/web/src/utils/dates.ts; event positions come from the engine itself.
struct GridScale {
    var quiet: QuietHours
    var hour: Double

    func y(_ minute: Int) -> Double {
        let m = Double(min(max(minute, 0), 1440))
        let (from, to) = (Double(quiet.startMin), Double(quiet.endMin))
        guard quiet.collapsed, m > from else { return m / 60 * hour }
        if m <= to { return from / 60 * hour + (to > from ? (m - from) / (to - from) * quiet.seamPx : 0) }
        return from / 60 * hour + quiet.seamPx + (m - to) / 60 * hour
    }

    func minute(_ y: Double, snap: Int = 30) -> Int {
        min(max(Int(exact(y)) / snap * snap, 0), 1440 - snap)
    }

    private func exact(_ y: Double) -> Double {
        let top = Double(quiet.startMin) / 60 * hour
        var m = y / hour * 60
        if quiet.collapsed, y > top {
            m = y <= top + quiet.seamPx ? Double(quiet.endMin) : Double(quiet.endMin) + (y - top - quiet.seamPx) / hour * 60
        }
        return min(max(m, 0), 1440)
    }

    /// Minutes between two grid positions, in whole quarter hours and either direction. Folded quiet
    /// hours are a wall. Mirrors dragSpan in apps/web/src/utils/dates.ts.
    func span(from anchorY: Double, to currentY: Double) -> Range<Int> {
        let step = 15
        let (anchor, current) = (exact(anchorY), exact(currentY))
        let isAfterFold = quiet.collapsed && anchor >= Double(quiet.startMin)
        let low = isAfterFold ? quiet.endMin : 0
        let high = quiet.collapsed && !isAfterFold ? quiet.startMin : 1440
        let from = min(max(min(anchor, current), Double(low)), Double(high))
        let to = min(max(max(anchor, current), Double(low)), Double(high))
        let start = min(Int(from) / step * step, high - step)
        return start..<max(Int((to / Double(step)).rounded(.up)) * step, start + step)
    }

    /// Where a dragged event would land, starting near `y`. Closer than 8 minutes to where it was, it
    /// keeps its exact time. Mirrors dragMove in apps/web/src/utils/eventDrag.ts.
    func move(_ timed: TimedItem, toY y: Double) -> Landing {
        let beforeFold = quiet.collapsed && timed.startMin < quiet.startMin
        let low = quiet.collapsed && !beforeFold ? quiet.endMin : 0
        let high = (beforeFold ? quiet.startMin : 1440) - 15
        let start = snap(min(max(exact(y), Double(low)), Double(high)), timed.startMin)
        return Landing(timed: timed, start: start, end: timed.endMin + start - timed.startMin)
    }

    /// Mirrors dragResize in apps/web/src/utils/eventDrag.ts.
    func resize(_ timed: TimedItem, toY y: Double) -> Landing {
        let high = quiet.collapsed && timed.endMin <= quiet.startMin ? quiet.startMin : 1440
        let end = min(max(snap(exact(y), timed.endMin), min(timed.startMin + 15, high)), high)
        return Landing(timed: timed, start: timed.startMin, end: end)
    }

    private func snap(_ raw: Double, _ original: Int) -> Int {
        abs(raw - Double(original)) < 8 ? original : Int((raw / 15).rounded()) * 15
    }

    /// A finger that held still has chosen only a start: one hour, as a tap gives.
    func holdSpan(at y: Double) -> Range<Int> {
        let start = span(from: y, to: y).lowerBound
        return start..<min(start + 60, 1440)
    }
}

/// Where a dragged event would land, `days` columns away. `end` passes 1440 when it runs past midnight.
struct Landing: Equatable {
    let timed: TimedItem
    let start: Int
    let end: Int
    var days = 0

    var minutes: Int { start - timed.startMin }
    var lengthDelta: Int { end - start - (timed.endMin - timed.startMin) }
    var isUnchanged: Bool { minutes == 0 && lengthDelta == 0 && days == 0 }
    func label(_ locale: DeviceLocale) -> String { "\(locale.clock(minute: start))–\(locale.clock(minute: end > 1440 ? end - 1440 : end))" }
}

/// An event being dragged out of the day `from`.
struct DayDrag: Equatable {
    let from: String
    let landing: Landing
    var to: String { CivilTime.addDays(from, landing.days) }
}

extension TimedItem {
    /// False when the card is cut at midnight: its lower edge is not where the event ends.
    var endsHere: Bool {
        let ends: (Date?, Date?)
        switch item.timeMode {
        case let .fixedUtc(start, end): ends = (CivilTime.parseInstant(start), CivilTime.parseInstant(end))
        case let .floatingLocal(start, end, _): ends = (CivilTime.parseLocal(start, in: CivilTime.utc), CivilTime.parseLocal(end, in: CivilTime.utc))
        default: return false
        }
        guard let start = ends.0, let end = ends.1 else { return false }
        return endMin < 1440 || end.timeIntervalSince(start) <= Double(endMin - startMin) * 60
    }
}

/// One day with its hour gutter, all-day items on top, and its own scrolling.
struct DayTimeline: View {
    let day: String
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @ScaledMetric(relativeTo: .body) private var hour = 64.0
    @State private var position = ScrollPosition()
    @State private var isPicking = false
    @State private var dragging: DayDrag?

    @ScaledMetric(relativeTo: .caption) private var gutter = 56.0
    @ScaledMetric(relativeTo: .caption) private var seam = 36.0

    var body: some View {
        if let projected = store.day(day, hourHeight: hour, seamHeight: seam) {
            let scale = GridScale(quiet: projected.quietHours, hour: hour)
            VStack(spacing: 0) {
                banners(projected)
                DayNotesStrip(date: day, notes: projected.dayNotes)
                ScrollView {
                    ZStack(alignment: .topLeading) {
                        DayColumn(day: day, projected: projected, scale: scale, dragging: $dragging, gutter: gutter, bands: bands, shade: shade, openDraft: openDraft) { isPicking = $0 }
                        if projected.quietHours.collapsed {
                            SeamButton(quiet: projected.quietHours, hidden: projected.quietHours.hiddenItemCount, scale: scale, seam: seam).padding(.leading, gutter).padding(.trailing, 12)
                        }
                    }
                    .frame(height: projected.quietHours.totalGridPx, alignment: .top)
                    .background(alignment: .top) { if let shade { skyBackground(shade, scale, projected.quietHours.totalGridPx) } }
                    .padding(.top, 10).padding(.bottom, 24)
                }
                .scrollPosition($position)
                .onAppear { position.scrollTo(y: firstOffset(projected, scale)) }
                .overlay(alignment: .center) { if projected.timedItems.isEmpty, !isPicking { emptyNote } }
            }
        } else {
            ContentUnavailableView("This day can’t be shown", systemImage: "calendar.badge.exclamationmark")
        }
    }

    /// With Dynamic sky, the canvas colour of each hour: the theme's own, drawn a little way toward the other
    /// one as the light changes. Never more than a third of the way, so text on it keeps its contrast.
    private var shade: ((Int) -> Color)? {
        guard store.settings.appearance == .dynamic else { return nil }
        let stops = store.light(day)
        let (own, other) = theme.isDark ? (Theme.yozora, Theme.asazora) : (Theme.asazora, Theme.yozora)
        return { minute in
            let light = CalendarStore.light(at: minute, in: stops)
            return own.sky.mixed(with: other.sky, 0.3 * (theme.isDark ? light : 1 - light))
        }
    }

    private func skyBackground(_ shade: @escaping (Int) -> Color, _ scale: GridScale, _ total: Double) -> some View {
        LinearGradient(stops: (0...24).map { .init(color: shade($0 * 60), location: min(max(scale.y($0 * 60) / total, 0), 1)) }, startPoint: .top, endPoint: .bottom)
            .frame(height: total).padding(.top, -10).frame(height: total, alignment: .top)
    }

    /// Golden, blue and twilight light of the day, when the setting asks for it. The city's days either side
    /// count too: in a view zone far from the city, their light falls on this day.
    private var bands: [SkyBandMarks.Mark] {
        guard store.settings.showSkyBands else { return [] }
        return SkyBandMarks.marks([-1, 0, 1].flatMap { store.sky(CivilTime.addDays(day, $0))?.bands ?? [] }, on: day, zone: store.settings.viewZone)
    }

    private func firstOffset(_ projected: ProjectedDay, _ scale: GridScale) -> Double {
        let now = CivilTime.minuteOfDay(.now, in: store.settings.viewZone)
        let first = projected.timedItems.map(\.startMin).min() ?? 9 * 60
        return max(0, scale.y((day == store.today ? now : first) - 60) - 10)
    }

    private var emptyNote: some View {
        VStack(spacing: 6) {
            Text("Room to breathe").font(.editorial(.title)).foregroundStyle(theme.textPrimary)
            Text("Tap a time or hold and drag to add something.").font(.ui(14)).foregroundStyle(theme.textSecondary)
        }
        .padding(20).background(theme.sky.opacity(0.85), in: .rect(cornerRadius: 20))
        .allowsHitTesting(false)
    }

    @ViewBuilder private func banners(_ projected: ProjectedDay) -> some View {
        let items = projected.contextRibbons + projected.allDayItems
        if !items.isEmpty {
            let isOpen = store.openAllDay.contains(projected.date)
            let shown = AllDayDrawer.visible(items.count, open: isOpen)
            VStack(spacing: 4) {
                ForEach(items.prefix(shown)) { item in
                    Button { item.isTrip ? openTrip(item.id) : openDraft(store.draft(item)) } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            Text((item.kind == .context ? "✦ " : "") + item.shownTitle + (store.countdownPhrase(item).map { " · \($0)" } ?? "")).font(.ui(14, .medium)).lineLimit(1)
                                .foregroundStyle(item.kind == .context ? theme.goldText : theme.textPrimary)
                            // A holiday's own-language name, smaller, underneath.
                            if item.isHoliday, !item.notes.isEmpty {
                                Text(item.notes).font(.ui(12, relativeTo: .caption)).lineLimit(1).foregroundStyle(theme.textSecondary)
                                    .accessibilityIdentifier("holiday-local-name")
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).padding(.horizontal, 12)
                        .background((item.kind == .context ? theme.gold : theme.accent(for: item)).opacity(0.16), in: .rect(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
                    .accessibilityLabel(([item.shownTitle] + (item.isHoliday && !item.notes.isEmpty ? [item.notes] : []) + [store.countdownPhrase(item), "all day"].compactMap { $0 }).joined(separator: ", "))
                    .accessibilityIdentifier(item.isHoliday ? "holiday-banner" : "all-day-banner")
                }
                if items.count > AllDayDrawer.limit + 1 {
                    AllDayToggle(hidden: items.count - shown, isOpen: isOpen) {
                        if isOpen { store.openAllDay.remove(projected.date) } else { store.openAllDay.insert(projected.date) }
                    }
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .overlay(alignment: .bottom) { theme.border.frame(height: 1) }
        }
    }
}

/// The folded quiet hours as one line to open them, across the grid.
struct SeamButton: View {
    let quiet: QuietHours
    /// Items inside the folded hours, on every day shown.
    let hidden: Int
    let scale: GridScale
    let seam: Double
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        Button { withAnimation { store.settings.quietHoursCollapsed = false } } label: {
            Text("\(quiet.label)\(hidden > 0 ? " · \(hidden) early" : "")")
                .font(.ui(12, .medium, relativeTo: .caption)).foregroundStyle(theme.goldText)
                .padding(.horizontal, 10).frame(height: seam - 8).background(theme.sky, in: .capsule)
                .frame(maxWidth: .infinity).frame(height: seam - 4).contentShape(.capsule)
                .overlay(Capsule().strokeBorder(theme.gold.opacity(0.35)))
        }
        .buttonStyle(.plain)
        .offset(y: scale.y(quiet.startMin))
        .accessibilityHint("Shows the early hours")
    }
}

/// The hour labels of a week, one column for all of its days.
struct HourGutter: View {
    let scale: GridScale
    let width: Double
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        let locale = store.locale
        Canvas { context, size in
            for h in 0..<24 where !(scale.quiet.collapsed && h * 60 >= scale.quiet.startMin && h * 60 < scale.quiet.endMin) {
                let label = Text(locale.gutter(hour: h)).font(.ui(12, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textTertiary)
                context.draw(label, at: CGPoint(x: width - 6, y: scale.y(h * 60) + DayColumn.overhang), anchor: .trailing)
            }
        }
        .frame(width: width).padding(.top, -DayColumn.overhang).accessibilityHidden(true)
    }
}

/// One day's grid, cards and the touches on them: tap or hold to add, hold a card to move or resize
/// it. A day has its own hour gutter on the left (`gutter`); the days of a week share one outside, and
/// pass 0, and share one drag, so a card can land in another day.
struct DayColumn: View {
    let day: String
    let projected: ProjectedDay
    let scale: GridScale
    /// What is being dragged, from this day or another one shown.
    @Binding var dragging: DayDrag?
    /// How many days away an event can be dropped.
    var reach = 0...0
    var gutter = 0.0
    var trailing = 12.0
    /// Thin marks at the gutter's edge.
    var bands: [SkyBandMarks.Mark] = []
    /// The canvas colour at a minute, with Dynamic sky; hour labels pick the quietest ink that reads on it.
    var shade: ((Int) -> Color)?
    let openDraft: (ItemDraft) -> Void
    /// Told when a time is being chosen with a held finger.
    var onPicking: (Bool) -> Void = { _ in }

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var picked: Range<Int>?
    @State private var isResizing = false
    @State private var dropped: (base: CalendarItem, item: CalendarItem)?
    @State private var askScope: [SeriesScope] = []

    var body: some View {
        ZStack(alignment: .topLeading) {
            grid
            ForEach(projected.timedItems.filter { !folded($0) }) { eventCard($0) }
            if let landing = dragging?.landing, dragging?.to == day {
                PickedTime(minutes: landing.start..<min(landing.end, 1440), scale: scale, label: landing.label(store.locale), title: landing.timed.item.shownTitle)
                    .padding(.leading, gutter).padding(.trailing, trailing).accessibilityIdentifier("landing-time")
            }
            if let picked { PickedTime(minutes: picked, scale: scale, isCompact: gutter == 0).padding(.leading, gutter).padding(.trailing, trailing) }
            if day == store.today { NowLine(scale: scale, zone: store.settings.viewZone, isCompact: gutter == 0) }
        }
        .frame(height: projected.quietHours.totalGridPx, alignment: .top)
        .sensoryFeedback(trigger: dragging?.from == day ? dragging : nil) { old, new in new == nil ? nil : old == nil ? .impact : .selection }
        .scopeDialog("Move repeating item?", scopes: $askScope) { scope in
            if let dropped { store.save(dropped.item, from: dropped.base, scope: scope) }
        }
        .onChange(of: picked != nil) { onPicking(picked != nil) }
    }

    // MARK: Grid

    /// Extra canvas above midnight, so the first hour label is not cut in half.
    static let overhang = 10.0

    private var grid: some View {
        let locale = store.locale
        let gutter = gutter
        let (bands, shade) = (bands, shade)
        return Canvas { context, size in
            for band in bands {
                let color: Color = switch band.kind { case .golden: theme.gold; case .blue: theme.blue; case .astronomical: theme.textTertiary.opacity(0.5) }
                let (top, bottom) = (scale.y(band.from) + Self.overhang, scale.y(band.to) + Self.overhang)
                context.fill(Path(roundedRect: CGRect(x: gutter - 5, y: top, width: 3, height: max(bottom - top, 2)), cornerRadius: 1.5), with: .color(color))
            }
            for h in 0...24 where !hidden(h) {
                let y = scale.y(h * 60) + Self.overhang
                context.fill(Path(CGRect(x: gutter, y: y, width: size.width - gutter, height: 1)), with: .color(theme.gridLine))
                if h < 24, gutter > 0 {
                    let label = Text(locale.gutter(hour: h)).font(.ui(12, relativeTo: .caption)).monospacedDigit().foregroundStyle(shade.map { theme.readable(on: $0(h * 60)) } ?? theme.textTertiary)
                    context.draw(label, at: CGPoint(x: gutter - 10, y: y), anchor: .trailing)
                }
            }
        }
        .contentShape(.rect)
        .onTapGesture { point in
            let start = scale.minute(point.y - Self.overhang)
            addItem(start..<min(start + 60, 1440))
        }
        .gesture(HoldAndDrag { phase in
            switch phase {
            case let .changed(anchor, current, _, isDragged):
                let (from, to) = (anchor - Self.overhang, current - Self.overhang)
                let next = isDragged ? scale.span(from: from, to: to) : scale.holdSpan(at: from)
                if next != picked { picked = next }
            case .ended:
                if let picked { addItem(picked) }
                picked = nil
            case .cancelled:
                picked = nil
            }
        })
        .sensoryFeedback(trigger: picked) { old, new in
            new == nil ? nil : old == nil ? .impact : .selection
        }
        .padding(.top, -Self.overhang)
        .accessibilityHidden(true)
    }

    private func hidden(_ hour: Int) -> Bool {
        scale.quiet.collapsed && hour * 60 >= scale.quiet.startMin && hour * 60 < scale.quiet.endMin
    }

    /// Entirely inside the folded hours: counted on the seam ("1 early") instead of drawn at a wrong time.
    private func folded(_ timed: TimedItem) -> Bool {
        let quiet = projected.quietHours
        return quiet.collapsed && timed.startMin >= quiet.startMin && timed.endMin <= quiet.endMin
    }

    private func addItem(_ minutes: Range<Int>) {
        let zone = store.settings.viewZone
        func at(_ minute: Int) -> Date? {
            let date = minute == 1440 ? CivilTime.addDays(day, 1) : day
            return CivilTime.parseLocal("\(date)T\(CivilTime.hhmm(minute: minute % 1440)):00", in: zone)
        }
        guard let start = at(minutes.lowerBound) else { return }
        // When the clocks go forward, both ends can fall on the same moment.
        let end = at(minutes.upperBound).flatMap { $0 > start ? $0 : nil } ?? start.addingTimeInterval(Double(minutes.count) * 60)
        let time = TimeMode.fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(end))
        openDraft(ItemDraft(item: CalendarItem(id: Engine.newId(), timeMode: time), isNew: true, viewZone: zone))
    }

    // MARK: Events

    /// Hold a card and drag to move it, also to another day; hold its lower part to change when it ends.
    /// `left` is where the card starts in its column, `width` the column's.
    private func drag(_ timed: TimedItem, _ phase: HoldAndDrag.Phase, height: Double, left: Double, width: Double) {
        guard !timed.readOnly, !timed.busyOnly else { return }
        switch phase {
        case let .changed(anchor, current, x, _):
            if dragging == nil {
                isResizing = height >= 44 && anchor > height - min(24, height / 3) && timed.endsHere
            }
            let moved = current - anchor
            var next = isResizing ? scale.resize(timed, toY: scale.y(timed.endMin) + moved) : scale.move(timed, toY: scale.y(timed.startMin) + moved)
            if !isResizing, width > 0 { next.days = min(max(Int(((left + x) / width).rounded(.down)), reach.lowerBound), reach.upperBound) }
            let drag = DayDrag(from: day, landing: next)
            if drag != dragging { dragging = drag }
        case .cancelled: dragging = nil
        case .ended:
            guard let drop = dragging?.landing else { return }
            dragging = nil
            if drop.isUnchanged { return open(timed.item) }
            let base = store.stored(timed.item.id) ?? timed.item
            guard let item = store.adjusted(base, minutes: drop.minutes, lengthDeltaMin: drop.lengthDelta, days: drop.days) else { return }
            if store.series(of: base) == nil {
                store.save(item)
            } else {
                dropped = (base, item)
                askScope = SeriesScope.choices(from: base, to: item)
            }
        }
    }

    private func open(_ item: CalendarItem) { openDraft(store.draft(item)) }

    private func eventCard(_ timed: TimedItem) -> some View {
        GeometryReader { geo in
            let width = (geo.size.width - gutter - trailing) / Double(max(timed.columnCount, 1))
            let x = gutter + Double(timed.columnIndex) * width
            ZStack(alignment: .topLeading) {
                ForEach(Array([timed.prepWing, timed.travelWing, timed.recoveryWing].enumerated()), id: \.offset) { index, wing in
                    if let wing { bufferWing(wing, label: ["prep", timed.travelAuto == nil ? "travel" : "travel ✦ auto", "recovery"][index], tint: [theme.gold, theme.teal, theme.blue][index], text: [theme.goldText, theme.tealText, theme.blueText][index]).frame(width: width - 3).offset(x: x, y: wing.topPx) }
                }
                EventCard(timed: timed, companion: gutter == 0 ? nil : store.settings.companion) { if !timed.busyOnly { open(timed.item) } }
                    .frame(width: width - 3, height: max(timed.coreSpan.heightPx - 2, 18))
                    .opacity(dragging?.landing.timed.id == timed.id ? 0.35 : 1)
                    .gesture(HoldAndDrag { drag(timed, $0, height: max(timed.coreSpan.heightPx - 2, 18), left: x, width: geo.size.width) })
                    .offset(x: x, y: timed.coreSpan.topPx)
            }
        }
    }

    private func bufferWing(_ span: LayoutSpan, label: String, tint: Color, text: Color) -> some View {
        Text("\(span.durationMin)m \(label)").font(.ui(11, .medium, relativeTo: .caption2)).monospacedDigit().lineLimit(1)
            .foregroundStyle(text).opacity(span.heightPx >= 14 ? 1 : 0)
            .padding(.horizontal, gutter == 0 ? 4 : 8)
            .frame(maxWidth: .infinity, alignment: .leading).frame(height: max(span.heightPx - 1, 2))
            .background(tint.opacity(0.10), in: .rect(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(tint.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
            .allowsHitTesting(false).accessibilityHidden(true)
    }
}

/// The time being chosen for a new event, or for one being dragged.
private struct PickedTime: View {
    let minutes: Range<Int>
    let scale: GridScale
    var label: String?
    var title: String?
    /// In a week's narrow column only the start is written.
    var isCompact = false
    @Environment(\.theme) private var theme
    @Environment(CalendarStore.self) private var store

    var body: some View {
        let top = scale.y(minutes.lowerBound)
        let shape = RoundedRectangle(cornerRadius: 8)
        VStack(alignment: .leading, spacing: 1) {
            Text(label ?? ownLabel).font(.ui(13, .semibold, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.goldText)
            if let title { Text(title).font(.ui(13, .medium, relativeTo: .caption)).foregroundStyle(theme.textPrimary) }
        }
            .lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, isCompact ? 5 : 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: scale.y(minutes.upperBound) - top, alignment: .top)
            .background(theme.gold.opacity(0.18)).background(theme.sky.opacity(0.9))
            .clipShape(shape).overlay(shape.strokeBorder(theme.gold, lineWidth: 1.5))
            .offset(y: top)
            .allowsHitTesting(false).accessibilityIdentifier("picked-time")
    }

    private var locale: DeviceLocale { store.locale }

    private var ownLabel: String {
        isCompact ? locale.clock(minute: minutes.lowerBound) : "\(locale.clock(minute: minutes.lowerBound))–\(locale.clock(minute: minutes.upperBound)) · \(CivilTime.duration(minutes.count))"
    }
}

struct EventCard: View {
    let timed: TimedItem
    let companion: TimeZone?
    let action: () -> Void
    @Environment(\.theme) private var theme
    @Environment(CalendarStore.self) private var store

    var body: some View {
        let accent = theme.accent(for: timed)
        // Not a Button: it would take the touch before a hold can become a drag.
        Group {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.ui(14, .semibold)).foregroundStyle(theme.textPrimary)
                    .strikethrough(timed.item.isCompleted).lineLimit(timed.coreSpan.heightPx >= 60 ? 2 : 1)
                if timed.coreSpan.heightPx >= 40 {
                    Text(times).font(.ui(12, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary).lineLimit(1).minimumScaleFactor(0.75)
                }
                if timed.coreSpan.heightPx >= 76, !timed.item.location.isEmpty, !timed.busyOnly {
                    Text(timed.item.location).font(.ui(12, relativeTo: .caption)).foregroundStyle(theme.textTertiary).lineLimit(1)
                }
            }
            .padding(.leading, 11).padding(.trailing, 6).padding(.vertical, timed.coreSpan.heightPx >= 30 ? 5 : 0)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: timed.coreSpan.heightPx >= 30 ? .topLeading : .leading)
            .background(accent.opacity((timed.item.isTentative ? 0.08 : theme.isDark ? 0.20 : 0.14) * (isSoft ? CardSoftening.fill : 1)))
            .background(theme.surface)
            .overlay(alignment: .leading) { accent.opacity(isSoft ? CardSoftening.edge : 1).frame(width: 4) }
            .overlay(alignment: .trailing) { CopiesStrip(copies: timed.item.copies) }
            .overlay(alignment: .bottom) {
                if timed.coreSpan.heightPx >= 46, !timed.readOnly, !timed.busyOnly, timed.endsHere {
                    Capsule().fill(theme.textTertiary.opacity(0.7)).frame(width: 22, height: 2).padding(.bottom, 3)
                }
            }
            .clipShape(.rect(cornerRadius: 8))
            .overlay { if timed.item.isTentative { RoundedRectangle(cornerRadius: 8).strokeBorder(accent.opacity(isSoft ? CardSoftening.edge : 1), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])) } }
            .overlay { if timed.hasCoreConflict { RoundedRectangle(cornerRadius: 8).strokeBorder(theme.coral, lineWidth: 1.5) } }
            .opacity(timed.item.isCompleted ? 0.6 : 1)
        }
        .contentShape(.rect)
        .onTapGesture(perform: action)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, action)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("event-card")
    }

    private var isSoft: Bool { CardSoftening.applies(store.settings.softenRepeating, recurring: timed.isRecurring || timed.item.recurrenceMasterId != nil) }

    private var title: String { timed.busyOnly ? "Busy" : timed.item.markedTitle }

    private var times: String {
        if let label = timed.zoneLabel { return label }
        let own = "\(timed.startLabel)–\(timed.endLabel)"
        // Side by side there is only room for the event's own time.
        guard timed.columnCount == 1, let companion, case let .fixedUtc(start, _) = timed.item.timeMode, let date = CivilTime.parseInstant(start) else { return own }
        return "\(own) · \(store.locale.clock(date, in: companion)) \(AppSettings.cityName(companion))"
    }

    private var spoken: String {
        var parts = [timed.busyOnly ? "Busy" : timed.item.spokenTitle, "\(timed.startLabel) to \(timed.endLabel)"]
        if timed.item.buffers.travelMin > 0 { parts.append("\(timed.item.buffers.travelMin) minutes travel before") }
        if !timed.item.location.isEmpty, !timed.busyOnly { parts.append(timed.item.location) }
        if timed.hasCoreConflict { parts.append("overlaps another event") }
        if timed.item.isCompleted { parts.append("done") }
        return parts.joined(separator: ", ")
    }
}

/// Celestial gold horizon at the current time.
private struct NowLine: View {
    let scale: GridScale
    let zone: TimeZone
    /// Only the line, for a narrow column.
    var isCompact = false
    @Environment(\.theme) private var theme
    @Environment(CalendarStore.self) private var store

    var body: some View {
        TimelineView(.everyMinute) { context in
            HStack(spacing: 4) {
                if !isCompact {
                    Text(store.locale.clock(context.date, in: zone)).font(.ui(12, .semibold, relativeTo: .caption)).monospacedDigit()
                        .foregroundStyle(theme.goldText).padding(.horizontal, 3).background(theme.sky)
                }
                Text("✦").font(.system(size: isCompact ? 9 : 10)).foregroundStyle(theme.goldText)
                theme.gold.frame(height: 1.5)
            }
            .frame(height: 20).padding(.leading, isCompact ? 0 : 8)
            .offset(y: scale.y(CivilTime.minuteOfDay(context.date, in: zone)) - 10)
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }
}
