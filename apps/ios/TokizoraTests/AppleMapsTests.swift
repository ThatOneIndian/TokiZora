import XCTest
import TokizoraCoreKit
@testable import Tokizora

/// Counts what is asked, and how many at once.
private actor Tally {
    var calls: [String] = []
    var running = 0
    var most = 0
    func start(_ id: String) { calls.append(id); running += 1; most = max(most, running) }
    func end() { running -= 1 }
}

private struct Recording: TravelEstimator {
    let tally: Tally
    var failing: Set<String> = []
    var throttled: Set<String> = []
    func minutes(for request: TravelRequest) async throws -> Int {
        await tally.start(request.itemId)
        try? await Task.sleep(for: .milliseconds(20))
        await tally.end()
        if throttled.contains(request.itemId) { throw TravelLookup.Failure.throttled }
        if failing.contains(request.itemId) { throw TravelLookup.Failure.failed }
        return 31
    }
}

@MainActor
final class AppleMapsTests: XCTestCase {
    private func request(_ id: String, mode: TravelMode = .driving, origin: String? = "Home") -> TravelRequest {
        var json: [String: Any] = ["itemId": id, "destination": "Office", "originLabel": "From home", "mode": mode.rawValue,
                                   "arriveByUtc": "2026-12-15T09:00:00Z", "inputFingerprint": "fp-\(id)"]
        json["originAddress"] = origin
        return try! JSONDecoder().decode(TravelRequest.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testAtMostThreeAreAskedAtOnceAndAnswersSayAppleMapKit() async {
        let tally = Tally()
        let lookup = TravelLookup(estimator: Recording(tally: tally))
        let answers = await lookup.answers(for: (1...8).map { request("e\($0)") })
        XCTAssertEqual(answers.count, 8)
        XCTAssertEqual(Set(answers.map(\.provider)), ["apple_mapkit"])
        XCTAssertEqual(answers[0].minutes, 31)
        let most = await tally.most
        XCTAssertLessThanOrEqual(most, 3)
    }

    func testCyclingAndUnknownStartsAreNotAskedAndFailuresAreRememberedByFingerprint() async {
        let tally = Tally()
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let lookup = TravelLookup(estimator: Recording(tally: tally, failing: ["bad"]))
        lookup.now = { clock }
        _ = await lookup.answers(for: [request("bike", mode: .cycling), request("nowhere", origin: nil), request("bad"), request("good")])
        var calls = await tally.calls
        XCTAssertEqual(Set(calls), ["bad", "good"])
        _ = await lookup.answers(for: [request("bad"), request("good")])
        calls = await tally.calls
        XCTAssertEqual(calls.filter { $0 == "bad" }.count, 1, "not tried again for a while")
        clock.addTimeInterval(601)
        _ = await lookup.answers(for: [request("bad")])
        calls = await tally.calls
        XCTAssertEqual(calls.filter { $0 == "bad" }.count, 2)
    }

    func testAfterBeingToldToSlowDownItWaits() async {
        let tally = Tally()
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let lookup = TravelLookup(estimator: Recording(tally: tally, throttled: ["slow"]))
        lookup.now = { clock }
        lookup.maxAtOnce = 1
        let first = await lookup.answers(for: [request("slow"), request("after")])
        XCTAssertTrue(first.isEmpty)
        var calls = await tally.calls
        XCTAssertEqual(calls, ["slow"], "nothing else is tried")
        _ = await lookup.answers(for: [request("after")])
        calls = await tally.calls
        XCTAssertEqual(calls, ["slow"], "still waiting")
        clock.addTimeInterval(61)
        let later = await lookup.answers(for: [request("after")])
        XCTAssertEqual(later.count, 1)
    }

    func testTheEngineGetsAppleAnswersOnlyWhenItIsOnAndDemoOnesOtherwise() async throws {
        let store = CalendarStore(settings: { let s = AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!); s.fixedZone = "UTC"; return s }(),
                                  file: SnapshotFile(url: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")), locale: { DeviceLocale() })
        var settings = TravelSettings()
        settings.enabled = true
        settings.homeAddress = "Home"
        XCTAssertTrue(store.setTravel(settings))
        var lunch = CalendarItem(id: "Lunch", title: "Lunch", timeMode: .fixedUtc(startUtc: "\(CivilTime.addDays(store.today, 1))T12:00:00Z", endUtc: "\(CivilTime.addDays(store.today, 1))T13:00:00Z"))
        lunch.location = "Office"
        var draft = ItemDraft(item: lunch, isNew: true, viewZone: store.settings.viewZone)
        draft.travel = TravelPlan(mode: .walking)
        XCTAssertTrue(store.save(draft.build(), travel: draft.travelChange))
        XCTAssertEqual(store.travel.plans["Lunch"]?.estimate?.provider, "mock", "off: today's demo estimates")
        // Turned on, even the demo estimate is asked for again.
        store.settings.useAppleMaps = true
        store.lookup = TravelLookup(estimator: FakeTravelEstimator(minutes: 23))
        store.selectedDay = CivilTime.addDays(store.today, 1)
        await store.lookUpTravel()
        let estimate = try XCTUnwrap(store.travel.plans["Lunch"]?.estimate)
        XCTAssertEqual([estimate.provider, "\(estimate.minutes)"], ["apple_mapkit", "23"])
    }
}
