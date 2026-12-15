import SwiftUI
import TokizoraCoreKit

/// The templates Quick Add offers: rename one, change what it fills in, or delete it.
struct TemplatesView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var editing: ItemTemplate?

    var body: some View {
        let templates = store.templates
        let names = Dictionary(uniqueKeysWithValues: store.calendars.map { ($0.id, $0.layer.displayName) })
        Group {
            if templates.isEmpty {
                VStack(spacing: 6) {
                    Text("No templates yet").font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                    Text("Open an event and choose Save as template. Then type its /name in Quick Add.")
                        .font(.ui(15)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                }
                .padding(32).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List {
                    Section {
                        ForEach(templates) { template in
                            Button { editing = template } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("/" + template.name).font(.ui(16, .medium)).foregroundStyle(theme.textPrimary)
                                    Text(template.summary(calendar: names[template.calendarId])).font(.ui(13)).monospacedDigit().foregroundStyle(theme.textSecondary)
                                }
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
                            }
                            .accessibilityIdentifier("template-row")
                        }
                        .onDelete { $0.map { templates[$0] }.forEach { store.removeTemplate($0) } }
                        .listRowBackground(theme.elevated)
                    } footer: { FormNote("Type a name after a slash in Quick Add to start from one. What you type still wins.") }
                }
                .font(.ui(16))
            }
        }
        .scrollContentBackground(.hidden).background(theme.sky)
        .safeAreaInset(edge: .bottom) { ToastView().padding(.horizontal, 16).padding(.bottom, 10) }
        .navigationTitle("Templates").navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { TemplateForm(template: $0).themed(theme) }
    }
}

extension ItemTemplate {
    /// "1h 15m · Health · 10m prep", the basics at a glance.
    func summary(calendar: String?) -> String {
        let length = durationMin.map(CivilTime.duration)
        let parts = [time == .fixed ? nil : ItemDraft.When(rawValue: time.rawValue)?.label, length, calendar, buffers.summary]
        return parts.compactMap(\.self).joined(separator: " · ")
    }
}

/// Changes the basics of a template. The checklist, colour and everything else it carries stay as they are.
private struct TemplateForm: View {
    @State var template: ItemTemplate
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var failure: String?

    var body: some View {
        let problem = problem
        NavigationStack {
            Form {
                Group {
                    Section {
                        LabeledContent("Name") {
                            TextField("gym", text: $template.name).multilineTextAlignment(.trailing).autocorrectionDisabled().textInputAutocapitalization(.never)
                                .accessibilityIdentifier("template-edit-name")
                        }
                        TextField("Title", text: $template.title, axis: .vertical).font(.ui(18, .medium)).accessibilityIdentifier("template-edit-title")
                    } footer: {
                        if let message = failure ?? problem { FormNote(message, isError: true) }
                        else { FormNote("Type /\(template.name) in Quick Add to start from this.") }
                    }
                    Section {
                        Picker("Type", selection: $template.kind) {
                            Text("Event").tag(ItemKind.event)
                            Text("Task").tag(ItemKind.task)
                            Text("To be decided").tag(ItemKind.tbdDraft)
                            Text("Trip or theme").tag(ItemKind.context)
                        }
                        Picker("Time", selection: $template.time) {
                            ForEach(ItemTemplate.Time.allCases, id: \.self) { Text(ItemDraft.When(rawValue: $0.rawValue)?.label ?? "").tag($0) }
                        }
                        if template.time == .fixed || template.time == .floating {
                            MinutesStepper(name: "Length", minutes: Binding(get: { template.durationMin ?? 0 }, set: { template.durationMin = $0 == 0 ? nil : $0 }), range: 0...1440)
                        }
                        let calendars = store.calendars.map(\.layer).filter { $0.isWritable || $0.id == template.calendarId }
                        if calendars.count > 1 {
                            Picker("Calendar", selection: $template.calendarId) { ForEach(calendars) { Text($0.displayName).tag($0.id) } }
                        }
                    }
                    Section {
                        MinutesStepper(name: "Prep", minutes: $template.buffers.prepMin)
                        MinutesStepper(name: "Travel", minutes: $template.buffers.travelMin)
                        MinutesStepper(name: "Recovery", minutes: $template.buffers.recoveryMin)
                    } header: { FormNote("Time around it") }
                    Section {
                        AlertPicker(lead: $template.alertLeadMin, first: AlertLead.inherited(calendar: store.layer(template.calendarId), settingsLead: store.settings.alertLead), id: "template-alert")
                        Toggle("Ring like an alarm", isOn: $template.isUrgent).tint(theme.gold).accessibilityIdentifier("template-urgent")
                    }
                    Section {
                        TextField("Location", text: Binding(get: { template.location ?? "" }, set: { template.location = $0.isEmpty ? nil : $0 }))
                        TextField("Notes", text: Binding(get: { template.notes ?? "" }, set: { template.notes = $0.isEmpty ? nil : $0 }), axis: .vertical).lineLimit(2...8)
                    }
                }
                .listRowBackground(theme.elevated)
            }
            .scrollContentBackground(.hidden).background(theme.sky)
            .font(.ui(16)).foregroundStyle(theme.textPrimary)
            .navigationTitle("Edit template").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if store.saveTemplate(template) { dismiss() } else { failure = store.toast?.text }
                    }
                    .disabled(problem != nil).accessibilityIdentifier("template-save")
                }
            }
        }
    }

    private var problem: String? {
        let name = template.name.trimmingCharacters(in: CharacterSet(charactersIn: "/ ").union(.whitespaces))
        if name.isEmpty { return "Give it a name." }
        if template.title.trimmingCharacters(in: .whitespaces).isEmpty { return "Add a title to save." }
        // The engine would replace the other one.
        if store.templates.contains(where: { $0.id != template.id && $0.name.lowercased() == name.lowercased() }) { return "You already have a template with that name." }
        return nil
    }
}
