import SwiftUI
import TokizoraCoreKit

/// What a Quick Add text would make, as Quick Add and the Share extension show it.
struct QuickAddPreview: View {
    let parsed: ParsedQuickAdd
    let zone: TimeZone
    let locale: DeviceLocale
    /// A link that came with shared text; it goes into the notes.
    var link: URL?
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(parsed.draft.title).font(.ui(17, .semibold)).foregroundStyle(theme.textPrimary)
            Label(parsed.draft.whenText(in: zone, locale), systemImage: "clock").monospacedDigit()
            if let template = parsed.tokens.first(where: { $0.kind == "template" }) { Label("From the template “\(template.label)”", systemImage: "square.on.square") }
            if parsed.draft.isTentative { Label("Tentative", systemImage: "questionmark.circle") }
            if let repeatText = parsed.repeatText { Label(repeatText, systemImage: "repeat") }
            if !parsed.draft.location.isEmpty { Label(parsed.draft.location, systemImage: "mappin") }
            if let buffers = parsed.draft.buffers.summary { Label(buffers, systemImage: "point.topleft.down.to.point.bottomright.curvepath") }
            if let link { Label(link.absoluteString, systemImage: "link").lineLimit(2) }
        }
        .font(.ui(15)).foregroundStyle(theme.textSecondary)
        .padding(14).padding(.leading, 4).frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface)
        .overlay(alignment: .leading) { theme.accent(for: parsed.draft).frame(width: 4) }
        .clipShape(.rect(cornerRadius: 12))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("quick-add-preview")
    }
}

extension ParsedQuickAdd {
    /// The item to save, or nil without a title. Goes through the draft so a repeating item gets its home time zone.
    func newItem(in zone: TimeZone, idPrefix: String = "qa", link: URL? = nil) -> CalendarItem? {
        var item = draft
        guard !item.title.isEmpty else { return nil }
        item.id = Engine.newId(idPrefix)
        let kind = item.kind
        item = ItemDraft(item: item, isNew: true, viewZone: zone).build()
        item.kind = kind
        if let link { item.notes = item.notes.isEmpty ? link.absoluteString : item.notes + "\n" + link.absoluteString }
        return item
    }
}

extension Buffers {
    var summary: String? {
        let parts = [(prepMin, "prep"), (travelMin, "travel"), (recoveryMin, "recovery")].filter { $0.0 > 0 }.map { "\($0.0)m \($0.1)" }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

extension CalendarItem {
    /// "Thu, Dec 17 · 14:00–15:00", or 2:00 PM–3:00 PM on a 12-hour clock, in the zone on screen.
    func whenText(in zone: TimeZone, _ locale: DeviceLocale) -> String {
        let pattern = "EEE, MMM d"
        func span(_ start: Date, _ end: Date, _ tz: TimeZone) -> String {
            let (a, b) = (CivilTime.day(start, in: tz), CivilTime.day(end, in: tz))
            return "\(CivilTime.title(a, pattern)) · \(locale.clock(start, in: tz))–\(a == b ? "" : CivilTime.title(b, pattern) + " ")\(locale.clock(end, in: tz))"
        }
        switch timeMode {
        case let .fixedUtc(start, end):
            guard let a = CivilTime.parseInstant(start), let b = CivilTime.parseInstant(end) else { return "" }
            return span(a, b, zone)
        case let .floatingLocal(start, end, _):
            guard let a = CivilTime.parseLocal(start, in: CivilTime.utc), let b = CivilTime.parseLocal(end, in: CivilTime.utc) else { return "" }
            return span(a, b, CivilTime.utc) + " local time"
        case let .allDay(start, end):
            return CivilTime.title(start, pattern) + (start == end ? ", all day" : " – " + CivilTime.title(end, pattern))
        case .unscheduled: return "No date yet"
        }
    }
}
