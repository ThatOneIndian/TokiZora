import SwiftUI
import TokizoraCoreKit

@main
struct TokizoraApp: App {
    @State private var store: CalendarStore
    @State private var alerts: Alerts
    @State private var device = DeviceCalendars()
    @State private var backups: Backups
    @State private var sync: CloudSync
    /// Debug only: shows the Share extension's sheet with this text, then the app.
    @State private var testShare: String?
    @UIApplicationDelegateAdaptor(OrientationDelegate.self) private var orientation

    init() {
        if Room.isPad { Device.name = "iPad" }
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
            store.outbox = Outbox(url: .temporaryDirectory.appending(path: "uitest-outbox-\(UUID().uuidString).json"))
            if let at = CommandLine.arguments.firstIndex(of: "-uiTestingShare") { _testShare = State(initialValue: CommandLine.arguments[at + 1]) }
            // Stands in for the shortcut that opens Quick Add with words in it.
            if let at = CommandLine.arguments.firstIndex(of: "-uiTestingQuickAdd") { IntentRouter.shared.quickAdd = CommandLine.arguments[at + 1] }
            _store = State(initialValue: store)
            // Never the Keychain or the real server.
            _sync = State(initialValue: CloudSync(store: store, account: Account(secrets: MemorySecrets(), http: { _, _, _ in throw URLError(.notConnectedToInternet) })))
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
        _sync = State(initialValue: CloudSync(store: store, account: Account(secrets: KeychainSecrets(defaults: store.settings.defaults))))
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
        WindowGroup {
            if let text = testShare {
                ShareView(text: text, link: URL(string: "https://example.com/flyer"), appearance: store.settings.appearance.rawValue, zone: store.settings.viewZone,
                          engine: Engine(), outbox: store.outbox) { _ in
                    testShare = nil
                    store.takeInOutbox()
                }
            } else {
                RootView().environment(store).environment(alerts).environment(device).environment(backups).environment(sync)
            }
        }
    }
}
