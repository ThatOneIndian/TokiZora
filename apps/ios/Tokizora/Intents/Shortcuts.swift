import AppIntents

/// Add event, Show today and Running late for Siri, Shortcuts and Spotlight. Each opens Tokizora and nothing is added without confirming.
struct AddEventIntent: AppIntent {
    static let title: LocalizedStringResource = "Add event"
    static let description = IntentDescription("Opens Quick Add with your words filled in.")
    static let openAppWhenRun = true

    @Parameter(title: "Event", requestValueDialog: "What would you like to add?") var text: String

    static var parameterSummary: some ParameterSummary { Summary("Add \(\.$text)") }

    @MainActor func perform() async throws -> some IntentResult {
        IntentRouter.shared.quickAdd = text
        return .result()
    }
}

struct ShowTodayIntent: AppIntent {
    static let title: LocalizedStringResource = "Show today"
    static let description = IntentDescription("Opens today in Tokizora.")
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        IntentRouter.shared.showToday = true
        return .result()
    }
}

enum LateMinutes: Int, AppEnum {
    case fifteen = 15, thirty = 30
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Minutes late"
    static let caseDisplayRepresentations: [LateMinutes: DisplayRepresentation] = [.fifteen: "15 minutes", .thirty: "30 minutes"]
}

struct RunningLateIntent: AppIntent {
    static let title: LocalizedStringResource = "Running late"
    static let description = IntentDescription("Moves the rest of today later. You can undo it in Tokizora.")
    static let openAppWhenRun = true

    @Parameter(title: "Minutes", default: .fifteen) var minutes: LateMinutes

    static var parameterSummary: some ParameterSummary { Summary("Running \(\.$minutes) late") }

    @MainActor func perform() async throws -> some IntentResult {
        IntentRouter.shared.late = minutes.rawValue
        return .result()
    }
}

struct TokizoraShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AddEventIntent(), phrases: ["Add an event in \(.applicationName)", "Add to \(.applicationName)"], shortTitle: "Add event", systemImageName: "plus")
        AppShortcut(intent: ShowTodayIntent(), phrases: ["Show today in \(.applicationName)", "What is on today in \(.applicationName)"], shortTitle: "Show today", systemImageName: "calendar")
        AppShortcut(intent: RunningLateIntent(), phrases: ["I’m running late in \(.applicationName)", "Running late in \(.applicationName)"], shortTitle: "Running late", systemImageName: "clock.arrow.circlepath")
    }
}
