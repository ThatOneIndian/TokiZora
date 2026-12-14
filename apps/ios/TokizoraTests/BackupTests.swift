import XCTest
import TokizoraCoreKit
@testable import Tokizora

/// Backup and restore, on real files and the real engine.
@MainActor
final class BackupTests: XCTestCase {
    private var folder: URL!
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }
    private var copies: URL { folder.appending(path: "copies") }

    override func setUp() async throws {
        folder = .temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        try? FileManager.default.removeItem(at: folder)
    }

    private func store(zone: String? = "Asia/Tokyo") -> CalendarStore {
        let settings = AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        settings.fixedZone = zone
        return CalendarStore(settings: settings, file: file)
    }

    private func backups(_ store: CalendarStore? = nil, defaults: UserDefaults? = nil, withFolder: Bool = true) -> Backups {
        Backups(defaults: defaults ?? store?.settings.defaults ?? UserDefaults(suiteName: UUID().uuidString)!, uiTestFolder: withFolder ? copies : nil)
    }

    private func task(_ id: String) -> CalendarItem { CalendarItem(id: id, kind: .task, title: id) }

    private func files(_ url: URL) -> [String] { ((try? FileManager.default.contentsOfDirectory(atPath: url.path)) ?? []).sorted() }

    private func snapshot(of text: String) throws -> NSDictionary {
        let root = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? NSDictionary
        return try XCTUnwrap((root?["snapshot"] as? NSDictionary) ?? root)
    }

    private func tomorrow(_ id: String, in store: CalendarStore) -> CalendarItem {
        let day = CivilTime.addDays(store.today, 1)
        return CalendarItem(id: id, title: id, timeMode: .fixedUtc(startUtc: "\(day)T10:00:00Z", endUtc: "\(day)T11:00:00Z"))
    }

    // MARK: Restoring

    /// The file the Rust tests use: every field of every stored type set to something unusual.
    func testAFileFromAnotherAppRestoresEveryFieldAndExportsIdentically() throws {
        let store = store()
        XCTAssertTrue(store.save(task("old")))
        let other = try Engine(snapshot: Self.fixture)
        let made = try other.exportBackup(tz: "Asia/Tokyo")
        XCTAssertEqual(made.summary, BackupSummary(createdMs: made.summary.createdMs, eventCount: 2, taskCount: 1, calendarCount: 2, firstDate: "2026-12-15", lastDate: "2027-04-10"))

        XCTAssertEqual(store.inspect(made.text), made.summary)
        XCTAssertTrue(store.restore(made.text))
        let expected = try snapshot(of: Self.fixture)
        XCTAssertEqual(try snapshot(of: try XCTUnwrap(store.makeBackup()).text), expected)
        XCTAssertEqual(try snapshot(of: try XCTUnwrap(file.read())), expected, "saved too")
        XCTAssertEqual(store.stored("series")?.title, "Standup ☕")
        XCTAssertNil(store.stored("old"))

        // A bare file put aside by the web app comes back the same way, and a new phone gets the same.
        let phone = CalendarStore(settings: store.settings, file: SnapshotFile(url: folder.appending(path: "second.json")))
        XCTAssertTrue(phone.restore(Self.fixture))
        XCTAssertEqual(try snapshot(of: try XCTUnwrap(phone.makeBackup()).text), expected)
    }

    func testADamagedFileChangesNothingOnScreenOrOnDisk() throws {
        let store = store()
        XCTAssertTrue(store.save(task("mine")))
        let onDisk = try Data(contentsOf: file.url)
        let bad = [
            ("", "This is not a Tokizora backup. Your calendar wasn’t changed."),
            ("BEGIN:VCALENDAR", "This is not a Tokizora backup. Your calendar wasn’t changed."),
            (#"{"format":"tokizora-backup","version":2,"createdMs":1,"snapshot":{"items":[]}}"#, "This backup was made by a newer version of Tokizora. Your calendar wasn’t changed."),
            (#"{"format":"tokizora-backup","version":1,"createdMs":1}"#, "The backup is damaged. Your calendar wasn’t changed."),
        ]
        for (text, words) in bad {
            XCTAssertFalse(store.restore(text), text)
            XCTAssertEqual(store.toast?.text, words)
            XCTAssertEqual(store.toast?.isError, true)
            XCTAssertNil(store.inspect(text))
        }
        XCTAssertEqual(try Data(contentsOf: file.url), onDisk)
        XCTAssertEqual(store.unscheduled.map(\.id), ["mine"])
        XCTAssertTrue(store.canUndo, "nothing was touched, so undo still works")
        XCTAssertNil(store.replaced)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.replacedFolder.path))
        // Not even a file in a folder of its own: after all of that, a good file still restores.
        XCTAssertTrue(store.restore(Self.fixture))
    }

    func testAFailedWriteOfWhatWasReplacedStopsTheRestore() throws {
        let store = store()
        XCTAssertTrue(store.save(task("mine")))
        let onDisk = try Data(contentsOf: file.url)
        // A file where the folder for the old calendar should be.
        try Data().write(to: file.replacedFolder)
        XCTAssertFalse(store.restore(Self.fixture))
        XCTAssertEqual(store.toast?.text, "Your calendar wasn’t replaced, because it couldn’t be saved. Check that your iPhone has free space.")
        XCTAssertEqual(store.unscheduled.map(\.id), ["mine"])
        XCTAssertEqual(try Data(contentsOf: file.url), onDisk)
        XCTAssertNil(store.replaced)
    }

    func testAFailedSaveOfTheNewCalendarLeavesTheOldOneAndForgetsTheCopy() throws {
        let store = store()
        XCTAssertTrue(store.save(task("mine")))
        let onDisk = try Data(contentsOf: file.url)
        try FileManager.default.createDirectory(at: file.replacedFolder, withIntermediateDirectories: true)
        // The calendar file can no longer be replaced; the folder of old calendars still takes files.
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        XCTAssertFalse(store.restore(Self.fixture))
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        XCTAssertEqual(store.toast?.isError, true)
        XCTAssertEqual(store.unscheduled.map(\.id), ["mine"])
        XCTAssertEqual(try Data(contentsOf: file.url), onDisk)
        XCTAssertEqual(files(file.replacedFolder), [], "a copy of a calendar that was never replaced is not kept")
        XCTAssertNil(store.replaced)
        XCTAssertTrue(store.canUndo)
    }

    func testWhatWasReplacedCanBeBroughtBack() throws {
        let store = store()
        XCTAssertTrue(store.save(task("mine")))
        XCTAssertNil(store.replaced)
        XCTAssertTrue(store.restore(Self.fixture))
        let replaced = try XCTUnwrap(store.replaced)
        XCTAssertEqual(replaced.date.timeIntervalSinceNow, 0, accuracy: 30)
        XCTAssertEqual(store.toast?.text, "Your calendar was replaced with the backup.")
        XCTAssertNil(store.toast?.action)

        let text = try XCTUnwrap(store.replacedText())
        XCTAssertEqual(store.inspect(text)?.taskCount, 1)
        XCTAssertTrue(store.restore(text))
        XCTAssertEqual(store.unscheduled.map(\.id), ["mine"])
        XCTAssertNotEqual(store.replaced?.url, replaced.url, "and that restore kept the fixture, to go back again")
        XCTAssertEqual(store.stored("series"), nil)
        // After a relaunch it is still offered.
        XCTAssertEqual(CalendarStore(settings: store.settings, file: file).replaced?.url, store.replaced?.url)
    }

    func testTwoRestoresInOneMinuteKeepBothAndOnlyTheNewestFiveStay() throws {
        let store = store()
        XCTAssertTrue(store.save(task("mine")))
        var made: [URL] = []
        for _ in 0..<7 {
            XCTAssertTrue(store.restore(Self.fixture))
            XCTAssertTrue(store.save(task("again")))
            made.append(try XCTUnwrap(store.replaced).url)
        }
        XCTAssertEqual(Set(made).count, 7, "every restore made a file of its own")
        let kept = file.replacedCopies()
        XCTAssertEqual(kept.count, 5)
        XCTAssertEqual(kept.first, made.last)
        XCTAssertEqual(Set(kept), Set(made.suffix(5)))
    }

    func testUndoIsEmptyAfterARestore() {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        store.undo()
        XCTAssertTrue(store.canRedo)
        XCTAssertTrue(store.save(task("b")))
        XCTAssertTrue(store.canUndo)
        XCTAssertTrue(store.restore(Self.fixture))
        XCTAssertFalse(store.canUndo)
        XCTAssertFalse(store.canRedo)
    }

    func testThePhonesCalendarsStillShowAfterARestore() {
        let store = store(zone: "UTC")
        var content = DeviceContent()
        content.calendars = [Layer(id: "device:work", name: "Work", colorHex: "#123456")]
        var dentist = tomorrow("device:dentist@1", in: store)
        dentist.calendarId = "device:work"
        content.events = [dentist]
        store.setDevice(content)
        XCTAssertTrue(store.save(tomorrow("mine", in: store)))
        let day = CivilTime.addDays(store.today, 1)
        func shown() -> [String] { store.range(from: day, to: day)?.days[0].timedItems.map(\.item.id).sorted() ?? [] }
        XCTAssertEqual(shown(), ["device:dentist@1", "mine"])

        XCTAssertTrue(store.restore(Self.fixture))
        XCTAssertEqual(shown(), ["device:dentist@1"])
        XCTAssertFalse(((try? String(contentsOf: file.url, encoding: .utf8)) ?? "").contains("device:"))
    }

    func testARestoreRefreshesTheScreens() {
        let store = store()
        let before = store.revision
        XCTAssertTrue(store.restore(Self.fixture))
        XCTAssertGreaterThan(store.revision, before)
        XCTAssertEqual(store.layerColors["work"], "#E684A7", "the colour the user picked wins")
        XCTAssertEqual(store.travel.settings.homeAddress, "1 Main St")
        XCTAssertEqual(Set(store.calendars.map(\.id)), ["work", "local"])
    }

    func testWhenTheCalendarCannotBeOpenedARestoreWaits() throws {
        try FileManager.default.createDirectory(at: file.url, withIntermediateDirectories: true)
        let store = store()
        XCTAssertFalse(store.isReady)
        XCTAssertFalse(store.restore(Self.fixture))
        XCTAssertEqual(store.toast?.isError, true)
        XCTAssertTrue(files(file.url).isEmpty)
    }

    // MARK: The question

    func testTheQuestionSaysWhatIsInTheFile() {
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        let full = BackupSummary(createdMs: 1_797_154_200_000, eventCount: 24, taskCount: 5, calendarCount: 3, firstDate: "2026-01-01", lastDate: "2027-04-04")
        XCTAssertEqual(Backups.question(full, zone: tokyo), "Made 13 Dec 2026 · 24 events, 5 tasks, 3 calendars · 1 Jan 2026 to 4 Apr 2027. What you have now is kept first.")
        // One of each, a single day, and a file with no date of its own.
        let one = BackupSummary(createdMs: nil, eventCount: 1, taskCount: 1, calendarCount: 1, firstDate: "2026-12-13", lastDate: "2026-12-13")
        XCTAssertEqual(Backups.question(one, zone: tokyo), "1 event, 1 task, 1 calendar · 13 Dec 2026. What you have now is kept first.")
        // Nothing that is zero or missing is mentioned.
        let some = BackupSummary(createdMs: 1_797_154_200_000, eventCount: 0, taskCount: 2, calendarCount: 1)
        XCTAssertEqual(Backups.question(some, zone: tokyo), "Made 13 Dec 2026 · 2 tasks, 1 calendar. What you have now is kept first.")
        XCTAssertEqual(Backups.question(BackupSummary(), zone: tokyo), "What you have now is kept first.")
        // The day it was made depends on where you are: 09:30 UTC is the evening in Tokyo and the night before in Honolulu.
        let late = BackupSummary(createdMs: 1_797_154_200_000)
        XCTAssertTrue(Backups.question(late, zone: tokyo).hasPrefix("Made 13 Dec 2026"))
        XCTAssertTrue(Backups.question(late, zone: TimeZone(identifier: "Pacific/Honolulu")!).hasPrefix("Made 12 Dec 2026"))
        let made = Date(timeIntervalSince1970: 1_797_154_200)
        XCTAssertEqual(Backups.stamp(made, zone: tokyo, clock: DeviceLocale(hour12: false)), "13 Dec 2026, 18:30")
        XCTAssertEqual(Backups.stamp(made, zone: tokyo, clock: DeviceLocale(hour12: true)), "13 Dec 2026, 6:30 PM")
    }

    func testAFileThatIsTooBigOrUnreadableIsRefusedBeforeAsking() async throws {
        let store = store()
        let backups = backups(withFolder: false)
        let big = folder.appending(path: "big.json")
        FileManager.default.createFile(atPath: big.path, contents: nil)
        let handle = try FileHandle(forWritingTo: big)
        try handle.truncate(atOffset: UInt64(Backups.maxRestoreBytes) + 1)
        try handle.close()
        await backups.open(big, store)
        XCTAssertEqual(store.toast?.text, "That file is too big to be a Tokizora backup.")
        await backups.open(folder.appending(path: "missing.json"), store)
        XCTAssertEqual(store.toast?.text, "That file couldn’t be opened.")
        XCTAssertNil(backups.pending)

        let good = folder.appending(path: "good.json")
        try Data(Self.fixture.utf8).write(to: good)
        await backups.open(good, store)
        XCTAssertEqual(backups.pending?.summary.eventCount, 2)
        XCTAssertTrue(store.unscheduled.isEmpty, "asking changes nothing")
        backups.confirm(store)
        XCTAssertNil(backups.pending)
        XCTAssertEqual(store.stored("pack")?.isCompleted, true)
    }

    // MARK: Copies in a folder

    func testOnlyOurOwnNamesAreEverTouched() throws {
        let names = (1...10).map { "Tokizora 2026-12-\(String(format: "%02d", $0)) 0900.json" }
        let foreign = ["Tokizora 2026-12-13 1830 2.json", "tokizora 2027-01-01 0900.json", "Tokizora 2026-12-01 0900.json.bak",
                       "Tokizora 2026-12-1 0900.json", "Tokizora 2026-12-01 09000.json", "Tokizora ٢٠٢٦-12-01 0900.json",
                       "Tokizora 2026-12-01 0900.json\n", "notes.txt", ".DS_Store", "Tokizora 2026-12-01.json"]
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        for name in names + foreign { try Data(name.utf8).write(to: copies.appending(path: name)) }
        // A folder that has a matching name is not a copy either.
        let lookalike = "Tokizora 2020-01-01 0000.json"
        try FileManager.default.createDirectory(at: copies.appending(path: lookalike), withIntermediateDirectories: true)

        Backups.prune(copies, keeping: names[9])
        XCTAssertEqual(Backups.copies(in: copies), names.reversed().prefix(8).map { $0 })
        XCTAssertEqual(Set(files(copies)), Set(names.suffix(8)).union(foreign).union([lookalike]))
        XCTAssertFalse(Backups.isOurs("Tokizora 2026-12-01 0900.json\n"))
        XCTAssertTrue(Backups.isOurs("Tokizora 2026-12-01 0900.json"))
    }

    func testTheCopyJustWrittenStaysEvenIfTheClockWentBack() throws {
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        let names = (10...19).map { "Tokizora 2026-12-\($0) 0900.json" }
        for name in names { try Data().write(to: copies.appending(path: name)) }
        let old = "Tokizora 2020-01-01 0900.json"
        try Data().write(to: copies.appending(path: old))
        Backups.prune(copies, keeping: old)
        XCTAssertEqual(Set(files(copies)), Set(names.suffix(8)).union([old]))
    }

    func testABackUpNowGoesToTheFolderAndShowsItsDate() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        XCTAssertTrue(backups.hasFolder)
        XCTAssertEqual(backups.folderName, "copies")
        let now = Date(timeIntervalSince1970: 1_797_154_200)
        await backups.copy(store, skippingEmpty: false, now: now)
        XCTAssertEqual(backups.lastCopy, now)
        XCTAssertNil(backups.failure)
        let written = Backups.copies(in: copies)
        XCTAssertEqual(written.count, 1)
        let text = try String(contentsOf: copies.appending(path: written[0]), encoding: .utf8)
        XCTAssertEqual(try Engine().inspectBackup(text, tz: "UTC").taskCount, 1)
        XCTAssertFalse(backups.isBusy)

        // Without a folder the system asks where to save, and a finished save counts as the last copy.
        let loose = Backups(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        await loose.backUpNow(store)
        XCTAssertEqual(loose.exporting?.summary.taskCount, 1)
        XCTAssertTrue(loose.exporting?.fileName.hasPrefix("Tokizora 20") == true)
        XCTAssertNil(loose.lastCopy)
        loose.saved(.failure(CocoaError(.userCancelled)), store)
        XCTAssertNil(loose.lastCopy)
        XCTAssertNil(store.toast?.text.range(of: "saved"), "cancelling is not an error")
        loose.saved(.success(folder), store, now: now)
        XCTAssertEqual(loose.lastCopy, now)
        loose.saved(.failure(CocoaError(.fileWriteUnknown)), store)
        XCTAssertEqual(store.toast?.text, "That backup couldn’t be saved.")
    }

    func testACopyIsMadeWhenTheLastOneIsAWeekOldAndNotBefore() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        let start = Date(timeIntervalSince1970: 1_797_154_200)
        await backups.check(store, now: start)
        XCTAssertEqual(backups.lastCopy, start, "none yet: the first one is made")
        XCTAssertEqual(Backups.copies(in: copies).count, 1)

        await backups.check(store, now: start.addingTimeInterval(7 * 86_400 - 60))
        XCTAssertEqual(backups.lastCopy, start, "a minute short of a week")
        let week = start.addingTimeInterval(7 * 86_400)
        await backups.check(store, now: week)
        XCTAssertEqual(backups.lastCopy, week)
        XCTAssertTrue(Backups.isDue(last: start, now: week))
        XCTAssertFalse(Backups.isDue(last: week, now: week.addingTimeInterval(86_400)))
    }

    func testAFailedCopyIsShownAndTriedAgainAtTheNextCheck() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: copies.path)
        let now = Date(timeIntervalSince1970: 1_797_154_200)
        store.toast = nil
        await backups.check(store, now: now)
        XCTAssertNil(backups.lastCopy)
        XCTAssertEqual(backups.failure, Backups.Problem.other.words)
        XCTAssertNil(store.toast, "an automatic copy never interrupts")
        XCTAssertFalse(backups.isBusy)

        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: copies.path)
        await backups.check(store, now: now.addingTimeInterval(3600))
        XCTAssertEqual(backups.lastCopy, now.addingTimeInterval(3600))
        XCTAssertNil(backups.failure)
        XCTAssertEqual(Backups.copies(in: copies).count, 1)
    }

    func testAFolderThatIsGoneIsReportedAndOneThatWasRenamedIsFollowed() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        let now = Date(timeIntervalSince1970: 1_797_154_200)
        await backups.copy(store, skippingEmpty: false, now: now)

        // Renamed in the Files app: the bookmark follows the folder, and the next copy goes there.
        let renamed = folder.appending(path: "renamed")
        try FileManager.default.moveItem(at: copies, to: renamed)
        await backups.check(store, now: now.addingTimeInterval(8 * 86_400))
        XCTAssertNil(backups.failure)
        XCTAssertEqual(backups.lastCopy, now.addingTimeInterval(8 * 86_400))
        XCTAssertEqual(Backups.copies(in: renamed).count, 1, "same minute name: replaced, not doubled")

        // Deleted: not due, but the folder is looked at; the last good copy is still the last one.
        try FileManager.default.removeItem(at: renamed)
        let last = backups.lastCopy
        await backups.check(store, now: now.addingTimeInterval(8 * 86_400 + 60))
        XCTAssertEqual(backups.failure, Backups.Problem.gone.words)
        XCTAssertEqual(backups.lastCopy, last)
        XCTAssertNil(store.toast?.isError == true ? store.toast : nil)
        await backups.check(store, now: now.addingTimeInterval(20 * 86_400))
        XCTAssertEqual(backups.failure, Backups.Problem.gone.words, "due, tried, still gone")
        XCTAssertEqual(backups.lastCopy, last)
        XCTAssertFalse(FileManager.default.fileExists(atPath: copies.path), "nothing is made in its place")
    }

    func testABigImportMakesACopyAtOnceButASmallOneDoesNot() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        let now = Date(timeIntervalSince1970: 1_797_154_200)
        await backups.copy(store, skippingEmpty: false, now: now)
        let events = (0..<25).map { "BEGIN:VEVENT\nUID:e\($0)\nDTSTART:20261214T0\($0 % 10)0000Z\nDTEND:20261214T0\($0 % 10)3000Z\nSUMMARY:E\($0)\nEND:VEVENT" }
        XCTAssertTrue(store.importIcs("BEGIN:VCALENDAR\nVERSION:2.0\n" + events.joined(separator: "\n") + "\nEND:VCALENDAR"))
        XCTAssertEqual(store.lastImport.serial, 1)
        XCTAssertEqual(store.lastImport.items, 25)

        await backups.afterImport(items: 19, store, now: now.addingTimeInterval(60))
        XCTAssertEqual(backups.lastCopy, now)
        await backups.afterImport(items: store.lastImport.items, store, now: now.addingTimeInterval(120))
        XCTAssertEqual(backups.lastCopy, now.addingTimeInterval(120))
        let latest = try String(contentsOf: copies.appending(path: Backups.copies(in: copies)[0]), encoding: .utf8)
        XCTAssertEqual(try Engine().inspectBackup(latest, tz: "UTC").eventCount, 25)
    }

    func testAnEmptyCalendarNeverPushesGoodCopiesOut() async throws {
        let store = store()
        let backups = backups(store)
        // A folder that already holds eight good copies from before a reinstall.
        let old = (1...8).map { "Tokizora 2026-11-0\($0) 0900.json" }
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        for name in old { try Data(name.utf8).write(to: copies.appending(path: name)) }
        await backups.check(store, now: .now)
        XCTAssertNil(backups.lastCopy)
        XCTAssertEqual(files(copies), old)
        await backups.afterImport(items: 30, store)
        XCTAssertEqual(files(copies), old)
        await backups.choose(copies, store)
        XCTAssertEqual(files(copies), old, "choosing the folder again with nothing to save writes nothing either")
        XCTAssertEqual(backups.folderName, "copies")

        // The user asking for one still gets it.
        await backups.copy(store, skippingEmpty: false)
        XCTAssertEqual(Backups.copies(in: copies).count, 8)
        XCTAssertNotNil(backups.lastCopy)
    }

    func testWithoutAFolderNothingIsWrittenAutomatically() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store, withFolder: false)
        XCTAssertFalse(backups.hasFolder)
        XCTAssertNil(backups.folderName)
        await backups.check(store)
        await backups.afterImport(items: 50, store)
        XCTAssertNil(backups.lastCopy)
        XCTAssertNil(backups.failure)
        XCTAssertFalse(FileManager.default.fileExists(atPath: copies.path))
    }

    func testTheFolderIsRememberedAndCanBeLeft() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let first = backups(defaults: defaults)
        let now = Date(timeIntervalSince1970: 1_797_154_200)
        await first.choose(copies, store)
        XCTAssertNotNil(first.lastCopy, "choosing a folder makes the first copy")
        XCTAssertEqual(Backups.copies(in: copies).count, 1)

        // A new instance, as after a relaunch: same folder, same last copy, and it keeps writing there.
        let second = Backups(defaults: defaults)
        XCTAssertEqual(second.folderName, "copies")
        XCTAssertEqual(second.lastCopy?.timeIntervalSince1970 ?? 0, first.lastCopy?.timeIntervalSince1970 ?? 1, accuracy: 0.001)
        await second.check(store, now: now.addingTimeInterval(30 * 86_400))
        XCTAssertEqual(second.lastCopy, now.addingTimeInterval(30 * 86_400))

        second.stopKeepingCopies()
        XCTAssertFalse(second.hasFolder)
        XCTAssertNil(Backups(defaults: defaults).folderName)
        XCTAssertNotNil(Backups(defaults: defaults).lastCopy)
    }

    func testTheFolderIsCalledWhatTheFilesAppCallsIt() {
        let root = URL(filePath: "/private/var/mobile")
        XCTAssertEqual(Backups.shownName(root.appending(path: "Library/Mobile Documents/com~apple~CloudDocs")), "iCloud Drive")
        XCTAssertEqual(Backups.shownName(root.appending(path: "File Provider Storage")), "On My iPhone")
        XCTAssertEqual(Backups.shownName(root.appending(path: "File Provider Storage/Copies")), "Copies")
    }

    func testCopiesKeepTheNewestEight() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        for day in 1...9 { try Data().write(to: copies.appending(path: "Tokizora 2026-11-0\(day) 0900.json")) }
        try Data("mine".utf8).write(to: copies.appending(path: "notes.txt"))
        await backups.copy(store, skippingEmpty: false)
        let ours = Backups.copies(in: copies)
        XCTAssertEqual(ours.count, 8)
        XCTAssertFalse(ours.contains("Tokizora 2026-11-01 0900.json"))
        XCTAssertTrue(files(copies).contains("notes.txt"))
    }

    // MARK: Adversarial

    /// Notepad and some mail apps save a byte-order mark and Windows line endings.
    func testAFileWithAByteOrderMarkAndWindowsLineEndingsRestores() async throws {
        let store = store()
        let backups = backups(withFolder: false)
        let file = folder.appending(path: "windows.json")
        try Data(("\u{FEFF}" + Self.fixture.replacingOccurrences(of: "\n", with: "\r\n")).utf8).write(to: file)
        await backups.open(file, store)
        XCTAssertEqual(backups.pending?.summary.eventCount, 2, store.toast?.text ?? "")
        backups.confirm(store)
        XCTAssertEqual(store.stored("pack")?.isCompleted, true)
    }

    /// Opening the app, going to the background and a big import can all ask at once.
    func testCopiesAskedForAtTheSameTimeMakeOneFile() async throws {
        let store = store()
        XCTAssertTrue(store.save(task("a")))
        let backups = backups(store)
        async let first = backups.copy(store, skippingEmpty: false)
        async let second = backups.copy(store, skippingEmpty: false)
        async let third = backups.check(store)
        let made = await [first, second]
        await third
        XCTAssertEqual(made.filter { $0 }.count, 1)
        XCTAssertEqual(Backups.copies(in: copies).count, 1)
        XCTAssertFalse(backups.isBusy)
        XCTAssertNil(backups.failure)
    }

    /// The date range in the question is in the zone you look from: a late-evening UTC event is the next day in Tokyo.
    func testTheQuestionDatesFollowTheZoneYouLookFromAndFloatingItemsStayPut() throws {
        let tokyo = store(zone: "Asia/Tokyo")
        let late = CalendarItem(id: "late", title: "late", timeMode: .fixedUtc(startUtc: "2026-12-31T23:30:00Z", endUtc: "2027-01-01T00:30:00Z"))
        let floating = CalendarItem(id: "float", title: "float", timeMode: .floatingLocal(startLocal: "2027-03-05T09:00:00", endLocal: "2027-03-05T10:00:00", originTz: "Europe/Paris"))
        XCTAssertTrue(tokyo.save(late))
        XCTAssertTrue(tokyo.save(floating))
        let text = try XCTUnwrap(tokyo.makeBackup()).text
        XCTAssertEqual(tokyo.inspect(text)?.firstDate, "2027-01-01")
        XCTAssertEqual(tokyo.inspect(text)?.lastDate, "2027-03-05")
        let honolulu = store(zone: "Pacific/Honolulu")
        XCTAssertEqual(honolulu.inspect(text)?.firstDate, "2026-12-31")
        XCTAssertEqual(honolulu.inspect(text)?.lastDate, "2027-03-05")
        XCTAssertTrue(honolulu.restore(text))
        XCTAssertEqual(honolulu.stored("float")?.timeMode, floating.timeMode)
        XCTAssertEqual(honolulu.stored("late")?.timeMode, late.timeMode)
    }

    /// The same copy brought back over and over never grows the kept folder past five or loses the way back.
    func testRestoringTheSameCopyRepeatedlyKeepsAWayBack() throws {
        let store = store()
        for round in 1...8 {
            XCTAssertTrue(store.save(task("t\(round)")))
            XCTAssertTrue(store.restore(Self.fixture))
        }
        XCTAssertLessThanOrEqual(file.replacedCopies().count, SnapshotFile.replacedKept)
        let before = try XCTUnwrap(store.replacedText())
        XCTAssertEqual(try Engine().inspectBackup(before, tz: "UTC").eventCount, 2, "the newest kept copy is the calendar just before the last restore")
        XCTAssertTrue(store.restore(before))
    }

    // MARK: Fixture

    /// From crates/tokizora-core/tests/backup.rs `full()`.
    static let fixture = #"""
{
 "version": 1,
 "items": [
  {
   "id": "series",
   "calendarId": "work",
   "externalId": "x-1",
   "icalUid": "uid-1",
   "kind": "event",
   "title": "Standup ☕",
   "notes": "line 1\nline 2",
   "location": "Studio 4",
   "timeMode": {
    "kind": "fixedUtc",
    "startUtc": "2026-12-14T16:00:00Z",
    "endUtc": "2026-12-14T16:30:00Z"
   },
   "buffers": {
    "prepMin": 5,
    "travelMin": 20,
    "recoveryMin": 10
   },
   "rrule": "FREQ=DAILY;COUNT=9",
   "recurrenceMasterId": null,
   "originalStartUtc": null,
   "isCancelled": false,
   "isCompleted": false,
   "checklist": [
    {
     "id": "c1",
     "label": "Notes",
     "done": true
    }
   ],
   "colorHex": "#7C9EF8",
   "syncState": "clean",
   "importSource": {
    "uid": "uid-1",
    "calendarName": "Work",
    "importId": "i-1"
   },
   "originTz": "America/Los_Angeles",
   "recurrenceTzMode": "followCurrent",
   "alertLeadMin": 45
  },
  {
   "id": "moved",
   "calendarId": "work",
   "externalId": null,
   "icalUid": null,
   "kind": "event",
   "title": "Standup, later",
   "notes": "",
   "location": "",
   "timeMode": {
    "kind": "fixedUtc",
    "startUtc": "2026-12-15T18:00:00Z",
    "endUtc": "2026-12-15T18:30:00Z"
   },
   "buffers": {
    "prepMin": 0,
    "travelMin": 0,
    "recoveryMin": 0
   },
   "rrule": null,
   "recurrenceMasterId": "series",
   "originalStartUtc": "2026-12-15T16:00:00Z",
   "isCancelled": false,
   "isCompleted": false,
   "checklist": [],
   "colorHex": null,
   "syncState": "localOnly"
  },
  {
   "id": "dinner",
   "calendarId": "local",
   "externalId": null,
   "icalUid": null,
   "kind": "event",
   "title": "Dinner",
   "notes": "",
   "location": "Ginza",
   "timeMode": {
    "kind": "floatingLocal",
    "startLocal": "2027-04-10T19:00:00",
    "endLocal": "2027-04-10T21:00:00",
    "originTz": "Asia/Tokyo"
   },
   "buffers": {
    "prepMin": 0,
    "travelMin": 0,
    "recoveryMin": 0
   },
   "rrule": null,
   "recurrenceMasterId": null,
   "originalStartUtc": null,
   "isCancelled": false,
   "isCompleted": false,
   "checklist": [],
   "colorHex": null,
   "syncState": "localOnly"
  },
  {
   "id": "pack",
   "calendarId": "local",
   "externalId": null,
   "icalUid": null,
   "kind": "task",
   "title": "Pack",
   "notes": "",
   "location": "",
   "timeMode": {
    "kind": "unscheduled"
   },
   "buffers": {
    "prepMin": 0,
    "travelMin": 0,
    "recoveryMin": 0
   },
   "rrule": null,
   "recurrenceMasterId": null,
   "originalStartUtc": null,
   "isCancelled": false,
   "isCompleted": true,
   "checklist": [],
   "colorHex": null,
   "syncState": "localOnly"
  }
 ],
 "layers": [
  {
   "id": "work",
   "name": "Work",
   "colorHex": "#64D2C5",
   "sharing": {
    "ownerId": "o",
    "ownerDisplayName": "Aoi",
    "myRole": "editor",
    "members": [
     {
      "memberId": "m",
      "displayName": "Ren",
      "role": "viewer",
      "handle": "@ren"
     }
    ],
    "remoteId": "r-1"
   },
   "subscription": {
    "showOnHome": false,
    "colorOverride": "#E684A7",
    "muted": true
   }
  }
 ],
 "preferences": {
  "syncLocalOnlyItems": true,
  "defaultRecurrenceTzMode": "followCurrent"
 },
 "travelSettings": {
  "enabled": true,
  "defaultMode": "walking",
  "homeAddress": "1 Main St",
  "workAddress": "2 High St"
 },
 "travelPlans": {
  "dinner": {
   "mode": "transit",
   "origin": {
    "kind": "custom",
    "address": "Hotel"
   },
   "estimate": {
    "minutes": 25,
    "provider": "mock",
    "computedAtMs": 1,
    "originLabel": "Hotel",
    "inputFingerprint": "f"
   }
  }
 }
}
"""#
}
