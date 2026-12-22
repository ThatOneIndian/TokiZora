import Foundation
import Observation
import TokizoraCoreKit
import UIKit

/// Copies of the whole calendar in a folder the user chose (iCloud Drive works), made about weekly,
/// and the questions the Backup section asks. The calendar itself is only read, through the store.
@MainActor @Observable
final class Backups {
    struct Pending: Identifiable {
        let id = UUID()
        var text: String
        var summary: BackupSummary
    }

    /// Why a copy failed, in the order of what the user can do about it.
    enum Problem: Error {
        case gone, noSpace, other
        var words: String {
            switch self {
            case .gone: "The folder for copies can’t be found. Choose it again."
            case .noSpace: "There isn’t enough space for a copy. Free some space on your \(Device.name) or in the folder’s drive."
            case .other: "The last copy couldn’t be saved. Check the folder, or choose it again."
            }
        }
    }

    nonisolated static let kept = 8
    nonisolated static let interval: TimeInterval = 7 * 86_400
    /// An import this big is worth a copy of its own.
    nonisolated static let bigImport = 20
    nonisolated static let maxRestoreBytes = 100 * 1024 * 1024

    private(set) var folderName: String?
    private(set) var lastCopy: Date?
    private(set) var isBusy = false
    private var problem: Problem?
    var failure: String? { problem?.words }
    /// What the Backup section is asking for right now; the dialogs hang on the form.
    enum Pick { case folder, backup }
    /// One file picker for both uses: two on one view would fight over which one opens. What it is for
    /// outlives `isPicking`, which SwiftUI clears before it hands over the choice.
    private(set) var pick = Pick.folder
    var isPicking = false
    var exporting: Backup?
    var pending: Pending?
    /// UI tests cannot use the Files picker: Restore… takes the newest copy of this folder instead.
    let uiTestFolder: URL?

    @ObservationIgnored private let defaults: UserDefaults
    private enum Key { static let bookmark = "backupBookmark", name = "backupFolderName", last = "backupLastCopy" }

    init(defaults: UserDefaults, uiTestFolder: URL? = nil) {
        self.defaults = defaults
        self.uiTestFolder = uiTestFolder
        if let uiTestFolder {
            try? FileManager.default.createDirectory(at: uiTestFolder, withIntermediateDirectories: true)
            defaults.set(try? uiTestFolder.bookmarkData(), forKey: Key.bookmark)
            defaults.set(uiTestFolder.lastPathComponent, forKey: Key.name)
        }
        folderName = defaults.string(forKey: Key.name)
        lastCopy = (defaults.object(forKey: Key.last) as? Double).map(Date.init(timeIntervalSince1970:))
    }

    private var bookmark: Data? { defaults.data(forKey: Key.bookmark) }
    var hasFolder: Bool { bookmark != nil }

    // MARK: When

    static func isDue(last: Date?, now: Date) -> Bool { last.map { now.timeIntervalSince($0) >= interval } ?? true }

    /// On opening and on leaving the app: a copy when the last good one is a week old, otherwise a look
    /// that the folder is still there.
    func check(_ store: CalendarStore, now: Date = .now) async {
        guard hasFolder, store.isReady else { return }
        if Self.isDue(last: lastCopy, now: now) { await copy(store, skippingEmpty: true, now: now) } else { await verifyFolder() }
    }

    func afterImport(items: Int, _ store: CalendarStore, now: Date = .now) async {
        if items >= Self.bigImport { await copy(store, skippingEmpty: true, now: now) }
    }

    // MARK: Copying

    /// A copy into the chosen folder. An empty calendar is skipped when `skippingEmpty`, so a fresh
    /// install pointed at an old folder never pushes good copies out of it.
    @discardableResult
    func copy(_ store: CalendarStore, skippingEmpty: Bool, now: Date = .now) async -> Bool {
        guard !isBusy, let bookmark else { return false }
        // Going to the background must not cut a copy short.
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask(withName: "Tokizora backup") {
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        defer { if task != .invalid { UIApplication.shared.endBackgroundTask(task) } }
        guard let backup = store.makeBackup() else { return false }
        if skippingEmpty && backup.summary.eventCount + backup.summary.taskCount == 0 { return false }
        isBusy = true
        defer { isBusy = false }
        do {
            let fresh = try await Task.detached { try Self.write(backup, bookmark: bookmark) }.value
            if let fresh { defaults.set(fresh, forKey: Key.bookmark) }
            record(now)
            return true
        } catch {
            problem = error as? Problem ?? .other
            return false
        }
    }

    private func record(_ date: Date) {
        lastCopy = date
        problem = nil
        defaults.set(date.timeIntervalSince1970, forKey: Key.last)
    }

    private func verifyFolder() async {
        guard let bookmark else { return }
        let result = await Task.detached { try? Self.access(bookmark) { _ in } }.value
        if let result {
            if let fresh = result.fresh { defaults.set(fresh, forKey: Key.bookmark) }
            if problem == .gone { problem = nil }
        } else {
            problem = .gone
        }
    }

    func choose(_ url: URL, _ store: CalendarStore) async {
        let isScoped = url.startAccessingSecurityScopedResource()
        defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? url.bookmarkData() else {
            problem = .gone
            return
        }
        defaults.set(data, forKey: Key.bookmark)
        folderName = Self.shownName(url)
        defaults.set(folderName, forKey: Key.name)
        problem = nil
        await copy(store, skippingEmpty: true)
    }

    func stopKeepingCopies() {
        defaults.removeObject(forKey: Key.bookmark)
        defaults.removeObject(forKey: Key.name)
        folderName = nil
        problem = nil
    }

    /// With a folder the copy goes there; without one the system asks where to save it.
    func backUpNow(_ store: CalendarStore) async {
        if hasFolder {
            await copy(store, skippingEmpty: false)
        } else if let backup = store.makeBackup() {
            exporting = backup
        } else {
            store.toast = .init(text: "A backup couldn’t be made.", isError: true)
        }
    }

    /// The system save dialog finished. Cancelling is not an error.
    func saved(_ result: Result<URL, Error>, _ store: CalendarStore, now: Date = .now) {
        switch result {
        case .success: record(now)
        case let .failure(error):
            if (error as? CocoaError)?.code != .userCancelled { store.toast = .init(text: "That backup couldn’t be saved.", isError: true) }
        }
    }

    // MARK: Restoring

    func restoreTapped(_ store: CalendarStore) async {
        #if DEBUG
        if let uiTestFolder {
            let newest = Self.copies(in: uiTestFolder).first
            if let text = newest.flatMap({ try? String(contentsOf: uiTestFolder.appending(path: $0), encoding: .utf8) }) { ask(text, store) }
            return
        }
        #endif
        ask(for: .backup)
    }

    func ask(for pick: Pick) {
        self.pick = pick
        isPicking = true
    }

    func picked(_ url: URL, _ store: CalendarStore) async {
        switch pick {
        case .folder: await choose(url, store)
        case .backup: await open(url, store)
        }
    }

    /// Reads a file the user picked and asks whether to replace the calendar with it.
    func open(_ url: URL, _ store: CalendarStore) async {
        let isScoped = url.startAccessingSecurityScopedResource()
        defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
        let read = await Task.detached { () -> (String?, tooBig: Bool) in
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            guard size <= Self.maxRestoreBytes else { return (nil, true) }
            return ((try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) }, false)
        }.value
        guard let text = read.0 else {
            store.toast = .init(text: read.tooBig ? "That file is too big to be a Tokizora backup." : "That file couldn’t be opened.", isError: true)
            return
        }
        ask(text, store)
    }

    func ask(_ text: String, _ store: CalendarStore) {
        if let summary = store.inspect(text) { pending = Pending(text: text, summary: summary) }
    }

    func bringBack(_ store: CalendarStore) {
        if let text = store.replacedText() { ask(text, store) } else { store.toast = .init(text: "That copy couldn’t be read.", isError: true) }
    }

    func confirm(_ store: CalendarStore) {
        guard let pending else { return }
        self.pending = nil
        store.restore(pending.text)
    }
}

// MARK: The folder (off the main actor: iCloud Drive can be slow)

extension Backups {
    /// Opens the folder behind a bookmark for the length of `body`. Returns a new bookmark when the old one had gone stale.
    nonisolated static func access<T>(_ bookmark: Data, _ body: (URL) throws -> T) throws -> (value: T, fresh: Data?) {
        var isStale = false
        guard let url = try? URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &isStale) else { throw Problem.gone }
        let isScoped = url.startAccessingSecurityScopedResource()
        defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder), isFolder.boolValue else { throw Problem.gone }
        let fresh = isStale ? try? url.bookmarkData() : nil
        do { return (try body(url), fresh) } catch { throw problem(error) }
    }

    nonisolated static func write(_ backup: Backup, bookmark: Data) throws -> Data? {
        try access(bookmark) { folder in
            try coordinate(folder.appending(path: backup.fileName), writing: .forReplacing) { try Data(backup.text.utf8).write(to: $0, options: .atomic) }
            prune(folder, keeping: backup.fileName)
        }.fresh
    }

    /// Our own copies in a folder, newest first. Only names of exactly `Tokizora yyyy-MM-dd HHmm.json`
    /// that are regular files: anything else in the folder is not ours.
    nonisolated static func copies(in folder: URL) -> [String] {
        var names: [String] = []
        var failure: NSError?
        NSFileCoordinator().coordinate(readingItemAt: folder, options: [], error: &failure) { url in
            let found = (try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isRegularFileKey])) ?? []
            names = found.filter { isOurs($0.lastPathComponent) && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
                .map(\.lastPathComponent)
        }
        return names.sorted(by: >)
    }

    nonisolated static func isOurs(_ name: String) -> Bool {
        name.range(of: #"^Tokizora [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{4}\.json\z"#, options: .regularExpression) != nil
    }

    /// Keeps the newest few, and the one just written even if the clock went back.
    nonisolated static func prune(_ folder: URL, keeping just: String, count: Int = Backups.kept) {
        for name in copies(in: folder).dropFirst(count) where name != just {
            try? coordinate(folder.appending(path: name), writing: .forDeleting) { try FileManager.default.removeItem(at: $0) }
        }
    }

    private nonisolated static func coordinate(_ url: URL, writing options: NSFileCoordinator.WritingOptions, _ body: (URL) throws -> Void) throws {
        var coordination: NSError?
        var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: options, error: &coordination) { target in
            do { try body(target) } catch { failure = error }
        }
        if let error = failure ?? coordination { throw error }
    }

    private nonisolated static func problem(_ error: Error) -> Problem {
        let error = error as NSError
        let codes = [error] + ((error.userInfo[NSUnderlyingErrorKey] as? NSError).map { [$0] } ?? [])
        if codes.contains(where: { $0.domain == NSCocoaErrorDomain && $0.code == CocoaError.fileWriteOutOfSpace.rawValue || $0.domain == NSPOSIXErrorDomain && $0.code == Int(ENOSPC) }) { return .noSpace }
        if codes.contains(where: { $0.domain == NSCocoaErrorDomain && [CocoaError.fileNoSuchFile.rawValue, CocoaError.fileReadNoSuchFile.rawValue].contains($0.code) }) { return .gone }
        return .other
    }
}

// MARK: Words

extension Backups {
    /// The folder as the Files app calls it: the top of iCloud Drive and of the iPhone have internal names.
    nonisolated static func shownName(_ folder: URL) -> String {
        switch folder.lastPathComponent {
        case "com~apple~CloudDocs": "iCloud Drive"
        case "File Provider Storage": "On My \(Device.name)"
        case let name: name
        }
    }

    /// The question before a restore, from what the file holds. What is missing is left out.
    nonisolated static func question(_ summary: BackupSummary, zone: TimeZone) -> String {
        func count(_ n: Int, _ noun: String) -> String? { n > 0 ? "\(n) \(noun)\(n == 1 ? "" : "s")" : nil }
        var parts: [String] = []
        if let ms = summary.createdMs { parts.append("Made " + stamp(Date(timeIntervalSince1970: Double(ms) / 1000), zone: zone)) }
        let counts = [count(summary.eventCount, "event"), count(summary.taskCount, "task"), count(summary.calendarCount, "calendar")].compactMap(\.self)
        if !counts.isEmpty { parts.append(counts.joined(separator: ", ")) }
        if let first = summary.firstDate.flatMap(day), let last = summary.lastDate.flatMap(day) { parts.append(first == last ? first : "\(first) to \(last)") }
        return (parts.isEmpty ? "" : parts.joined(separator: " · ") + ". ") + "What you have now is kept first."
    }

    /// `13 Dec 2026` or, with a clock, `13 Dec 2026, 18:30`.
    nonisolated static func stamp(_ date: Date, zone: TimeZone, clock: DeviceLocale? = nil) -> String {
        let text = day(CivilTime.day(date, in: zone)) ?? ""
        return clock.map { "\(text), \($0.clock(date, in: zone))" } ?? text
    }

    /// `2026-12-13` as `13 Dec 2026`.
    nonisolated static func day(_ iso: String) -> String? {
        let parts = iso.split(separator: "-").compactMap { Int($0) }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard parts.count == 3, (1...12).contains(parts[1]) else { return nil }
        return "\(parts[2]) \(months[parts[1] - 1]) \(parts[0])"
    }
}
