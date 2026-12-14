import SwiftUI
import TokizoraCoreKit

/// The notice choices an event and a calendar both offer, and the words for them.
enum AlertLead {
    /// Minutes before prep and travel begin; negative is no alert.
    static let choices: [Int] = [-1, 0, 5, 15, 30, 60, 120, 1440, 2880, 10080]

    private static func amount(_ minutes: Int) -> String {
        switch minutes {
        case 60: "1 hour"
        case 120: "2 hours"
        case 1440: "1 day"
        case 2880: "2 days"
        case 10080: "1 week"
        case let m where m < 60: "\(m) min"
        default: CivilTime.duration(minutes)
        }
    }

    /// "30 min early", for a list of choices.
    static func early(_ minutes: Int) -> String { minutes < 0 ? "None" : minutes == 0 ? "On time" : amount(minutes) + " early" }

    /// "30 min before", inside a sentence.
    static func before(_ minutes: Int) -> String { minutes < 0 ? "no alert" : minutes == 0 ? "on time" : amount(minutes) + " before" }

    /// What "As in …" stands for: the calendar's own notice when it has one, else the app setting.
    static func inherited(calendar: Layer?, settingsLead: Int) -> String {
        if let calendar, let lead = calendar.subscription.alertLeadMin { return "As in \(calendar.displayName): \(before(lead))" }
        return "As in Settings: \(before(settingsLead))"
    }
}

/// The Alert row of an event and of a calendar. A menu whose value wraps, since "As in Work: 30 min before" is long at large text.
struct AlertPicker: View {
    @Binding var lead: Int?
    /// What the first choice says: it stands for no choice of its own.
    let first: String
    var id = "alert"
    @Environment(\.theme) private var theme

    private var current: String { lead.map(AlertLead.early) ?? first }

    var body: some View {
        Menu {
            Picker("Alert", selection: $lead) {
                Text(first).tag(Int?.none)
                ForEach(AlertLead.choices, id: \.self) { Text(AlertLead.early($0)).tag(Optional($0)) }
                if let lead, !AlertLead.choices.contains(lead) { Text("Custom").tag(Optional(lead)) }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Alert").foregroundStyle(theme.textPrimary)
                Spacer(minLength: 8)
                Text(lead.map { AlertLead.choices.contains($0) ? AlertLead.early($0) : "Custom" } ?? first)
                    .foregroundStyle(theme.goldText).multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(theme.goldText)
            }
            .frame(minHeight: 44).contentShape(.rect)
        }
        .accessibilityLabel("Alert, \(current)")
        .accessibilityIdentifier(id)
    }
}
