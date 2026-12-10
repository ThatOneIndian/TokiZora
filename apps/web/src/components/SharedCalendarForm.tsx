import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Layer } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import {
  LAYER_PALETTE,
  ROLE_OPTIONS,
  draftFromLayer,
  layerDisplayName,
  validateSharedLayerDraft,
  type MemberDraft,
  type SharedLayerDraft,
} from '../utils/layers';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel } from './SheetKit';

export interface SharedCalendarFormProps {
  /** Existing layer when editing members; absent when creating. */
  layer?: Layer;
  existingNames: string[];
  onSubmit: (draft: SharedLayerDraft) => void;
  onCancel: () => void;
}

export function SharedCalendarForm({
  layer,
  existingNames,
  onSubmit,
  onCancel,
}: SharedCalendarFormProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [draft, setDraft] = useState<SharedLayerDraft>(() =>
    layer
      ? draftFromLayer(layer)
      : { name: '', colorHex: LAYER_PALETTE[2].hex, members: [] },
  );
  const [touched, setTouched] = useState(false);
  const validation = useMemo(
    () => validateSharedLayerDraft(draft, existingNames, layer ? layerDisplayName(layer) : undefined),
    [draft, existingNames, layer],
  );

  const inputStyle = [
    styles.input,
    webViewStyle({ outlineStyle: 'none' }),
    {
      fontFamily: typography.uiFont,
      color: tokens.textPrimary,
      backgroundColor: tokens.surface,
      borderColor: tokens.border,
    },
  ];

  const updateMember = (index: number, patch: Partial<MemberDraft>): void => {
    setDraft((d) => ({
      ...d,
      members: d.members.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    }));
  };

  const submit = (): void => {
    setTouched(true);
    if (validation.ok) {
      onSubmit(draft);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.group}>
        <SectionLabel>Name</SectionLabel>
        <TextInput
          testID="shared-name-input"
          accessibilityLabel="Calendar name"
          value={draft.name}
          onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
          placeholder="Japan Trip"
          placeholderTextColor={tokens.textTertiary}
          autoFocus
          maxLength={80}
          style={inputStyle}
        />
        {touched && validation.nameError ? (
          <Text style={[styles.error, { fontFamily: typography.uiFont, color: tokens.coralText }]}>
            {validation.nameError}
          </Text>
        ) : null}
      </View>

      <View style={styles.group}>
        <SectionLabel>Colour</SectionLabel>
        <View style={styles.swatchRow}>
          {LAYER_PALETTE.map((sw) => {
            const active = draft.colorHex.toUpperCase() === sw.hex;
            return (
              <Pressable
                key={sw.hex}
                accessibilityRole="radio"
                accessibilityLabel={`Calendar colour ${sw.label}`}
                accessibilityState={{ checked: active, selected: active }}
                onPress={() => setDraft((d) => ({ ...d, colorHex: sw.hex }))}
                style={[
                  styles.swatch,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: sw.hex,
                    borderColor: active ? tokens.textPrimary : tokens.border,
                    borderWidth: active ? 3 : 1,
                  },
                ]}
              >
                {active ? <Text style={styles.swatchCheck}>✓</Text> : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.group}>
        <SectionLabel>People</SectionLabel>
        <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
          You are the owner. Add the friends who will share this calendar and choose what each can do.
        </Text>
        {draft.members.map((m, i) => (
          <View
            key={m.memberId ?? `new-${i}`}
            style={[
              styles.memberCard,
              { backgroundColor: tokens.glass, borderColor: tokens.border },
            ]}
          >
            <TextInput
              testID={`member-name-${i}`}
              accessibilityLabel={`Person ${i + 1} name`}
              value={m.displayName}
              onChangeText={(displayName) => updateMember(i, { displayName })}
              placeholder="Name, for example Aiko"
              placeholderTextColor={tokens.textTertiary}
              style={inputStyle}
            />
            <TextInput
              testID={`member-handle-${i}`}
              accessibilityLabel={`Person ${i + 1} handle or email (optional)`}
              value={m.handle ?? ''}
              onChangeText={(handle) => updateMember(i, { handle })}
              placeholder="Handle or email (optional)"
              placeholderTextColor={tokens.textTertiary}
              autoCapitalize="none"
              style={inputStyle}
            />
            <View
              style={styles.roleRow}
              accessibilityRole="radiogroup"
              accessibilityLabel={`Role for person ${i + 1}`}
            >
              {ROLE_OPTIONS.map((opt) => (
                <ChipButton
                  key={opt.role}
                  label={opt.label}
                  active={m.role === opt.role}
                  tone="neutral"
                  accessibilityLabel={`${opt.label}: ${opt.hint}`}
                  onPress={() =>
                    updateMember(i, { role: opt.role as MemberDraft['role'] })
                  }
                />
              ))}
              <ChipButton
                label="Remove"
                tone="coral"
                accessibilityLabel={`Remove person ${i + 1}`}
                onPress={() =>
                  setDraft((d) => ({
                    ...d,
                    members: d.members.filter((_, idx) => idx !== i),
                  }))
                }
              />
            </View>
            {touched && validation.memberErrors[i] ? (
              <Text style={[styles.error, { fontFamily: typography.uiFont, color: tokens.coralText }]}>
                {validation.memberErrors[i]}
              </Text>
            ) : null}
          </View>
        ))}
        <ChipButton
          testID="add-member"
          label="+ Add person"
          tone="neutral"
          onPress={() =>
            setDraft((d) => ({
              ...d,
              members: [...d.members, { displayName: '', handle: '', role: 'editor' }],
            }))
          }
        />
      </View>

      <View style={styles.actions}>
        <ChipButton label="Cancel" tone="neutral" onPress={onCancel} />
        <ChipButton
          testID="shared-submit"
          label={layer ? 'Save changes' : 'Create calendar'}
          tone="gold"
          active
          onPress={submit}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 18 },
  group: { gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 40,
  },
  error: { fontSize: 12, fontWeight: '600' },
  hint: { fontSize: 12.5, lineHeight: 18 },
  swatchRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  swatch: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  swatchCheck: { fontSize: 14, fontWeight: '800', color: '#0B0C1A' },
  memberCard: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 8 },
  roleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' },
});
