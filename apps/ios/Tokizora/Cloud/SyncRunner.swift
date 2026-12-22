import Foundation
import TokizoraCoreKit

/// The engine's side of the sync; each call that changes something also saves.
@MainActor
protocol SyncedCalendar: AnyObject {
    func cloudCursor() throws -> Int64
    func cloudApply(_ records: CloudRecords, cursor: Int64) throws
    func cloudPush(nowMs: Int64) throws -> CloudPush
    func cloudPushed(sent: CloudRecords, taken: CloudRecords) throws
}

enum SyncPhase: Equatable { case idle, syncing, offline, failed }

/// Carries records between the engine and the server (docs/SYNC.md section 11). The engine decides what
/// to send and how to merge; this only runs the round trips, one at a time, and tries again later.
@MainActor
final class SyncRunner {
    /// Time, so that tests do not have to wait for it.
    struct Clock {
        var nowMs: @MainActor () -> Int64 = { Int64(Date.now.timeIntervalSince1970 * 1000) }
        var sleep: @MainActor (_ ms: Int64) async throws -> Void = { try await Task.sleep(for: .milliseconds($0)) }
    }

    private enum Again { case edited, sync }

    private let server: CloudServer
    private let calendar: SyncedCalendar
    private let clock: Clock
    /// The time is when this phone last had everything.
    private let onState: (SyncPhase, Int64?) -> Void
    private var running: Task<Void, Never>?
    private var again: Again?
    private var timer: Task<Void, Never>?
    private var listener: Task<Void, Never>?
    private var isStopped = false
    private var failures = 0
    private var cursor: Int64 = 0
    private var syncedMs: Int64?

    init(server: CloudServer, calendar: SyncedCalendar, clock: Clock = Clock(), onState: @escaping (SyncPhase, Int64?) -> Void) {
        (self.server, self.calendar, self.clock, self.onState) = (server, calendar, clock, onState)
    }

    /// The app is on screen: hears of changes at once.
    func listen() {
        guard !isStopped, listener == nil else { return }
        listener = Task { [weak self, server] in
            await server.listen { revision in
                guard let self else { return }
                // Our own push is news too; it was counted already.
                if revision.map({ $0 > self.cursor }) ?? true { self.sync() }
            }
        }
        sync()
    }

    /// The app left the screen. What was just edited is still sent.
    func stopListening() {
        listener?.cancel()
        listener = nil
    }

    func stop() {
        isStopped = true
        stopListening()
        timer?.cancel()
        running?.cancel()
    }

    /// Something may have been edited here: syncs once the edit can no longer be undone by the toast.
    func edited() {
        guard !isStopped else { return }
        guard running == nil else {
            again = again ?? .edited
            return
        }
        guard let push = try? calendar.cloudPush(nowMs: clock.nowMs()) else { return }
        if let notBefore = push.notBeforeMs { later(notBefore - clock.nowMs()) }
        else if !push.changes.isEmpty, failures == 0 { sync() }
    }

    /// Fetches and sends everything. Asked for while running, it runs once more afterwards.
    func sync() {
        guard !isStopped else { return }
        guard running == nil else {
            again = .sync
            return
        }
        timer?.cancel()
        running = Task {
            await run()
            running = nil
            let next = again
            again = nil
            // After a failure the next try is already planned.
            guard failures == 0 else { return }
            switch next {
            case .sync: sync()
            case .edited: edited()
            case nil: break
            }
        }
    }

    private func later(_ ms: Int64) {
        guard !isStopped else { return }
        timer?.cancel()
        timer = Task { [weak self, clock] in
            try? await clock.sleep(max(ms, 0) + 25)
            guard !Task.isCancelled else { return }
            self?.sync()
        }
    }

    private func run() async {
        onState(.syncing, syncedMs)
        var phase = SyncPhase.idle
        do {
            try await roundTrips()
            failures = 0
            syncedMs = clock.nowMs()
        } catch { phase = (error as? CloudError)?.isOffline == true ? .offline : .failed }
        // Signed out on the way.
        guard !isStopped else { return }
        if phase != .idle {
            failures += 1
            later(min(Self.retryFirstMs << Int64(min(failures - 1, 10)), Self.retryMaxMs))
        }
        onState(phase, syncedMs)
    }

    private func roundTrips() async throws {
        for round in 0..<Self.maxRounds {
            let isNew = try await pull()
            if try await push() { return }
            if round > 0, !isNew { break }
        }
        throw CloudError(text: "the server refused some changes")
    }

    /// True when something new came.
    private func pull() async throws -> Bool {
        cursor = try calendar.cloudCursor()
        var isNew = false
        while true {
            let records = try await server.pull(after: cursor)
            try goOn()
            guard let last = records.last else { return isNew }
            isNew = true
            let revision = try Self.revision(last)
            try calendar.cloudApply(records, cursor: revision)
            cursor = revision
            if records.count < cloudPageSize { return true }
        }
    }

    /// False when the server refused something: it has newer records.
    private func push() async throws -> Bool {
        while true {
            let push = try calendar.cloudPush(nowMs: clock.nowMs())
            if let notBefore = push.notBeforeMs {
                later(notBefore - clock.nowMs())
                return true
            }
            if push.changes.isEmpty { return true }
            let taken = try await server.push(push.changes)
            try goOn()
            try calendar.cloudPushed(sent: push.changes, taken: taken)
            try skipOwn(taken)
            if taken.isEmpty || !push.hasMore && taken.count < push.changes.count { return false }
        }
    }

    /// After every wait: the sync may have been turned off, and the calendar may even be another one now.
    private func goOn() throws { if isStopped { throw CancellationError() } }

    /// Nobody else wrote in between, so there is no need to fetch our own records back.
    private func skipOwn(_ taken: CloudRecords) throws {
        let revisions = try taken.map(Self.revision).sorted()
        guard let last = revisions.last, revisions == Array((cursor + 1)...(cursor + Int64(revisions.count))) else { return }
        try calendar.cloudApply([], cursor: last)
        cursor = last
    }

    private static func revision(_ record: [String: Any]) throws -> Int64 {
        guard let revision = (record["revision"] as? NSNumber)?.int64Value else { throw CloudError(text: "a record without a revision") }
        return revision
    }

    /// Pull and push again after another device got in between. More means something is wrong.
    private static let maxRounds = 8
    private static let retryFirstMs: Int64 = 5_000
    private static let retryMaxMs: Int64 = 300_000
}
