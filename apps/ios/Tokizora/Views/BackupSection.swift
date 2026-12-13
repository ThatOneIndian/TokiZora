import SwiftUI
import TokizoraCoreKit
import UniformTypeIdentifiers

/// Settings: make a copy now or choose a folder that gets one every week, and replace the calendar
/// with a copy. The dialogs hang on the form (`backupDialogs`), not on these rows.
struct BackupSection: View {
    @Environment(CalendarStore.self) private var store
    @Environment(Backups.self) private var backups
    @Environment(\.theme) private var theme

    var body: some View {
        let zone = store.settings.viewZone
        Section {
            Group {
                Button("Back up now") { Task { await backups.backUpNow(store) } }.disabled(backups.isBusy).accessibilityIdentifier("backup-now")
                Button("Restore…") { Task { await backups.restoreTapped(store) } }.accessibilityIdentifier("backup-restore")
                if let replaced = store.replaced {
                    Text("Before the last restore · \(Backups.stamp(replaced.date, zone: zone, clock: store.locale))").monospacedDigit()
                        .foregroundStyle(theme.textSecondary).accessibilityIdentifier("backup-before-restore")
                    Button("Bring back") { backups.bringBack(store) }.accessibilityIdentifier("backup-bring-back")
                }
            }
            .foregroundStyle(theme.goldText)
            LabeledContent("Keep copies in", value: backups.folderName ?? "Not set").accessibilityIdentifier("backup-folder")
            Button("Choose folder…") { backups.picking = .folder }.foregroundStyle(theme.goldText).accessibilityIdentifier("backup-choose-folder")
            if backups.hasFolder {
                Button("Stop keeping copies") { backups.stopKeepingCopies() }.foregroundStyle(theme.goldText).accessibilityIdentifier("backup-stop")
            }
            if let last = backups.lastCopy {
                Text("Last copy: \(Backups.stamp(last, zone: zone, clock: store.locale))").monospacedDigit().foregroundStyle(theme.textSecondary)
                    .accessibilityIdentifier("backup-last")
            }
        } header: { FormNote("Backup") } footer: {
            if let failure = backups.failure { FormNote(failure, isError: true) }
            else { FormNote("A copy holds your whole calendar, not your settings. With a folder set, one is made about every week and the newest \(Backups.kept) stay.") }
        }
    }
}

extension View {
    /// The pickers and the question behind the Backup section.
    func backupDialogs() -> some View { modifier(BackupDialogs()) }
}

private struct BackupDialogs: ViewModifier {
    @Environment(CalendarStore.self) private var store
    @Environment(Backups.self) private var backups

    func body(content: Content) -> some View {
        @Bindable var backups = backups
        content
            .fileImporter(isPresented: Binding(get: { backups.picking != nil }, set: { if !$0 { backups.picking = nil } }),
                          allowedContentTypes: backups.picking == .folder ? [.folder] : [.json]) { result in
                let pick = backups.picking
                guard case let .success(url) = result else { return }
                Task { if pick == .folder { await backups.choose(url, store) } else { await backups.open(url, store) } }
            }
            .fileExporter(isPresented: Binding(get: { backups.exporting != nil }, set: { if !$0 { backups.exporting = nil } }),
                          document: BackupDocument(text: backups.exporting?.text ?? ""), contentType: .json,
                          defaultFilename: backups.exporting?.fileName) { backups.saved($0, store) }
            .alert("Replace your calendar with this backup?", isPresented: Binding(get: { backups.pending != nil }, set: { if !$0 { backups.pending = nil } }),
                   presenting: backups.pending) { _ in
                Button("Restore") { backups.confirm(store) }
                Button("Cancel", role: .cancel) {}
            } message: { Text(Backups.question($0.summary, zone: store.settings.viewZone)) }
    }
}

/// The text of a backup for the system save dialog.
struct BackupDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    var text: String

    init(text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws { text = String(decoding: configuration.file.regularFileContents ?? Data(), as: UTF8.self) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(text.utf8)) }
}
