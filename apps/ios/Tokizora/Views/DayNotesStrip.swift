import SwiftUI
import TokizoraCoreKit

/// "1 note" / "2 notes", for what VoiceOver reads; nil with none.
func noteCount(_ count: Int) -> String? { count == 0 ? nil : count == 1 ? "1 note" : "\(count) notes" }

/// A day's notes under its all-day area: small quiet lines with a pencil, no pill. A tap turns a line into a
/// field with Save on the keyboard and Delete beside it; emptied text deletes the note.
struct DayNotesStrip: View {
    let date: String
    let notes: [DayNote]
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        let isNew = store.editingNote == "new" && date == store.selectedDay
        if !notes.isEmpty || isNew {
            VStack(spacing: 0) {
                ForEach(notes) { note in
                    if store.editingNote == note.id { editor(note) } else { line(note) }
                }
                if isNew { editor(nil) }
            }
            .padding(.horizontal, 12).padding(.vertical, 4)
            .overlay(alignment: .bottom) { theme.border.frame(height: 1) }
        }
    }

    private func line(_ note: DayNote) -> some View {
        Button {
            text = note.text
            store.editingNote = note.id
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "pencil").font(.ui(12, relativeTo: .caption)).foregroundStyle(theme.textTertiary).accessibilityHidden(true)
                Text(note.text).font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textSecondary).lineLimit(2).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel("Note: \(note.text)").accessibilityHint("Edits the note").accessibilityIdentifier("day-note")
    }

    private func editor(_ note: DayNote?) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "pencil").font(.ui(12, relativeTo: .caption)).foregroundStyle(theme.textTertiary).accessibilityHidden(true)
            TextField("Note", text: $text, axis: .vertical).font(.ui(14)).lineLimit(1...3).focused($focused).submitLabel(.done)
                .onChange(of: text) { if text.count > CalendarStore.noteLimit { text = String(text.prefix(CalendarStore.noteLimit)) } }
                .onSubmit { store.saveNote(note, on: date, text: text) }
                .accessibilityIdentifier("day-note-field")
            Button("Save") { store.saveNote(note, on: date, text: text) }.font(.ui(14, .semibold)).foregroundStyle(theme.goldText)
                .frame(minWidth: 44, minHeight: 44).accessibilityIdentifier("day-note-save")
            Button("Delete") { store.saveNote(note, on: date, text: "") }.font(.ui(14)).foregroundStyle(theme.textSecondary)
                .frame(minWidth: 44, minHeight: 44).accessibilityIdentifier("day-note-delete")
        }
        .frame(minHeight: 44)
        .onAppear { if note == nil { text = "" }; focused = true }
    }
}
