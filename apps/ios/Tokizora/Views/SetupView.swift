import SwiftUI
import TokizoraCoreKit

/// What the first-run sheet has chosen so far. Nothing is applied until Done.
@MainActor
struct SetupChoices: Equatable {
    var appearance: AppSettings.Appearance
    var weekStart: WeekStart?
    /// Country codes, as in `EnginePreferences.holidays`.
    var holidays: Set<String>
    var deviceCalendars: Bool
    var alerts: Bool

    /// Every value starts as it is now, so doing nothing changes nothing.
    init(_ settings: AppSettings, _ preferences: EnginePreferences) {
        appearance = settings.appearance
        weekStart = preferences.weekStart
        holidays = Set(preferences.holidays)
        deviceCalendars = settings.deviceCalendarsOn
        alerts = settings.alertsOn
    }

    /// The switch asks for the permission only when turned on, and goes back off, quietly, if refused.
    mutating func setDeviceCalendars(_ isOn: Bool, ask: () async -> Bool) async {
        deviceCalendars = isOn ? await ask() : false
    }
}

extension CalendarStore {
    /// Applies the choices: the app's own settings one by one, and all engine preferences as one
    /// quiet change that leaves nothing to undo.
    func applySetup(_ choices: SetupChoices) {
        if choices.appearance != settings.appearance { settings.appearance = choices.appearance }
        if choices.deviceCalendars != settings.deviceCalendarsOn { settings.deviceCalendarsOn = choices.deviceCalendars }
        if choices.alerts != settings.alertsOn { settings.alertsOn = choices.alerts }
        var next = preferences
        next.weekStart = choices.weekStart
        next.holidays = choices.holidays.sorted()
        setPreferencesQuietly(next)
    }
}

/// When the sheet may open: only for a new install, and only when nothing else has the screen.
enum SetupGate {
    static func canShow(pending: Bool, isBusy: Bool, hasOfferedFile: Bool, backupsOpen: Bool) -> Bool {
        pending && !isBusy && !hasOfferedFile && !backupsOpen
    }
}

/// One calm sheet, once per install. Skip, or swiping it away, applies nothing.
struct SetupView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(DeviceCalendars.self) private var device
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var choices: SetupChoices?

    private static let countries = [("jp", "Japan"), ("us", "United States")]

    var body: some View {
        let current = choices ?? SetupChoices(store.settings, store.preferences)
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Make it yours").font(.ui(28, .semibold)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("setup-title")
                    Text("You can change all of this later in Settings.").font(.ui(15)).foregroundStyle(theme.textSecondary)
                }
                VStack(alignment: .leading, spacing: 0) {
                    row {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Theme").font(.ui(16, .medium))
                            Picker("Theme", selection: binding(\.appearance, current)) {
                                ForEach(AppSettings.Appearance.allCases) { Text($0.label).tag($0) }
                            }
                            .pickerStyle(.menu).accessibilityIdentifier("setup-theme")
                        }
                    }
                    row {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Week starts on").font(.ui(16, .medium))
                            Picker("Week starts on", selection: binding(\.weekStart, current)) {
                                Text("As on this device").tag(WeekStart?.none)
                                ForEach(WeekStart.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
                            }
                            // A menu does not wrap, so at the largest sizes it must not widen the sheet.
                            .labelsHidden().dynamicTypeSize(...DynamicTypeSize.accessibility1).padding(.leading, -12)
                            .accessibilityIdentifier("setup-week-start")
                        }
                    }
                    row {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text("Holidays").font(.ui(16, .medium))
                                Spacer()
                                if current.holidays.isEmpty { Text("None").font(.ui(15)).foregroundStyle(theme.textSecondary) }
                            }
                            ForEach(Self.countries, id: \.0) { code, name in
                                Toggle(name, isOn: Binding(get: { current.holidays.contains(code) }, set: { isOn in
                                    var next = current
                                    if isOn { next.holidays.insert(code) } else { next.holidays.remove(code) }
                                    choices = next
                                }))
                                .font(.ui(16)).tint(theme.gold).accessibilityIdentifier("setup-holidays-\(code)")
                            }
                        }
                    }
                    row {
                        Toggle("Show your \(Device.name)’s calendars", isOn: Binding(get: { current.deviceCalendars }, set: { isOn in
                            var next = current
                            Task {
                                await next.setDeviceCalendars(isOn) { await device.requestAccess() }
                                choices = next
                            }
                        }))
                        .font(.ui(16, .medium)).tint(theme.gold).accessibilityIdentifier("setup-device-calendars")
                    }
                    row(last: true) {
                        Toggle("Alert me before events", isOn: binding(\.alerts, current)).font(.ui(16, .medium)).tint(theme.gold)
                            .accessibilityIdentifier("setup-alerts")
                    }
                }
                .background(theme.elevated, in: .rect(cornerRadius: 16))
            }
            .foregroundStyle(theme.textPrimary).padding(20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 4) {
                Button {
                    store.applySetup(current)
                    dismiss()
                } label: {
                    Text("Done").font(.ui(17, .semibold)).frame(maxWidth: .infinity, minHeight: 50)
                        .background(theme.gold, in: .rect(cornerRadius: 14)).foregroundStyle(theme.isDark ? theme.sky : .white)
                }
                .accessibilityIdentifier("setup-done")
                Button("Skip") { dismiss() }.font(.ui(16)).frame(minHeight: 44).accessibilityIdentifier("setup-skip")
            }
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 8).background(theme.sky)
        }
    }

    private func binding<T>(_ path: WritableKeyPath<SetupChoices, T>, _ current: SetupChoices) -> Binding<T> {
        Binding(get: { current[keyPath: path] }, set: { value in
            var next = current
            next[keyPath: path] = value
            choices = next
        })
    }

    private func row(last: Bool = false, @ViewBuilder _ content: () -> some View) -> some View {
        content().padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .bottom) { if !last { theme.border.frame(height: 1).padding(.leading, 16) } }
    }
}
