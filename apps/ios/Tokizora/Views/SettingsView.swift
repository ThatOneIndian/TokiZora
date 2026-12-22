import SwiftUI
import TokizoraCoreKit

struct SettingsView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(Alerts.self) private var alerts
    @Environment(CloudSync.self) private var sync
    @Environment(\.openURL) private var openURL
    @Environment(\.theme) private var theme

    var body: some View {
        @Bindable var settings = store.settings
        NavigationStack {
            Form {
                Group {
                    Section {
                        Picker("Theme", selection: $settings.appearance) {
                            ForEach(AppSettings.Appearance.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.menu).accessibilityIdentifier("theme")
                    } header: { FormNote("Theme") } footer: { FormNote("Yozora is the night sky, Asazora is daylight. Dynamic sky follows the light where you are: Asazora by day, Yozora by night.") }
                    Section {
                        Toggle("Event alerts", isOn: $settings.alertsOn).tint(theme.gold)
                            .accessibilityIdentifier("alerts-toggle")
                        if settings.alertsOn {
                            Picker("Alert me", selection: $settings.alertLead) {
                                Text("On time").tag(0)
                                ForEach([5, 10, 15], id: \.self) { Text("\($0) min early").tag($0) }
                            }
                            if alerts.isBlocked {
                                Button("Allow in \(Device.name) Settings") {
                                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                                }
                                .foregroundStyle(theme.goldText)
                            }
                        }
                    } footer: {
                        if alerts.isBlocked {
                            FormNote("Notifications are turned off for Tokizora, so alerts can’t appear.", isError: true)
                        } else {
                            FormNote("Tells you when to get ready or leave, counting prep and travel time.")
                        }
                    }
                    Section {
                        NavigationLink {
                            ZonePicker(title: "Main time zone", noneLabel: "Follow my \(Device.name)", selection: $settings.fixedZone)
                        } label: {
                            LabeledContent("Main", value: settings.fixedZone == nil ? "Follow \(Device.name) (\(AppSettings.cityName(settings.deviceZone)))" : AppSettings.cityName(settings.viewZone))
                        }
                        NavigationLink {
                            ZonePicker(title: "Second time zone", noneLabel: "None", selection: $settings.companionZone)
                        } label: {
                            LabeledContent("Second", value: settings.companion.map(AppSettings.cityName) ?? "None")
                        }
                    } header: { FormNote("Time zones") } footer: { FormNote("The second zone’s start time appears on each fixed event.") }
                    Section {
                        Picker("Week starts on", selection: Binding(get: { store.preferences.weekStart }, set: { store.setWeekStart($0) })) {
                            Text("As on this device").tag(WeekStart?.none)
                            ForEach(WeekStart.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
                        }
                        .accessibilityIdentifier("week-start")
                    } footer: { FormNote("The month, the week strip and the widgets begin on this day.") }
                    SkySettingsSection()
                    TravelSettingsSection()
                    Section {
                        Toggle("Fold quiet hours", isOn: $settings.quietHoursCollapsed).tint(theme.gold)
                    } footer: { FormNote("Shows \(store.locale.clock(minute: 0))–\(store.locale.clock(minute: 360)) as one slim line.") }
                    Section {
                        Toggle("Shade busy days", isOn: $settings.shadeBusyDays).tint(theme.gold).accessibilityIdentifier("shade-busy")
                        Toggle("Soften repeating events", isOn: $settings.softenRepeating).tint(theme.gold).accessibilityIdentifier("soften-repeating")
                    } footer: { FormNote("The month tints the fuller days a little more. Soften draws repeating events paler.") }
                    Section {
                        Toggle("Insights", isOn: $settings.insightsOn).tint(theme.gold).accessibilityIdentifier("insights-toggle")
                        if settings.insightsOn { NavigationLink("Open insights") { InsightsView() }.accessibilityIdentifier("insights-open") }
                    } footer: { FormNote("A calm look at where your time went, by week or month. No goals and no scores.") }
                    Section {
                        NavigationLink("Calendars and files") { CalendarsView() }.accessibilityIdentifier("calendars")
                    } footer: { FormNote("Make calendars, show the ones on your \(Device.name), and import or export .ics files.") }
                    SyncSection()
                    BackupSection()
                    Section {
                        LabeledContent("Calendar", value: sync.isOn ? "Synced with your account" : "On this \(Device.name) only")
                        LabeledContent("Engine", value: coreVersion())
                    } footer: { FormNote("Nothing is sent anywhere unless you share it or turn on sync.") }
                }
                .listRowBackground(theme.elevated)
            }
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .scrollContentBackground(.hidden).background(theme.sky)
            .backupDialogs()
            .safeAreaInset(edge: .bottom) { ToastView().padding(.horizontal, 16).padding(.bottom, 10) }
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
        }
        .onChange(of: settings.viewZone) { store.refreshToday() }
    }
}

extension WeekStart {
    var label: String { rawValue.capitalized }
}

private struct TravelSettingsSection: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var home = ""
    @State private var work = ""
    @FocusState private var focus: Field?
    private enum Field { case home, work }

    var body: some View {
        let settings = store.travel.settings
        Section {
            Toggle("Automatic travel time", isOn: Binding(get: { settings.enabled }, set: { isOn in update { $0.enabled = isOn } })).tint(theme.gold)
                .accessibilityIdentifier("travel-toggle")
            if settings.enabled {
                Picker("Travel by", selection: Binding(get: { settings.defaultMode }, set: { mode in update { $0.defaultMode = mode } })) {
                    ForEach(TravelMode.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                address("Home", $home, .home).accessibilityIdentifier("travel-home")
                address("Work", $work, .work)
                Toggle("Use Apple Maps", isOn: Bindable(store.settings).useAppleMaps).tint(theme.gold).accessibilityIdentifier("travel-maps")
            }
        } footer: {
            if store.settings.useAppleMaps && settings.enabled {
                FormNote("Addresses of your events are sent to Apple to work out the trip.")
            } else {
                FormNote("Choose it on each event to get the time it takes to get there. Times are demo estimates until you use Apple Maps, which is sent the addresses of these events. Until then they stay on this \(Device.name).")
            }
        }
        .onChange(of: store.settings.useAppleMaps) { store.refreshToday() }
        .textContentType(.fullStreetAddress).submitLabel(.done)
        .onAppear { (home, work) = (settings.homeAddress ?? "", settings.workAddress ?? "") }
        .onChange(of: focus) { old, _ in if old != nil { saveAddresses() } }
        .onSubmit(saveAddresses)
        .onDisappear(perform: saveAddresses)
    }

    private func address(_ name: String, _ text: Binding<String>, _ field: Field) -> some View {
        LabeledContent(name) {
            TextField("Address", text: text).multilineTextAlignment(.trailing).focused($focus, equals: field)
        }
    }

    private func saveAddresses() {
        update { next in
            func clean(_ text: String) -> String? {
                let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
                return text.isEmpty ? nil : text
            }
            (next.homeAddress, next.workAddress) = (clean(home), clean(work))
        }
    }

    private func update(_ body: (inout TravelSettings) -> Void) {
        var next = store.travel.settings
        body(&next)
        store.setTravel(next)
    }
}

struct ZonePicker: View {
    let title: String
    let noneLabel: String
    @Binding var selection: String?

    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(CalendarStore.self) private var store
    @State private var search = ""

    private var zones: [String] {
        let all = TimeZone.knownTimeZoneIdentifiers
        let query = search.trimmingCharacters(in: .whitespaces)
        return query.isEmpty ? all : all.filter { $0.replacingOccurrences(of: "_", with: " ").localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        List {
            Group {
                if search.isEmpty { row(noneLabel, nil, nil) }
                ForEach(zones, id: \.self) { id in row(id.replacingOccurrences(of: "_", with: " "), id, TimeZone(identifier: id)) }
            }
            .listRowBackground(theme.elevated)
        }
        .scrollContentBackground(.hidden).background(theme.sky)
        .searchable(text: $search, prompt: "City")
        .navigationTitle(title)
    }

    private func row(_ label: String, _ id: String?, _ zone: TimeZone?) -> some View {
        Button {
            selection = id
            dismiss()
        } label: {
            HStack {
                Text(label).font(.ui(16)).foregroundStyle(theme.textPrimary)
                Spacer()
                if let zone { Text(store.locale.clock(.now, in: zone)).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textTertiary) }
                if selection == id { Image(systemName: "checkmark").foregroundStyle(theme.goldText) }
            }
        }
        .accessibilityAddTraits(selection == id ? .isSelected : [])
    }
}
