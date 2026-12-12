import Foundation
import Observation

@MainActor @Observable
final class AppSettings {
    enum Appearance: String, CaseIterable, Identifiable {
        case yozora, asazora, system
        var id: Self { self }
        var label: String {
            switch self {
            case .yozora: "Yozora"
            case .asazora: "Asazora"
            case .system: "Match iPhone"
            }
        }
    }

    var appearance: Appearance { didSet { defaults.set(appearance.rawValue, forKey: "appearance") } }
    var quietHoursCollapsed: Bool { didSet { defaults.set(quietHoursCollapsed, forKey: "quietHoursCollapsed") } }
    /// `nil` follows the phone.
    var fixedZone: String? { didSet { defaults.set(fixedZone, forKey: "fixedZone") } }
    /// Second time zone shown next to the main one.
    var companionZone: String? { didSet { defaults.set(companionZone, forKey: "companionZone") } }
    private(set) var deviceZone = TimeZone.current

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        appearance = defaults.string(forKey: "appearance").flatMap(Appearance.init) ?? .yozora
        quietHoursCollapsed = defaults.object(forKey: "quietHoursCollapsed") as? Bool ?? true
        fixedZone = defaults.string(forKey: "fixedZone")
        companionZone = defaults.string(forKey: "companionZone")
    }

    var viewZone: TimeZone { fixedZone.flatMap(TimeZone.init(identifier:)) ?? deviceZone }
    var companion: TimeZone? { companionZone.flatMap(TimeZone.init(identifier:)).flatMap { $0.identifier == viewZone.identifier ? nil : $0 } }

    func refreshDeviceZone() {
        NSTimeZone.resetSystemTimeZone()
        deviceZone = TimeZone.current
    }

    static func cityName(_ zone: TimeZone) -> String {
        (zone.identifier.split(separator: "/").last.map(String.init) ?? zone.identifier).replacingOccurrences(of: "_", with: " ")
    }
}
