import SwiftUI
import TokizoraCoreKit

/// A holiday, read only: there is nothing to change, so there is nothing to change it with.
struct HolidayView: View {
    let item: CalendarItem

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let date = item.firstDay(in: store.settings.viewZone) ?? ""
        let calendar = store.holidayCalendars.first { $0.calendarId == item.calendarId }?.name ?? "Holidays"
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.shownTitle).font(.ui(24, .semibold)).foregroundStyle(theme.textPrimary).accessibilityIdentifier("holiday-name")
                    if !item.notes.isEmpty {
                        Text(item.notes).font(.ui(18)).foregroundStyle(theme.textSecondary).accessibilityIdentifier("holiday-local")
                    }
                }
                .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 8) {
                    Label(CivilTime.title(date, "EEEE, MMMM d, yyyy"), systemImage: "calendar").monospacedDigit()
                    Label(calendar, systemImage: "flag")
                }
                .font(.ui(16)).foregroundStyle(theme.textPrimary)
                Spacer(minLength: 0)
            }
            .padding(20).frame(maxWidth: .infinity, alignment: .leading)
            .navigationTitle("Holiday").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.accessibilityIdentifier("holiday-close") } }
        }
        .presentationDetents([.medium])
        .accessibilityIdentifier("holiday-sheet")
    }
}
