import Foundation

// Account sync, as in crates/tokizora-core/src/cloud.rs. Records stay JSON objects: only the engine reads them.

public struct CloudStatus: Decodable, Equatable, Sendable {
    /// The account this calendar syncs with; nil when it stays on the phone.
    public var userId: String?
    public var cursor: Int64 = 0
    public var pendingCount = 0
    public var conflicts: [CloudConflict] = []
    public init() {}
}

/// Changed here and elsewhere in ways that could not be combined; `mine` waits for the user's word.
public struct CloudConflict: Decodable, Equatable, Identifiable, Sendable {
    public var itemId: String
    public var mine: CalendarItem
    public var atMs: Int64
    public var id: String { itemId }
}

public struct CloudPush {
    public var changes: [[String: Any]]
    public var hasMore: Bool
    /// Nothing yet: the last edit may still be undone. Ask again then.
    public var notBeforeMs: Int64?
}

public struct CloudApplied {
    public var changed: Bool
    public var conflictIds: [String]
}

public enum CloudKeep: String, Sendable { case mine, theirs, both }

extension Engine {
    public func cloudStatus() throws -> CloudStatus {
        try JSONDecoder().decode(CloudStatus.self, from: dispatch(["method": "cloudStatus"]))
    }

    public func cloudLink(_ userId: String) throws { _ = try dispatch(["method": "cloudLink", "userId": userId]) }
    public func cloudUnlink() throws { _ = try dispatch(["method": "cloudUnlink"]) }

    public func cloudApply(_ records: [[String: Any]], cursor: Int64) throws -> CloudApplied {
        let answer = try fields(["method": "cloudApply", "records": records, "cursor": cursor])
        return CloudApplied(changed: answer["changed"] as? Bool ?? false, conflictIds: answer["conflictIds"] as? [String] ?? [])
    }

    public func cloudPush(nowMs: Int64) throws -> CloudPush {
        let answer = try fields(["method": "cloudPush"], nowMs: nowMs)
        return CloudPush(changes: answer["changes"] as? [[String: Any]] ?? [], hasMore: answer["hasMore"] as? Bool ?? false,
                         notBeforeMs: (answer["notBeforeMs"] as? NSNumber)?.int64Value)
    }

    public func cloudPushed(sent: [[String: Any]], taken: [[String: Any]]) throws {
        _ = try dispatch(["method": "cloudPushed", "sent": sent, "taken": taken])
    }

    /// Nil when the other version stays: nothing to undo.
    public func cloudResolve(_ itemId: String, keep: CloudKeep) throws -> MutationResult? {
        let answer = try dispatch(["method": "cloudResolve", "itemId": itemId, "keep": keep.rawValue, "newId": Self.newId()])
        return try JSONDecoder().decode(MutationResult?.self, from: answer)
    }

    private func fields(_ request: [String: Any], nowMs: Int64? = nil) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: dispatch(request, nowMs: nowMs)) as? [String: Any] ?? [:]
    }

    private func dispatch(_ request: [String: Any], nowMs: Int64? = nil) throws -> Data {
        let json = String(decoding: try JSONSerialization.data(withJSONObject: request), as: UTF8.self)
        return Data(try dispatch(json, nowMs: nowMs).utf8)
    }
}
