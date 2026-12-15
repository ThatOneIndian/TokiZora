import React from 'react';
import type { LightBand, QuietHoursSummary } from '../bridge';
import { switchOn } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useSky } from '../hooks/useSky';
import { useTheme } from '../theme/ThemeContext';
import { minuteToGridY } from '../utils/dates';
import { bandSpan, bandTitle } from '../utils/skyBands';

export interface SkyBandMarksProps {
  date: string;
  viewTz: string;
  quietHours: QuietHoursSummary;
  pxPerHour: number;
}

/** Thin marks at the right edge of the hour gutter for golden hour, blue hour and twilight of one day. */
export function SkyBandMarks(props: SkyBandMarksProps): React.ReactElement | null {
  const { preferences } = useEngine();
  return switchOn(preferences, 'goldenHours') ? <Marks {...props} /> : null;
}

function Marks({ date, viewTz, quietHours, pxPerHour }: SkyBandMarksProps): React.ReactElement | null {
  const { tokens } = useTheme();
  const bands = useSky(date, date)?.byDate[date]?.bands;
  if (!bands) {
    return null;
  }
  const colour: Record<LightBand['kind'], string> = { golden: tokens.gold, blue: tokens.blue, astronomical: tokens.textTertiary };
  return (
    <>
      {bands.map((band) => {
        const span = bandSpan(band, date, viewTz);
        if (!span) {
          return null;
        }
        const top = minuteToGridY(span.startMin, quietHours, pxPerHour);
        const title = bandTitle(band);
        return (
          <div
            key={`${band.kind}-${band.startUtc}`}
            role="img"
            aria-label={title}
            title={title}
            data-sky-band={band.kind}
            style={{ position: 'absolute', right: 0, width: 3, top, height: Math.max(2, minuteToGridY(span.endMin, quietHours, pxPerHour) - top), backgroundColor: colour[band.kind], zIndex: 2 }}
          />
        );
      })}
    </>
  );
}
