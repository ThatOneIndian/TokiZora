import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { TrashLine } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { trashDetail } from '../utils/trashText';
import { ChipButton, SectionLabel, Sheet } from './SheetKit';

/** Clears what is older than thirty days, once, when the calendar has loaded. Shows nothing. */
export function TrashKeeper(): null {
  const { ask, loading } = useEngine();
  useEffect(() => {
    if (!loading) {
      void ask({ method: 'purgeTrash' });
    }
  }, [ask, loading]);
  return null;
}

/** Settings: the way into the trash. */
export function TrashSection(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [open, setOpen] = useState(false);
  const ui = { fontFamily: typography.uiFont };
  return (
    <View style={styles.section} testID="trash-section">
      <SectionLabel>Trash</SectionLabel>
      <Text style={[styles.detail, ui, { color: tokens.textSecondary }]}>Kept for 30 days.</Text>
      <View style={styles.chips}>
        <ChipButton testID="trash-open" label="Open trash" tone="neutral" onPress={() => setOpen(true)} />
      </View>
      {open ? <TrashSheet onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function TrashSheet({ onClose }: { onClose: () => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const engine = useEngine();
  const [lines, setLines] = useState<TrashLine[] | null>(null);
  /** The line whose deletion is being confirmed; 'all' for the whole trash. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const summary = useRef<View | null>(null);
  const ui = { fontFamily: typography.uiFont };

  const reload = useCallback(async () => {
    setLines(await engine.ask({ method: 'listTrash' }));
  }, [engine.ask]);
  useEffect(() => {
    void reload();
  }, [reload, engine.revision]);

  const settle = async (): Promise<void> => {
    setConfirming(null);
    await reload();
    (summary.current as unknown as { focus?: () => void } | null)?.focus?.();
  };
  const restore = async (line: TrashLine): Promise<void> => {
    if (await engine.run({ kind: 'restoreFromTrash', trashId: line.id }, `Restored “${line.title}”`)) {
      await settle();
    }
  };
  const purge = async (request: { all: true } | { trashId: string }): Promise<void> => {
    if ((await engine.ask({ method: 'purgeTrash', ...request })) !== null) {
      await settle();
    }
  };

  const count = lines?.length ?? 0;
  const confirm = (what: string, request: { all: true } | { trashId: string }, label: string): React.ReactElement => (
    <View style={styles.confirm} accessibilityRole="alert">
      <Text style={[styles.detail, ui, { color: tokens.textPrimary }]}>This can’t be undone.</Text>
      <View style={styles.chips}>
        <ChipButton testID="trash-confirm" label={label} tone="coral" accessibilityLabel={`${label}: ${what}`} onPress={() => void purge(request)} />
        <ChipButton label="Keep" tone="neutral" onPress={() => setConfirming(null)} />
      </View>
    </View>
  );

  return (
    <Sheet visible title="Trash" subtitle="Kept for 30 days." onClose={onClose} testID="trash-sheet">
      {lines === null ? null : count === 0 ? (
        <View ref={summary} focusable>
          <Text style={[styles.detail, ui, { color: tokens.textSecondary }]}>Nothing in the trash.</Text>
        </View>
      ) : (
        <>
          <View style={styles.head}>
            <View ref={summary} focusable>
              <Text style={[styles.count, typography.tabularNumsStyle, ui, { color: tokens.textSecondary }]}>
                {count === 1 ? '1 thing' : `${count} things`}
              </Text>
            </View>
            {confirming === 'all' ? null : (
              <ChipButton testID="trash-empty" label="Empty trash" tone="coral" onPress={() => setConfirming('all')} />
            )}
          </View>
          {confirming === 'all' ? confirm('everything in the trash', { all: true }, 'Empty trash') : null}
          {lines.map((line) => (
            <View
              key={line.id}
              testID={`trash-row-${line.id}`}
              style={[styles.row, { backgroundColor: tokens.glass, borderColor: tokens.border }]}
            >
              <Text numberOfLines={2} style={[styles.name, ui, { color: tokens.textPrimary }]}>
                {line.title}
              </Text>
              <Text style={[styles.detail, typography.tabularNumsStyle, ui, { color: tokens.textSecondary }]}>
                {trashDetail(line, engine.preferences.viewTz, engine.weekStart)}
              </Text>
              {confirming === line.id ? (
                confirm(line.title, { trashId: line.id }, 'Delete for good')
              ) : (
                <View style={styles.chips}>
                  <ChipButton
                    testID={`trash-restore-${line.id}`}
                    label="Restore"
                    tone="gold"
                    accessibilityLabel={`Restore ${line.title}`}
                    onPress={() => void restore(line)}
                  />
                  <ChipButton
                    testID={`trash-delete-${line.id}`}
                    label="Delete for good"
                    tone="neutral"
                    accessibilityLabel={`Delete ${line.title} for good`}
                    onPress={() => setConfirming(line.id)}
                  />
                </View>
              )}
            </View>
          ))}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  count: { fontSize: 13 },
  row: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, gap: 6 },
  name: { fontSize: 14, fontWeight: '600' },
  detail: { fontSize: 12.5, lineHeight: 18 },
  confirm: { gap: 6 },
});
