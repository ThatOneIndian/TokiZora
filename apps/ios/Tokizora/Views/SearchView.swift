import SwiftUI
import TokizoraCoreKit

/// Finds items by title, place, checklist or notes, and says when something last happened ("dentist").
struct SearchView: View {
    let open: (LifeLog.Hit) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        let log = store.lifeLog(query)
        let isEmpty = log.last.isEmpty && log.upcoming.isEmpty && log.open.isEmpty
        NavigationStack {
            List {
                section("Last time", log.last, large: true)
                section("Coming up", log.upcoming)
                section("Open", log.open)
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(theme.sky)
            .overlay {
                if isEmpty, !query.trimmingCharacters(in: .whitespaces).isEmpty {
                    Text("Nothing found for “\(query)”").font(.editorial(.title2)).foregroundStyle(theme.textSecondary)
                        .multilineTextAlignment(.center).padding(24)
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                TextField("Titles, places and notes", text: $query).font(.ui(17)).focused($isFocused)
                    .submitLabel(.search).autocorrectionDisabled()
                    .padding(.horizontal, 14).frame(minHeight: 48)
                    .background(theme.elevated, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(theme.border))
                    .padding(.horizontal, 16).padding(.vertical, 8).background(theme.sky)
                    .accessibilityIdentifier("search-field")
            }
            .navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .foregroundStyle(theme.textPrimary)
        .onAppear { isFocused = true }
    }

    /// `large`: the first hit gets the big line ("4 months ago").
    @ViewBuilder private func section(_ title: String, _ hits: [LifeLog.Hit], large: Bool = false) -> some View {
        if !hits.isEmpty {
            Section {
                ForEach(Array(hits.enumerated()), id: \.offset) { index, hit in
                    Button {
                        open(hit)
                        dismiss()
                    } label: { if large && index == 0 { first(hit) } else { row(hit) } }
                        .buttonStyle(.plain).accessibilityIdentifier("search-hit")
                        .listRowBackground(Color.clear).listRowSeparatorTint(theme.border)
                }
            } header: {
                Text(title).font(.ui(13, .semibold, relativeTo: .caption)).foregroundStyle(theme.textTertiary)
            }
        }
    }

    private func mark(_ hit: LifeLog.Hit) -> some View {
        Group {
            if let item = hit.item { theme.accent(for: item).frame(width: 4).clipShape(.capsule) }
            else { Image(systemName: "pencil").font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textTertiary).frame(width: 4).accessibilityLabel("note") }
        }
    }

    private func repeats(_ hit: LifeLog.Hit) -> some View {
        Group { if hit.isRepeating { Image(systemName: "repeat").font(.caption).foregroundStyle(theme.textTertiary).accessibilityLabel("repeats") } }
    }

    /// "4 months ago" large, "Aug 12" beside it, the title under.
    private func first(_ hit: LifeLog.Hit) -> some View {
        HStack(spacing: 12) {
            mark(hit)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(hit.when).font(.ui(22, .semibold)).foregroundStyle(theme.goldText)
                    Text(hit.dateLabel).font(.ui(15)).monospacedDigit().foregroundStyle(theme.textSecondary)
                }
                Text(hit.title).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary).lineLimit(2)
            }
            Spacer(minLength: 0)
            repeats(hit)
        }
        .padding(.vertical, 8).contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private func row(_ hit: LifeLog.Hit) -> some View {
        HStack(spacing: 12) {
            mark(hit)
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.title).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary).strikethrough(hit.item?.isCompleted ?? false)
                Text("\(hit.when) · \(hit.dateLabel)").font(.ui(13, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
            }
            .lineLimit(2)
            Spacer(minLength: 0)
            repeats(hit)
        }
        .padding(.vertical, 4).contentShape(.rect)
    }
}
