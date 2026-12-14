import PhotosUI
import SwiftUI
import VisionKit
import TokizoraCoreKit

struct QuickAddSheet: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @FocusState private var focused: Bool
    @State private var picked: PhotosPickerItem?
    @State private var isReading = false
    @State private var camera = false
    @State private var scan: Scan?

    private struct Scan: Identifiable {
        let id = UUID()
        var drafts: [CalendarItem]
    }

    /// `text` fills the field in, for a shortcut or the Share extension.
    init(text: String = "") { _text = State(initialValue: text) }

    private static let examples = ["Dentist Thu 2pm 1h +25m drive", "task Book tickets", "tbd Dinner with Sam", "Yoga every Tue 6 pm", "trip: Kyoto Dec 14-18"]

    var body: some View {
        let parsed = store.parse(text)
        let ready = parsed.map { !$0.draft.title.isEmpty } ?? false
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("✦ Quick add").font(.ui(18, .semibold, relativeTo: .headline)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { dismiss() }.font(.ui(16)).frame(minHeight: 44)
                }
                TextField("Dentist Thu 2pm 1h", text: $text)
                    .font(.ui(18)).foregroundStyle(theme.textPrimary).focused($focused)
                    .submitLabel(.done).autocorrectionDisabled().onSubmit { add(parsed) }
                    .padding(14).background(theme.elevated, in: .rect(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(theme.gold.opacity(0.6)))
                    .accessibilityIdentifier("quick-add-field")
                templateChips
                pictureButtons
                if let parsed, ready { QuickAddPreview(parsed: parsed, zone: store.settings.viewZone, locale: store.locale) } else { examples }
                ForEach(parsed?.warnings ?? [], id: \.self) { warning in
                    Label(warning, systemImage: "exclamationmark.circle").font(.ui(14)).monospacedDigit().foregroundStyle(theme.coralText)
                        .accessibilityIdentifier("quick-add-warning")
                }
                Button { add(parsed) } label: {
                    Text("Add to calendar").font(.ui(17, .semibold)).frame(maxWidth: .infinity, minHeight: 50)
                        .background(theme.gold, in: .rect(cornerRadius: 14)).foregroundStyle(theme.isDark ? theme.sky : .white)
                }
                .disabled(!ready).opacity(ready ? 1 : 0.45)
                .accessibilityIdentifier("quick-add-save")
            }
            .padding(20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.medium, .large])
        .onAppear { focused = true }
        .sheet(item: $scan) { found in FlyerResultsView(drafts: found.drafts) { scan = nil; dismiss() }.themed(theme) }
        .fullScreenCover(isPresented: $camera) { DocumentCamera { images in camera = false; read(images) }.ignoresSafeArea() }
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data)?.cgImage else { return }
                read([image])
            }
        }
    }

    /// A photo from the library, or a page scanned with the camera; the words are read on the phone.
    private var pictureButtons: some View {
        HStack(spacing: 8) {
            #if DEBUG
            if let at = CommandLine.arguments.firstIndex(of: "-uiTestingPicture") {
                button("Photo", "photo") { read([TestPicture.make(CommandLine.arguments[at + 1])]) }
            } else { photos }
            #else
            photos
            #endif
            if VNDocumentCameraViewController.isSupported { button("Scan", "doc.viewfinder") { camera = true } }
            if isReading { ProgressView().frame(minWidth: 44, minHeight: 44).accessibilityLabel("Reading the picture") }
            Spacer(minLength: 0)
        }
    }

    private var photos: some View {
        PhotosPicker(selection: $picked, matching: .images) { label("Photo", "photo") }.accessibilityIdentifier("quick-add-photo")
    }

    private func button(_ title: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { label(title, icon) }.accessibilityIdentifier("quick-add-" + title.lowercased())
    }

    private func label(_ title: String, _ icon: String) -> some View {
        Label(title, systemImage: icon).font(.ui(15, .medium)).foregroundStyle(theme.goldText).padding(.horizontal, 12).frame(minHeight: 44)
            .background(theme.elevated, in: .capsule).overlay(Capsule().strokeBorder(theme.border))
    }

    private func read(_ images: [CGImage]) {
        guard !images.isEmpty else { return }
        isReading = true
        Task {
            var text = ""
            for image in images { text += await TextRecognizer.recognize(image) + "\n" }
            isReading = false
            scan = Scan(drafts: store.findEvents(in: text))
        }
    }

    private func add(_ parsed: ParsedQuickAdd?) {
        guard let item = parsed?.newItem(in: store.settings.viewZone), store.save(item) else { return }
        if let day = item.firstDay(in: store.settings.viewZone) { store.selectedDay = day }
        dismiss()
    }

    /// Templates to start from, while nothing or just a slash and the start of a name is typed.
    @ViewBuilder private var templateChips: some View {
        let typed = text.hasPrefix("/") ? text.dropFirst().lowercased() : ""
        let shown = text.isEmpty || text.hasPrefix("/") ? store.templates.filter { $0.name.lowercased().hasPrefix(typed) } : []
        if !shown.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(shown) { template in
                        Button { text = "/\(template.name) " } label: {
                            Text("/" + template.name).font(.ui(15, .medium)).foregroundStyle(theme.goldText).padding(.horizontal, 14)
                                .frame(minHeight: 44).background(theme.elevated, in: .capsule).overlay(Capsule().strokeBorder(theme.border))
                        }
                        .accessibilityLabel("Template \(template.name)").accessibilityIdentifier("template-chip")
                    }
                }
            }
            .scrollClipDisabled()
        }
    }

    private var examples: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Try").font(.ui(13, .medium)).foregroundStyle(theme.textTertiary)
            ForEach(Self.examples, id: \.self) { example in
                Button(example) { text = example }.font(.ui(15)).foregroundStyle(theme.textSecondary)
                    .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading).contentShape(.rect)
            }
        }
    }
}

extension CalendarItem {
    func firstDay(in zone: TimeZone) -> String? {
        switch timeMode {
        case let .fixedUtc(start, _): CivilTime.parseInstant(start).map { CivilTime.day($0, in: zone) }
        case let .floatingLocal(start, _, _): String(start.prefix(10))
        case let .allDay(start, _): start
        case .unscheduled: nil
        }
    }
}
