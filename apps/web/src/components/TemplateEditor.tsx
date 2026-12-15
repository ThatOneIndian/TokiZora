import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { ItemKind, ItemTemplate } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { layerDisplayName, writableLayers } from '../utils/layers';
import { templateNamed, tidyTemplateName } from '../utils/templates';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';

const KINDS: { kind: ItemKind; label: string }[] = [
  { kind: 'event', label: 'Event' },
  { kind: 'task', label: 'Task' },
  { kind: 'tbdDraft', label: 'TBD Draft' },
  { kind: 'context', label: 'Context' },
];

type TimeChoice = 'timed' | 'allDay' | 'unscheduled';
const TIMES: { choice: TimeChoice; label: string }[] = [
  { choice: 'timed', label: 'Timed' },
  { choice: 'allDay', label: 'All day' },
  { choice: 'unscheduled', label: 'No time' },
];
const timeChoice = (t: ItemTemplate): TimeChoice =>
  t.time === 'allDay' ? 'allDay' : t.time === 'unscheduled' ? 'unscheduled' : 'timed';

const minutes = (text: string): number => Math.max(0, Math.round(Number(text.replace(/\D/g, '')) || 0));

/** What a template keeps, edited in a sheet of its own. Save and Delete are undoable, so neither asks. */
export function TemplateEditor({ template, onClose }: { template: ItemTemplate; onClose: () => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const engine = useEngine();
  const templates = useAnswer({ method: 'listTemplates' });
  const [name, setName] = useState(template.name);
  const [title, setTitle] = useState(template.title);
  const [kind, setKind] = useState(template.kind);
  const [calendarId, setCalendarId] = useState(template.calendarId ?? 'local');
  const [time, setTime] = useState(timeChoice(template));
  const [length, setLength] = useState(String(template.durationMin ?? ''));
  const [prep, setPrep] = useState(String(template.buffers?.prepMin || ''));
  const [travel, setTravel] = useState(String(template.buffers?.travelMin || ''));
  const [recovery, setRecovery] = useState(String(template.buffers?.recoveryMin || ''));
  const [location, setLocation] = useState(template.location ?? '');
  const [notes, setNotes] = useState(template.notes ?? '');
  const [urgent, setUrgent] = useState(template.isUrgent === true);
  const [problem, setProblem] = useState<string | null>(null);
  const ui = { fontFamily: typography.uiFont };

  const save = (): void => {
    const tidy = tidyTemplateName(name);
    const taken = templateNamed(templates ?? [], tidy, template.id);
    if (!tidy) {
      setProblem('Give it a name.');
      return;
    }
    if (taken) {
      setProblem(`Another template is already called “${taken.name}”.`);
      return;
    }
    const timed = time === 'timed';
    const edited: ItemTemplate = {
      ...template,
      name: tidy,
      title: title.trim() || tidy,
      kind,
      calendarId,
      time: timed ? (template.time === 'floating' ? 'floating' : 'fixed') : time,
      durationMin: timed && minutes(length) > 0 ? minutes(length) : null,
      buffers: { prepMin: minutes(prep), travelMin: minutes(travel), recoveryMin: minutes(recovery) },
      location: location.trim(),
      notes: notes.trim(),
      isUrgent: timed && urgent ? true : undefined,
    };
    void engine.run({ kind: 'upsertTemplate', template: edited }, `Saved template “${tidy}”`).then((res) => res && onClose());
  };
  const remove = (): void => {
    void engine
      .run({ kind: 'deleteTemplate', templateId: template.id }, `Deleted template “${template.name}”`)
      .then((res) => res && onClose());
  };

  const field = (label: string, value: string, onChange: (v: string) => void, extra: object = {}, testID?: string) => (
    <View style={styles.group}>
      <SectionLabel>{label}</SectionLabel>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={(v) => {
          setProblem(null);
          onChange(v);
        }}
        style={[
          styles.input,
          webViewStyle({ outlineStyle: 'none' }),
          ui,
          { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
        ]}
        {...extra}
      />
    </View>
  );
  const number = (label: string, value: string, onChange: (v: string) => void, testID: string) => (
    <View style={styles.numberCell}>
      {field(label, value, onChange, { keyboardType: 'numeric', inputMode: 'numeric', placeholder: '0', placeholderTextColor: tokens.textTertiary }, testID)}
    </View>
  );

  return (
    <Sheet
      visible
      title="Template"
      onClose={onClose}
      testID="template-editor"
      footer={
        <>
          <ChipButton testID="template-delete" label="Delete" tone="coral" accessibilityLabel={`Delete template ${template.name}`} onPress={remove} />
          <ChipButton testID="template-save" label="Save" tone="gold" active onPress={save} />
        </>
      }
    >
      {field('Name', name, setName, {}, 'template-edit-name')}
      <Text style={[styles.hint, ui, { color: tokens.textSecondary }]}>Typed after a slash in Quick Add.</Text>
      {field('Title', title, setTitle, {}, 'template-edit-title')}

      <View style={styles.group}>
        <SectionLabel>Kind</SectionLabel>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Kind">
          {KINDS.map((k) => (
            <ChipButton key={k.kind} label={k.label} tone="neutral" active={kind === k.kind} onPress={() => setKind(k.kind)} />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <SectionLabel>Calendar</SectionLabel>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Calendar">
          {writableLayers(engine.layers).map((l) => (
            <ChipButton
              key={l.id}
              label={layerDisplayName(l)}
              tone="neutral"
              active={calendarId === l.id}
              onPress={() => setCalendarId(l.id)}
            />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <SectionLabel>Time</SectionLabel>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Time">
          {TIMES.map((t) => (
            <ChipButton key={t.choice} label={t.label} tone="neutral" active={time === t.choice} onPress={() => setTime(t.choice)} />
          ))}
        </View>
      </View>

      {time === 'timed' ? field('Length in minutes', length, setLength, { keyboardType: 'numeric', inputMode: 'numeric' }, 'template-edit-length') : null}

      <View style={styles.numbers}>
        {number('Prep (min)', prep, setPrep, 'template-edit-prep')}
        {number('Travel (min)', travel, setTravel, 'template-edit-travel')}
        {number('Recovery (min)', recovery, setRecovery, 'template-edit-recovery')}
      </View>

      {time === 'timed' ? (
        <View style={styles.alarm}>
          <Text style={[styles.alarmTitle, ui, { color: tokens.textPrimary }]}>Ring like an alarm</Text>
          <Toggle testID="template-edit-urgent" label="Ring like an alarm" value={urgent} onChange={setUrgent} />
        </View>
      ) : null}

      {field('Location', location, setLocation)}
      {field('Notes', notes, setNotes, { multiline: true, numberOfLines: 3 })}

      {problem ? (
        <Text accessibilityRole="alert" style={[styles.hint, ui, { color: tokens.coralText }]}>
          {problem}
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { fontSize: 14.5, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44 },
  hint: { fontSize: 12, lineHeight: 17 },
  alarm: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  alarmTitle: { flex: 1, fontSize: 14, fontWeight: '600' },
  numbers: { flexDirection: 'row', gap: 8 },
  numberCell: { flex: 1, minWidth: 0 },
});
