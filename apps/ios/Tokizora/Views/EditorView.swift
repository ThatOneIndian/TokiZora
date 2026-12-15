import SwiftUI
import TokizoraCoreKit

struct EditorView: View {
    @State var draft: ItemDraft
    /// Hands the edited item back instead of saving it, for a draft that belongs to a list being reviewed.
    var collect: ((CalendarItem) -> Void)?
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var askDelete = false
    @State private var askScope: [SeriesScope] = []
    @State private var newStep = ""
    @State private var failure: String?
    @State private var sharing: SharedFile?
    @State private var namingTemplate = false
    @State private var templateName = ""
    @State private var savedTemplate: String?
    @State private var duplicatingTo = false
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
        if let collect { collect(item); return dismiss() }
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
            TripFields(draft: $draft)
            CopiesNote(item: draft.item)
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

    @ViewBuilder private var repeatPicker: some View {
        Picker("Repeats", selection: $draft.repeatChoice) {
            ForEach(ItemDraft.Repeat.allCases) { Text($0.label).tag($0.rawValue) }
            if draft.item.kind == .task { Text("Days after it is done…").tag(ItemDraft.afterDone) }
            if let rule = draft.item.rrule, ItemDraft.Repeat(rawValue: rule) == nil { Text("Custom").tag(rule) }
        }
        .accessibilityIdentifier("editor-repeat")
        if let days = draft.item.repeatAfterDays {
            Stepper(value: Binding(get: { days }, set: { draft.item.repeatAfterDays = $0 }), in: 1...365) {
                Text("Again \(days) \(days == 1 ? "day" : "days") after it is done").monospacedDigit()
            }
            .accessibilityIdentifier("editor-repeat-days")
        }
        if draft.repeatsYearly {
            Toggle("Counts from a year", isOn: Binding(get: { draft.item.startYear != nil }, set: { draft.item.startYear = $0 ? Calendar.current.component(.year, from: draft.start) : nil }))
                .tint(theme.gold).accessibilityIdentifier("editor-counts-from")
            if let year = draft.item.startYear {
                Stepper(value: Binding(get: { year }, set: { draft.item.startYear = $0 }), in: 1900...2200) {
                    Text("Counts from \(String(year))").monospacedDigit()
                }
                .accessibilityIdentifier("editor-counts-from-year")
            }
        }
    }

    private var bufferSection: some View {
        Section {
            MinutesStepper(name: "Prep", minutes: $draft.item.buffers.prepMin)
            if isTravelAuto { LabeledContent("Travel", value: "Automatic") } else { MinutesStepper(name: "Travel", minutes: $draft.item.buffers.travelMin) }
            MinutesStepper(name: "Recovery", minutes: $draft.item.buffers.recoveryMin)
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
                return "About \(CivilTime.duration(estimate.minutes)) \(plan.mode.phrase) · \(estimate.originLabel)" + (estimate.provider == "mock" ? " · demo estimate" : "")
            }
        }
        if store.settings.useAppleMaps {
            return plan.mode == .cycling ? "Apple Maps can’t work out cycling trips." : "Apple Maps works it out after you save."
        }
        return "Worked out when you save. Times are demo estimates until you use Apple Maps."
    }

    private var alertSection: some View {
        Section {
            AlertPicker(lead: $draft.item.alertLeadMin, first: AlertLead.inherited(calendar: store.layer(draft.item.calendarId), settingsLead: store.settings.alertLead), id: "editor-alert")
            Toggle("Ring like an alarm", isOn: $draft.item.isUrgent).tint(theme.gold).accessibilityIdentifier("editor-urgent")
        } footer: { FormNote(store.settings.alertsOn ? "Counted from when prep and travel begin." : "Alerts are off. Turn them on in Settings to get this one.") }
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
            if draft.when == .fixed || draft.when == .floating {
                Toggle("Can move if I’m late", isOn: $draft.movesWhenLate).tint(theme.gold).accessibilityIdentifier("editor-flexible")
            }
            Toggle("Tentative", isOn: $draft.item.isTentative).tint(theme.gold).accessibilityIdentifier("editor-tentative")
            if draft.canCountDown {
                Toggle("Count down the days", isOn: $draft.countsDown).tint(theme.gold).accessibilityIdentifier("editor-countdown")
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

    private func saveTemplate() {
        guard var template = store.template(from: draft.build()) else { return failure = "That couldn’t be made into a template." }
        (template.id, template.name) = (Engine.newId("template"), templateName)
        if store.saveTemplate(template) { savedTemplate = store.templates.first { $0.id == template.id }?.name } else { failure = store.toast?.text }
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
            Button("Duplicate to…") { duplicatingTo = true }
                .foregroundStyle(theme.goldText).accessibilityIdentifier("editor-duplicate-to")
                .sheet(isPresented: $duplicatingTo) {
                    DuplicateToSheet(draft: draft) { dismiss() }.presentationDetents([.medium])
                }
            Button("Share as .ics") {
                sharing = store.exportFile(item: draft.item.recurrenceMasterId ?? draft.item.id).map(SharedFile.init)
            }
            .foregroundStyle(theme.goldText)
            .accessibilityIdentifier("editor-share")
            .sheet(item: $sharing) { ShareSheet(url: $0.url) }
            Button("Save as template…") {
                templateName = store.template(from: draft.build())?.name ?? draft.item.title
                namingTemplate = true
            }
            .foregroundStyle(theme.goldText).disabled(draft.item.title.trimmingCharacters(in: .whitespaces).isEmpty)
            .accessibilityIdentifier("editor-template")
            .alert("Save as template", isPresented: $namingTemplate) {
                TextField("Name", text: $templateName).accessibilityIdentifier("template-name")
                Button("Save", action: saveTemplate)
                Button("Cancel", role: .cancel) {}
            } message: { Text("Type /name in Quick Add to start from this one.") }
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
        } footer: {
            if let savedTemplate { FormNote("Saved as “/\(savedTemplate)”. Type it in Quick Add.").accessibilityIdentifier("editor-template-saved") }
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

/// A row of minutes with a stepper, "None" at zero.
struct MinutesStepper: View {
    let name: String
    @Binding var minutes: Int
    var range = 0...720
    @Environment(\.theme) private var theme

    var body: some View {
        Stepper(value: $minutes, in: range, step: 5) {
            HStack {
                Text(name)
                Spacer()
                Text(minutes == 0 ? "None" : CivilTime.duration(minutes)).monospacedDigit().foregroundStyle(theme.textSecondary)
            }
        }
    }
}

/// Copies an item to another day, and time if it has one, without opening the copy.
private struct DuplicateToSheet: View {
    let draft: ItemDraft
    let done: () -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date
    @State private var time: Date

    init(draft: ItemDraft, done: @escaping () -> Void) {
        self.draft = draft
        self.done = done
        let zone = draft.viewZone
        let next = CivilTime.parseDay(CivilTime.addDays(CivilTime.day(draft.start, in: draft.pickerZone), 1)).map { CivilTime.keepWallClock($0, from: CivilTime.utc, to: zone) } ?? .now
        let minute = CivilTime.minuteOfDay(draft.start, in: draft.pickerZone)
        _day = State(initialValue: next)
        _time = State(initialValue: CivilTime.parseLocal("2026-01-01T\(CivilTime.hhmm(minute: minute)):00", in: zone) ?? .now)
    }

    private var isTimed: Bool { draft.when == .fixed || draft.when == .floating }

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Date", selection: $day, displayedComponents: .date).accessibilityIdentifier("duplicate-date")
                if isTimed { DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute).accessibilityIdentifier("duplicate-time") }
            }
            .environment(\.timeZone, draft.viewZone)
            .scrollContentBackground(.hidden).background(theme.sky)
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .navigationTitle("Duplicate to").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Duplicate") {
                        let zone = draft.viewZone
                        let minute = isTimed ? CivilTime.minuteOfDay(time, in: zone) : nil
                        guard store.duplicate(draft.build(), to: CivilTime.day(day, in: zone), startMin: minute) else { return dismiss() }
                        dismiss()
                        done()
                    }
                    .accessibilityIdentifier("duplicate-confirm")
                }
            }
        }
    }
}
