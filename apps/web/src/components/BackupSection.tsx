import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime, type ReplacedBackup } from '../bridge';
import { desktopShell, type BackupCopy, type BackupStatus } from '../desktop/shell';
import type { BackupController } from '../hooks/useTokizoraEngine';
import { useTheme } from '../theme/ThemeContext';
import { copyLabel, formatStamp, restoreQuestionText } from '../utils/backupText';
import { RestoreDialog, type RestoreQuestion } from './RestoreDialog';
import { ChipButton, SectionLabel } from './SheetKit';

/** Bigger than any real calendar; keeps a wrong file from being read into memory. */
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Settings → Backup. Both apps make a copy and restore one; the Mac also keeps daily copies and can
 * write each one to a folder the user chose (iCloud Drive works).
 */
export function BackupSection({
  backup,
  viewTz,
  visible,
}: {
  backup: BackupController;
  viewTz: string;
  visible: boolean;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const desktop = isTauriRuntime();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [copies, setCopies] = useState<BackupCopy[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [replaced, setReplaced] = useState<ReplacedBackup | null>(null);
  const [question, setQuestion] = useState<RestoreQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);

  const reload = useCallback(async () => {
    setReplaced(await backup.replaced());
    if (desktop) {
      desktopShell.backupStatus().then(setStatus, () => setStatus(null));
      desktopShell.listBackups().then(setCopies, () => setCopies([]));
    }
  }, [backup, desktop]);

  useEffect(() => {
    if (visible) {
      void reload();
    }
  }, [visible, reload]);

  const ask = async (read: () => Promise<string>): Promise<void> => {
    const found = await backup.inspect(read);
    if (found) {
      setQuestion({
        text: restoreQuestionText(found.summary, viewTz),
        onRestore: async () => {
          if (await backup.restore(found.text)) {
            await reload();
          }
        },
      });
    }
  };

  const readFile = (file: File): (() => Promise<string>) => () =>
    file.size > MAX_FILE_BYTES
      ? Promise.reject(new Error('That file is too large to be a Tokizora backup.'))
      : file.text();

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const text = [styles.body, { fontFamily: typography.uiFont, color: tokens.textSecondary }];
  const title = [styles.title, { fontFamily: typography.uiFont, color: tokens.textPrimary }];
  const meta = [styles.meta, typography.tabularNumsStyle, { fontFamily: typography.uiFont, color: tokens.textTertiary }];

  return (
    <View style={styles.section} testID="backup-section">
      <SectionLabel>Backup</SectionLabel>
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={title}>Back up now</Text>
            <Text style={text}>
              {desktop
                ? 'Keeps a copy of your whole calendar on this Mac. One is also made each day, and the newest 14 stay.'
                : 'Saves your whole calendar as a file you can keep anywhere. Nothing is saved on its own.'}
            </Text>
          </View>
          <ChipButton
            testID="backup-now"
            label="Back up now"
            active
            disabled={busy}
            onPress={() =>
              void run(async () => {
                await backup.backUpNow();
                if (desktop) {
                  setStatus(await desktopShell.backupStatus().catch(() => null));
                  setCopies(await desktopShell.listBackups().catch(() => []));
                }
              })
            }
          />
        </View>

        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={title}>Restore from a backup</Text>
            <Text style={text}>
              Replaces your whole calendar. You are asked first, and what you have now is kept so you can bring it back.
            </Text>
          </View>
          <ChipButton
            testID="backup-restore"
            label="Restore…"
            tone="neutral"
            active={listOpen}
            onPress={() => (desktop ? setListOpen((open) => !open) : input.current?.click())}
          />
        </View>
        {desktop && listOpen ? (
          <View style={styles.list} testID="backup-copies">
            {copies.length === 0 ? <Text style={meta}>No daily copies yet.</Text> : null}
            {copies.map((copy) => (
              <ChipButton
                key={copy.name}
                label={copyLabel(copy)}
                accessibilityLabel={`Restore the copy from ${copyLabel(copy)}`}
                tone="neutral"
                onPress={() => void ask(() => desktopShell.readBackup(copy.name))}
              />
            ))}
            <ChipButton
              testID="backup-choose-file"
              label="Choose a file…"
              tone="neutral"
              onPress={() => input.current?.click()}
            />
          </View>
        ) : null}

        {replaced ? (
          <View style={styles.row} testID="backup-before-restore">
            <View style={styles.rowText}>
              <Text style={[...meta, { fontSize: 12.5, color: tokens.textSecondary }]}>
                {replaced.createdMs === null || !formatStamp(replaced.createdMs, viewTz)
                  ? 'Before the last restore'
                  : `Before the last restore · ${formatStamp(replaced.createdMs, viewTz)}`}
              </Text>
            </View>
            <ChipButton
              testID="backup-bring-back"
              label="Bring back"
              tone="neutral"
              onPress={() => void ask(() => Promise.resolve(replaced.text))}
            />
          </View>
        ) : null}

        {desktop ? (
          <View style={styles.folder}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={title}>Keep copies in</Text>
                <Text
                  testID="backup-folder"
                  accessibilityHint={status?.folder ?? undefined}
                  style={text}
                >
                  {status?.folder ? folderName(status.folder) : 'Not set'}
                </Text>
              </View>
              <View style={styles.buttons}>
                <ChipButton
                  testID="backup-choose-folder"
                  label="Choose folder…"
                  tone="neutral"
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      try {
                        setStatus((await desktopShell.chooseBackupFolder()) ?? status);
                      } catch (err) {
                        backup.report(err, 'Couldn’t use that folder');
                      }
                    })
                  }
                />
                {status?.folder ? (
                  <ChipButton
                    testID="backup-stop-folder"
                    label="Stop"
                    tone="neutral"
                    onPress={() => void desktopShell.stopBackupFolder().then(setStatus)}
                  />
                ) : null}
              </View>
            </View>
            {status?.lastError ? (
              <Text
                testID="backup-error"
                accessibilityRole="alert"
                style={[styles.body, { fontFamily: typography.uiFont, color: tokens.coralText }]}
              >
                {status.lastError}
              </Text>
            ) : status?.lastCopyMs ? (
              <Text testID="backup-last-copy" style={meta}>
                Last copy: {formatStamp(status.lastCopyMs, viewTz) || 'just now'}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {React.createElement('input', {
        ref: input,
        type: 'file',
        accept: '.json,application/json',
        'aria-label': 'Choose a backup file',
        style: { display: 'none' },
        'data-testid': 'backup-file-input',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) {
            void ask(readFile(file));
          }
        },
      })}
      <RestoreDialog question={question} onClose={() => setQuestion(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  meta: { fontSize: 11.5, lineHeight: 16 },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  folder: { gap: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', maxWidth: 220 },
});
