import SwiftUI

@main
struct TokizoraApp: App {
    @State private var store: CalendarStore
    @State private var alerts: Alerts
    @State private var device = DeviceCalendars()
    @State private var backups: Backups

    init() {
        Self.useBrandFontInSystemControls()
        let alerts = Alerts()
        alerts.listen()
        _alerts = State(initialValue: alerts)
        #if DEBUG
        // UI tests start from an empty calendar that never touches the real one.
        if CommandLine.arguments.contains("-uiTesting") {
            // `-uiTestingSetup` shows the first-run sheet and keeps its storage between launches, so that a
            // second launch can show it never comes back; `-uiTestingWipe` starts that storage over.
            let isSetup = CommandLine.arguments.contains("-uiTestingSetup")
            let defaults = UserDefaults(suiteName: isSetup ? "uitest-setup" : "uitest")!
            if !isSetup || CommandLine.arguments.contains("-uiTestingWipe") { defaults.removePersistentDomain(forName: isSetup ? "uitest-setup" : "uitest") }
            if !isSetup { defaults.set(true, forKey: "setupSeen") }
            if CommandLine.arguments.contains("-uiTestingLight") { defaults.set("asazora", forKey: "appearance") }
            let file = SnapshotFile(url: .temporaryDirectory.appending(path: isSetup ? "uitest-setup.json" : "uitest-\(UUID().uuidString).json"))
            if CommandLine.arguments.contains("-uiTestingWipe") { try? FileManager.default.removeItem(at: file.url) }
            let store = CalendarStore(settings: AppSettings(defaults: defaults), file: file)
            alerts.store = store
            _store = State(initialValue: store)
            // A folder that stands in for the Files picker, which another process draws.
            let folder = CommandLine.arguments.contains("-uiTestingBackups") ? URL.temporaryDirectory.appending(path: "uitest-backups-\(UUID().uuidString)") : nil
            _backups = State(initialValue: Backups(defaults: defaults, uiTestFolder: folder))
            return
        }
        #endif
        let store = CalendarStore(settings: AppSettings())
        alerts.store = store
        _store = State(initialValue: store)
        _backups = State(initialValue: Backups(defaults: store.settings.defaults))
    }

    /// Navigation titles and segmented pickers take their font from UIKit, not SwiftUI.
    private static func useBrandFontInSystemControls() {
        func outfit(_ weight: Int, _ size: CGFloat) -> [NSAttributedString.Key: Any] {
            [.font: UIFont.outfit(weight, size)]
        }
        UINavigationBar.appearance().titleTextAttributes = outfit(600, 17)
        UISegmentedControl.appearance().setTitleTextAttributes(outfit(500, 13), for: .normal)
    }

    var body: some Scene {
        WindowGroup { RootView().environment(store).environment(alerts).environment(device).environment(backups) }
    }
}
