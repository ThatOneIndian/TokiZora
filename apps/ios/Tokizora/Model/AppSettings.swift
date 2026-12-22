import Foundation
import Observation

@MainActor @Observable
final class AppSettings {
    enum Appearance: String, CaseIterable, Identifiable {
        case yozora, asazora, system, dynamic
        var id: Self { self }
        var label: String {
            switch self {
            case .yozora: "Yozora"
            case .asazora: "Asazora"
            case .system: "Match \(Device.name)"
            case .dynamic: "Dynamic sky"
            }
        }
    }

    var appearance: Appearance { didSet { defaults.set(appearance.rawValue, forKey: "appearance") } }
    /// Which of Day, Week, Month and Agenda the Calendar tab shows.
    var calendarMode: CalendarMode { didSet { defaults.set(calendarMode.rawValue, forKey: "calendarMode") } }
    /// Thin golden, blue and twilight marks at the edge of the day's hour gutter.
    var showSkyBands: Bool { didSet { defaults.set(showSkyBands, forKey: "showSkyBands") } }
    /// The Insights page: where the time went, reached from Settings and the more menu.
    var insightsOn: Bool { didSet { defaults.set(insightsOn, forKey: "insightsOn") } }
    /// Repeating events drawn with a paler fill and a lighter edge; looks only.
    var softenRepeating: Bool { didSet { defaults.set(softenRepeating, forKey: "softenRepeating") } }
    var quietHoursCollapsed: Bool { didSet { defaults.set(quietHoursCollapsed, forKey: "quietHoursCollapsed") } }
    /// Month cells (and the widget) tinted by how full the day is.
    var shadeBusyDays: Bool { didSet { defaults.set(shadeBusyDays, forKey: "shadeBusyDays") } }
    /// On an iPad on its side, the panel beside Day, Week and Month.
    var sidePanel: Bool { didSet { defaults.set(sidePanel, forKey: "sidePanel") } }
    /// `nil` follows the phone.
    var fixedZone: String? { didSet { defaults.set(fixedZone, forKey: "fixedZone") } }
    /// Second time zone shown next to the main one.
    var companionZone: String? { didSet { defaults.set(companionZone, forKey: "companionZone") } }
    /// "Time to leave" / "starting soon" notifications. Off until asked for, like on the Mac.
    var alertsOn: Bool { didSet { defaults.set(alertsOn, forKey: "alertsOn") } }
    /// Minutes before prep and travel begin.
    var alertLead: Int { didSet { defaults.set(alertLead, forKey: "alertLead") } }
    /// Events of the iPhone's own calendar. Off until asked for.
    var deviceCalendarsOn: Bool { didSet { defaults.set(deviceCalendarsOn, forKey: "deviceCalendarsOn") } }
    var hiddenDeviceCalendars: Set<String> { didSet { defaults.set(hiddenDeviceCalendars.sorted(), forKey: "hiddenDeviceCalendars") } }
    /// The first-run sheet has been offered (or this install is older than it). Never reset.
    /// Work out travel times with Apple Maps, which is sent the addresses. Off until asked for.
    var useAppleMaps: Bool { didSet { defaults.set(useAppleMaps, forKey: "useAppleMaps") } }
    var setupSeen: Bool { didSet { defaults.set(setupSeen, forKey: "setupSeen") } }
    private(set) var deviceZone = TimeZone.current

    /// Also holds what else is kept per install (backups), so UI tests start clean.
    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        appearance = defaults.string(forKey: "appearance").flatMap(Appearance.init) ?? .yozora
        calendarMode = defaults.string(forKey: "calendarMode").flatMap(CalendarMode.init) ?? .day
        showSkyBands = defaults.bool(forKey: "showSkyBands")
        softenRepeating = defaults.bool(forKey: "softenRepeating")
        insightsOn = defaults.bool(forKey: "insightsOn")
        quietHoursCollapsed = defaults.object(forKey: "quietHoursCollapsed") as? Bool ?? true
        shadeBusyDays = defaults.object(forKey: "shadeBusyDays") as? Bool ?? true
        sidePanel = defaults.object(forKey: "sidePanel") as? Bool ?? true
        fixedZone = defaults.string(forKey: "fixedZone")
        companionZone = defaults.string(forKey: "companionZone")
        alertsOn = defaults.bool(forKey: "alertsOn")
        alertLead = defaults.object(forKey: "alertLead") as? Int ?? 5
        deviceCalendarsOn = defaults.bool(forKey: "deviceCalendarsOn")
        setupSeen = defaults.bool(forKey: "setupSeen")
        useAppleMaps = defaults.bool(forKey: "useAppleMaps")
        hiddenDeviceCalendars = Set(defaults.stringArray(forKey: "hiddenDeviceCalendars") ?? [])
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
