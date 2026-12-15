import { useEffect, useState } from 'react';
import type { EngineAnswers, ThemeChoice } from '../bridge';
import type { ThemeMode } from '../theme/tokens';
import { getNowInTimeZone } from '../utils/dates';
import { themeForLight } from '../utils/skyTheme';

type Stops = EngineAnswers['skyLight'];

/**
 * The theme to draw. The two fixed choices are themselves; "Dynamic sky" is Asazora while the light
 * of now is at least half, looked at again each minute.
 */
export function useDrawnTheme(
  choice: ThemeChoice,
  viewTz: string,
  /** Changes when the city of the sky does. */
  skyCity: string | null,
  ready: boolean,
  askLight: (date: string) => Promise<Stops | null>,
): ThemeMode {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [answer, setAnswer] = useState<{ key: string; stops: Stops } | null>(null);
  const dynamic = choice === 'dynamic';
  const now = getNowInTimeZone(viewTz, new Date(nowMs));
  const date = now.dateStr;
  const key = `${date}|${viewTz}|${skyCity}`;

  useEffect(() => {
    if (!dynamic) {
      return undefined;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [dynamic]);

  useEffect(() => {
    if (!dynamic || !ready) {
      return undefined;
    }
    let stale = false;
    void askLight(date).then((stops) => {
      if (!stale && stops) {
        setAnswer({ key, stops });
      }
    });
    return () => {
      stale = true;
    };
  }, [dynamic, ready, date, key, askLight]);

  if (choice !== 'dynamic') {
    return choice;
  }
  return themeForLight(answer?.key === key ? answer.stops : null, now.minuteOfDay);
}
