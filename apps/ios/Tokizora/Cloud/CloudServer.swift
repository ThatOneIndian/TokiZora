import Foundation

struct CloudError: LocalizedError, Equatable {
    var text: String
    /// There was no answer at all.
    var isOffline = false
    var errorDescription: String? { text }
}

/// Records as the engine and the server write them (JSON objects); nothing here looks inside.
typealias CloudRecords = [[String: Any]]

/// What the sync needs from a server.
@MainActor
protocol CloudServer: AnyObject {
    /// Records above `cursor`, lowest revision first, at most `cloudPageSize`.
    func pull(after cursor: Int64) async throws -> CloudRecords
    /// Answers with the changes it took.
    func push(_ changes: CloudRecords) async throws -> CloudRecords
    /// Calls `onNews` when the account changed (with its revision, if known) until its task is cancelled.
    func listen(_ onNews: @escaping @MainActor (Int64?) -> Void) async
}

let cloudPageSize = 500
