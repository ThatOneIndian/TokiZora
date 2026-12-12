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
