import SwiftUI
import TokizoraCoreKit
import UIKit
import Vision
import VisionKit

/// Reads the words in a picture on the device (English and Japanese); nothing leaves the phone.
enum TextRecognizer {
    static func recognize(_ image: CGImage) async -> String {
        await Task.detached(priority: .userInitiated) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["en-US", "ja-JP"]
            request.usesLanguageCorrection = true
            try? VNImageRequestHandler(cgImage: image).perform([request])
            return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        }.value
    }
}

extension CalendarStore {
    /// Drafts for the events in a block of text, ready to review. Nothing is saved.
    func findEvents(in text: String, now: Date = .now) -> [CalendarItem] {
        let zone = settings.viewZone
        let found = (try? Engine().findEvents(in: text, nowLocal: CivilTime.local(now, in: zone), tz: zone.identifier)) ?? []
        return found.map { ItemDraft(item: $0, isNew: true, viewZone: zone).build().with(id: Engine.newId("scan"), kind: $0.kind) }
    }
}

private extension CalendarItem {
    func with(id: String, kind: ItemKind) -> CalendarItem {
        var copy = self
        (copy.id, copy.kind) = (id, kind)
        return copy
    }
}

/// Apple's document scanner, which asks for the camera itself when it opens.
struct DocumentCamera: UIViewControllerRepresentable {
    let done: ([CGImage]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: ([CGImage]) -> Void
        init(done: @escaping ([CGImage]) -> Void) { self.done = done }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            done((0..<scan.pageCount).compactMap { scan.imageOfPage(at: $0).cgImage })
        }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { done([]) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { done([]) }
    }
}

#if DEBUG
/// A flyer drawn in the test, standing in for the photo picker.
enum TestPicture {
    static func make(_ kind: String) -> CGImage {
        let lines = kind == "blank" ? ["Hello there"] : ["Winter Concert", "Friday, December 18 at 7:00 PM", "City Hall"]
        let image = UIGraphicsImageRenderer(size: CGSize(width: 1000, height: 500)).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 1000, height: 500))
            for (i, line) in lines.enumerated() {
                (line as NSString).draw(at: CGPoint(x: 40, y: 40 + i * 140), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 64), .foregroundColor: UIColor.black])
            }
        }
        return image.cgImage!
    }
}
#endif
