import CoreLocation
import MapKit
import TokizoraCoreKit

/// How long a trip takes. Behind a protocol so that tests use a fake and never reach Apple.
protocol TravelEstimator: Sendable {
    /// Minutes for the trip, or throws `TravelLookup.Failure`.
    func minutes(for request: TravelRequest) async throws -> Int
}

/// Apple Maps on the device: no key and no location permission, since the start is an address of the user's own.
struct MapKitEstimator: TravelEstimator {
    func minutes(for request: TravelRequest) async throws -> Int {
        guard let from = request.originAddress else { throw TravelLookup.Failure.failed }
        let transport: MKDirectionsTransportType
        switch request.mode {
        case .driving: transport = .automobile
        case .transit: transport = .transit
        case .walking: transport = .walking
        case .cycling: throw TravelLookup.Failure.unsupported
        }
        do {
            async let start = Self.place(from), end = Self.place(request.destination)
            let directions = MKDirections.Request()
            (directions.source, directions.destination) = try await (start, end)
            directions.transportType = transport
            directions.arrivalDate = CivilTime.parseInstant(request.arriveByUtc)
            let eta = try await MKDirections(request: directions).calculateETA()
            return max(1, Int((eta.expectedTravelTime / 60).rounded(.up)))
        } catch let error as MKError where error.code == .loadingThrottled {
            throw TravelLookup.Failure.throttled
        } catch let failure as TravelLookup.Failure {
            throw failure
        } catch {
            throw TravelLookup.Failure.failed
        }
    }

    private static func place(_ address: String) async throws -> MKMapItem {
        let search = MKLocalSearch.Request()
        search.naturalLanguageQuery = address
        guard let item = try await MKLocalSearch(request: search).start().mapItems.first else { throw TravelLookup.Failure.failed }
        return item
    }
}

/// Stands in for Apple Maps in every test run.
struct FakeTravelEstimator: TravelEstimator {
    var minutes = 17
    func minutes(for request: TravelRequest) async throws -> Int { minutes }
}

/// Asks the estimator for what the engine wants to know, gently: a few at a time, nothing for a while after Apple says
/// slow down, and a failed trip is not tried again for a while.
@MainActor
final class TravelLookup {
    enum Failure: Error { case unsupported, throttled, failed }

    static let provider = "apple_mapkit"
    var estimator: TravelEstimator
    var maxAtOnce = 3
    var backoff: TimeInterval = 60
    var memory: TimeInterval = 600
    var now: () -> Date = { .now }
    private var failed: [String: Date] = [:]
    private var pausedUntil: Date?

    /// Tests, and any run started with `-uiTesting`, never reach Apple.
    static var standard: TravelLookup {
        let isTest = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil || CommandLine.arguments.contains("-uiTesting")
        return TravelLookup(estimator: isTest ? FakeTravelEstimator() : MapKitEstimator())
    }

    init(estimator: TravelEstimator) { self.estimator = estimator }

    func answers(for requests: [TravelRequest]) async -> [TravelAnswer] {
        var answers: [TravelAnswer] = []
        let todo = requests.filter { request in
            guard request.originAddress != nil, request.mode != .cycling else { return false }
            return failed[request.inputFingerprint].map { $0 <= now() } ?? true
        }
        var index = 0
        while index < todo.count {
            if let pausedUntil, pausedUntil > now() { break }
            let batch = Array(todo[index..<min(index + maxAtOnce, todo.count)])
            index += batch.count
            let estimator = estimator
            let results = await withTaskGroup(of: (TravelRequest, Result<Int, Failure>).self) { group in
                for request in batch {
                    group.addTask {
                        do { return (request, .success(try await estimator.minutes(for: request))) }
                        catch { return (request, .failure(error as? Failure ?? .failed)) }
                    }
                }
                return await group.reduce(into: []) { $0.append($1) }
            }
            for (request, result) in results {
                switch result {
                case let .success(minutes): answers.append(TravelAnswer(request, minutes: minutes, provider: Self.provider, at: now()))
                case .failure(.throttled): pausedUntil = now().addingTimeInterval(backoff)
                case .failure: failed[request.inputFingerprint] = now().addingTimeInterval(memory)
                }
            }
        }
        return answers
    }
}
