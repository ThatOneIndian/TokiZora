import CryptoKit
import XCTest
import TokizoraCoreKit
@testable import Tokizora

/// Behaves like `sync_push` and the two tables of the account sync migration, for one account.
@MainActor
private final class FakeCloud: CloudServer {
    var records: [String: [String: Any]] = [:]
    var revision: Int64 = 0
    var isOffline = false
    var pulls = 0
    var pushes = 0
    var refuses = Set<String>()
    private var listeners: [@MainActor (Int64?) -> Void] = []

    @discardableResult
    func put(_ kind: String, _ id: String, _ body: Any) -> [String: Any] {
        revision += 1
        let record: [String: Any] = ["kind": kind, "id": id, "revision": revision, "body": body]
        records["\(kind)/\(id)"] = record
        return record
    }

    func body(_ id: String) -> [String: Any]? { records["item/\(id)"]?["body"] as? [String: Any] }
    func title(_ id: String) -> String? { body(id)?["title"] as? String }
    private func revision(of record: [String: Any]) -> Int64 { (record["revision"] as! NSNumber).int64Value }

    func pull(after cursor: Int64) async throws -> CloudRecords {
        pulls += 1
        try reach()
        return Array(records.values.filter { revision(of: $0) > cursor }.sorted { revision(of: $0) < revision(of: $1) }.prefix(cloudPageSize))
    }

    func push(_ changes: CloudRecords) async throws -> CloudRecords {
        pushes += 1
        try reach()
        let taken = changes.compactMap { change -> [String: Any]? in
            let (kind, id) = (change["kind"] as! String, change["id"] as! String)
            let old = records["\(kind)/\(id)"]
            let now = old.map { $0["body"] is NSNull ? 0 : revision(of: $0) } ?? 0
            let body = change["body"] ?? NSNull()
            let isKnown = now == (change["baseRevision"] as! NSNumber).int64Value || (body is NSNull && now == 0)
            guard isKnown, !refuses.contains(id) else { return nil }
            var receipt = put(kind, id, body)
            receipt["body"] = nil
            return receipt
        }
        listeners.forEach { $0(revision) }
        return taken
    }

    func listen(_ onNews: @escaping @MainActor (Int64?) -> Void) async { listeners.append(onNews) }

    private func reach() throws { if isOffline { throw CloudError(text: "no answer", isOffline: true) } }
}

/// Time that passes when it is told to. The engine stamps edits with the real time, so it starts there.
@MainActor
private final class TestTime {
    private var passed: Int64 = 0
    private var sleepers: [(until: Int64, wake: UnsafeContinuation<Void, Never>)] = []

    var clock: SyncRunner.Clock {
        SyncRunner.Clock(nowMs: { Int64(Date.now.timeIntervalSince1970 * 1000) + self.passed }, sleep: { ms in
            await withUnsafeContinuation { self.sleepers.append((self.passed + ms, $0)) }
        })
    }

    /// Lets everything already under way finish.
    func settle() async { for _ in 0..<200 { await Task.yield() } }

    func pass(_ ms: Int64) async {
        let end = passed + ms
        await settle()
        while let next = sleepers.indices.min(by: { sleepers[$0].until < sleepers[$1].until }), sleepers[next].until <= end {
            let sleeper = sleepers.remove(at: next)
            passed = max(passed, sleeper.until)
            sleeper.wake.resume()
            await settle()
        }
        passed = end
    }
}

private func session(id: String = "user-1", access: String = "a1", refresh: String = "r1") -> [String: Any] {
    ["access_token": access, "refresh_token": refresh, "expires_in": 3600, "user": ["id": id, "email": "me@example.com"]]
}

@MainActor
final class CloudTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = .temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    @MainActor
    private final class Phone {
        let store: CalendarStore
        let sync: CloudSync
        let file: SnapshotFile
        private let cloud: FakeCloud
        private let time: TestTime

        init(_ cloud: FakeCloud, _ time: TestTime, file: SnapshotFile) {
            (self.cloud, self.time, self.file) = (cloud, time, file)
            store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: file, locale: { DeviceLocale() })
            let account = Account(secrets: MemorySecrets(), http: { _, _, _ in HttpAnswer(status: 200, body: session()) })
            sync = CloudSync(store: store, account: account, server: cloud, clock: time.clock)
        }

        func signIn(turnOn: Bool = true) async -> Phone {
            sync.signIn("me@example.com", "secret")
            await time.settle()
            sync.listen()
            if turnOn { sync.turnOn() }
            await time.settle()
            return self
        }

        func again() -> Phone { Phone(cloud, time, file: file) }
        var titles: [String] { store.unscheduled.map(\.title).sorted() }

        func retitle(_ id: String, _ title: String) {
            var item = store.stored(id)!
            item.title = title
            _ = store.save(item)
        }
    }

    private func phone(_ cloud: FakeCloud, _ time: TestTime) -> Phone {
        Phone(cloud, time, file: SnapshotFile(url: folder.appending(path: UUID().uuidString).appending(path: "tokizora.json")))
    }

    private func task(_ id: String, _ title: String) -> CalendarItem { CalendarItem(id: id, kind: .task, title: title) }

    func testAnEditReachesTheOtherPhoneOnceItCanNoLongerBeUndone() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        let (a, b) = (await phone(cloud, time).signIn(), await phone(cloud, time).signIn())
        XCTAssertTrue(a.store.save(task("t1", "Buy rice")))
        await time.pass(3_000)
        XCTAssertEqual(cloud.pushes, 0)
        XCTAssertEqual(a.sync.line, "Sending 1 change in a moment")
        await time.pass(3_000)
        XCTAssertEqual(b.titles, ["Buy rice"])
        XCTAssertEqual(a.sync.phase, .idle)
        XCTAssertEqual(a.sync.waiting, 0)
        // Its own records are not fetched back.
        let pulls = cloud.pulls
        await time.pass(60_000)
        XCTAssertEqual(cloud.pulls, pulls)
    }

    func testNothingIsSentBeforeTheSwitchIsOnOrAfterItIsOff() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        let phone = await phone(cloud, time).signIn(turnOn: false)
        XCTAssertTrue(phone.store.save(task("t1", "Private")))
        await time.pass(6_000)
        XCTAssertEqual(cloud.pulls + cloud.pushes, 0)
        phone.sync.turnOn()
        await time.pass(6_000)
        XCTAssertEqual(cloud.title("t1"), "Private")
        phone.sync.turnOff()
        let pushes = cloud.pushes
        XCTAssertTrue(phone.store.save(task("t2", "Later")))
        await time.pass(6_000)
        XCTAssertEqual(cloud.pushes, pushes)
        XCTAssertEqual(phone.titles, ["Later", "Private"])
    }

    func testAnUndoneEditIsNeverSent() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        let phone = await phone(cloud, time).signIn()
        XCTAssertTrue(phone.store.save(task("t1", "Oops")))
        phone.store.undo()
        await time.pass(6_000)
        XCTAssertEqual(cloud.pushes, 0)
    }

    func testEditsMadeOfflineSurviveARestartAndAreSentLater() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        let phone = await phone(cloud, time).signIn()
        cloud.isOffline = true
        XCTAssertTrue(phone.store.save(task("t1", "On the train")))
        await time.pass(6_000)
        XCTAssertEqual(phone.sync.phase, .offline)
        XCTAssertEqual(phone.sync.line, "Offline. 1 change waiting.")
        let again = await phone.again().signIn(turnOn: false)
        XCTAssertTrue(again.sync.isOn)
        cloud.isOffline = false
        await time.pass(400_000)
        XCTAssertEqual(cloud.title("t1"), "On the train")
        XCTAssertEqual(again.sync.phase, .idle)
    }

    /// Two phones that changed the same title while neither could hear of the other; the late one is told.
    private func clash(_ cloud: FakeCloud, _ time: TestTime) async -> (late: Phone, other: Phone)? {
        let (a, b) = (await phone(cloud, time).signIn(), await phone(cloud, time).signIn())
        _ = a.store.save(task("t1", "Dinner"))
        await time.pass(6_000)
        cloud.isOffline = true
        a.retitle("t1", "Breakfast")
        b.retitle("t1", "Lunch")
        await time.pass(6_000)
        cloud.isOffline = false
        await time.pass(400_000)
        return a.store.cloud.conflicts.isEmpty ? (b.store.cloud.conflicts.isEmpty ? nil : (b, a)) : (a, b)
    }

    func testAClashWaitsForAChoice() async throws {
        let (cloud, time) = (FakeCloud(), TestTime())
        let found = await clash(cloud, time)
        let (late, other) = try XCTUnwrap(found)
        XCTAssertEqual(late.sync.summary, "1 to choose")
        let conflict = try XCTUnwrap(late.store.cloud.conflicts.first)
        let lines = conflict.lines(late.store.stored("t1"), zone: CivilTime.utc, DeviceLocale())
        XCTAssertEqual(lines.map(\.label), ["Title"])
        XCTAssertEqual(Set(lines.flatMap { [$0.mine, $0.theirs] }), ["Breakfast", "Lunch"])
        XCTAssertEqual(conflict.lines(nil, zone: CivilTime.utc, DeviceLocale()), [ConflictLine(label: "Item", mine: "No date yet", theirs: "Deleted")])
        late.store.resolve(conflict, keep: .mine)
        await time.pass(6_000)
        XCTAssertEqual(late.titles, [lines[0].mine])
        XCTAssertEqual(other.titles, [lines[0].mine])
        XCTAssertTrue(late.store.cloud.conflicts.isEmpty)
    }

    func testKeepingTheOtherVersionIsRememberedOverARestart() async throws {
        let (cloud, time) = (FakeCloud(), TestTime())
        let found = await clash(cloud, time)
        let late = try XCTUnwrap(found).late
        let theirs = late.titles
        late.store.resolve(try XCTUnwrap(late.store.cloud.conflicts.first), keep: .theirs)
        XCTAssertEqual(late.again().titles, theirs)
        XCTAssertTrue(late.again().store.cloud.conflicts.isEmpty)
    }

    func testARefusedRecordDoesNotHoldUpTheOthersAndIsTriedEverMoreSlowly() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        cloud.refuses = ["bad"]
        let phone = await phone(cloud, time).signIn()
        XCTAssertTrue(phone.store.save(task("bad", "Bad")))
        XCTAssertTrue(phone.store.save(task("good", "Good")))
        await time.pass(6_000)
        XCTAssertEqual(cloud.title("good"), "Good")
        XCTAssertEqual(phone.sync.phase, .failed)
        let pushes = cloud.pushes
        await time.pass(600_000)
        XCTAssertLessThan(cloud.pushes - pushes, 30)
        cloud.refuses = []
        await time.pass(301_000)
        XCTAssertEqual(phone.sync.phase, .idle)
    }

    func testABigCalendarComesInPages() async throws {
        let (cloud, time) = (FakeCloud(), TestTime())
        let first = await phone(cloud, time).signIn()
        XCTAssertTrue(first.store.save(task("t", "N")))
        await time.pass(6_000)
        let body = try XCTUnwrap(cloud.body("t"))
        for i in 0..<1_200 { cloud.put("item", "n\(i)", body.merging(["id": "n\(i)"]) { $1 }) }
        cloud.pulls = 0
        let second = await phone(cloud, time).signIn()
        XCTAssertEqual(second.titles.count, 1_201)
        XCTAssertEqual(cloud.pulls, 3)
    }

    func testSigningOutCanTakeTheCalendarOffThePhoneButNeverOffTheServer() async {
        let (cloud, time) = (FakeCloud(), TestTime())
        let phone = await phone(cloud, time).signIn()
        XCTAssertTrue(phone.store.save(task("t1", "Dinner")))
        await time.pass(6_000)
        phone.sync.signOut(clear: true)
        await time.pass(6_000)
        XCTAssertNil(phone.sync.user)
        XCTAssertEqual(phone.sync.summary, "Off")
        XCTAssertEqual(phone.titles, [])
        XCTAssertEqual(phone.again().titles, [])
        XCTAssertEqual(cloud.title("t1"), "Dinner")
    }

    // MARK: The account

    @MainActor
    private final class Answers {
        private var answers: [HttpAnswer?]
        private(set) var asked: [(path: String, body: [String: Any]?, token: String?)] = []
        init(_ answers: [HttpAnswer?]) { self.answers = answers }

        var http: Http {
            { path, body, token in
                self.asked.append((path, body, token))
                guard let answer = self.answers.removeFirst() else { throw URLError(.notConnectedToInternet) }
                return answer
            }
        }
    }

    private func ok(_ body: Any) -> HttpAnswer { HttpAnswer(status: 200, body: body) }

    private func refusal(_ body: () async throws -> Void) async -> CloudError? {
        do { try await body() } catch { return error as? CloudError }
        return nil
    }

    func testTheSessionIsKeptRenewedInTimeAndEndedWhenTheServerSaysSo() async throws {
        var now = Date(timeIntervalSince1970: 0)
        let secrets = MemorySecrets()
        let server = Answers([
            ok(session()), ok([Any]()), ok(session(access: "a2", refresh: "r2")), ok([Any]()), nil,
            HttpAnswer(status: 400, body: ["error_code": "refresh_token_not_found"]),
        ])
        try await Account(secrets: secrets, http: server.http, now: { now }).signIn("me@example.com", "secret")
        let account = Account(secrets: secrets, http: server.http, now: { now })
        XCTAssertEqual(account.user, .init(id: "user-1", email: "me@example.com"))
        let cloud = SupabaseServer(account: account)
        _ = try await cloud.pull(after: 7)
        XCTAssertEqual(server.asked[1].token, "a1")
        XCTAssertTrue(server.asked[1].path.contains("revision=gt.7"))
        now = Date(timeIntervalSince1970: 3_550)
        _ = try await cloud.push([])
        XCTAssertEqual(server.asked[2].body?["refresh_token"] as? String, "r1")
        XCTAssertEqual(server.asked[3].token, "a2")
        now = Date(timeIntervalSince1970: 9_000)
        let offline = await refusal { _ = try await cloud.pull(after: 7) }
        XCTAssertEqual(offline?.isOffline, true)
        XCTAssertNotNil(account.user)
        let ended = await refusal { _ = try await cloud.pull(after: 7) }
        XCTAssertEqual(ended?.isOffline, false)
        XCTAssertNil(account.user)
        XCTAssertNil(Account(secrets: secrets, http: server.http).user)
    }

    func testGoogleComesBackWithACodeOnlyThisPhoneCanUse() async throws {
        let server = Answers([ok(session())])
        let account = Account(secrets: MemorySecrets(), http: server.http)
        let page = Account.googlePage()
        let challenge = Data(SHA256.hash(data: Data(page.verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        XCTAssertTrue(page.url.absoluteString.contains("code_challenge=\(challenge)&"))
        XCTAssertTrue(page.url.absoluteString.contains("redirect_to=com.hoshizora.tokizora.app%3A%2F%2Fauth-callback"), page.url.absoluteString)
        let cancelled = await refusal { try await account.finishGoogle(URL(string: "\(Account.scheme)://auth-callback?error=x")!, verifier: page.verifier) }
        XCTAssertNotNil(cancelled)
        try await account.finishGoogle(URL(string: "\(Account.scheme)://auth-callback?code=abc")!, verifier: page.verifier)
        XCTAssertEqual(server.asked.count, 1)
        XCTAssertEqual(server.asked[0].body?["auth_code"] as? String, "abc")
        XCTAssertEqual(account.user?.id, "user-1")
    }

    func testAppleGetsTheHashAndTheServerTheWord() async throws {
        let server = Answers([ok(session())])
        let account = Account(secrets: MemorySecrets(), http: server.http)
        try await account.signInWithApple(token: Data("apple".utf8), nonce: "word")
        XCTAssertEqual(server.asked[0].body as? [String: String], ["provider": "apple", "id_token": "apple", "nonce": "word"])
        XCTAssertEqual(Account.hash("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    }

    func testSigningUpSaysWhatHappened() async throws {
        let server = Answers([
            ok(["id": "u", "identities": [["id": "x"]]]), ok(["id": "u", "identities": [Any]()]),
            HttpAnswer(status: 400, body: ["error_code": "weak_password"]), HttpAnswer(status: 500, body: NSNull()),
        ])
        let account = Account(secrets: MemorySecrets(), http: server.http)
        let isIn = try await account.signUp("me@example.com", "secret")
        XCTAssertFalse(isIn)
        for words in ["already", "8 characters", "Try again"] {
            let error = await refusal { _ = try await account.signUp("me@example.com", "secret") }
            XCTAssertEqual(error?.text.contains(words), true, error?.text ?? "nothing was thrown")
        }
        XCTAssertNil(account.user)
    }

    func testChangeFeedMessages() {
        XCTAssertEqual(SupabaseServer.news(#"{"event":"postgres_changes","payload":{"data":{"record":{"revision":12}}}}"#), .init(revision: 12))
        XCTAssertEqual(SupabaseServer.news(#"{"event":"system","payload":{"status":"ok"}}"#), .init(revision: nil))
        XCTAssertNil(SupabaseServer.news(#"{"event":"phx_reply","payload":{"status":"ok"}}"#))
        XCTAssertNil(SupabaseServer.news("not json"))
    }

    func testHowTheSyncIsDoing() {
        XCTAssertEqual(CloudSync.line(.offline, waiting: 0, synced: nil), "Offline. Everything here is sent.")
        XCTAssertEqual(CloudSync.line(.idle, waiting: 0, synced: "now"), "Up to date · now")
        XCTAssertEqual(CloudSync.line(.failed, waiting: 2, synced: nil), "Sync isn’t working right now. It tries again by itself. 2 changes waiting.")
    }
}
