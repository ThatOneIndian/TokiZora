import Observation
import TokizoraCoreKit
import UIKit

/// The account, and whether and how this calendar syncs with it. One for the whole app.
@MainActor @Observable
final class CloudSync {
    /// Nil while signed out.
    private(set) var user: Account.User?
    private(set) var phase = SyncPhase.idle
    /// When this phone last had everything.
    private var syncedMs: Int64?
    /// Signing in, out or up is on its way.
    private(set) var isBusy = false
    /// The answer to the last of those.
    var said: Said?

    struct Said: Equatable { var text: String, isError = false }

    @ObservationIgnored private let store: CalendarStore
    @ObservationIgnored private let account: Account
    @ObservationIgnored private let server: CloudServer
    @ObservationIgnored private let clock: SyncRunner.Clock
    @ObservationIgnored private var runner: SyncRunner?
    @ObservationIgnored private var runsFor: String?
    @ObservationIgnored private var isListening = false
    @ObservationIgnored private var extraTime = UIBackgroundTaskIdentifier.invalid

    init(store: CalendarStore, account: Account, server: CloudServer? = nil, clock: SyncRunner.Clock = .init()) {
        (self.store, self.account, self.clock) = (store, account, clock)
        self.server = server ?? SupabaseServer(account: account)
        user = account.user
        account.onChange = { [weak self] in
            guard let self else { return }
            user = self.account.user
            follow()
        }
        store.onSaved = { [weak self] in self?.edited() }
        follow()
    }

    /// This calendar syncs with the account that is signed in.
    var isOn: Bool { user != nil && user?.id == store.cloud.userId }
    /// It was syncing and the server ended the session.
    var isCutOff: Bool { user == nil && store.cloud.userId != nil }
    /// Edits that did not reach the account yet.
    var waiting: Int { isOn ? store.cloud.pendingCount : 0 }

    func turnOn() {
        guard let user else { return }
        store.link(user.id)
        follow()
    }

    /// The calendar stays here and on the server; they go separate ways.
    func turnOff() {
        store.link(nil)
        follow()
    }

    func syncNow() { runner?.sync() }

    private func edited() {
        follow()
        runner?.edited()
    }

    /// The app is on screen.
    func listen() {
        isListening = true
        follow()
        runner?.listen()
    }

    /// The app left the screen. iOS stops it in a moment, so ask for the seconds an edit needs to go out.
    func stopListening() {
        guard isListening else { return }
        isListening = false
        runner?.stopListening()
        guard waiting > 0, extraTime == .invalid else { return }
        extraTime = UIApplication.shared.beginBackgroundTask(withName: "sync") { [weak self] in
            MainActor.assumeIsolated { self?.endExtraTime() }
        }
        Task {
            for _ in 0..<20 where waiting > 0 { try? await Task.sleep(for: .seconds(1)) }
            endExtraTime()
        }
    }

    private func endExtraTime() {
        guard extraTime != .invalid else { return }
        UIApplication.shared.endBackgroundTask(extraTime)
        extraTime = .invalid
    }

    /// Runs exactly while the sync is on.
    private func follow() {
        let wanted = isOn ? user?.id : nil
        guard wanted != runsFor else { return }
        runner?.stop()
        runsFor = wanted
        (phase, syncedMs) = (.idle, nil)
        runner = wanted == nil ? nil : SyncRunner(server: server, calendar: store, clock: clock) { [weak self] phase, at in
            self?.phase = phase
            self?.syncedMs = at
        }
        if isListening { runner?.listen() }
    }

    // MARK: The account

    func signIn(_ email: String, _ password: String) {
        act {
            try await self.account.signIn(email, password)
            return nil
        }
    }

    func signUp(_ email: String, _ password: String) {
        act { try await self.account.signUp(email, password) ? nil : "Open the link we sent to \(email), then sign in here." }
    }

    func sendReset(_ email: String) {
        act {
            try await self.account.sendReset(email)
            return "If \(email) has an account, a link to choose a new password is on its way."
        }
    }

    /// `browser` shows the page and answers with the link it ended at, or nil when it was closed.
    func signInWithGoogle(_ browser: @escaping @MainActor (URL) async throws -> URL?) {
        act {
            let page = Account.googlePage()
            guard let link = try await browser(page.url) else { return nil }
            try await self.account.finishGoogle(link, verifier: page.verifier)
            return nil
        }
    }

    func signInWithApple(token: Data?, nonce: String) {
        act {
            try await self.account.signInWithApple(token: token, nonce: nonce)
            return nil
        }
    }

    /// `clear` also takes the calendar off this phone.
    func signOut(clear: Bool) {
        act {
            // First, or an empty calendar would look like everything was deleted here.
            self.turnOff()
            if !clear || self.store.clear() { await self.account.signOut() }
            return nil
        }
    }

    func deleteAccount() {
        act {
            try await self.account.delete()
            self.store.link(nil)
            return "Your account is deleted. The calendar is still on this device."
        }
    }

    private func act(_ body: @escaping @MainActor () async throws -> String?) {
        guard !isBusy else { return }
        isBusy = true
        said = nil
        Task {
            do { said = try await body().map { Said(text: $0) } } catch {
                said = Said(text: (error as? CloudError)?.text ?? "That didn’t work. Try again in a moment.", isError: true)
            }
            isBusy = false
        }
    }

    // MARK: Words

    /// A word or two for the row in Settings.
    var summary: String {
        if isCutOff { return "Signed out" }
        guard isOn else { return "Off" }
        let conflicts = store.cloud.conflicts.count
        return conflicts > 0 ? "\(conflicts) to choose" : "On"
    }

    /// One line on how it is doing.
    var line: String {
        let synced = syncedMs.map { Backups.stamp(Date(timeIntervalSince1970: Double($0) / 1000), zone: store.settings.viewZone, clock: store.locale) }
        return Self.line(phase, waiting: waiting, synced: synced)
    }

    nonisolated static func line(_ phase: SyncPhase, waiting: Int, synced: String?) -> String {
        let changes = waiting == 1 ? "1 change" : "\(waiting) changes"
        let rest = waiting > 0 ? " \(changes) waiting." : ""
        switch phase {
        case .syncing: return "Syncing…"
        case .offline: return "Offline." + (rest.isEmpty ? " Everything here is sent." : rest)
        case .failed: return "Sync isn’t working right now. It tries again by itself.\(rest)"
        case .idle: return waiting > 0 ? "Sending \(changes) in a moment" : synced.map { "Up to date · \($0)" } ?? "Starting…"
        }
    }
}
