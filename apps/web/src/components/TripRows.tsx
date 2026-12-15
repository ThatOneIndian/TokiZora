import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { TIMEZONE_OPTIONS, getTimezoneOption } from '../utils/dates';
import { tripChoices } from '../utils/trips';
import { ChipButton } from './SheetKit';

type Role = NonNullable<CalendarItem['tripRole']>;

const ROLES: { role: Role | null; label: string }[] = [
  { role: null, label: 'Nothing special' },
  { role: 'lodging', label: 'Stay' },
  { role: 'transit', label: 'Journey' },
];

export interface TripRowsProps {
  item: CalendarItem;
  readOnly: boolean;
  viewTz: string;
  secondaryTimeZones?: string[];
  onChange: (patch: Pick<Partial<CalendarItem>, 'tripId' | 'tripRole' | 'zones'>) => void;
}

/** The form's trip rows: which trip, whether it is a stay or a journey, and where a journey goes. */
export function TripRows({ item, readOnly, viewTz, secondaryTimeZones = [], onChange }: TripRowsProps): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const { allItems, todayDateStr } = useEngine();
  const trips = useMemo(() => tripChoices(allItems, item, todayDateStr), [allItems, item, todayDateStr]);
  const [leaves, setLeaves] = useState(item.zones?.[0] ?? null);
  const [arrives, setArrives] = useState(item.zones?.[1] ?? null);
  useEffect(() => {
    setLeaves(item.zones?.[0] ?? null);
    setArrives(item.zones?.[1] ?? null);
  }, [item.id]);

  const zoneOptions = useMemo(
    () => [...new Set([...(item.zones ?? []), viewTz, ...secondaryTimeZones, ...TIMEZONE_OPTIONS.map((o) => o.tz)])],
    [item.zones, viewTz, secondaryTimeZones],
  );

  const onTrip = Boolean(item.tripId);
  const showRole = onTrip || Boolean(item.tripRole);
  if (readOnly || (trips.length === 0 && !showRole)) {
    return null;
  }

  const label = { fontFamily: typography.uiFont, color: tokens.textTertiary };
  const pickZone = (which: 'leaves' | 'arrives', zone: string): void => {
    const next = { leaves: which === 'leaves' ? zone : leaves, arrives: which === 'arrives' ? zone : arrives };
    setLeaves(next.leaves);
    setArrives(next.arrives);
    onChange({ zones: next.leaves && next.arrives ? [next.leaves, next.arrives] : [] });
  };
  const zoneRow = (which: 'leaves' | 'arrives', title: string, value: string | null): React.ReactElement => (
    <View style={styles.group} testID={`trip-zone-${which}`}>
      <Text style={[styles.label, label]}>{title.toUpperCase()}</Text>
      <View style={styles.chips}>
        {zoneOptions.map((zone) => (
          <ChipButton
            key={zone}
            label={getTimezoneOption(zone).label}
            accessibilityLabel={`${title} ${getTimezoneOption(zone).label}`}
            tone="neutral"
            active={zone === value}
            onPress={() => pickZone(which, zone)}
          />
        ))}
      </View>
    </View>
  );

  return (
    <View style={styles.wrap} testID="inspector-trip">
      {trips.length > 0 ? (
        <View style={styles.group}>
          <Text style={[styles.label, label]}>TRIP</Text>
          <View style={styles.chips}>
            <ChipButton
              testID="trip-none"
              label="None"
              accessibilityLabel="Not on a trip"
              tone="neutral"
              active={!onTrip}
              onPress={() => onChange({ tripId: null })}
            />
            {trips.map((trip) => (
              <ChipButton
                key={trip.id}
                label={trip.title || 'Trip'}
                tone="neutral"
                active={trip.id === item.tripId}
                onPress={() => onChange({ tripId: trip.id })}
              />
            ))}
          </View>
        </View>
      ) : null}
      {showRole ? (
        <View style={styles.group}>
          <Text style={[styles.label, label]}>THIS IS</Text>
          <View style={styles.chips}>
            {ROLES.map(({ role, label: text }) => (
              <ChipButton
                key={text}
                testID={`trip-role-${role ?? 'none'}`}
                label={text}
                tone="neutral"
                active={(item.tripRole ?? null) === role}
                onPress={() => onChange(role === 'transit' ? { tripRole: role } : { tripRole: role, zones: [] })}
              />
            ))}
          </View>
        </View>
      ) : null}
      {showRole && item.tripRole === 'transit' ? (
        <>
          {zoneRow('leaves', 'Leaves in', leaves)}
          {zoneRow('arrives', 'Arrives in', arrives)}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  group: { gap: 6 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
