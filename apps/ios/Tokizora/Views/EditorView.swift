import SwiftUI
import TokizoraCoreKit

struct EditorView: View {
    @State var draft: ItemDraft
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var askDelete = false
    @State private var askScope: [SeriesScope] = []
    @State private var newStep = ""
    @State private var failure: String?
    @State private var sharing: SharedFile?
    @FocusState private var titleFocused: Bool

    static let colors = [("#7C9EF8", "Periwinkle"), ("#E684A7", "Rose"), ("#E8C87A", "Gold"), ("#64D2C5", "Teal"), ("#F07178", "Coral")]

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    mainSection
                    timeSection
                    if draft.when != .unscheduled, draft.when != .allDay {
                        bufferSection
                        travelSection
                        alertSection
                    }
                    detailSection
                    if draft.item.kind == .task || !draft.item.checklist.isEmpty { checklistSection }
                    if !draft.isNew { deleteSection }
                }
                .listRowBackground(theme.elevated)
            }
            .id(draft.id) // A copy starts at the top of a form of its own.
            .scrollContentBackground(.hidden).background(theme.sky)
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .navigationTitle(draft.isNew ? "New item" : "Edit").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(draft.problem != nil).accessibilityIdentifier("editor-save")
                        .scopeDialog("Change repeating item?", scopes: $askScope) { save($0) }
                }
            }
        }
        .onAppear { if draft.isNew { titleFocused = true } }
        .interactiveDismissDisabled(draft.isNew && !draft.item.title.isEmpty)
    }

    private func save() {
        let item = draft.build()
        guard store.series(of: item) != nil else { return finish(store.save(item, travel: draft.travelChange)) }
        let scopes = SeriesScope.choices(from: draft.original, to: item)
        switch scopes {
        case []: finish(draft.travelChange.map { store.setTravel($0) } ?? true)
        case [.one]: save(.one)
        default: askScope = scopes
        }
    }

    private func save(_ scope: SeriesScope) { finish(store.save(draft.build(), from: draft.original, scope: scope, travel: draft.travelChange)) }

    private var mainSection: some View {
        Section {
            TextField("Title", text: $draft.item.title, axis: .vertical).font(.ui(18, .medium)).focused($titleFocused)
                .accessibilityIdentifier("editor-title")
            Picker("Type", selection: $draft.item.kind) {
                Text("Event").tag(ItemKind.event)
                Text("Task").tag(ItemKind.task)
                Text("To be decided").tag(ItemKind.tbdDraft)
                Text("Trip or theme").tag(ItemKind.context)
            }
            let calendars = store.choices(for: draft)
            if !calendars.isEmpty {
                Picker("Calendar", selection: $draft.item.calendarId) { ForEach(calendars) { Text($0.displayName).tag($0.id) } }
                    .accessibilityIdentifier("editor-calendar")
            }
            if draft.item.kind == .task { Toggle("Done", isOn: $draft.item.isCompleted).tint(theme.gold) }
        } footer: {
            if let message = failure { FormNote(message, isError: true) }
            else if draft.isOccurrence { FormNote("Part of a repeating series. You choose which ones change when you save.") }
        }
    }

    private var timeSection: some View {
        Section {
            Picker("Time", selection: Binding(get: { draft.when }, set: { draft.setWhen($0) })) {
                ForEach(ItemDraft.When.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            if draft.when != .unscheduled {
                let parts: DatePickerComponents = draft.when == .allDay ? .date : [.date, .hourAndMinute]
                Group {
                    DatePicker("Starts", selection: $draft.start, displayedComponents: parts)
                    DatePicker("Ends", selection: $draft.end, in: draft.start..., displayedComponents: parts)
                }
                .environment(\.timeZone, draft.pickerZone)
                .environment(\.calendar, CivilTime.calendar(draft.pickerZone, startingOn: store.weekStart))
                if !draft.isOccurrence || draft.original.rrule != nil { repeatPicker }
            }
        } footer: {
            FormNote(draft.when.explanation)
        }
    }

    private var repeatPicker: some View {
        Picker("Repeats", selection: Binding(get: { draft.item.rrule ?? "" }, set: { draft.item.rrule = $0.isEmpty ? nil : $0 })) {
            ForEach(ItemDraft.Repeat.allCases) { Text($0.label).tag($0.rawValue) }
            if let rule = draft.item.rrule, ItemDraft.Repeat(rawValue: rule) == nil { Text("Custom").tag(rule) }
        }
    }

    private var bufferSection: some View {
        Section {
            stepper("Prep", $draft.item.buffers.prepMin)
            if isTravelAuto { LabeledContent("Travel", value: "Automatic") } else { stepper("Travel", $draft.item.buffers.travelMin) }
            stepper("Recovery", $draft.item.buffers.recoveryMin)
        } header: { FormNote("Time around it") }
    }

    private var isTravelAuto: Bool { store.travel.settings.enabled && draft.travel != nil }

    private var travelSection: some View {
        let settings = store.travel.settings
        return Section {
            Toggle("Automatic travel time", isOn: Binding(get: { isTravelAuto }, set: { draft.travel = $0 ? TravelPlan(mode: settings.defaultMode) : nil }))
                .tint(theme.gold).disabled(!settings.enabled).accessibilityIdentifier("editor-travel")
            if let plan = draft.travel, settings.enabled {
                Picker("Travel by", selection: Binding(get: { plan.mode }, set: { draft.travel?.mode = $0 })) {
                    ForEach(TravelMode.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                Picker("Starting from", selection: Binding(get: { plan.origin.isCustom ? .custom("") : plan.origin }, set: { draft.travel?.origin = $0 })) {
                    Text("The event before, or home").tag(TravelOrigin.auto)
                    Text("Home").tag(TravelOrigin.home)
                    Text("Work").tag(TravelOrigin.work)
                    Text("Another place").tag(TravelOrigin.custom(""))
                }
                if case let .custom(address) = plan.origin {
                    TextField("Starting address", text: Binding(get: { address }, set: { draft.travel?.origin = .custom($0) }))
                        .textContentType(.fullStreetAddress).accessibilityIdentifier("editor-travel-from")
                }
            }
        } footer: { FormNote(travelNote) }
    }

    private var travelNote: String {
        guard store.travel.settings.enabled else { return "Turn on automatic travel time in Settings to use it here." }
        guard let plan = draft.travel else { return "Works out when to leave. Only you see it." }
        if draft.item.location.trimmingCharacters(in: .whitespaces).isEmpty { return "Add a location to this event to estimate travel." }
        if plan == draft.originalTravel {
            if store.noOrigin.contains(draft.item.travelKey) {
                return switch plan.origin {
                case .work: "Add a work address in Settings to plan travel from work."
                case .custom: "Add a starting address to plan this trip."
                default: "Add a home address in Settings to plan travel from home."
                }
            }
            if let estimate = plan.estimate {
                return "About \(CivilTime.duration(estimate.minutes)) \(plan.mode.phrase) · \(estimate.originLabel) · demo estimate"
            }
        }
        return "Worked out when you save. Times are demo estimates until live maps arrive."
    }

    private static let alerts: [(Int?, String)] = [
        (nil, "Automatic"), (-1, "None"), (0, "On time"), (5, "5 min early"), (15, "15 min early"), (30, "30 min early"), (60, "1 hour early"),
        (120, "2 hours early"), (1440, "1 day early"), (2880, "2 days early"), (10080, "1 week early"),
    ]

    private var alertSection: some View {
        Section {
            Picker("Alert", selection: $draft.item.alertLeadMin) {
                ForEach(Self.alerts, id: \.1) { Text($0.1).tag($0.0) }
                if !Self.alerts.contains(where: { $0.0 == draft.item.alertLeadMin }) { Text("Custom").tag(draft.item.alertLeadMin) }
            }
            .accessibilityIdentifier("editor-alert")
        } footer: { FormNote(store.settings.alertsOn ? "Counted from when prep and travel begin." : "Alerts are off. Turn them on in Settings to get this one.") }
    }

    private func stepper(_ name: String, _ value: Binding<Int>) -> some View {
        Stepper(value: value, in: 0...720, step: 5) {
            HStack {
                Text(name)
                Spacer()
                Text(value.wrappedValue == 0 ? "None" : CivilTime.duration(value.wrappedValue)).monospacedDigit().foregroundStyle(theme.textSecondary)
            }
        }
    }

    private var detailSection: some View {
        Section {
            TextField("Location", text: $draft.item.location)
            TextField("Notes", text: $draft.item.notes, axis: .vertical).lineLimit(2...8)
            // A calendar with a color colors everything in it.
            if draft.when != .floating, store.layerColors[draft.item.calendarId] == nil {
                Picker("Color", selection: $draft.item.colorHex) {
                    Text("Automatic").tag(String?.none)
                    ForEach(Self.colors, id: \.0) { Text($0.1).tag(Optional($0.0)) }
                    if let hex = draft.item.colorHex, !Self.colors.contains(where: { $0.0 == hex }) { Text("Custom").tag(Optional(hex)) }
                }
            }
        }
    }

    private var checklistSection: some View {
        Section {
            ForEach($draft.item.checklist) { $step in
                HStack {
                    Button { step.done.toggle() } label: { Image(systemName: step.done ? "checkmark.circle.fill" : "circle").frame(width: 32, height: 32) }
                        .buttonStyle(.plain).foregroundStyle(step.done ? theme.goldText : theme.textTertiary)
                        .accessibilityLabel(step.done ? "Mark \(step.label) not done" : "Mark \(step.label) done")
                    TextField("Step", text: $step.label).strikethrough(step.done)
                }
            }
            .onDelete { draft.item.checklist.remove(atOffsets: $0) }
            TextField("Add a step", text: $newStep).onSubmit {
                let label = newStep.trimmingCharacters(in: .whitespaces)
                guard !label.isEmpty else { return }
                draft.item.checklist.append(ChecklistItem(id: Engine.newId("step"), label: label))
                newStep = ""
            }
        } header: { FormNote("Checklist") }
    }

    private var deleteSection: some View {
        Section {
            Button("Duplicate") {
                guard let copy = store.duplicate(draft.build()) else { return }
                draft = copy
                titleFocused = true
            }
            .foregroundStyle(theme.goldText)
            .accessibilityIdentifier("editor-duplicate")
            Button("Share as .ics") {
                sharing = store.exportFile(item: draft.item.recurrenceMasterId ?? draft.item.id).map(SharedFile.init)
            }
            .foregroundStyle(theme.goldText)
            .accessibilityIdentifier("editor-share")
            .sheet(item: $sharing) { ShareSheet(url: $0.url) }
            if let id = draft.item.recurrenceMasterId, let series = store.stored(id) {
                Button("Edit the whole series") { draft = store.draft(series) }
                    .foregroundStyle(theme.goldText)
            }
            Button("Delete", role: .destructive) {
                if draft.isOccurrence || draft.item.rrule != nil { askDelete = true } else { finish(store.remove(draft.item)) }
            }
            .foregroundStyle(theme.coralText)
            .accessibilityIdentifier("editor-delete")
            .confirmationDialog("Delete repeating item?", isPresented: $askDelete, titleVisibility: .visible) {
                if draft.isOccurrence {
                    Button("Delete this one only", role: .destructive) { finish(store.remove(draft.original)) }
                    if draft.original.rrule != nil {
                        Button("Delete this and following", role: .destructive) { finish(store.removeFollowing(draft.original)) }
                    }
                }
                Button("Delete the whole series", role: .destructive) { finish(store.removeSeries(of: draft.item)) }
            }
        }
    }

    private func finish(_ done: Bool) {
        if done { dismiss() } else { failure = store.toast?.text ?? "That change couldn’t be made." }
    }
}

extension View {
    /// Asks which occurrences a change is for while `scopes` is not empty.
    func scopeDialog(_ title: String, scopes: Binding<[SeriesScope]>, choose: @escaping (SeriesScope) -> Void) -> some View {
        confirmationDialog(title, isPresented: Binding(get: { !scopes.wrappedValue.isEmpty }, set: { if !$0 { scopes.wrappedValue = [] } }), titleVisibility: .visible) {
            ForEach(scopes.wrappedValue, id: \.self) { scope in
                Button(scope == .one ? "Only this one" : scope == .following ? "This and following" : "All of them") { choose(scope) }
            }
        }
    }
}

extension TravelMode {
    var label: String {
        switch self {
        case .driving: "Driving"
        case .transit: "Public transport"
        case .walking: "Walking"
        case .cycling: "Cycling"
        }
    }

    var phrase: String {
        switch self {
        case .driving: "driving"
        case .transit: "by public transport"
        case .walking: "on foot"
        case .cycling: "by bike"
        }
    }
}

private extension TravelOrigin {
    var isCustom: Bool { if case .custom = self { true } else { false } }
}
