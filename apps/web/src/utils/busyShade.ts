/** How much of the gold-soft token's strength each busy level (0 to 3) gets in a month cell. */
const BUSY_SHARE = [0, 0.2, 0.38, 0.55];

/** `rgba(r, g, b, a)` of the shade for a busy level, or undefined for an open day. */
export function busyShade(level: number, goldSoft: string): string | undefined {
  const share = BUSY_SHARE[Math.min(3, Math.max(0, Math.round(level)))];
  const match = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(goldSoft);
  if (!share || !match) {
    return undefined;
  }
  const [, r, g, b, a] = match;
  return `rgba(${r}, ${g}, ${b}, ${(Number(a) * share).toFixed(3)})`;
}

/** What a screen reader adds to a day's name. */
export function busyWords(level: number): string {
  return level >= 3 ? 'very busy' : level === 2 ? 'busy' : '';
}
