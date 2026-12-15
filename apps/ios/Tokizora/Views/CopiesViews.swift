import SwiftUI
import TokizoraCoreKit

/// A thin strip of each other calendar's colour at a card's edge, when the same event is in more than one.
struct CopiesStrip: View {
    let copies: [ItemCopy]
    @Environment(\.theme) private var theme

    var body: some View {
        if !copies.isEmpty {
            VStack(spacing: 0) {
                ForEach(copies, id: \.itemId) { copy in (copy.colorHex.map(theme.accent(hex:)) ?? theme.textTertiary) }
            }
            .frame(width: 3).clipShape(.capsule).padding(.vertical, 3).padding(.trailing, 2).accessibilityHidden(true)
        }
    }
}

/// "Also in Work, Family" in the form, so the strip has words.
struct CopiesNote: View {
    let item: CalendarItem
    @Environment(\.theme) private var theme

    var body: some View {
        if !item.copies.isEmpty {
            Text("Also in " + item.copies.map(\.calendarName).joined(separator: ", ")).font(.ui(14)).foregroundStyle(theme.textSecondary)
                .accessibilityIdentifier("also-in")
        }
    }
}
