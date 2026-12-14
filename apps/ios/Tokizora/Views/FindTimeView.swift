import SwiftUI
import TokizoraCoreKit

/// Open times for a new event, also with somebody in another time zone.
struct FindTimeView: View {
    let pick: (OpenTime, FindTimeOptions) -> Void

    private enum Hours: String, CaseIterable, Identifiable {
        case work = "Work hours", day = "Daytime", wide = "Early to late"
        var id: Self { self }
        var range: (Int, Int) {
            switch self {
            case .work: (9, 18)
            case .day: (8, 21)
            case .wide: (6, 23)
            }
        }
        func label(_ locale: DeviceLocale) -> String { "\(rawValue) \(locale.compact(hour: range.0))–\(locale.compact(hour: range.1))" }
    }

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var options = FindTimeOptions()
    @State private var hours = Hours.work
    @State private var travel = 0
    /// Shown for a moment after the times were copied.
    @State private var isCopied = false

    private static let reach = [7, 14, 30, 60]

    var body: some View {
        let times = store.findTime(options)
        NavigationStack {
            Form {
                Section {
                    Picker("How long", selection: $options.durationMin) {
                        ForEach([15, 30, 45, 60, 90, 120], id: \.self) { Text(CivilTime.duration($0)).tag($0) }
                    }
                    .accessibilityIdentifier("find-length")
                    Picker("Travel each way", selection: $travel) {
                        ForEach([0, 15, 30, 60], id: \.self) { Text($0 == 0 ? "None" : CivilTime.duration($0)).tag($0) }
                    }
                    Picker("Between", selection: $hours) { ForEach(Hours.allCases) { Text($0.label(store.locale)).tag($0) } }
                    Toggle("Weekdays only", isOn: $options.weekdaysOnly).tint(theme.gold)
                    NavigationLink {
                        ZonePicker(title: "With someone in", noneLabel: "My time zone", selection: $options.otherTz)
                    } label: {
                        LabeledContent("With someone in", value: other.map(AppSettings.cityName) ?? "My time zone")
                    }
                } footer: {
                    if other != nil { FormNote("The hours apply in both places.") }
                }
                .listRowBackground(theme.elevated)

                if !times.isEmpty, let text = store.text(for: times, with: options.otherTz) {
                    Section {
                        Button(isCopied ? "Copied" : "Copy as text", systemImage: isCopied ? "checkmark" : "doc.on.doc") {
                            UIPasteboard.general.string = text
                            isCopied = true
                            AccessibilityNotification.Announcement("Copied").post()
                        }
                        .contentTransition(.opacity).accessibilityIdentifier("find-copy")
                        ShareLink(item: text) { Label("Share", systemImage: "square.and.arrow.up") }.accessibilityIdentifier("find-share")
                    }
                    .foregroundStyle(theme.goldText).listRowBackground(theme.elevated)
                    .task(id: isCopied) {
                        guard isCopied, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
                        isCopied = false
                    }
                    .onChange(of: text) { isCopied = false }
                }

                ForEach(Dictionary(grouping: times, by: \.date).sorted { $0.key < $1.key }, id: \.key) { day, times in
                    Section { LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) { ForEach(times) { row($0) } } } header: {
                        HStack(spacing: 8) {
                            Text(CivilTime.title(day, "EEE d MMM")).foregroundStyle(theme.textPrimary)
                            if let note = times.first?.dayNote { Text("✦ \(note)").foregroundStyle(theme.goldText).lineLimit(1) }
                        }
                        .font(.ui(15, .semibold)).textCase(nil)
                    }
                    .listRowBackground(Color.clear).listRowInsets(.init(top: 10, leading: 0, bottom: 10, trailing: 0))
                }
                if times.isEmpty {
                    Text("Nothing open in the next \(options.days) days. Try longer hours or a shorter event.")
                        .font(.editorial(.title2)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity).listRowBackground(Color.clear)
                }
                if let further = Self.reach.first(where: { $0 > options.days }) {
                    Button("Look \(further) days ahead") { options.days = further }
                        .foregroundStyle(theme.goldText).listRowBackground(theme.elevated)
                }
            }
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .scrollContentBackground(.hidden).background(theme.sky)
            .navigationTitle("Find a time").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .onChange(of: hours) { (options.earliestMin, options.latestMin) = (hours.range.0 * 60, hours.range.1 * 60) }
        .onChange(of: travel) { (options.buffers.travelMin, options.buffers.recoveryMin) = (travel, travel) }
    }

    private var other: TimeZone? { options.otherTz.flatMap(TimeZone.init(identifier:)) }

    private func row(_ time: OpenTime) -> some View {
        Button {
            pick(time, options)
            dismiss()
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(time.startLabel)–\(time.endLabel)").font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary)
                if let there = time.other, let other {
                    let day = there.dayOffset == 0 ? "" : CivilTime.title(there.date, "EEE ")
                    Text("\(day)\(there.startLabel)–\(there.endLabel) \(AppSettings.cityName(other))").font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textSecondary)
                }
            }
            .monospacedDigit().multilineTextAlignment(.leading)
            .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(theme.elevated, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(theme.border))
        }
        .buttonStyle(.plain).accessibilityIdentifier("find-time")
    }
}
