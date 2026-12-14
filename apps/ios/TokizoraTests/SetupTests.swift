import TokizoraCoreKit
import XCTest
@testable import Tokizora

/// The first-run sheet: who sees it, what Done applies, and that nothing is left to undo.
@MainActor
final class SetupTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }
    private var defaults = UserDefaults(suiteName: UUID().uuidString)!

    override func setUp() async throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        CalendarStore(settings: AppSettings(defaults: defaults), file: file, locale: { DeviceLocale() })
    }

    func testANewInstallSeesItOnceEvenIfItIsSkippedAndNothingWasSaved() {
        let first = store()
        XCTAssertTrue(first.setupPending)
        XCTAssertFalse(first.settings.setupSeen)
        first.beginSetup()
        XCTAssertFalse(first.setupPending)
        XCTAssertTrue(first.settings.setupSeen, "marked before it is shown, so a crash cannot bring it back")
        XCTAssertTrue(defaults.bool(forKey: "setupSeen"))
        // Skipped: nothing was applied or saved, so there is still no file. It still never returns.
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.url.path))
        XCTAssertFalse(store().setupPending)
    }

    func testAnExistingInstallNeverSeesItAndIsMarkedWithoutAWord() throws {
        try file.write(#"{"version":1,"items":[]}"#)
        let store = store()
        XCTAssertFalse(store.setupPending)
        XCTAssertTrue(store.settings.setupSeen)
        XCTAssertNil(store.toast)
    }

    func testADamagedOrLockedCalendarCountsAsHavingData() throws {
        try file.write("{ not a calendar")
        XCTAssertFalse(store().setupPending)
        XCTAssertTrue(defaults.bool(forKey: "setupSeen"))
        // A file that exists but cannot be read, like a locked phone.
        defaults = UserDefaults(suiteName: UUID().uuidString)!
        let locked = folder.appending(path: "locked/tokizora.json")
        try FileManager.default.createDirectory(at: locked, withIntermediateDirectories: true)
        let store = CalendarStore(settings: AppSettings(defaults: defaults), file: SnapshotFile(url: locked), locale: { DeviceLocale() })
        XCTAssertFalse(store.isReady)
        XCTAssertFalse(store.setupPending)
    }

    func testDoneAppliesEverythingAsOneQuietStepThatSurvivesARelaunch() throws {
        let store = store()
        store.beginSetup()
        var choices = SetupChoices(store.settings, store.preferences)
        XCTAssertEqual(choices.appearance, .yozora)
        XCTAssertNil(choices.weekStart, "As on this device")
        XCTAssertEqual(choices.holidays, [], "nothing preselected")
        XCTAssertFalse(choices.deviceCalendars)
        XCTAssertFalse(choices.alerts)
        choices.appearance = .asazora
        choices.weekStart = .sunday
        choices.holidays = ["us", "jp"]
        choices.alerts = true
        let before = store.revision
        store.applySetup(choices)
        XCTAssertGreaterThan(store.revision, before)
        XCTAssertEqual(store.settings.appearance, .asazora)
        XCTAssertTrue(store.settings.alertsOn)
        XCTAssertEqual(store.preferences.weekStart, .sunday)
        XCTAssertEqual(store.preferences.holidays, ["jp", "us"])
        XCTAssertFalse(store.canUndo, "nothing to undo as if the user had just edited")
        XCTAssertNil(store.toast)
        XCTAssertEqual(store.month("2026-12")?.days.first?.date, "2026-11-29")
        XCTAssertEqual(store.holidayCalendars.map(\.isOn), [true, true])
        // Real undo still works for what comes after.
        store.save(CalendarItem(id: "a", kind: .task, title: "Pack"))
        XCTAssertTrue(store.canUndo)
        store.undo()
        XCTAssertEqual(store.preferences.holidays, ["jp", "us"])

        let again = self.store()
        XCTAssertFalse(again.setupPending)
        XCTAssertEqual(again.preferences.weekStart, .sunday)
        XCTAssertEqual(again.preferences.holidays, ["jp", "us"])
        XCTAssertFalse(again.canUndo)
    }

    func testDoneWithNothingChangedChangesNothing() {
        let store = store()
        store.beginSetup()
        let before = (store.revision, store.preferences, store.settings.appearance)
        store.applySetup(SetupChoices(store.settings, store.preferences))
        XCTAssertEqual(store.revision, before.0)
        XCTAssertEqual(store.preferences, before.1)
        XCTAssertEqual(store.settings.appearance, before.2)
        XCTAssertFalse(store.canUndo)
        XCTAssertNil(store.toast)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.url.path), "nothing written")
    }

    func testAnAppliedChoiceKeepsOtherPreferencesAndItems() throws {
        try file.write("""
        {"version":1,"items":[],"preferences":{"syncLocalOnlyItems":true,"defaultRecurrenceTzMode":"followCurrent"}}
        """)
        let store = store()
        var choices = SetupChoices(store.settings, store.preferences)
        choices.holidays = ["jp"]
        store.applySetup(choices)
        XCTAssertEqual(store.preferences.syncLocalOnlyItems, true)
        XCTAssertEqual(store.preferences.defaultRecurrenceTzMode, "followCurrent")
        XCTAssertEqual(store.preferences.holidays, ["jp"])
    }

    func testThePhoneCalendarsSwitchAsksOnlyWhenTurnedOnAndGoesBackOffWhenRefused() async {
        let store = store()
        var choices = SetupChoices(store.settings, store.preferences)
        var asked = 0
        await choices.setDeviceCalendars(true) { asked += 1; return false }
        XCTAssertEqual(asked, 1)
        XCTAssertFalse(choices.deviceCalendars, "refused: back off, quietly")
        XCTAssertNil(store.toast)
        await choices.setDeviceCalendars(true) { asked += 1; return true }
        XCTAssertTrue(choices.deviceCalendars)
        await choices.setDeviceCalendars(false) { asked += 1; return true }
        XCTAssertEqual(asked, 2, "turning it off asks nothing")
        XCTAssertFalse(choices.deviceCalendars)
        // A refused switch applies nothing on Done.
        store.applySetup(choices)
        XCTAssertFalse(store.settings.deviceCalendarsOn)
    }

    func testTheSheetNeverOpensOverAnythingElse() {
        func can(pending: Bool = true, busy: Bool = false, file: Bool = false, backups: Bool = false) -> Bool {
            SetupGate.canShow(pending: pending, isBusy: busy, hasOfferedFile: file, backupsOpen: backups)
        }
        XCTAssertTrue(can())
        XCTAssertFalse(can(pending: false), "only the first time")
        XCTAssertFalse(can(busy: true), "an alert or widget tap that opened an item, a search, Quick Add, or the sheet itself")
        XCTAssertFalse(can(file: true), "a file offered by another app")
        XCTAssertFalse(can(backups: true), "a Backup picker or its question")
    }
}
