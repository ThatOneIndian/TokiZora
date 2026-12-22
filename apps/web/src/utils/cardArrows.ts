import { addDays } from './dates';

/** The event cards of one day, in the order they are read. */
export interface CardDay<T> {
  date: string;
  cards: Array<{ card: T; top: number }>;
}

export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export function isArrowKey(key: string): key is ArrowKey {
  return key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight';
}

/**
 * The card an arrow key goes to from `from`. Up and down stay in the day, and in a month go on to the
 * same weekday of another week; left and right go to the nearest day that has a card, at about the
 * same height. Without `from`, right enters at today or after, left before today.
 */
export function cardToward<T>(days: Array<CardDay<T>>, from: T | null, key: ArrowKey, today: string): T | null {
  const filled = days.filter((d) => d.cards.length > 0).sort((a, b) => a.date.localeCompare(b.date));
  const forward = key === 'ArrowDown' || key === 'ArrowRight';
  const sideways = key === 'ArrowLeft' || key === 'ArrowRight';
  const here = from === null ? undefined : filled.find((d) => d.cards.some((c) => c.card === from));
  if (!here) {
    if (!sideways) return null;
    const ahead = filled.filter((d) => (forward ? d.date >= today : d.date < today));
    return (forward ? ahead[0]?.cards[0] : ahead.at(-1)?.cards.at(-1))?.card ?? null;
  }
  const at = here.cards.findIndex((c) => c.card === from);
  if (sideways) {
    const others = filled.filter((d) => (forward ? d.date > here.date : d.date < here.date));
    const next = forward ? others[0] : others.at(-1);
    const { top } = here.cards[at];
    return next?.cards.reduce((best, c) => (Math.abs(c.top - top) < Math.abs(best.top - top) ? c : best)).card ?? null;
  }
  const inDay = here.cards[at + (forward ? 1 : -1)];
  if (inDay) return inDay.card;
  const known = new Set(days.map((d) => d.date));
  for (let date = addDays(here.date, forward ? 7 : -7); known.has(date); date = addDays(date, forward ? 7 : -7)) {
    const week = filled.find((d) => d.date === date);
    if (week) return (forward ? week.cards[0] : week.cards[week.cards.length - 1]).card;
  }
  return null;
}

/** Reads the cards on the page. Days are marked with `data-card-day`; a day can have several parts. */
export function cardDaysOnPage(): Array<CardDay<HTMLElement>> {
  const days = new Map<string, CardDay<HTMLElement>>();
  document.querySelectorAll<HTMLElement>('[data-card-day]').forEach((part) => {
    const date = part.dataset.cardDay ?? '';
    const day = days.get(date) ?? { date, cards: [] };
    days.set(date, day);
    const edge = part.getBoundingClientRect().top;
    const cards = Array.from(part.querySelectorAll<HTMLElement>('[data-event-card]')).map((card) => {
      const box = card.getBoundingClientRect();
      return { card, top: box.top - edge, left: box.left };
    });
    cards.sort((a, b) => a.top - b.top || a.left - b.left);
    day.cards.push(...cards);
  });
  return Array.from(days.values());
}
