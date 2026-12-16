import Foundation
import TokizoraCoreKit

/// What the Share extension and the agenda widget leave for the app: a file in the app group. The app
/// takes entries in when it opens or comes forward and removes one only after it is saved; the widget
/// applies them to its own copy when it draws, so both show the same.
struct Outbox {
    struct Entry: Codable, Equatable, Identifiable {
        var id = UUID().uuidString
        /// A new item to add.
        var item: CalendarItem?
        /// A task to tick off.
        var completeId: String?
    }

    let url: URL

    /// `nil` where the app group isn't set up.
    static var standard: Outbox? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.hoshizora.tokizora.app").map { Outbox(url: $0.appending(path: "outbox.json")) }
    }

    func read() -> [Entry] {
        var entries: [Entry] = []
        coordinate(reading: true) { entries = (try? Data(contentsOf: $0)).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? [] }
        return entries
    }

    @discardableResult
    func append(_ entry: Entry) -> Bool { change { $0 + [entry] } }

    @discardableResult
    func remove(_ ids: Set<String>) -> Bool { change { $0.filter { !ids.contains($0.id) } } }

    private func change(_ body: ([Entry]) -> [Entry]) -> Bool {
        var done = false
        coordinate(reading: false) { url in
            let old = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? []
            guard let data = try? JSONEncoder().encode(body(old)) else { return }
            done = (try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
        }
        return done
    }

    private func coordinate(reading: Bool, _ body: (URL) -> Void) {
        var error: NSError?
        let coordinator = NSFileCoordinator()
        if reading { coordinator.coordinate(readingItemAt: url, options: [], error: &error, byAccessor: body) }
        else { coordinator.coordinate(writingItemAt: url, options: [], error: &error, byAccessor: body) }
    }

    /// Shows the entries on an engine that is only being read, such as the widget's copy of the calendar.
    func apply(to engine: Engine) {
        for entry in read() {
            if let item = entry.item, ((try? engine.item(item.id)) ?? nil) == nil { _ = try? engine.create(item) }
            if let id = entry.completeId, var item = (try? engine.item(id)) ?? nil, !item.isCompleted {
                item.isCompleted = true
                _ = try? engine.update(item)
            }
        }
    }
}
