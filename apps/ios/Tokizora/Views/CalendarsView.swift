import SwiftUI
import TokizoraCoreKit
import UniformTypeIdentifiers

/// The calendars on this phone: show, export or remove one, and bring one in from a file.
struct CalendarsView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(DeviceCalendars.self) private var device
    @Environment(\.openURL) private var openURL
    @Environment(\.theme) private var theme
    @State private var importing = false
    @State private var sharing: SharedFile?
    @State private var removing: Layer?
    @State private var editing: Editing?

    private struct Editing: Identifiable {
        var layer: Layer?
        var id: String { layer?.id ?? "new" }
    }

    var body: some View {
        Form {
            Group {
                Section {
                    ForEach(store.calendars) { row in
                        HStack(spacing: 12) {
                            Circle().fill(row.layer.color.map(theme.accent(hex:)) ?? theme.gold).frame(width: 12, height: 12)
                            Toggle(isOn: Binding(get: { row.layer.subscription.showOnHome }, set: { store.setShown(row.layer, $0) })) {
                                Text(row.layer.displayName)
                                Text("\(row.count) \(row.count == 1 ? "item" : "items")").font(.ui(13)).monospacedDigit().foregroundStyle(theme.textSecondary)
                            }
                            .tint(theme.gold)
                            Menu {
                                if row.layer.sharing == nil { Button("Edit", systemImage: "pencil") { editing = Editing(layer: row.layer) } }
                                Button("Export", systemImage: "square.and.arrow.up") { share(calendar: row.id) }.disabled(row.count == 0)
                                if !row.layer.isMain {
                                    Button("Remove", systemImage: "trash", role: .destructive) { removing = row.layer }
                                }
                            } label: {
                                Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(.rect)
                            }
                            .accessibilityLabel("More for \(row.layer.displayName)")
                        }
                    }
                } footer: { FormNote(store.calendars.isEmpty ? "Your calendar appears here once it has something in it." : "Turned-off calendars stay here but don’t show in your days.") }
                Section {
                    Toggle("Show every copy", isOn: Binding(get: { store.preferences.showEveryCopy }, set: { store.setShowEveryCopy($0) })).tint(theme.gold)
                        .accessibilityIdentifier("show-every-copy")
                } footer: { FormNote("An event that is in more than one calendar is shown once, with “Also in” on it. Turn this on to show every copy.") }
                deviceSection
                holidaySection
                Section {
                    Button("New calendar") { editing = Editing() }.accessibilityIdentifier("new-calendar")
                    NavigationLink("Templates") { TemplatesView() }.accessibilityIdentifier("templates")
                    NavigationLink("Trash") { TrashView() }.accessibilityIdentifier("trash")
                    Button("Import .ics file") { importing = true }.accessibilityIdentifier("import-ics")
                    Button("Export everything") { share() }.disabled(store.calendars.isEmpty).accessibilityIdentifier("export-all")
                } footer: {
                    FormNote("Google, Apple and Outlook calendars can all be saved as .ics files. For a copy of everything in Tokizora, use Backup in Settings.")
                }
                .foregroundStyle(theme.goldText)
            }
            .listRowBackground(theme.elevated)
        }
        .font(.ui(16)).foregroundStyle(theme.textPrimary)
        .scrollContentBackground(.hidden).background(theme.sky)
        .safeAreaInset(edge: .bottom) { ToastView().padding(.horizontal, 16).padding(.bottom, 10) }
        .navigationTitle("Calendars").navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.calendarEvent]) { result in
            if case let .success(url) = result { store.importFile(url) }
        }
        .sheet(item: $editing) { CalendarForm(layer: $0.layer).themed(theme) }
        .sheet(item: $sharing) { ShareSheet(url: $0.url) }
        .confirmationDialog("Remove “\(removing?.displayName ?? "")”?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { layer in
            Button("Remove", role: .destructive) { store.removeCalendar(layer) }
        } message: { _ in Text("Everything in it goes too. You can undo this right after.") }
    }

    private var deviceSection: some View {
        let settings = store.settings
        return Section {
            Toggle("Show my \(Device.name)’s calendars", isOn: Binding(get: { settings.deviceCalendarsOn && !device.isBlocked }, set: { isOn in
                Task { settings.deviceCalendarsOn = isOn ? await device.requestAccess() : false }
            }))
            .tint(theme.gold).disabled(device.isBlocked).accessibilityIdentifier("device-calendars")
            if device.isBlocked {
                Button("Allow in \(Device.name) Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }.foregroundStyle(theme.goldText)
            } else if settings.deviceCalendarsOn {
                ForEach(device.calendars) { calendar in
                    Toggle(isOn: Binding(get: { !settings.hiddenDeviceCalendars.contains(calendar.id) }, set: {
                        if $0 { settings.hiddenDeviceCalendars.remove(calendar.id) } else { settings.hiddenDeviceCalendars.insert(calendar.id) }
                    })) {
                        HStack(spacing: 12) {
                            Circle().fill(calendar.colorHex.map(theme.accent(hex:)) ?? theme.gold).frame(width: 12, height: 12)
                            VStack(alignment: .leading) {
                                Text(calendar.name)
                                Text(calendar.account).font(.ui(13)).foregroundStyle(theme.textSecondary)
                            }
                        }
                    }
                    .tint(theme.gold)
                }
            }
        } header: { FormNote("On this \(Device.name)") } footer: {
            if device.isBlocked { FormNote("Tokizora isn’t allowed to read your calendars.", isError: true) }
            else { FormNote("Everything in your \(Device.name)’s Calendar app, Google and iCloud included, from a year ago to two years ahead. Tokizora only shows these; tap one to open it.") }
        }
    }

    private var holidaySection: some View {
        Section {
            ForEach(store.holidayCalendars) { calendar in
                Toggle(isOn: Binding(get: { calendar.isOn }, set: { store.setHoliday(calendar, $0) })) {
                    HStack(spacing: 12) {
                        Circle().fill(theme.accent(hex: calendar.colorHex)).frame(width: 12, height: 12)
                        Text(calendar.name)
                    }
                }
                .tint(theme.gold).accessibilityIdentifier("holidays-\(calendar.country)")
            }
        } header: { FormNote("Holidays") } footer: {
            FormNote("Public holidays, worked out on this \(Device.name) with nothing to download. Tokizora only shows these; tap one to read it.")
        }
    }

    private func share(calendar: String? = nil) { sharing = store.exportFile(calendar: calendar).map(SharedFile.init) }
}

/// Makes a calendar, or changes the name and color of one.
private struct CalendarForm: View {
    let layer: Layer?
    @State private var name = ""
    @State private var color: String?
    @State private var alertLead: Int?
    @State private var failure: String?
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @FocusState private var nameFocused: Bool

    var body: some View {
        let problem = store.nameProblem(name, for: layer)
        NavigationStack {
            Form {
                Section {
                    TextField("Name, such as Japan Trip", text: $name).font(.ui(18, .medium)).focused($nameFocused).accessibilityIdentifier("calendar-name")
                    Picker("Color", selection: $color) {
                        Text("None").tag(String?.none)
                        ForEach(EditorView.colors, id: \.0) { Text($0.1).tag(Optional($0.0)) }
                        if let color, !EditorView.colors.contains(where: { $0.0 == color }) { Text("Custom").tag(Optional(color)) }
                    }
                } footer: {
                    if let message = failure ?? problem { FormNote(message, isError: true) }
                    else { FormNote("Everything in it gets this color. Floating times stay teal.") }
                }
                .listRowBackground(theme.elevated)
                Section {
                    AlertPicker(lead: $alertLead, first: "As in Settings", id: "calendar-alert")
                } footer: { FormNote("For items in this calendar that have no alert of their own.") }
                .listRowBackground(theme.elevated)
            }
            .scrollContentBackground(.hidden).background(theme.sky)
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .navigationTitle(layer == nil ? "New calendar" : "Edit calendar").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if store.saveCalendar(layer, name: name, color: color, alertLead: alertLead) { dismiss() } else { failure = store.toast?.text }
                    }
                    .disabled(problem != nil || name.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityIdentifier("calendar-save")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            name = layer?.displayName ?? ""
            alertLead = layer?.subscription.alertLeadMin
            // A new one gets the first color that no other calendar has.
            color = layer == nil ? EditorView.colors.map(\.0).first { !store.layerColors.values.contains($0) } : layer?.color
            nameFocused = layer == nil
        }
    }
}

struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

/// The system share sheet, which also offers “Save to Files”.
struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
