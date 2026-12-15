import React, { useEffect, useReducer, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime, type UpcomingAlert } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { ALARM_LEAD_MIN, alarmToRing, dismissAlarm, keepStarted, newAlarmMemory, snoozeAlarm } from '../utils/alarm';
import { startChime } from '../utils/alarmSound';
import { ChipButton, Sheet } from './SheetKit';

const LOOK_AHEAD_DAYS = 2;
const CHECK_EVERY_MS = 10_000;
const HOUR_MS = 3_600_000;

/** Rings for an alarm-style item while the page is open; the Mac app does it with notifications. */
export function AlarmDialog(): React.ReactElement | null {
  if (isTauriRuntime()) {
    return null;
  }
  return <Ringer />;
}

function Ringer(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { ask, loading, preferences, revision } = useEngine();
  const { viewTz } = preferences;
  const alerts = useRef<UpcomingAlert[]>([]);
  const memory = useRef(newAlarmMemory()).current;
  const [, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(look, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  const nowMs = Date.now();
  // Asked again each hour too, for a page that stays open for days.
  const hour = Math.floor(nowMs / HOUR_MS);
  useEffect(() => {
    if (!loading) {
      void ask({ method: 'upcomingAlerts', viewTz, leadMin: ALARM_LEAD_MIN, days: LOOK_AHEAD_DAYS }).then((fresh) => {
        if (fresh) {
          alerts.current = keepStarted(alerts.current, fresh, memory, Date.now());
          look();
        }
      });
    }
  }, [ask, loading, viewTz, revision, hour, memory]);
  const ringing = alarmToRing(alerts.current, memory, nowMs);
  const key = ringing?.key ?? null;
  if (key && !memory.rangSince.has(key)) {
    memory.rangSince.set(key, nowMs);
  }
  useEffect(() => (key ? startChime() : undefined), [key]);

  const answer = (reply: (key: string, now: number) => void): void => {
    if (key) {
      reply(key, Date.now());
      look();
    }
  };
  const dismiss = (): void => answer((k) => dismissAlarm(memory, k));
  const snooze = (): void => answer((k, now) => snoozeAlarm(memory, k, now));
  const font = { fontFamily: typography.uiFont };
  return (
    <Sheet visible={ringing !== null} title="Alarm" onClose={dismiss} testID="alarm-dialog">
      <View style={styles.body}>
        <Text style={[styles.title, font, { color: tokens.textPrimary }]}>{ringing?.title}</Text>
        <Text style={[styles.time, font, { color: tokens.goldText, fontVariant: ['tabular-nums'] }]}>
          Starts {ringing?.startsAt}
        </Text>
        {ringing?.location ? (
          <Text style={[styles.place, font, { color: tokens.textSecondary }]}>{ringing.location}</Text>
        ) : null}
        <View style={styles.actions}>
          <ChipButton label="Snooze 5 min" active onPress={snooze} testID="alarm-snooze" />
          <ChipButton label="Dismiss" tone="neutral" onPress={dismiss} testID="alarm-dismiss" />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: 8 },
  title: { fontSize: 20, fontWeight: '600' },
  time: { fontSize: 15, fontWeight: '600' },
  place: { fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
});
