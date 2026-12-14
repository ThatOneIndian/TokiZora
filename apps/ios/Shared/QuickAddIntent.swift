import AppIntents
import Observation

/// What a shortcut, Siri or the Control Center control asks of the app, which is opened to do it.
@MainActor @Observable
final class IntentRouter {
    static let shared = IntentRouter()
    /// Quick Add to open, with this text in it.
    var quickAdd: String?
    var showToday = false
    /// Minutes to run late by.
    var late: Int?
}

/// Opens Tokizora with Quick Add ready. Also the action of the Control Center control.
struct OpenQuickAddIntent: AppIntent {
    static let title: LocalizedStringResource = "Quick add"
    static let description = IntentDescription("Opens Tokizora ready to type an event.")
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        IntentRouter.shared.quickAdd = ""
        return .result()
    }
}

/// Ticks a task off from the agenda widget, through the outbox.
struct TickTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Tick off a task"
    static let isDiscoverable = false

    @Parameter(title: "Task") var itemId: String

    init() {}
    init(itemId: String) { self.itemId = itemId }

    func perform() async throws -> some IntentResult {
        Outbox.standard?.append(.init(completeId: itemId))
        return .result()
    }
}
