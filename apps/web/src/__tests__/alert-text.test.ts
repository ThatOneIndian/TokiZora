import { describe, expect, it } from 'vitest';
import { fallbackAlertLabel, itemAlertChoices, leadPhrase } from '../desktop/settingsText';

describe('alert wording', () => {
  it('says how early in words', () => {
    expect(leadPhrase(-1)).toBe('no alert');
    expect(leadPhrase(0)).toBe('on time');
    expect(leadPhrase(5)).toBe('5 min before');
    expect(leadPhrase(60)).toBe('1 hour before');
    expect(leadPhrase(120)).toBe('2 hours before');
    expect(leadPhrase(1440)).toBe('1 day before');
    expect(leadPhrase(20160)).toBe('2 weeks before');
    expect(leadPhrase(90)).toBe('90 min before');
  });

  it('names the calendar when it has its own value, else Settings', () => {
    expect(fallbackAlertLabel({ name: 'Work', alertLeadMin: 30 }, 5)).toBe('As in Work: 30 min before');
    expect(fallbackAlertLabel({ name: 'Work', alertLeadMin: -1 }, 5)).toBe('As in Work: no alert');
    expect(fallbackAlertLabel({ name: 'Work', alertLeadMin: 0 }, 5)).toBe('As in Work: on time');
    expect(fallbackAlertLabel({ name: 'Work', alertLeadMin: null }, 5)).toBe('As in Settings: 5 min before');
    expect(fallbackAlertLabel(undefined, 0)).toBe('As in Settings: on time');
  });

  it('puts the wording on the first choice only', () => {
    const choices = itemAlertChoices(undefined, 'As in Work: 30 min before');
    expect(choices[0]).toEqual({ minutes: undefined, label: 'As in Work: 30 min before' });
    expect(choices.filter((c) => c.label.startsWith('As in'))).toHaveLength(1);
    expect(itemAlertChoices(45).at(-1)).toEqual({ minutes: 45, label: 'Custom' });
  });
});
