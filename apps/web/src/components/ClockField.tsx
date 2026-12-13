import React, { useState } from 'react';
import { TextInput, type StyleProp, type TextStyle } from 'react-native';
import { formatClock, parseClockInput } from '../utils/clock';
import { parseTimeToMinutes } from '../utils/dates';

const HH_MM = /^\d{2}:\d{2}$/;

/** A time shown the way the device writes it; typing `2:30 pm`, `2pm` or `14:30` all work. The value stays `HH:MM`. */
export function ClockField({
  value,
  placeholderMin,
  placeholderTextColor,
  style,
  onChange,
}: {
  value: string;
  placeholderMin: number;
  placeholderTextColor: string;
  style: StyleProp<TextStyle>;
  onChange: (hhmm: string) => void;
}): React.ReactElement {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? (HH_MM.test(value) ? formatClock(parseTimeToMinutes(value)) : value);
  return (
    <TextInput
      value={shown}
      onFocus={() => setTyped(shown)}
      onBlur={() => setTyped(null)}
      onChangeText={(text) => {
        setTyped(text);
        // What is not a time stays as typed, so the form can say so.
        onChange(parseClockInput(text) ?? text);
      }}
      placeholder={formatClock(placeholderMin)}
      placeholderTextColor={placeholderTextColor}
      style={style}
    />
  );
}
