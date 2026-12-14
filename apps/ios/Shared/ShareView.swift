import SwiftUI
import TokizoraCoreKit

/// The Share extension's sheet: the shared words in an editable field with Quick Add's live preview. What is
/// confirmed goes into the outbox, and the app takes it in the next time it opens.
struct ShareView: View {
    @State var text: String
    let link: URL?
    let appearance: String
    let zone: TimeZone
    let engine: Engine
    let outbox: Outbox?
    /// `true` when something was added.
    let finish: (Bool) -> Void
    @State private var failed = false
    @FocusState private var focused: Bool
    @Environment(\.colorScheme) private var scheme

    private var theme: Theme { Theme.named(appearance, isNight: scheme == .dark) }

    private var parsed: ParsedQuickAdd? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return try? engine.parse(text, nowLocal: CivilTime.local(.now, in: zone), tz: zone.identifier)
    }

    var body: some View {
        let parsed = parsed
        let ready = parsed.map { !$0.draft.title.isEmpty } ?? false
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("✦ Add to Tokizora").font(.ui(18, .semibold, relativeTo: .headline)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { finish(false) }.font(.ui(16)).frame(minHeight: 44).accessibilityIdentifier("share-cancel")
                }
                TextField("Dentist Thu 2pm 1h", text: $text, axis: .vertical).lineLimit(1...5)
                    .font(.ui(18)).foregroundStyle(theme.textPrimary).focused($focused)
                    .padding(14).background(theme.elevated, in: .rect(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(theme.gold.opacity(0.6)))
                    .accessibilityIdentifier("share-field")
                if let parsed, ready { QuickAddPreview(parsed: parsed, zone: zone, locale: .current, link: link) }
                else if let link { Label(link.absoluteString, systemImage: "link").font(.ui(15)).foregroundStyle(theme.textSecondary).lineLimit(2) }
                if failed {
                    Text("Tokizora can’t take this yet. Open Tokizora once and try again.").font(.ui(14)).foregroundStyle(theme.coralText)
                        .accessibilityIdentifier("share-failure")
                }
                Button { add(parsed) } label: {
                    Text("Add to calendar").font(.ui(17, .semibold)).frame(maxWidth: .infinity, minHeight: 50)
                        .background(theme.gold, in: .rect(cornerRadius: 14)).foregroundStyle(theme.isDark ? theme.sky : .white)
                }
                .disabled(!ready).opacity(ready ? 1 : 0.45)
                .accessibilityIdentifier("share-add")
                Text("Nothing is added until you tap this.").font(.ui(13)).foregroundStyle(theme.textSecondary)
            }
            .padding(20)
        }
        .environment(\.theme, theme).tint(theme.goldText).background(theme.sky.ignoresSafeArea())
        .preferredColorScheme(appearance == "system" ? nil : theme.isDark ? .dark : .light)
        .onAppear { focused = true }
    }

    private func add(_ parsed: ParsedQuickAdd?) {
        guard let item = parsed?.newItem(in: zone, idPrefix: "share", link: link) else { return }
        if outbox?.append(.init(item: item)) == true { finish(true) } else { failed = true }
    }
}
