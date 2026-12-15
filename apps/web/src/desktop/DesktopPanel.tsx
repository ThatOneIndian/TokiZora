import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  DEFAULT_PREFERENCES,
  TauriCoreTransport,
  type CalendarItem,
  type ItemTemplate,
  type ParsedQuickAdd,
  type ProjectedDay,
  type UserPreferences,
} from '../bridge';
import { TentativeMark } from '../components/TentativeMark';
import { tentativeSpoken } from '../utils/tentative';
import { TemplateChips, chipsOnArrowDown, focusAtEnd } from '../components/TemplateChips';
import { ThemeProvider, useTheme } from '../theme/ThemeContext';
import { useDrawnTheme } from '../hooks/useDrawnTheme';
import { createItemId, getNowInTimeZone } from '../utils/dates';
import { describeEngineError } from '../utils/engineErrors';
import { resolveCardAccent } from '../utils/layerStyle';
import { stampOriginTz } from '../utils/recurrenceTz';
import { webViewStyle } from '../utils/webStyle';
import { buildAgenda, itemTitle, panelDate } from './panelModel';
import {
  MENU_EVENT,
  PANEL_SHOWN_EVENT,
  desktopShell,
  editFocusedText,
  subscribe,
  type PanelMode,
} from './shell';

const noop = (): void => undefined;
const ADDED_VISIBLE_MS = 900;

/** Root of the floating desktop window: Quick Add on top, today's agenda underneath. */
export function DesktopPanel(): React.ReactElement {
  const transport = useMemo(() => new TauriCoreTransport(), []);
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [day, setDay] = useState<ProjectedDay | null>(null);
  const [templates, setTemplates] = useState<ItemTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mode, setMode] = useState<PanelMode>('agenda');
  /** Bumped every time the window opens, to reset and focus the input. */
  const [session, setSession] = useState(0);

  const refresh = useCallback(async () => {
    try {
      // The clock may have changed since the window was last shown; its labels come from the host.
      await transport.syncDeviceLocale();
      const nextPrefs = await transport.getPreferences();
      const today = getNowInTimeZone(nextPrefs.viewTz).dateStr;
      const nextDay = await transport.projectDay(today, nextPrefs.viewTz);
      setPrefs(nextPrefs);
      setDay(nextDay);
      setTemplates(await transport.ask({ method: 'listTemplates' }, Date.now()));
      setNowMs(Date.now());
      setError(null);
    } catch (err) {
      setError(describeEngineError(err).title);
    }
  }, [transport]);

  useEffect(() => {
    void desktopShell.panelMode().then(setMode).catch(noop);
    void refresh();
    const stops = [
      subscribe<PanelMode>(PANEL_SHOWN_EVENT, (next) => {
        setMode(next);
        setSession((n) => n + 1);
        void refresh();
      }),
      subscribe<'undo' | 'redo'>(MENU_EVENT, (action) => void editFocusedText(action)),
    ];
    const timer = setInterval(() => void refresh(), 30_000);
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        void desktopShell.dismissPanel();
      }
    };
    // Capture phase: react-native-web text inputs stop key events from bubbling to the window.
    window.addEventListener('keydown', onKey, true);
    return () => {
      stops.forEach((stop) => stop());
      clearInterval(timer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [refresh]);

  const parse = useCallback(
    (input: string) =>
      transport.parseQuickAdd(input, getNowInTimeZone(prefs.viewTz).localDateTimeStr, prefs.viewTz),
    [transport, prefs.viewTz],
  );

  const commit = useCallback(
    async (item: CalendarItem) => {
      await transport.applyCommand(
        { kind: 'createItem', item: stampOriginTz(item, prefs.viewTz) },
        Date.now(),
      );
      await desktopShell.notifyEngineChanged();
      await refresh();
    },
    [transport, prefs.viewTz, refresh],
  );

  const askLight = useCallback(
    (date: string) => transport.ask({ method: 'skyLight', date, viewTz: prefs.viewTz }, Date.now()).catch(() => null),
    [transport, prefs.viewTz],
  );
  const theme = useDrawnTheme(prefs.theme, prefs.viewTz, null, true, askLight);

  return (
    <ThemeProvider mode={theme} onToggle={noop} onSetMode={noop}>
      <PanelBody
        key={session}
        day={day}
        templates={templates}
        error={error}
        mode={mode}
        nowMin={getNowInTimeZone(prefs.viewTz, new Date(nowMs)).minuteOfDay}
        parse={parse}
        commit={commit}
      />
    </ThemeProvider>
  );
}

interface PanelBodyProps {
  day: ProjectedDay | null;
  templates: ItemTemplate[] | null;
  error: string | null;
  mode: PanelMode;
  nowMin: number;
  parse: (input: string) => Promise<ParsedQuickAdd>;
  commit: (item: CalendarItem) => Promise<void>;
}

function PanelBody({ day, templates, error, mode, nowMin, parse, commit }: PanelBodyProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const inputRef = useRef<TextInput | null>(null);
  const [input, setInput] = useState('');
  const [parsed, setParsed] = useState<ParsedQuickAdd | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const busyRef = useRef(false);
  const inputValueRef = useRef('');
  inputValueRef.current = input;

  // The desktop window is transparent so its rounded corners show; the page must be too.
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = 'html, body, #root { background: transparent !important; }';
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const text = input.trim();
    setFailure(null);
    if (!text) {
      setParsed(null);
      return;
    }
    let cancelled = false;
    parse(text)
      .then((next) => !cancelled && setParsed(next))
      .catch(() => !cancelled && setParsed(null));
    return () => {
      cancelled = true;
    };
  }, [input, parse]);

  const submit = async (): Promise<void> => {
    const text = input.trim();
    if (!text || busyRef.current) {
      return;
    }
    busyRef.current = true;
    try {
      // Parse again so a fast Return never saves the preview of an earlier keystroke.
      const { draft } = await parse(text);
      if (!draft.title.trim()) {
        setFailure('Give it a title first');
        return;
      }
      await commit({
        ...draft,
        id: draft.id ? `${draft.id}-${createItemId('qa')}` : createItemId('qa'),
      });
      setInput('');
      setAdded(draft.title);
      setTimeout(() => {
        setAdded(null);
        // Someone already typing the next event keeps the window.
        if (mode === 'quickAdd' && !inputValueRef.current) {
          void desktopShell.dismissPanel();
        }
      }, ADDED_VISIBLE_MS);
    } catch (err) {
      setFailure(describeEngineError(err).title);
    } finally {
      busyRef.current = false;
    }
  };

  const agenda = day ? buildAgenda(day, nowMin) : null;
  const ui = { fontFamily: typography.uiFont };
  const status = failure ?? (added ? `✦ Added “${added}”` : (parsed?.summary ?? null));

  return (
    <View
      testID="desktop-panel"
      style={[styles.panel, { backgroundColor: tokens.sky, borderColor: tokens.borderHover }]}
    >
      <View style={styles.quickAdd}>
        <TextInput
          ref={inputRef}
          testID="panel-quick-add"
          accessibilityLabel="Quick add"
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => void submit()}
          onKeyPress={chipsOnArrowDown}
          blurOnSubmit={false}
          placeholder="Quick add: Dentist Thu 2pm 1h"
          placeholderTextColor={tokens.textTertiary}
          style={[
            styles.input,
            ui,
            { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
          ]}
        />
        <TemplateChips
          templates={templates}
          input={input}
          onPick={(text) => {
            setInput(text);
            focusAtEnd(inputRef.current, text.length);
          }}
          onLeaveUp={() => inputRef.current?.focus()}
        />
        {status ? (
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={2}
            style={[
              styles.status,
              ui,
              typography.tabularNumsStyle,
              { color: failure ? tokens.coralText : added ? tokens.goldText : tokens.textSecondary },
            ]}
          >
            {status}
          </Text>
        ) : null}
      </View>

      <View style={[styles.header, { borderTopColor: tokens.border }]}>
        <Text style={[styles.date, { fontFamily: typography.editorialFont, color: tokens.textPrimary }]}>
          {day ? panelDate(day.date) : 'Today'}
        </Text>
        <Text style={[styles.headline, ui, typography.tabularNumsStyle, { color: tokens.goldText }]}>
          {error ?? agenda?.headline ?? ''}
        </Text>
      </View>

      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        {[...(agenda?.ribbons ?? []), ...(agenda?.allDay ?? [])].map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            onPress={() => day && void desktopShell.openMain({ itemId: item.id, date: day.date })}
            style={[styles.ribbon, pointer, { backgroundColor: tokens.goldSoft }]}
          >
            <Text numberOfLines={1} style={[styles.ribbonText, ui, { color: tokens.goldText }]}>
              {item.kind === 'context' ? '✦ ' : ''}
              {itemTitle(item)}
            </Text>
          </Pressable>
        ))}
        {agenda?.rows.map((row) => (
          <Pressable
            key={row.key}
            testID="panel-agenda-row"
            accessibilityRole="button"
            accessibilityLabel={`${row.title}, ${row.projected.startLabel} to ${row.projected.endLabel}${tentativeSpoken(row.projected.item)}`}
            onPress={() =>
              void desktopShell.openMain({
                itemId: row.projected.item.id,
                date: row.projected.date,
              })
            }
            style={[
              styles.row,
              pointer,
              {
                backgroundColor: row.phase === 'now' ? tokens.goldSoft : tokens.surface,
                borderLeftColor: resolveCardAccent(row.projected, tokens).color,
                opacity: row.phase === 'past' ? 0.6 : 1,
              },
            ]}
          >
            <Text style={[styles.time, ui, typography.tabularNumsStyle, { color: tokens.textSecondary }]}>
              {row.projected.startLabel}
            </Text>
            <View style={styles.rowText}>
              <View style={styles.rowTitleLine}>
                <Text numberOfLines={1} style={[styles.rowTitle, ui, { color: tokens.textPrimary, flexShrink: 1 }]}>
                  {row.title}
                </Text>
                <TentativeMark item={row.projected.item} fontSize={13.5} lineHeight={18} />
              </View>
              {row.detail ? (
                <Text
                  numberOfLines={1}
                  style={[styles.rowDetail, ui, typography.tabularNumsStyle, { color: tokens.textTertiary }]}
                >
                  {row.detail}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        onPress={() => void desktopShell.openMain(null)}
        style={[styles.footer, pointer, { borderTopColor: tokens.border }]}
      >
        <Text style={[styles.footerText, ui, { color: tokens.textSecondary }]}>Open Tokizora</Text>
      </Pressable>
    </View>
  );
}

const pointer = webViewStyle({ cursor: 'pointer' });

const styles = StyleSheet.create({
  panel: {
    flex: 1,
    height: '100vh' as unknown as number,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  quickAdd: { padding: 12, gap: 8 },
  input: {
    fontSize: 14.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  status: { fontSize: 12.5, lineHeight: 17, paddingHorizontal: 2 },
  header: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8, borderTopWidth: 1, gap: 2 },
  date: { fontSize: 22, fontWeight: '500' },
  headline: { fontSize: 12.5, fontWeight: '600' },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 12, paddingBottom: 12, gap: 6 },
  ribbon: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  ribbonText: { fontSize: 12.5, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: 8,
    borderLeftWidth: 3,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  time: { fontSize: 12.5, fontWeight: '500', lineHeight: 18, width: 38 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitleLine: { flexDirection: 'row', gap: 3 },
  rowTitle: { fontSize: 13.5, fontWeight: '600', lineHeight: 18 },
  rowDetail: { fontSize: 12, lineHeight: 16 },
  footer: { borderTopWidth: 1, paddingVertical: 10, alignItems: 'center' },
  footerText: { fontSize: 12.5, fontWeight: '600' },
});
