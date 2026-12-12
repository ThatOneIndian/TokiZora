import SwiftUI

@main
struct TokizoraApp: App {
    @State private var store: CalendarStore

    init() {
        #if DEBUG
        // UI tests start from an empty calendar that never touches the real one.
        if CommandLine.arguments.contains("-uiTesting") {
            let defaults = UserDefaults(suiteName: "uitest")!
            defaults.removePersistentDomain(forName: "uitest")
            let file = SnapshotFile(url: .temporaryDirectory.appending(path: "uitest-\(UUID().uuidString).json"))
            _store = State(initialValue: CalendarStore(settings: AppSettings(defaults: defaults), file: file))
            return
        }
        #endif
        _store = State(initialValue: CalendarStore(settings: AppSettings()))
    }

    var body: some Scene {
        WindowGroup { RootView().environment(store) }
    }
}
