import SwiftUI
import TokizoraCoreKit
import UIKit

/// Hoshizora colours. Names and values match apps/web/src/theme/tokens.ts and docs/BRAND.md.
struct Theme: Equatable {
    var isDark: Bool
    var sky, surface, elevated, border, gridLine: Color
    var textPrimary, textSecondary, textTertiary: Color
    var gold, goldText, blue, blueText, teal, tealText, rose, roseText, coral, coralText: Color
    /// Colours of the calendars that have one, by calendar id.
    var layerColors: [String: String] = [:]

    static let yozora = Theme(
        isDark: true,
        sky: Color(hex: 0x0B0C1A), surface: Color(hex: 0x101224), elevated: Color(hex: 0x171A33),
        border: .white.opacity(0.08), gridLine: .white.opacity(0.06),
        textPrimary: Color(hex: 0xF3F4FA), textSecondary: Color(hex: 0x9CA3C4), textTertiary: Color(hex: 0x8189B0),
        gold: Color(hex: 0xE8C87A), goldText: Color(hex: 0xE8C87A), blue: Color(hex: 0x7C9EF8), blueText: Color(hex: 0x7C9EF8),
        teal: Color(hex: 0x64D2C5), tealText: Color(hex: 0x64D2C5), rose: Color(hex: 0xE684A7), roseText: Color(hex: 0xE684A7),
        coral: Color(hex: 0xF07178), coralText: Color(hex: 0xF07178))

    static let asazora = Theme(
        isDark: false,
        sky: Color(hex: 0xF6F5F0), surface: Color(hex: 0xEFEDE6), elevated: .white,
        border: Color(hex: 0x14162B).opacity(0.10), gridLine: Color(hex: 0x14162B).opacity(0.08),
        textPrimary: Color(hex: 0x14162B), textSecondary: Color(hex: 0x525874), textTertiary: Color(hex: 0x5F6684),
        gold: Color(hex: 0xB58B2E), goldText: Color(hex: 0x7A5A10), blue: Color(hex: 0x4A6FE0), blueText: Color(hex: 0x2F52C4),
        teal: Color(hex: 0x1E8F85), tealText: Color(hex: 0x116A64), rose: Color(hex: 0xC7537F), roseText: Color(hex: 0xA33A64),
        coral: Color(hex: 0xD94B54), coralText: Color(hex: 0xAE2F38))

    /// `name` is the setting's: yozora, asazora or system.
    static func named(_ name: String, isNight: Bool) -> Theme { name == "asazora" || (name == "system" && !isNight) ? .asazora : .yozora }

    func with(layerColors: [String: String]) -> Theme {
        var copy = self
        copy.layerColors = layerColors
        return copy
    }

    /// A month cell's tint by `busyLevel`: the gold-soft token (gold at 14%) at a third, two thirds and full strength.
    func busyShade(_ level: Int) -> Color { gold.opacity(0.14 * Double(min(max(level, 0), 3)) / 3) }

    /// Stored colours are the night accents; daylight needs their darker partners.
    func accent(hex: String) -> Color {
        switch hex.uppercased() {
        case "#E8C87A": gold
        case "#7C9EF8": blue
        case "#64D2C5": teal
        case "#E684A7": rose
        case "#F07178": coral
        default: Int(hex.dropFirst(), radix: 16).map { Color(hex: $0) } ?? blue
        }
    }

    /// Same order as resolveCardAccent in apps/web/src/utils/layerStyle.ts.
    func accent(for timed: TimedItem) -> Color {
        if timed.busyOnly { return textTertiary }
        if timed.isFloating { return teal }
        if let layer = timed.layerColor { return accent(hex: layer) }
        return accent(for: timed.item)
    }

    func accent(for item: CalendarItem) -> Color {
        if case .floatingLocal = item.timeMode { return teal }
        if let layer = layerColors[item.calendarId] { return accent(hex: layer) }
        if let hex = item.colorHex { return accent(hex: hex) }
        return item.kind == .event ? blue : gold
    }
}

extension Color {
    init(hex: Int) {
        self.init(.sRGB, red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

extension EnvironmentValues {
    @Entry var theme: Theme = .yozora
}

/// Outfit for the interface, Cormorant Garamond for editorial moments only (month hero, 時空, empty
/// states). Falls back to the system's sans and serif while the font files are not bundled.
extension Font {
    static func ui(_ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: TextStyle = .body) -> Font {
        .custom("Outfit", size: size, relativeTo: style).weight(weight)
    }

    /// Month and screen titles, the mark and empty states only.
    static func editorial(_ style: TextStyle) -> Font {
        let sizes: [TextStyle: CGFloat] = [.largeTitle: 38, .title: 32, .title2: 25]
        return .custom("Cormorant Garamond", size: sizes[style] ?? 25, relativeTo: style).weight(.semibold)
    }
}

extension UIFont {
    /// For UIKit-drawn controls. Weights are set on the variable font's own axis; iOS has no names for them.
    static func outfit(_ weight: Int, _ size: CGFloat) -> UIFont {
        let wght = 0x7767_6874 // "wght"
        let variation = UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String)
        return UIFont(descriptor: UIFontDescriptor(fontAttributes: [.family: "Outfit", variation: [wght: weight]]), size: size)
    }
}

/// Section title or note inside a form, quieter than the rows.
struct FormNote: View {
    let text: String
    var isError = false
    @Environment(\.theme) private var theme
    init(_ text: String, isError: Bool = false) { (self.text, self.isError) = (text, isError) }
    var body: some View {
        Text(text).font(.ui(13)).foregroundStyle(isError ? theme.coralText : theme.textSecondary).textCase(nil)
    }
}
