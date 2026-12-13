import EventKitUI
import SwiftUI

/// Apple's own page for an event of the phone's calendar; changes made here happen in that calendar.
struct DeviceEventView: UIViewControllerRepresentable {
    let event: EKEvent
    let done: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done) }

    func makeUIViewController(context: Context) -> UINavigationController {
        let page = EKEventViewController()
        page.event = event
        page.allowsEditing = true
        page.delegate = context.coordinator
        return UINavigationController(rootViewController: page)
    }

    func updateUIViewController(_ controller: UINavigationController, context: Context) {}

    final class Coordinator: NSObject, EKEventViewDelegate {
        private let done: () -> Void
        init(_ done: @escaping () -> Void) { self.done = done }
        func eventViewController(_ controller: EKEventViewController, didCompleteWith action: EKEventViewAction) { done() }
    }
}
