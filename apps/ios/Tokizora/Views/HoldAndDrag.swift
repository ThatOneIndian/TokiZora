import SwiftUI
import UIKit

/// Hold, then drag. A UIKit recogniser, because a SwiftUI drag inside a scroll view would
/// stop the day from scrolling and the days from paging.
struct HoldAndDrag: UIGestureRecognizerRepresentable {
    enum Phase {
        /// Heights, and `x`, in the view's own space. `isDragged` is false while the finger has not moved yet.
        case changed(anchor: Double, current: Double, x: Double, isDragged: Bool)
        case ended, cancelled
    }

    let onChange: (Phase) -> Void

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let hold = UILongPressGestureRecognizer()
        hold.minimumPressDuration = 0.35
        return hold
    }

    func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
        let drag = context.coordinator
        drag.onChange = onChange
        switch hold.state {
        case .began: drag.begin(hold, at: context.converter.localLocation)
        case .changed: drag.move(hold, to: context.converter.localLocation)
        case .ended: drag.finish(.ended)
        default: drag.finish(.cancelled)
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    @MainActor final class Coordinator {
        var onChange: (Phase) -> Void = { _ in }
        private var anchor = 0.0
        private var current = 0.0
        private var anchorX = 0.0
        private var x = 0.0
        private var isDragged = false
        private var edgeScroll: Task<Void, Never>?

        func begin(_ hold: UIGestureRecognizer, at point: CGPoint) {
            anchor = point.y
            current = point.y
            anchorX = point.x
            x = point.x
            isDragged = false
            report()
        }

        func move(_ hold: UIGestureRecognizer, to point: CGPoint) {
            current = point.y
            x = point.x
            isDragged = isDragged || max(abs(current - anchor), abs(x - anchorX)) > 8
            report()
            guard isDragged, edgeScroll == nil, let scroller = scroller(of: hold), depth(hold, in: scroller) != 0 else { return }
            // Near the top or bottom edge the day keeps scrolling, to reach hours out of view.
            edgeScroll = Task { [weak self] in
                while !Task.isCancelled, let self, self.depth(hold, in: scroller) != 0 {
                    let insets = scroller.adjustedContentInset
                    let last = max(-insets.top, scroller.contentSize.height + insets.bottom - scroller.bounds.height)
                    let target = min(max(scroller.contentOffset.y + self.depth(hold, in: scroller) * 5, -insets.top), last)
                    self.current += target - scroller.contentOffset.y
                    scroller.contentOffset.y = target
                    self.report()
                    try? await Task.sleep(for: .milliseconds(16))
                }
                self?.edgeScroll = nil
            }
        }

        func finish(_ phase: Phase) {
            edgeScroll?.cancel()
            edgeScroll = nil
            onChange(phase)
        }

        private func report() { onChange(.changed(anchor: anchor, current: current, x: x, isDragged: isDragged)) }

        /// How far the finger is into the top (negative) or bottom edge zone, from -1 to 1.
        private func depth(_ hold: UIGestureRecognizer, in scroller: UIScrollView) -> Double {
            let zone = 56.0
            let y = hold.location(in: scroller).y - scroller.bounds.minY
            let top = scroller.adjustedContentInset.top
            let bottom = scroller.bounds.height - scroller.adjustedContentInset.bottom
            return min(max((min(0, y - top - zone) + max(0, y - bottom + zone)) / zone, -1), 1)
        }

        /// The day's own scroll view, not the sideways one that turns the days.
        private func scroller(of hold: UIGestureRecognizer) -> UIScrollView? {
            // SwiftUI may attach the recogniser above the scroll view, so look from under the finger.
            guard let window = hold.view?.window else { return nil }
            var view = window.hitTest(hold.location(in: window), with: nil)
            while let v = view {
                if let scroll = v as? UIScrollView, scroll.contentSize.height > scroll.bounds.height + 1 { return scroll }
                view = v.superview
            }
            return nil
        }
    }
}
