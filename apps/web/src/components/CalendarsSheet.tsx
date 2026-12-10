import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CalendarItem, Command, Layer } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { ICS_HELP_TEXT } from '../utils/icsImport';
import {
  LAYER_PALETTE,
  buildSharedLayer,
  deleteLayerCommand,
  describeLayerRemoval,
  isLayerReadOnly,
  isSharedLayer,
  layerEffectiveColor,
  layerItemCount,
  memberCount,
  myRoleOf,
  roleLabel,
  sortLayers,
  subscriptionCommand,
  upsertLayerCommand,
  type SharedLayerDraft,
} from '../utils/layers';
import { webViewStyle } from '../utils/webStyle';
import { InviteView } from './InviteView';
import { SharedCalendarForm } from './SharedCalendarForm';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';

export interface CalendarsSheetProps {
  visible: boolean;
  layers: Layer[];
  items: CalendarItem[];
  onApplyCommand: (command: Command) => Promise<unknown>;
  onImportFile: () => void;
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
  onApplyCommand,
  onImportFile,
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

  const handleSubmit = async (draft: SharedLayerDraft): Promise<void> => {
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
        ? target.name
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
          existingNames={layers.map((l) => l.name)}
          onSubmit={(d) => void handleSubmit(d)}
          onCancel={goList}
        />
      )}
      {view.kind === 'edit' && target && (
        <SharedCalendarForm
          layer={target}
          existingNames={layers.map((l) => l.name)}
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
          </View>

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
                      {layer.name}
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
                    label={`Show ${layer.name} on home`}
                    value={layer.subscription.showOnHome}
                    onChange={(next) =>
                      void onApplyCommand(subscriptionCommand(layer, { showOnHome: next }))
                    }
                  />
                </View>
                <View style={styles.toggleRow}>
                  <Text style={[styles.toggleLabel, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                    Mute
                  </Text>
                  <Toggle
                    testID={`mute-${layer.id}`}
                    label={`Mute ${layer.name}`}
                    value={layer.subscription.muted}
                    onChange={(next) =>
                      void onApplyCommand(subscriptionCommand(layer, { muted: next }))
                    }
                  />
                </View>

                <View style={styles.colorBlock}>
                  <SectionLabel>My colour</SectionLabel>
                  <View style={styles.swatchRow}>
                    {LAYER_PALETTE.map((sw) => {
                      const active =
                        (layer.subscription.colorOverride ?? '').toUpperCase() === sw.hex;
                      return (
                        <Pressable
                          key={sw.hex}
                          testID={`color-${layer.id}-${sw.hex.slice(1)}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Colour ${sw.label} for ${layer.name}`}
                          accessibilityState={{ selected: active }}
                          onPress={() =>
                            void onApplyCommand(
                              subscriptionCommand(layer, { colorOverride: sw.hex }),
                            )
                          }
                          style={[
                            styles.swatch,
                            webViewStyle({ cursor: 'pointer' }),
                            {
                              backgroundColor: resolveThemeAccent(sw.hex, tokens),
                              borderColor: active ? tokens.textPrimary : 'transparent',
                            },
                          ]}
                        />
                      );
                    })}
                    {layer.subscription.colorOverride ? (
                      <ChipButton
                        testID={`color-reset-${layer.id}`}
                        label="Reset"
                        tone="neutral"
                        accessibilityLabel={`Reset colour for ${layer.name}`}
                        onPress={() =>
                          void onApplyCommand(
                            subscriptionCommand(layer, { colorOverride: null }),
                          )
                        }
                      />
                    ) : null}
                  </View>
                  <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
                    Only changes how it looks to you.
                  </Text>
                </View>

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
                    {shared && !readOnly ? (
                      <>
                        <ChipButton
                          testID={`edit-${layer.id}`}
                          label="Edit people"
                          tone="neutral"
                          accessibilityLabel={`Edit people on ${layer.name}`}
                          onPress={() => setView({ kind: 'edit', layerId: layer.id })}
                        />
                        <ChipButton
                          testID={`invite-${layer.id}`}
                          label="Invite"
                          tone="neutral"
                          accessibilityLabel={`Invite friends to ${layer.name}`}
                          onPress={() => setView({ kind: 'invite', layerId: layer.id })}
                        />
                      </>
                    ) : null}
                    <ChipButton
                      testID={`remove-${layer.id}`}
                      label={readOnly || !shared ? 'Remove' : 'Delete'}
                      tone="coral"
                      accessibilityLabel={`${readOnly || !shared ? 'Remove' : 'Delete'} ${layer.name}`}
                      onPress={() => setPendingRemoval(layer.id)}
                    />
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
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2 },
  hint: { fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  confirm: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  confirmTitle: { fontSize: 14, fontWeight: '700' },
});
