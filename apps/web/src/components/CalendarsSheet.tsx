import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type {
  CalendarItem,
  Command,
  HolidayCalendar,
  HolidayCountry,
  Layer,
  LayerSubscription,
} from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { ICS_HELP_TEXT } from '../utils/icsImport';
import {
  LAYER_PALETTE,
  buildSharedLayer,
  deleteLayerCommand,
  describeLayerRemoval,
  canEditPeople,
  canRemoveLayer,
  isLayerReadOnly,
  layerDisplayName,
  isSharedLayer,
  layerEffectiveColor,
  layerItemCount,
  memberCount,
  myRoleOf,
  roleLabel,
  sortLayers,
  upsertLayerCommand,
  type SharedLayerDraft,
} from '../utils/layers';
import { CalendarAlertRow } from '../desktop/CalendarAlertRow';
import { webViewStyle } from '../utils/webStyle';
import { InviteView } from './InviteView';
import { ShowEveryCopyRow } from './ShowEveryCopyRow';
import { SharedCalendarForm } from './SharedCalendarForm';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';

export interface CalendarsSheetProps {
  visible: boolean;
  layers: Layer[];
  items: CalendarItem[];
  holidayCalendars: HolidayCalendar[];
  /** The countries that should be on, in the order the calendars are listed. */
  onSetHolidays: (countries: HolidayCountry[]) => void;
  onApplyCommand: (command: Command) => Promise<unknown>;
  onPatchSubscription: (layerId: string, patch: Partial<LayerSubscription>) => Promise<unknown>;
  onImportFile: () => void;
  onExport: (layerId?: string) => void;
  onClose: () => void;
}

type View_ =
  | { kind: 'list' }
  | { kind: 'create' }
  | { kind: 'edit'; layerId: string }
  | { kind: 'invite'; layerId: string };

export function CalendarsSheet({
  visible,
  layers,
  items,
  holidayCalendars,
  onSetHolidays,
  onApplyCommand,
  onPatchSubscription,
  onImportFile,
  onExport,
  onClose,
}: CalendarsSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [view, setView] = useState<View_>({ kind: 'list' });
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setView({ kind: 'list' });
      setPendingRemoval(null);
    }
  }, [visible]);

  const sorted = useMemo(() => sortLayers(layers), [layers]);
  const target =
    view.kind === 'edit' || view.kind === 'invite'
      ? layers.find((l) => l.id === view.layerId)
      : undefined;

  const goList = (): void => setView({ kind: 'list' });

  const submittingRef = useRef(false);
  const handleSubmit = async (draft: SharedLayerDraft): Promise<void> => {
    // A fast double-tap on Create must not run the command twice.
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    try {
      await submitDraft(draft);
    } finally {
      submittingRef.current = false;
    }
  };

  const submitDraft = async (draft: SharedLayerDraft): Promise<void> => {
    const layer = buildSharedLayer(
      draft,
      layers.map((l) => l.id),
      view.kind === 'edit' ? target : undefined,
    );
    const res = await onApplyCommand(upsertLayerCommand(layer));
    if (res) {
      // New calendars open on the invite screen so the "sync coming soon" state is visible.
      setView(view.kind === 'create' ? { kind: 'invite', layerId: layer.id } : { kind: 'list' });
    }
  };

  const title =
    view.kind === 'create'
      ? 'New shared calendar'
      : view.kind === 'edit'
        ? 'Edit people'
        : view.kind === 'invite'
          ? 'Invite friends'
          : 'Calendars';
  const subtitle =
    view.kind === 'list'
      ? 'Choose what shows on your home calendar.'
      : view.kind === 'invite' && target
        ? layerDisplayName(target)
        : undefined;

  return (
    <Sheet
      visible={visible}
      title={title}
      subtitle={subtitle}
      onBack={view.kind === 'list' ? undefined : goList}
      onClose={onClose}
      testID="calendars-sheet"
    >
      {view.kind === 'create' && (
        <SharedCalendarForm
          existingNames={layers.map((l) => layerDisplayName(l))}
          onSubmit={(d) => void handleSubmit(d)}
          onCancel={goList}
        />
      )}
      {view.kind === 'edit' && target && (
        <SharedCalendarForm
          layer={target}
          existingNames={layers.map((l) => layerDisplayName(l))}
          onSubmit={(d) => void handleSubmit(d)}
          onCancel={goList}
        />
      )}
      {view.kind === 'invite' && target && <InviteView layer={target} />}

      {view.kind === 'list' && (
        <>
          <View style={styles.headerActions}>
            <ChipButton
              testID="create-shared-calendar"
              label="+ Create shared calendar"
              tone="gold"
              active
              onPress={() => setView({ kind: 'create' })}
            />
            <ChipButton
              testID="calendars-import"
              label="Import .ics"
              tone="neutral"
              onPress={onImportFile}
            />
            {items.length > 0 ? (
              <ChipButton
                testID="calendars-export"
                label="Export all"
                tone="neutral"
                accessibilityLabel="Export all calendars as an .ics file"
                onPress={() => onExport()}
              />
            ) : null}
          </View>

          <ShowEveryCopyRow />

          {holidayCalendars.length > 0 ? (
            <View testID="holiday-calendars" style={styles.holidayBlock}>
              <SectionLabel>Holidays</SectionLabel>
              {holidayCalendars.map((cal) => (
                <View
                  key={cal.calendarId}
                  style={[styles.row, { backgroundColor: tokens.glass, borderColor: tokens.border }]}
                >
                  <View style={styles.toggleRow}>
                    <View style={styles.rowHead}>
                      <View style={[styles.dot, { backgroundColor: resolveThemeAccent(cal.colorHex, tokens) }]} />
                      <View style={styles.rowTitleCol}>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowName, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}
                        >
                          {cal.name}
                        </Text>
                        <Badge tone="neutral">🔒 Read-only</Badge>
                      </View>
                    </View>
                    <Toggle
                      testID={`holidays-${cal.country}`}
                      label={`Show ${cal.name}`}
                      value={cal.isOn}
                      onChange={(next) =>
                        onSetHolidays(
                          holidayCalendars
                            .filter((c) => (c.country === cal.country ? next : c.isOn))
                            .map((c) => c.country),
                        )
                      }
                    />
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {sorted.length === 0 && (
            <Text
              style={[
                styles.empty,
                { fontFamily: typography.editorialFont, color: tokens.textSecondary },
              ]}
            >
              No calendars yet. Import a file or create one to share with friends.
            </Text>
          )}

          {sorted.map((layer) => {
            const count = layerItemCount(items, layer.id);
            const readOnly = isLayerReadOnly(layer);
            const shared = isSharedLayer(layer);
            const effective = layerEffectiveColor(layer);
            const swatch = effective
              ? resolveThemeAccent(effective, tokens)
              : tokens.gold;
            const removal = describeLayerRemoval(layer, count);
            const name = layerDisplayName(layer);
            const removable = canRemoveLayer(layer);
            return (
              <View
                key={layer.id}
                testID={`layer-row-${layer.id}`}
                style={[
                  styles.row,
                  {
                    backgroundColor: tokens.glass,
                    borderColor: tokens.border,
                    opacity: layer.subscription.showOnHome ? 1 : 0.82,
                  },
                ]}
              >
                <View style={styles.rowHead}>
                  <View style={[styles.dot, { backgroundColor: swatch }]} />
                  <View style={styles.rowTitleCol}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.rowName,
                        { fontFamily: typography.uiFont, color: tokens.textPrimary },
                      ]}
                    >
                      {name}
                    </Text>
                    <View style={styles.badges}>
                      {shared ? (
                        <Badge tone="teal">
                          {`Shared · ${memberCount(layer)} people · ${roleLabel(myRoleOf(layer))}`}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">On this device</Badge>
                      )}
                      {readOnly ? <Badge tone="neutral">🔒 Read-only</Badge> : null}
                      <Badge tone="neutral" tabular>
                        {`${count} ${count === 1 ? 'event' : 'events'}`}
                      </Badge>
                    </View>
                  </View>
                </View>

                <View style={styles.toggleRow}>
                  <Text style={[styles.toggleLabel, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                    Show on home
                  </Text>
                  <Toggle
                    testID={`show-${layer.id}`}
                    label={`Show ${name} on home`}
                    value={layer.subscription.showOnHome}
                    onChange={(next) =>
                      void onPatchSubscription(layer.id, { showOnHome: next })
                    }
                  />
                </View>
                <View style={styles.toggleRow}>
                  <Text style={[styles.toggleLabel, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                    Mute
                  </Text>
                  <Toggle
                    testID={`mute-${layer.id}`}
                    label={`Mute ${name}`}
                    value={layer.subscription.muted}
                    onChange={(next) =>
                      void onPatchSubscription(layer.id, { muted: next })
                    }
                  />
                </View>

                <View style={styles.colorBlock}>
                  <SectionLabel>My colour</SectionLabel>
                  <View style={styles.swatchRow} accessibilityRole="radiogroup" accessibilityLabel={`Colour for ${name}`}>
                    {LAYER_PALETTE.map((sw) => {
                      const active =
                        (layer.subscription.colorOverride ?? '').toUpperCase() === sw.hex;
                      return (
                        <Pressable
                          key={sw.hex}
                          testID={`color-${layer.id}-${sw.hex.slice(1)}`}
                          accessibilityRole="radio"
                          accessibilityLabel={`Colour ${sw.label} for ${name}`}
                          aria-checked={active} aria-selected={active}
                          onPress={() =>
                            void onPatchSubscription(layer.id, { colorOverride: sw.hex })
                          }
                          style={[
                            styles.swatch,
                            webViewStyle({ cursor: 'pointer' }),
                            {
                              backgroundColor: resolveThemeAccent(sw.hex, tokens),
                              borderColor: active ? tokens.textPrimary : tokens.border,
                              borderWidth: active ? 3 : 1,
                            },
                          ]}
                        >
                          {active ? (
                            <Text style={[styles.swatchCheck, { color: '#0B0C1A' }]}>✓</Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                    <ChipButton
                      testID={`color-reset-${layer.id}`}
                      label="Reset"
                      tone="neutral"
                      active={!layer.subscription.colorOverride}
                      disabled={!layer.subscription.colorOverride}
                      accessibilityLabel={`Reset colour for ${name}`}
                      onPress={() =>
                        void onPatchSubscription(layer.id, { colorOverride: null })
                      }
                    />
                  </View>
                  <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
                    Only changes how it looks to you.
                  </Text>
                </View>

                <CalendarAlertRow layer={layer} name={name} onPatch={onPatchSubscription} />

                {pendingRemoval === layer.id ? (
                  <View
                    accessibilityRole="alert"
                    style={[styles.confirm, { backgroundColor: tokens.coralSoft, borderColor: tokens.coral }]}
                  >
                    <Text style={[styles.confirmTitle, { fontFamily: typography.uiFont, color: tokens.coralText }]}>
                      {removal.title}
                    </Text>
                    <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                      {removal.body}
                    </Text>
                    <View style={styles.actionRow}>
                      <ChipButton label="Keep" tone="neutral" onPress={() => setPendingRemoval(null)} />
                      <ChipButton
                        testID={`confirm-remove-${layer.id}`}
                        label={removal.confirmLabel}
                        tone="coral"
                        active
                        onPress={() => {
                          setPendingRemoval(null);
                          void onApplyCommand(deleteLayerCommand(layer.id, count));
                        }}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={styles.actionRow}>
                    {count > 0 && myRoleOf(layer) !== 'free_busy' ? (
                      <ChipButton
                        testID={`export-${layer.id}`}
                        label="Export"
                        tone="neutral"
                        accessibilityLabel={`Export ${name} as an .ics file`}
                        onPress={() => onExport(layer.id)}
                      />
                    ) : null}
                    {canEditPeople(layer) ? (
                      <>
                        <ChipButton
                          testID={`edit-${layer.id}`}
                          label="Edit people"
                          tone="neutral"
                          accessibilityLabel={`Edit people on ${name}`}
                          onPress={() => setView({ kind: 'edit', layerId: layer.id })}
                        />
                        <ChipButton
                          testID={`invite-${layer.id}`}
                          label="Invite"
                          tone="neutral"
                          accessibilityLabel={`Invite friends to ${name}`}
                          onPress={() => setView({ kind: 'invite', layerId: layer.id })}
                        />
                      </>
                    ) : null}
                    {removable ? (
                      <ChipButton
                        testID={`remove-${layer.id}`}
                        label={readOnly || !shared ? 'Remove' : 'Delete'}
                        tone="coral"
                        accessibilityLabel={`${readOnly || !shared ? 'Remove' : 'Delete'} ${name}`}
                        onPress={() => setPendingRemoval(layer.id)}
                      />
                    ) : (
                      <Text
                        testID={`protected-${layer.id}`}
                        style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}
                      >
                        Your main calendar. Delete events one by one, or turn it off above.
                      </Text>
                    )}
                  </View>
                )}
              </View>
            );
          })}

          <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
            {ICS_HELP_TEXT}
          </Text>
        </>
      )}
    </Sheet>
  );
}

function Badge({
  children,
  tone,
  tabular,
}: {
  children: string;
  tone: 'teal' | 'neutral';
  tabular?: boolean;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: tone === 'teal' ? tokens.tealSoft : tokens.surface,
          borderColor: tone === 'teal' ? tokens.teal : tokens.border,
        },
      ]}
    >
      <Text
        style={[
          styles.badgeText,
          tabular ? typography.tabularNumsStyle : null,
          {
            fontFamily: typography.uiFont,
            color: tone === 'teal' ? tokens.tealText : tokens.textSecondary,
          },
        ]}
      >
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  empty: { fontSize: 18, textAlign: 'center', paddingVertical: 24 },
  holidayBlock: { gap: 10 },
  row: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 12 },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  dot: { width: 14, height: 14, borderRadius: 7, marginTop: 3 },
  rowTitleCol: { flex: 1, minWidth: 0, gap: 6 },
  rowName: { fontSize: 15, fontWeight: '600' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: '600' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleLabel: { fontSize: 13.5, fontWeight: '500' },
  colorBlock: { gap: 8 },
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  swatch: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  swatchCheck: { fontSize: 14, fontWeight: '800' },
  hint: { fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  confirm: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  confirmTitle: { fontSize: 14, fontWeight: '700' },
});
