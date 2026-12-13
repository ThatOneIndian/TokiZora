import SwiftUI
import TokizoraCoreKit
import UniformTypeIdentifiers

/// The calendars on this phone: show, export or remove one, and bring one in from a file.
struct CalendarsView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var importing = false
    @State private var sharing: SharedFile?
    @State private var removing: Layer?

    var body: some View {
        Form {
            Group {
                Section {
                    ForEach(store.calendars) { row in
                        HStack(spacing: 12) {
                            Circle().fill((row.layer.subscription.colorOverride ?? row.layer.colorHex).map(theme.accent(hex:)) ?? theme.gold).frame(width: 12, height: 12)
                            Toggle(isOn: Binding(get: { row.layer.subscription.showOnHome }, set: { store.setShown(row.layer, $0) })) {
                                Text(row.layer.displayName)
                                Text("\(row.count) \(row.count == 1 ? "item" : "items")").font(.ui(13)).monospacedDigit().foregroundStyle(theme.textSecondary)
                            }
                            .tint(theme.gold)
                            Menu {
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
                    Button("Import .ics file") { importing = true }.accessibilityIdentifier("import-ics")
                    Button("Export everything") { share() }.disabled(store.calendars.isEmpty).accessibilityIdentifier("export-all")
                } footer: {
                    FormNote("Google, Apple and Outlook calendars can all be saved as .ics files. An export also works as a backup.")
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
        .sheet(item: $sharing) { ShareSheet(url: $0.url) }
        .confirmationDialog("Remove “\(removing?.displayName ?? "")”?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { layer in
            Button("Remove", role: .destructive) { store.removeCalendar(layer) }
        } message: { _ in Text("Everything in it goes too. You can undo this right after.") }
    }

    private func share(calendar: String? = nil) { sharing = store.exportFile(calendar: calendar).map(SharedFile.init) }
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
