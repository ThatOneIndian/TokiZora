import Foundation
import TokizoraCoreKit

extension CalendarStore {
    /// Takes in what the Share extension and the widget left: new items as one undo step, ticked tasks.
    /// An entry is removed only once it is saved, and an item that is already there is never added twice.
    func takeInOutbox() {
        guard isReady, let outbox else { return }
        let entries = outbox.read()
        var done = Set<String>()
        for entry in entries {
            guard let id = entry.completeId else { continue }
            guard var item = stored(id) else { done.insert(entry.id); continue } // Gone since.
            if item.isCompleted { done.insert(entry.id); continue }
            item.isCompleted = true
            if save(item) { done.insert(entry.id) }
        }
        let added = entries.filter { $0.item != nil }
        let fresh = added.compactMap(\.item).filter { stored($0.id) == nil }
        done.formUnion(added.filter { $0.item.map { stored($0.id) != nil } ?? false }.map(\.id))
        if !fresh.isEmpty, add(fresh), toast?.isError != true {
            done.formUnion(added.map(\.id))
            toast = Toast(text: fresh.count == 1 ? "Added “\(fresh[0].shownTitle)” from Share." : "Added \(fresh.count) items from Share.", action: .undo)
            if let day = fresh[0].firstDay(in: settings.viewZone) { selectedDay = day }
        }
        if !done.isEmpty { outbox.remove(done) }
    }
}
