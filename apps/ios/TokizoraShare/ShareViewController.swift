import SwiftUI
import TokizoraCoreKit
import UIKit
import UniformTypeIdentifiers

/// Text or a link shared from another app, for review in our own sheet. Nothing is added without Add to calendar.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        Task { @MainActor in
            let (text, link) = await shared()
            let data = WidgetData.read()
            let engine = (try? data?.engine()) ?? Engine()
            let view = ShareView(text: text, link: link, appearance: data?.appearance ?? "yozora", zone: data?.zone ?? .current, engine: engine,
                                 outbox: .standard) { [weak self] _ in self?.extensionContext?.completeRequest(returningItems: nil) }
            let host = UIHostingController(rootView: view)
            addChild(host)
            host.view.frame = self.view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            self.view.addSubview(host.view)
            host.didMove(toParent: self)
        }
    }

    /// The words and the link of what was shared, either of them possibly empty.
    private func shared() async -> (String, URL?) {
        var text = "", link: URL?
        for item in (extensionContext?.inputItems as? [NSExtensionItem]) ?? [] {
            text = text.isEmpty ? item.attributedContentText?.string ?? "" : text
            for provider in item.attachments ?? [] {
                if link == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, url.scheme?.hasPrefix("http") == true { link = url }
                if text.isEmpty, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                   let shared = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { text = shared }
            }
        }
        // A page often comes as its link alone; the link is not words for the title.
        if let link, text.trimmingCharacters(in: .whitespacesAndNewlines) == link.absoluteString { text = "" }
        return (text, link)
    }
}
