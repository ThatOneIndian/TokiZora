/// "Soften repeating events": a paler fill and a lighter edge for repeating items. Text sits on the card's
/// own surface, so its contrast does not change. Never a dashed edge; that stays for tentative items.
enum CardSoftening {
    /// Share of the usual fill and of the usual edge that is kept.
    static let fill = 0.5
    static let edge = 0.55

    static func applies(_ isOn: Bool, recurring: Bool) -> Bool { isOn && recurring }
}
