import Foundation
import TokizoraCoreKit

/// Editable form of a `CalendarItem`. Floating and all-day times have no zone, so they are edited as
/// UTC wall clock; that keeps times inside a daylight-saving gap intact.
struct ItemDraft: Identifiable {
    enum When: String, CaseIterable, Identifiable {
        case fixed, floating, allDay, unscheduled
        var id: Self { self }
        var label: String {
            switch self {
            case .fixed: "Fixed"
            case .floating: "Floating"
            case .allDay: "All day"
            case .unscheduled: "No date"
            }
        }
        var explanation: String {
            switch self {
            case .fixed: "Happens at one moment. The shown time changes when you change time zone."
            case .floating: "Stays at this clock time wherever you are. Good for travel plans."
            case .allDay: "Covers whole days, in every time zone."
            case .unscheduled: "Waits in To do until you pick a time."
            }
        }
    }

    enum Repeat: String, CaseIterable, Identifiable {
        case never = ""
        case daily = "FREQ=DAILY"
        case weekdays = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
        case weekly = "FREQ=WEEKLY"
        case monthly = "FREQ=MONTHLY"
        case yearly = "FREQ=YEARLY"
        var id: Self { self }
        var label: String {
            switch self {
            case .never: "Never"
            case .daily: "Every day"
            case .weekdays: "Every weekday"
            case .weekly: "Every week"
            case .monthly: "Every month"
            case .yearly: "Every year"
            }
        }
    }

    var id: String { item.id }
    var item: CalendarItem
    /// As it was when the form opened.
    let original: CalendarItem
    let isNew: Bool
    let viewZone: TimeZone
    private(set) var when: When
    /// Automatic travel time, `nil` while the item has its own minutes.
    var travel: TravelPlan?
    private(set) var originalTravel: TravelPlan?
    var start: Date { didSet { if start != oldValue { end = end.addingTimeInterval(start.timeIntervalSince(oldValue)) } } }
    var end: Date

    /// Zone the date pickers must use for `start` and `end`.
    var pickerZone: TimeZone { when == .fixed ? viewZone : CivilTime.utc }
    var isOccurrence: Bool { item.recurrenceMasterId != nil }

    init(item: CalendarItem, isNew: Bool, viewZone: TimeZone, now: Date = .now) {
        self.item = item
        original = item
        self.isNew = isNew
        self.viewZone = viewZone
        let nextHour = Date(timeIntervalSince1970: (now.timeIntervalSince1970 / 3600).rounded(.up) * 3600)
        var (from, to) = (nextHour, nextHour.addingTimeInterval(3600))
        switch item.timeMode {
        case let .fixedUtc(start, end):
            when = .fixed
            from = CivilTime.parseInstant(start) ?? from
            to = CivilTime.parseInstant(end) ?? from.addingTimeInterval(3600)
        case let .floatingLocal(start, end, _):
            when = .floating
            from = CivilTime.parseLocal(start, in: CivilTime.utc) ?? from
            to = CivilTime.parseLocal(end, in: CivilTime.utc) ?? from.addingTimeInterval(3600)
        case let .allDay(start, end):
            when = .allDay
            from = CivilTime.parseDay(start) ?? from
            to = CivilTime.parseDay(end) ?? from
        case .unscheduled:
            when = .unscheduled
            from = CivilTime.keepWallClock(from, from: viewZone, to: CivilTime.utc)
            to = from.addingTimeInterval(3600)
        }
        start = from
        end = to
    }

    /// Whether the days until it are counted: its own choice, else trips yes and the rest no. The default is written back as `nil`.
    var countsDown: Bool {
        get { item.countdown ?? (item.kind == .context) }
        set { item.countdown = newValue == (item.kind == .context) ? nil : newValue }
    }

    /// Whether Running late may move it: its own choice, else tasks yes and events no. The default is written back as `nil`.
    var movesWhenLate: Bool {
        get { item.isFlexible ?? (item.kind == .task) }
        set { item.isFlexible = newValue == (item.kind == .task) ? nil : newValue }
    }

    /// Tag of the repeat picker's "after it is done" choice; the rule and the days never go together.
    static let afterDone = "after"
    var repeatChoice: String {
        get { item.repeatAfterDays != nil ? Self.afterDone : item.rrule ?? "" }
        set {
            item.repeatAfterDays = newValue == Self.afterDone ? item.repeatAfterDays ?? 7 : nil
            item.rrule = newValue == Self.afterDone || newValue.isEmpty ? nil : newValue
            if item.rrule?.hasPrefix("FREQ=YEARLY") != true { item.startYear = nil }
        }
    }
    var repeatsYearly: Bool { item.rrule?.hasPrefix("FREQ=YEARLY") == true }

    /// A daily habit has no day to count down to, and neither does something without a date.
    var canCountDown: Bool { when != .unscheduled && item.rrule?.hasPrefix("FREQ=DAILY") != true }

    mutating func setTravel(_ plan: TravelPlan?) { (travel, originalTravel) = (plan, plan) }

    /// What to change about travel when saving, if anything.
    var travelChange: Engine.TravelChange? {
        var plan = travel
        if when == .allDay || when == .unscheduled { plan = originalTravel } // Not asked for these.
        if case let .custom(address) = plan?.origin {
            let address = address.trimmingCharacters(in: .whitespacesAndNewlines)
            plan?.origin = address.isEmpty ? .auto : .custom(address)
        }
        guard plan != originalTravel else { return nil }
        if plan?.mode != originalTravel?.mode || plan?.origin != originalTravel?.origin { plan?.estimate = nil }
        return .init(itemId: item.travelKey, plan: plan)
    }

    mutating func setWhen(_ next: When) {
        guard next != when else { return }
        let (oldZone, wasAllDay) = (pickerZone, when == .allDay)
        when = next
        var from = CivilTime.keepWallClock(start, from: oldZone, to: pickerZone)
        var to = CivilTime.keepWallClock(end, from: oldZone, to: pickerZone)
        if wasAllDay, next != .unscheduled {
            from = CivilTime.calendar(pickerZone).date(bySettingHour: 9, minute: 0, second: 0, of: from) ?? from
            to = from.addingTimeInterval(3600)
        }
        start = from
        end = max(to, from)
    }

    /// Item ready to save.
    func build() -> CalendarItem {
        var result = item
        result.title = item.title.trimmingCharacters(in: .whitespacesAndNewlines)
        result.location = item.location.trimmingCharacters(in: .whitespacesAndNewlines)
        switch when {
        case .fixed:
            result.timeMode = .fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(end))
            // A repeating series stays anchored to the zone it was made in; older ones without one keep their times.
            if original.rrule == nil || isNew, result.rrule != nil, result.originTz == nil { result.originTz = viewZone.identifier }
        case .floating:
            var origin: String? = viewZone.identifier
            if case let .floatingLocal(_, _, existing) = item.timeMode { origin = existing }
            result.timeMode = .floatingLocal(
                startLocal: CivilTime.local(start, in: CivilTime.utc),
                endLocal: CivilTime.local(end, in: CivilTime.utc), originTz: origin)
        case .allDay:
            result.timeMode = .allDay(startDate: CivilTime.day(start, in: CivilTime.utc), endDate: CivilTime.day(end, in: CivilTime.utc))
        case .unscheduled:
            result.timeMode = .unscheduled
            result.rrule = nil
        }
        // A draft that has a time is no longer "to be decided".
        if result.kind == .tbdDraft, when != .unscheduled { result.kind = .event }
        return result
    }

    var problem: String? {
        if item.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Add a title to save." }
        if when != .unscheduled, end < start { return "The end is before the start." }
        return nil
    }
}

extension CalendarItem {
    /// The id a travel plan is kept under: a series has one plan.
    var travelKey: String { recurrenceMasterId ?? id }
}
