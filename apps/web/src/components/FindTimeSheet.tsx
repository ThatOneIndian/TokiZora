import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FindTimeOptions, OpenTime } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { copyText } from '../utils/clipboard';
import { formatDayHeaderParts, getTimezoneOption, TIMEZONE_OPTIONS } from '../utils/dates';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';

export interface FindTimeSheetProps {
  visible: boolean;
  viewTz: string;
  secondaryTimeZones: string[];
  /** Changes whenever the calendar does, so that the answer stays right. */
  revision: number;
  find: (options: FindTimeOptions) => Promise<OpenTime[]>;
  onPick: (time: OpenTime, travelMin: number) => void;
  onClose: () => void;
}

const LENGTHS = [15, 30, 45, 60, 90, 120] as const;
const TRAVEL = [0, 15, 30, 60] as const;
const HOURS = [
  { label: 'Work hours', earliestMin: 9 * 60, latestMin: 18 * 60 },
  { label: 'Daytime', earliestMin: 8 * 60, latestMin: 21 * 60 },
  { label: 'Early to late', earliestMin: 6 * 60, latestMin: 23 * 60 },
] as const;
const REACH = [7, 14, 30, 60] as const;

const pad = (n: number): string => String(n).padStart(2, '0');
const lengthLabel = (min: number): string => (min < 60 ? `${min} min` : `${min / 60} h`);
const dayLabel = (date: string): string => {
  const { weekdayShort, dayNumber, monthShort } = formatDayHeaderParts(date);
  return `${weekdayShort} ${dayNumber} ${monthShort}`;
};

/** "09:00–10:00 JST, Wed 16 Dec": the day only when it is not the same one. */
export function describeOther(time: OpenTime, otherTz: string): string {
  if (!time.other) {
    return '';
  }
  const { startLabel, endLabel, date, dayOffset } = time.other;
  const zone = getTimezoneOption(otherTz).shortLabel;
  return `${startLabel}–${endLabel} ${zone}${dayOffset === 0 ? '' : `, ${dayLabel(date)}`}`;
}

export function FindTimeSheet({
  visible,
  viewTz,
  secondaryTimeZones,
  revision,
  find,
  onPick,
  onClose,
}: FindTimeSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [durationMin, setDurationMin] = useState<number>(60);
  const [travelMin, setTravelMin] = useState<number>(0);
  const [hours, setHours] = useState<(typeof HOURS)[number]>(HOURS[0]);
  const [otherTz, setOtherTz] = useState<string | null>(null);
  const [weekdaysOnly, setWeekdaysOnly] = useState(true);
  const [days, setDays] = useState<number>(REACH[0]);
  const [times, setTimes] = useState<OpenTime[] | null>(null);

  const zones = useMemo(
    () =>
      [...new Set([...secondaryTimeZones, ...TIMEZONE_OPTIONS.map((o) => o.tz)])].filter(
        (tz) => tz !== viewTz,
      ),
    [secondaryTimeZones, viewTz],
  );
  const other = otherTz === viewTz ? null : otherTz;

  useEffect(() => {
    if (!visible) {
      setTimes(null);
      setDays(REACH[0]);
      return undefined;
    }
    let stale = false;
    void find({
      durationMin,
      buffers: { prepMin: 0, travelMin, recoveryMin: travelMin },
      earliestMin: hours.earliestMin,
      latestMin: hours.latestMin,
      ...(other ? { otherTz: other } : {}),
      weekdaysOnly,
      days,
      limit: 60,
    }).then((found) => {
      if (!stale) {
        setTimes(found);
      }
    });
    return () => {
      stale = true;
    };
  }, [visible, durationMin, travelMin, hours, other, weekdaysOnly, days, find, revision]);

  const byDay = useMemo(() => {
    const groups: { date: string; times: OpenTime[] }[] = [];
    for (const time of times ?? []) {
      const last = groups[groups.length - 1];
      if (last?.date === time.date) {
        last.times.push(time);
      } else {
        groups.push({ date: time.date, times: [time] });
      }
    }
    return groups;
  }, [times]);

  const { showInfo } = useEngine();
  // Asked for ahead of the press, because copying has to happen within it.
  const asText = useAnswer<'formatSlots'>(
    times?.length
      ? { method: 'formatSlots', slots: times.map(({ startUtc, endUtc }) => ({ startUtc, endUtc })), viewTz, otherTz: other }
      : null,
  );
  const copy = async (): Promise<void> => {
    if (asText && (await copyText(asText))) {
      showInfo('Copied', times?.length === 1 ? '1 time, ready to paste.' : `${times?.length} times, ready to paste.`);
    } else {
      showInfo('Could not copy', 'The browser did not allow it.');
    }
  };

  const further = REACH.find((reach) => reach > days);
  const text = { fontFamily: typography.uiFont, color: tokens.textPrimary };

  return (
    <Sheet
      visible={visible}
      title="Find a time"
      subtitle="Open times that miss everything on your calendar."
      onClose={onClose}
      testID="find-time-sheet"
    >
      <View style={styles.group}>
        <SectionLabel>How long</SectionLabel>
        <View style={styles.chips}>
          {LENGTHS.map((min) => (
            <ChipButton
              key={min}
              testID={`find-length-${min}`}
              label={lengthLabel(min)}
              tone="neutral"
              active={durationMin === min}
              onPress={() => setDurationMin(min)}
            />
          ))}
        </View>
      </View>
      <View style={styles.group}>
        <SectionLabel>Travel each way</SectionLabel>
        <View style={styles.chips}>
          {TRAVEL.map((min) => (
            <ChipButton
              key={min}
              testID={`find-travel-${min}`}
              label={min === 0 ? 'None' : lengthLabel(min)}
              accessibilityLabel={min === 0 ? 'No travel' : `${lengthLabel(min)} travel each way`}
              tone="neutral"
              active={travelMin === min}
              onPress={() => setTravelMin(min)}
            />
          ))}
        </View>
      </View>
      <View style={styles.group}>
        <SectionLabel>Between</SectionLabel>
        <View style={styles.chips}>
          {HOURS.map((option) => (
            <ChipButton
              key={option.label}
              label={`${option.label} ${pad(option.earliestMin / 60)}–${pad(option.latestMin / 60)}`}
              tone="neutral"
              active={hours === option}
              onPress={() => setHours(option)}
            />
          ))}
        </View>
        <View style={styles.toggleRow}>
          <Text style={[styles.toggleLabel, text]}>Weekdays only</Text>
          <Toggle
            testID="find-weekdays"
            label="Weekdays only"
            value={weekdaysOnly}
            onChange={setWeekdaysOnly}
          />
        </View>
      </View>
      <View style={styles.group}>
        <SectionLabel>With someone in</SectionLabel>
        <View style={styles.chips}>
          <ChipButton
            label="My time zone"
            tone="neutral"
            active={!other}
            onPress={() => setOtherTz(null)}
          />
          {zones.map((tz) => (
            <ChipButton
              key={tz}
              testID={`find-zone-${tz}`}
              label={getTimezoneOption(tz).label}
              tone="neutral"
              active={other === tz}
              onPress={() => setOtherTz(tz)}
            />
          ))}
        </View>
        {other ? (
          <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
            The hours above apply in both places.
          </Text>
        ) : null}
      </View>

      <View style={[styles.rule, { backgroundColor: tokens.border }]} />

      {asText ? (
        <View style={styles.copy}>
          <ChipButton testID="find-copy" label="Copy as text" tone="neutral" onPress={() => void copy()} />
        </View>
      ) : null}
      {byDay.map((group) => (
        <View key={group.date} style={styles.group} testID={`find-day-${group.date}`}>
          <Text style={[styles.day, typography.tabularNumsStyle, text]}>
            {dayLabel(group.date)}
            {group.times[0].dayNote ? (
              <Text style={{ color: tokens.goldText, fontWeight: '500' }}>
                {`  ✦ ${group.times[0].dayNote}`}
              </Text>
            ) : null}
          </Text>
          <View style={styles.times}>
            {group.times.map((time) => {
              const there = other ? describeOther(time, other) : '';
              return (
                <Pressable
                  key={time.startUtc}
                  testID="find-time"
                  accessibilityRole="button"
                  accessibilityLabel={`${dayLabel(time.date)}, ${time.startLabel} to ${time.endLabel}${there ? `, ${there}` : ''}`}
                  onPress={() => onPick(time, travelMin)}
                  style={(state) => [
                    styles.time,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor: tokens.surface,
                      borderColor:
                        state.pressed || (state as { hovered?: boolean }).hovered
                          ? tokens.gold
                          : tokens.border,
                    },
                  ]}
                >
                  <Text style={[styles.timeText, typography.tabularNumsStyle, text]}>
                    {`${time.startLabel}–${time.endLabel}`}
                  </Text>
                  {there ? (
                    <Text
                      style={[
                        styles.there,
                        typography.tabularNumsStyle,
                        { fontFamily: typography.uiFont, color: tokens.textSecondary },
                      ]}
                    >
                      {there}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      {times?.length === 0 ? (
        <Text style={[styles.empty, { fontFamily: typography.editorialFont, color: tokens.textSecondary }]}>
          {`Nothing open in the next ${days} days. Try longer hours or a shorter event.`}
        </Text>
      ) : null}
      {times && further ? (
        <View style={styles.more}>
          <ChipButton
            testID="find-further"
            label={`Look ${further} days ahead`}
            tone="neutral"
            onPress={() => setDays(further)}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleLabel: { fontSize: 13.5, fontWeight: '500' },
  hint: { fontSize: 12, lineHeight: 17 },
  rule: { height: 1 },
  day: { fontSize: 14, fontWeight: '600' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: 'center', gap: 2 },
  timeText: { fontSize: 14, fontWeight: '600' },
  there: { fontSize: 12 },
  empty: { fontSize: 20, textAlign: 'center', paddingVertical: 20 },
  more: { alignItems: 'center' },
  copy: { alignItems: 'flex-end' },
});
