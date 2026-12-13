import SwiftUI
import TokizoraCoreKit

/// Finds items by title, place, checklist or notes.
struct SearchView: View {
    let open: (SearchHit) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        let hits = store.search(query)
        NavigationStack {
            List {
                section("Coming up", hits.filter { $0.date != nil && !$0.isPast })
                section("No date", hits.filter { $0.date == nil })
                section("Earlier", hits.filter(\.isPast))
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(theme.sky)
            .overlay {
                if hits.isEmpty, !query.trimmingCharacters(in: .whitespaces).isEmpty {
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

    @ViewBuilder private func section(_ title: String, _ hits: [SearchHit]) -> some View {
        if !hits.isEmpty {
            Section {
                ForEach(hits) { hit in
                    Button {
                        open(hit)
                        dismiss()
                    } label: { row(hit) }
                        .buttonStyle(.plain).accessibilityIdentifier("search-hit")
                        .listRowBackground(Color.clear).listRowSeparatorTint(theme.border)
                }
            } header: {
                Text(title).font(.ui(13, .semibold, relativeTo: .caption)).foregroundStyle(theme.textTertiary)
            }
        }
    }

    private func row(_ hit: SearchHit) -> some View {
        HStack(spacing: 12) {
            theme.accent(for: hit.item).frame(width: 4).clipShape(.capsule)
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.item.shownTitle).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary).strikethrough(hit.item.isCompleted)
                Text(detail(hit)).font(.ui(13, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
            }
            .lineLimit(2)
            Spacer(minLength: 0)
            if hit.isRepeating { Image(systemName: "repeat").font(.caption).foregroundStyle(theme.textTertiary).accessibilityLabel("repeats") }
        }
        .padding(.vertical, 4).contentShape(.rect)
    }

    private func detail(_ hit: SearchHit) -> String {
        var parts: [String] = []
        if let day = hit.date {
            let isThisYear = day.prefix(4) == store.today.prefix(4)
            parts.append(CivilTime.title(day, isThisYear ? "EEE d MMM" : "EEE d MMM yyyy"))
            let zone = store.settings.viewZone
            switch hit.item.timeMode {
            case let .fixedUtc(start, end):
                parts.append([start, end].compactMap(CivilTime.parseInstant).map { store.locale.clock($0, in: zone) }.joined(separator: "–"))
            case let .floatingLocal(start, end, _):
                parts.append([start, end].compactMap { CivilTime.parseLocal($0, in: CivilTime.utc) }.map { store.locale.clock($0, in: CivilTime.utc) }.joined(separator: "–"))
            default: parts.append("All day")
            }
        }
        if !hit.item.location.isEmpty { parts.append(hit.item.location) }
        return parts.joined(separator: " · ")
    }
}
