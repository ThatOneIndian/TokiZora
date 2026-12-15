import SwiftUI

/// The all-day area shows two items, then "+2 more"; one hidden item is shown instead of "+1 more".
enum AllDayDrawer {
    static let limit = 2

    static func visible(_ count: Int, open: Bool) -> Int { open || count <= limit + 1 ? count : limit }
}

/// "+2 more" or "Show less", at least 44 pt high.
struct AllDayToggle: View {
    let hidden: Int
    let isOpen: Bool
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: action) {
            Text(isOpen ? "Show less" : "+\(hidden) more").font(.ui(12, .medium, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
                .frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("all-day-toggle")
        .accessibilityLabel(isOpen ? "Show fewer all-day items" : "Show \(hidden) more all-day items")
    }
}
