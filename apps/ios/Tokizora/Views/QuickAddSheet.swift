import SwiftUI
import TokizoraCoreKit

struct QuickAddSheet: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var focused: Bool

    private static let examples = ["Dentist Thu 2pm 1h +25m drive", "task Book tickets", "tbd Dinner with Sam", "Yoga every Tue 6 pm", "trip: Kyoto Dec 14-18"]

    var body: some View {
        let parsed = store.parse(text)
        let ready = parsed.map { !$0.draft.title.isEmpty } ?? false
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("✦ Quick add").font(.ui(18, .semibold, relativeTo: .headline)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { dismiss() }.font(.ui(16)).frame(minHeight: 44)
                }
                TextField("Dentist Thu 2pm 1h", text: $text)
                    .font(.ui(18)).foregroundStyle(theme.textPrimary).focused($focused)
                    .submitLabel(.done).autocorrectionDisabled().onSubmit { add(parsed) }
                    .padding(14).background(theme.elevated, in: .rect(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(theme.gold.opacity(0.6)))
                    .accessibilityIdentifier("quick-add-field")
                if let parsed, ready { preview(parsed) } else { examples }
                ForEach(parsed?.warnings ?? [], id: \.self) { warning in
                    Label(warning, systemImage: "exclamationmark.circle").font(.ui(14)).monospacedDigit().foregroundStyle(theme.coralText)
                        .accessibilityIdentifier("quick-add-warning")
                }
                Button { add(parsed) } label: {
                    Text("Add to calendar").font(.ui(17, .semibold)).frame(maxWidth: .infinity, minHeight: 50)
                        .background(theme.gold, in: .rect(cornerRadius: 14)).foregroundStyle(theme.isDark ? theme.sky : .white)
                }
                .disabled(!ready).opacity(ready ? 1 : 0.45)
                .accessibilityIdentifier("quick-add-save")
            }
            .padding(20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.medium, .large])
        .onAppear { focused = true }
    }

    private func add(_ parsed: ParsedQuickAdd?) {
        guard var item = parsed?.draft, !item.title.isEmpty else { return }
        item.id = Engine.newId("qa")
        // Goes through the draft so a repeating item gets its home time zone.
        let kind = item.kind
        item = ItemDraft(item: item, isNew: true, viewZone: store.settings.viewZone).build()
        item.kind = kind
        guard store.save(item) else { return }
        if let day = item.firstDay(in: store.settings.viewZone) { store.selectedDay = day }
        dismiss()
    }

    private var examples: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Try").font(.ui(13, .medium)).foregroundStyle(theme.textTertiary)
            ForEach(Self.examples, id: \.self) { example in
                Button(example) { text = example }.font(.ui(15)).foregroundStyle(theme.textSecondary)
                    .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading).contentShape(.rect)
            }
        }
    }

    private func preview(_ parsed: ParsedQuickAdd) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(parsed.draft.title).font(.ui(17, .semibold)).foregroundStyle(theme.textPrimary)
            Label(parsed.draft.whenText(in: store.settings.viewZone, store.locale), systemImage: "clock").monospacedDigit()
            if let repeatText = parsed.repeatText { Label(repeatText, systemImage: "repeat") }
            if !parsed.draft.location.isEmpty { Label(parsed.draft.location, systemImage: "mappin") }
            if let buffers = parsed.draft.buffers.summary { Label(buffers, systemImage: "point.topleft.down.to.point.bottomright.curvepath") }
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

extension Buffers {
    var summary: String? {
        let parts = [(prepMin, "prep"), (travelMin, "travel"), (recoveryMin, "recovery")].filter { $0.0 > 0 }.map { "\($0.0)m \($0.1)" }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

extension CalendarItem {
    func firstDay(in zone: TimeZone) -> String? {
        switch timeMode {
        case let .fixedUtc(start, _): CivilTime.parseInstant(start).map { CivilTime.day($0, in: zone) }
        case let .floatingLocal(start, _, _): String(start.prefix(10))
        case let .allDay(start, _): start
        case .unscheduled: nil
        }
    }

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
