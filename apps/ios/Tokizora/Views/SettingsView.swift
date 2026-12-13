import SwiftUI
import TokizoraCoreKit

struct SettingsView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(Alerts.self) private var alerts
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
                        .pickerStyle(.segmented)
                    } header: { FormNote("Theme") } footer: { FormNote("Yozora is the night sky, Asazora is daylight.") }
                    Section {
                        Toggle("Event alerts", isOn: $settings.alertsOn).tint(theme.gold)
                            .accessibilityIdentifier("alerts-toggle")
                        if settings.alertsOn {
                            Picker("Alert me", selection: $settings.alertLead) {
                                Text("On time").tag(0)
                                ForEach([5, 10, 15], id: \.self) { Text("\($0) min early").tag($0) }
                            }
                            if alerts.isBlocked {
                                Button("Allow in iPhone Settings") {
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
                            ZonePicker(title: "Main time zone", noneLabel: "Follow my iPhone", selection: $settings.fixedZone)
                        } label: {
                            LabeledContent("Main", value: settings.fixedZone == nil ? "Follow iPhone (\(AppSettings.cityName(settings.deviceZone)))" : AppSettings.cityName(settings.viewZone))
                        }
                        NavigationLink {
                            ZonePicker(title: "Second time zone", noneLabel: "None", selection: $settings.companionZone)
                        } label: {
                            LabeledContent("Second", value: settings.companion.map(AppSettings.cityName) ?? "None")
                        }
                    } header: { FormNote("Time zones") } footer: { FormNote("The second zone’s start time appears on each fixed event.") }
                    Section {
                        Toggle("Fold quiet hours", isOn: $settings.quietHoursCollapsed).tint(theme.gold)
                    } footer: { FormNote("Shows 00:00–06:00 as one slim line.") }
                    Section {
                        NavigationLink("Calendars and files") { CalendarsView() }.accessibilityIdentifier("calendars")
                    } footer: { FormNote("Import or export .ics files, and choose which calendars show.") }
                    Section {
                        LabeledContent("Calendar", value: "On this iPhone only")
                        LabeledContent("Engine", value: coreVersion())
                    } footer: { FormNote("Nothing is sent anywhere unless you share it.") }
                }
                .listRowBackground(theme.elevated)
            }
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .scrollContentBackground(.hidden).background(theme.sky)
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
        }
        .onChange(of: settings.viewZone) { store.refreshToday() }
    }
}

private struct ZonePicker: View {
    let title: String
    let noneLabel: String
    @Binding var selection: String?

    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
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
                if let zone { Text(CivilTime.clock(.now, in: zone)).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textTertiary) }
                if selection == id { Image(systemName: "checkmark").foregroundStyle(theme.goldText) }
            }
        }
        .accessibilityAddTraits(selection == id ? .isSelected : [])
    }
}
