import SwiftUI
import TokizoraCoreKit

/// The moon as a disc with its lit part. Waxing is lit on the right in the north; south of the equator
/// the sky is the other way round. Drawn, never an emoji.
struct MoonView: View {
    let moon: Moon
    var isSouthern = false
    var size = 18.0
    @Environment(\.theme) private var theme

    var body: some View {
        let isLitRight = moon.isWaxing != isSouthern
        let lit = min(max(moon.lit, 0), 1)
        Canvas { context, canvas in
            let r = min(canvas.width, canvas.height) / 2 - 0.5
            let c = CGPoint(x: canvas.width / 2, y: canvas.height / 2)
            let disc = Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
            context.fill(disc, with: .color(theme.gold.opacity(0.16)))
            context.clip(to: disc)
            let half = CGRect(x: isLitRight ? c.x : c.x - r, y: c.y - r, width: r, height: 2 * r)
            context.fill(Path(half), with: .color(theme.gold))
            // The terminator: a crescent takes an ellipse of dark off the lit half, a gibbous adds one of light.
            let rx = abs(1 - 2 * lit) * r
            let ellipse = Path(ellipseIn: CGRect(x: c.x - rx, y: c.y - r, width: 2 * rx, height: 2 * r))
            context.fill(ellipse, with: .color(lit < 0.5 ? theme.surface : theme.gold))
            if lit < 0.5 { context.fill(ellipse, with: .color(theme.gold.opacity(0.16))) }
            context.stroke(disc, with: .color(theme.gold.opacity(0.7)), lineWidth: 0.8)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

extension SkyDay {
    /// "Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44."
    var spoken: String {
        var text = "\(moon.name), \(Int((moon.lit * 100).rounded()))% lit."
        if let sunriseLabel, let sunsetLabel { text += " Sunrise \(sunriseLabel), sunset \(sunsetLabel)." } else if let polar { text += " Sun: \(polar.lowercased())." }
        return text
    }
}

/// The day's moon and sun in one quiet line under the week strip; a tap opens the Sky card.
struct SkyLine: View {
    let day: String
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var isCardOpen = false

    var body: some View {
        if let sky = store.sky(day) {
            Button { isCardOpen = true } label: {
                HStack(spacing: 8) {
                    MoonView(moon: sky.moon, isSouthern: store.skyIsSouthern, size: 18)
                    if let rise = sky.sunriseLabel, let set = sky.sunsetLabel {
                        Text("\(rise) ↑ \(set) ↓")
                    } else if let polar = sky.polar {
                        Text(polar)
                    }
                    Spacer(minLength: 0)
                }
                .font(.ui(13, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
                .padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .accessibilityLabel(sky.spoken).accessibilityHint("Opens the sky for this day").accessibilityIdentifier("sky-line")
            .sheet(isPresented: $isCardOpen) { SkyCard(day: day).themed(theme) }
        }
    }
}

/// Sunrise, sunset, the moon and the golden, blue and twilight bands of one day.
struct SkyCard: View {
    let day: String
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let sky = store.sky(day) {
                    Section {
                        if let rise = sky.sunriseLabel, let set = sky.sunsetLabel {
                            row("Sunrise", rise)
                            row("Sunset", set)
                        } else if let polar = sky.polar {
                            row("Sun", polar)
                        }
                        HStack(spacing: 10) {
                            MoonView(moon: sky.moon, isSouthern: store.skyIsSouthern, size: 24)
                            Text(sky.moon.name).font(.ui(16))
                            Spacer()
                            Text("\(Int((sky.moon.lit * 100).rounded()))% lit").font(.ui(15)).monospacedDigit().foregroundStyle(theme.textSecondary)
                        }
                        .frame(minHeight: 44).accessibilityElement(children: .combine).listRowBackground(theme.elevated)
                    } header: { FormNote(CivilTime.title(day, "EEEE, MMMM d") + (store.skyCity.map { " · \($0.name)" } ?? "")) }
                    if !sky.bands.isEmpty {
                        Section {
                            ForEach(sky.bands, id: \.self) { row($0.name, "\($0.startLabel)–\($0.endLabel)") }
                        } header: { FormNote("Light") }
                    }
                }
            }
            .listRowBackground(theme.elevated)
            .font(.ui(16)).foregroundStyle(theme.textPrimary).scrollContentBackground(.hidden).background(theme.sky)
            .navigationTitle("Sky").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ name: String, _ value: String) -> some View {
        HStack { Text(name); Spacer(); Text(value).monospacedDigit().foregroundStyle(theme.textSecondary) }
            .frame(minHeight: 44).accessibilityElement(children: .combine).listRowBackground(theme.elevated)
    }
}

/// Where the bands of a day fall on its grid, in minutes of the day in the view zone.
enum SkyBandMarks {
    struct Mark: Equatable {
        var kind: SkyDay.Band.Kind
        var from: Int
        var to: Int
    }

    /// The part of each band that lies on `day`; the others are dropped.
    static func marks(_ bands: [SkyDay.Band], on day: String, zone: TimeZone) -> [Mark] {
        bands.compactMap { band in
            guard let start = CivilTime.parseInstant(band.startUtc), let end = CivilTime.parseInstant(band.endUtc) else { return nil }
            let first = CivilTime.day(start, in: zone) == day ? CivilTime.minuteOfDay(start, in: zone) : 0
            let last = CivilTime.day(end, in: zone) == day ? CivilTime.minuteOfDay(end, in: zone) : 1440
            guard CivilTime.day(start, in: zone) <= day, CivilTime.day(end, in: zone) >= day, first < last else { return nil }
            return Mark(kind: band.kind, from: first, to: last)
        }
    }
}

/// Settings: "Moon and sun", off or a city.
struct SkySettingsSection: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        @Bindable var settings = store.settings
        Section {
            NavigationLink {
                CityPicker()
            } label: {
                LabeledContent("Moon and sun", value: store.skyCity?.name ?? "Off")
            }
            .accessibilityIdentifier("sky-setting")
            if store.skyCity != nil {
                Toggle("Show golden and blue hour", isOn: $settings.showSkyBands).tint(theme.gold).accessibilityIdentifier("sky-bands")
                Toggle("Golden hour ends at the horizon", isOn: Binding(get: { store.preferences.goldenAboveHorizon }, set: { store.setGoldenAboveHorizon($0) })).tint(theme.gold)
            }
        } footer: { FormNote("Shows the moon, and sunrise and sunset, for the city you choose. It is worked out on this \(Device.name).") }
    }
}

struct CityPicker: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    private var cities: [SkyCity] {
        let query = search.trimmingCharacters(in: .whitespaces)
        return query.isEmpty ? store.skyCities : store.skyCities.filter { $0.name.localizedCaseInsensitiveContains(query) || $0.country.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        List {
            Group {
                if search.isEmpty { row("Off", nil, id: nil) }
                ForEach(cities) { row($0.name, $0.country, id: $0.id) }
            }
            .listRowBackground(theme.elevated)
        }
        .scrollContentBackground(.hidden).background(theme.sky)
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "City")
        .navigationTitle("Moon and sun")
    }

    private func row(_ name: String, _ country: String?, id: String?) -> some View {
        let isChosen = store.preferences.skyCity == id
        return Button {
            store.setSkyCity(id)
            dismiss()
        } label: {
            HStack {
                Text(name).font(.ui(16)).foregroundStyle(theme.textPrimary)
                if let country { Text(country).font(.ui(14)).foregroundStyle(theme.textTertiary) }
                Spacer()
                if isChosen { Image(systemName: "checkmark").foregroundStyle(theme.goldText) }
            }
            .frame(minHeight: 44)
        }
        .accessibilityAddTraits(isChosen ? .isSelected : []).accessibilityIdentifier("sky-city-\(id ?? "off")")
    }
}
