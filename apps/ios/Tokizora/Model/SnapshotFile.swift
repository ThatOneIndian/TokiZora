import Foundation

/// The calendar on disk: one engine snapshot, replaced atomically on every change.
struct SnapshotFile {
    let url: URL

    static var standard: SnapshotFile {
        SnapshotFile(url: URL.applicationSupportDirectory.appending(path: "tokizora.json"))
    }

    /// `nil` when nothing was saved yet. Throws when a file exists but cannot be read (for example
    /// while the phone is still locked after a restart); callers must not save over it then.
    func read() throws -> String? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return String(decoding: try Data(contentsOf: url), as: UTF8.self)
    }

    func write(_ json: String) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(json.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Moves an unreadable calendar out of the way so it is kept, never overwritten.
    func setAside(now: Date = .now) throws -> URL {
        let copy = url.deletingPathExtension().appendingPathExtension("damaged-\(Int(now.timeIntervalSince1970)).json")
        try FileManager.default.moveItem(at: url, to: copy)
        return copy
    }
}

/// What a restore replaced: kept in a folder of its own next to the calendar (so tests and the real
/// one stay apart), under the same file protection, the newest few.
extension SnapshotFile {
    static let replacedKept = 5

    var replacedFolder: URL {
        url.deletingLastPathComponent().appending(path: "\(url.deletingPathExtension().lastPathComponent)-before-restore")
    }

    /// Writes `text` as `before-restore-<ms>.json`; never reuses a name, so two restores in a minute keep both.
    func keepReplaced(_ text: String, now: Date = .now) throws -> URL {
        try FileManager.default.createDirectory(at: replacedFolder, withIntermediateDirectories: true)
        var ms = Int(now.timeIntervalSince1970 * 1000)
        func target() -> URL { replacedFolder.appending(path: "before-restore-\(ms).json") }
        while FileManager.default.fileExists(atPath: target().path) { ms += 1 }
        try Data(text.utf8).write(to: target(), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return target()
    }

    /// Newest first.
    func replacedCopies() -> [URL] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: replacedFolder.path)) ?? []
        return names.compactMap { name in Self.replacedMs(name).map { ($0, name) } }.sorted { $0.0 > $1.0 }
            .map { replacedFolder.appending(path: $0.1) }
    }

    /// Removes the older ones, never `keeping`.
    func pruneReplaced(keeping: URL) {
        for old in replacedCopies().dropFirst(Self.replacedKept) where old != keeping { try? FileManager.default.removeItem(at: old) }
    }

    static func replacedMs(_ name: String) -> Int? {
        guard name.hasPrefix("before-restore-"), name.hasSuffix(".json") else { return nil }
        let digits = name.dropFirst("before-restore-".count).dropLast(".json".count)
        return !digits.isEmpty && digits.allSatisfy { "0123456789".contains($0) } ? Int(digits) : nil
    }

    static func replacedDate(_ url: URL) -> Date? {
        replacedMs(url.lastPathComponent).map { Date(timeIntervalSince1970: Double($0) / 1000) }
    }
}
