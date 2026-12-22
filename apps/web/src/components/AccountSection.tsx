import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { CloudConflict } from '../bridge';
import { account, canUsePasskeys } from '../cloud/account';
import { useEngine } from '../hooks/engineContext';
import { useCloud } from '../hooks/useCloudSync';
import { useTheme } from '../theme/ThemeContext';
import { conflictLines } from '../utils/conflictText';
import { syncLine } from '../utils/syncText';
import { webViewStyle } from '../utils/webStyle';
import { AskDialog, type DialogQuestion } from './AskDialog';
import { ChipButton, SectionLabel, Toggle } from './SheetKit';

/** Settings → Sync: the account, the switch, how it is doing, and what was changed on two devices. */
export function AccountSection(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { user, recovering, status } = useCloud();
  return (
    <View style={styles.section} testID="account-section">
      <SectionLabel>Sync · Beta</SectionLabel>
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        {status?.userId && !user ? (
          <Text accessibilityRole="alert" style={[styles.body, { fontFamily: typography.uiFont, color: tokens.coralText }]}>
            You were signed out. Sign in again to keep syncing. Nothing on this device is lost.
          </Text>
        ) : null}
        {recovering ? <NewPassword /> : user ? <SignedIn /> : <SignIn />}
      </View>
    </View>
  );
}

function useText() {
  const { tokens, typography } = useTheme();
  const ui = { fontFamily: typography.uiFont };
  return {
    title: [styles.title, ui, { color: tokens.textPrimary }],
    body: [styles.body, ui, { color: tokens.textSecondary }],
    meta: [styles.meta, typography.tabularNumsStyle, ui, { color: tokens.textTertiary }],
    error: [styles.body, ui, { color: tokens.coralText }],
  };
}

/** One action at a time, with its answer in words. */
function useAction(): {
  busy: boolean;
  error: string | null;
  note: string | null;
  run: (act: () => Promise<string | void>) => Promise<void>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async (act: () => Promise<string | void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setNote((await act()) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, note, run };
}

function Answer({ error, note }: { error: string | null; note: string | null }): React.ReactElement | null {
  const text = useText();
  return error ? (
    <Text testID="account-error" accessibilityRole="alert" style={text.error}>
      {error}
    </Text>
  ) : note ? (
    <Text testID="account-note" accessibilityLiveRegion="polite" style={text.body}>
      {note}
    </Text>
  ) : null;
}

function Field({
  label,
  value,
  onChange,
  onSubmit,
  secret,
  autoComplete,
  testID,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  secret?: boolean;
  autoComplete: 'email' | 'current-password' | 'new-password';
  testID: string;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={tokens.textTertiary}
      value={value}
      onChangeText={onChange}
      onSubmitEditing={onSubmit}
      secureTextEntry={secret}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete={autoComplete}
      inputMode={autoComplete === 'email' ? 'email' : 'text'}
      style={[
        styles.input,
        webViewStyle({ outlineStyle: 'none' }),
        {
          fontFamily: typography.uiFont,
          color: tokens.textPrimary,
          backgroundColor: tokens.surface,
          borderColor: tokens.border,
        },
      ]}
    />
  );
}

function SignIn(): React.ReactElement {
  const text = useText();
  const { status } = useCloud();
  const { busy, error, note, run } = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const address = email.trim();
  const ready = !busy && address.includes('@') && password.length > 0;
  const signIn = (): void => {
    if (ready) {
      void run(() => account.signIn(address, password));
    }
  };
  return (
    <>
      {status?.userId ? null : (
        <Text style={text.body}>
          Your calendar is on this device only. Sign in to have it on your other devices too. Nothing is sent until you turn
          sync on.
        </Text>
      )}
      <Field testID="account-email" label="Email" value={email} onChange={setEmail} onSubmit={signIn} autoComplete="email" />
      <Field
        testID="account-password"
        label="Password"
        value={password}
        onChange={setPassword}
        onSubmit={signIn}
        secret
        autoComplete="current-password"
      />
      <Answer error={error} note={note} />
      <View style={styles.buttons}>
        <ChipButton testID="account-sign-in" label="Sign in" active disabled={!ready} onPress={signIn} />
        <ChipButton
          testID="account-sign-up"
          label="Create account"
          tone="neutral"
          disabled={!ready}
          onPress={() =>
            void run(async () => {
              if (!(await account.signUp(address, password))) {
                return `Open the link we sent to ${address}, then sign in here.`;
              }
            })
          }
        />
        <ChipButton
          testID="account-forgot"
          label="Forgot password"
          tone="neutral"
          disabled={busy || !address.includes('@')}
          onPress={() =>
            void run(async () => {
              await account.sendReset(address);
              return `If ${address} has an account, a link to choose a new password is on its way.`;
            })
          }
        />
      </View>
      <View style={styles.buttons}>
        <ChipButton
          testID="account-google"
          label="Continue with Google"
          tone="neutral"
          disabled={busy}
          onPress={() => void run(account.withGoogle)}
        />
        {canUsePasskeys() ? (
          <ChipButton
            testID="account-passkey"
            label="Use a passkey"
            tone="neutral"
            disabled={busy}
            onPress={() => void run(account.withPasskey)}
          />
        ) : null}
      </View>
    </>
  );
}

function NewPassword(): React.ReactElement {
  const text = useText();
  const { setPassword } = useCloud();
  const { busy, error, note, run } = useAction();
  const [password, setValue] = useState('');
  const save = (): void => void run(() => setPassword(password));
  return (
    <>
      <Text style={text.title}>Choose a new password</Text>
      <Field
        testID="account-new-password"
        label="New password"
        value={password}
        onChange={setValue}
        onSubmit={save}
        secret
        autoComplete="new-password"
      />
      <Answer error={error} note={note} />
      <View style={styles.buttons}>
        <ChipButton testID="account-save-password" label="Save" active disabled={busy || password.length < 8} onPress={save} />
      </View>
    </>
  );
}

function SignedIn(): React.ReactElement {
  const text = useText();
  const { preferences } = useEngine();
  const { user, status, state, isOn, turnOn, turnOff, syncNow, signOut, deleteAccount } = useCloud();
  const { busy, error, note, run } = useAction();
  const [question, setQuestion] = useState<DialogQuestion | null>(null);
  const waiting = isOn ? (status?.pendingCount ?? 0) : 0;

  const askSignOut = (): void =>
    setQuestion({
      title: 'Sign out on this device?',
      text:
        'Your account and your other devices keep everything.' +
        (waiting > 0 ? ` ${waiting === 1 ? '1 change' : `${waiting} changes`} made here did not reach them yet.` : ''),
      answers: [
        { label: 'Sign out, keep the calendar here', onPress: () => run(() => signOut({ clear: false })) },
        ...(isOn
          ? [
              {
                label: 'Sign out and remove it from this device',
                tone: 'coral' as const,
                onPress: () => run(() => signOut({ clear: true })),
              },
            ]
          : []),
      ],
    });

  const askDelete = (): void =>
    setQuestion({
      title: 'Delete your account?',
      text: 'The account and everything it keeps on the server are deleted for good. The calendars on your devices stay where they are.',
      answers: [{ label: 'Delete account', tone: 'coral', onPress: () => run(deleteAccount) }],
    });

  return (
    <>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text style={text.title}>Sync this calendar</Text>
          <Text testID="account-email-shown" style={text.body}>
            {isOn || !status?.userId
              ? `Signed in as ${user?.email}. Events, tasks, calendars and settings are the same on every device you sign in on. Travel addresses stay here.`
              : `This calendar was syncing with another account. Turned on, it joins what ${user?.email} has.`}
          </Text>
        </View>
        <Toggle testID="toggle-sync" label="Sync this calendar" value={isOn} onChange={(on) => void (on ? turnOn() : turnOff())} />
      </View>
      {isOn ? (
        <View style={styles.row}>
          <Text testID="sync-line" accessibilityLiveRegion="polite" style={[text.meta, styles.rowText]}>
            {syncLine(state, waiting, preferences.viewTz)}
          </Text>
          <ChipButton testID="sync-now" label="Sync now" tone="neutral" disabled={state.phase === 'syncing'} onPress={syncNow} />
        </View>
      ) : null}
      {isOn ? status?.conflicts.map((conflict) => <Conflict key={conflict.itemId} conflict={conflict} />) : null}
      <Answer error={error} note={note} />
      <View style={styles.buttons}>
        {canUsePasskeys() ? (
          <ChipButton
            testID="account-add-passkey"
            label="Add a passkey"
            tone="neutral"
            disabled={busy}
            onPress={() =>
              void run(async () => {
                await account.addPasskey();
                return 'Passkey added. Next time, sign in without your password.';
              })
            }
          />
        ) : null}
        <ChipButton testID="account-sign-out" label="Sign out…" tone="neutral" disabled={busy} onPress={askSignOut} />
        <ChipButton testID="account-delete" label="Delete account…" tone="neutral" disabled={busy} onPress={askDelete} />
      </View>
      <AskDialog testID="account-dialog" question={question} onClose={() => setQuestion(null)} />
    </>
  );
}

function Conflict({ conflict }: { conflict: CloudConflict }): React.ReactElement {
  const { tokens } = useTheme();
  const text = useText();
  const { allItems, preferences } = useEngine();
  const { resolve } = useCloud();
  const theirs = allItems.find((item) => item.id === conflict.itemId) ?? null;
  const title = conflict.mine.title || 'Untitled';
  return (
    <View
      testID={`conflict-${conflict.itemId}`}
      style={[styles.conflict, { backgroundColor: tokens.coralSoft, borderColor: tokens.coral }]}
    >
      <Text style={text.title}>“{title}” was changed on two devices</Text>
      {conflictLines(conflict.mine, theirs, preferences.viewTz).map((line) => (
        <View key={line.label}>
          <Text style={text.meta}>{line.label}</Text>
          <Text numberOfLines={3} style={text.body}>Here: {line.mine}</Text>
          <Text numberOfLines={3} style={text.body}>Other device: {line.theirs}</Text>
        </View>
      ))}
      <View style={styles.buttons}>
        <ChipButton
          label="Keep this one"
          accessibilityLabel={`Keep this device’s version of ${title}`}
          onPress={() => void resolve(conflict.itemId, 'mine')}
        />
        <ChipButton
          label="Keep the other"
          accessibilityLabel={`Keep the other device’s version of ${title}`}
          tone="neutral"
          onPress={() => void resolve(conflict.itemId, 'theirs')}
        />
        {theirs ? (
          <ChipButton
            label="Keep both"
            accessibilityLabel={`Keep both versions of ${title}`}
            tone="neutral"
            onPress={() => void resolve(conflict.itemId, 'both')}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  meta: { fontSize: 11.5, lineHeight: 16 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, minHeight: 40 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  conflict: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
});
