import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem, type ItemTemplate } from '../bridge';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';
import { templateNamed, templateToken, templatesForInput, tidyTemplateName } from '../utils/templates';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const event = (title: string): CalendarItem =>
  ({
    id: 'e1', calendarId: 'local', kind: 'event', title, notes: '', location: '',
    timeMode: { kind: 'fixedUtc', startUtc: '2026-12-09T07:00:00Z', endUtc: '2026-12-09T08:30:00Z' },
    buffers: { prepMin: 0, travelMin: 10, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly',
  }) as CalendarItem;

async function start() {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: [], readLocale: MONDAY_24H });
  open.push(transport);
  return transport;
}

const tpl = (id: string, name: string): ItemTemplate => ({ id, name, title: name, kind: 'event' });

describe('template names', () => {
  it('tidies like the core', () => {
    expect(tidyTemplateName('  /Team   sync ')).toBe('Team sync');
    expect(templateToken('Team  Sync')).toBe('/Team-Sync ');
  });

  it('offers chips only for an empty field or a slash, narrowed by what follows, at most 8', () => {
    const all = ['Gym', 'Gym legs', 'Team sync', ...'abcdefg'.split('').map((c) => `Walk ${c}`)].map((n, i) => tpl(`t${i}`, n));
    expect(templatesForInput(all, '')).toHaveLength(8);
    expect(templatesForInput(all, 'Dentist')).toEqual([]);
    expect(templatesForInput(all, '/gym').map((t) => t.name)).toEqual(['Gym', 'Gym legs']);
    expect(templatesForInput(all, '/team s').map((t) => t.name)).toEqual(['Team sync']);
    expect(templatesForInput(all, '/team-sync ').map((t) => t.name)).toEqual(['Team sync']);
    expect(templatesForInput(all, '/gym tomorrow 7am')).toEqual([]);
    expect(templatesForInput([], '/')).toEqual([]);
  });

  it('finds the name a save would replace, not the template itself', () => {
    const all = [tpl('a', 'Gym'), tpl('b', 'Team sync')];
    expect(templateNamed(all, ' gym ')?.id).toBe('a');
    expect(templateNamed(all, 'Gym', 'a')).toBeUndefined();
    expect(templateNamed(all, 'Walk')).toBeUndefined();
  });
});

describe('templates with the real engine', () => {
  it('saves a template from an item, and the inserted token is what Quick Add recognises', async () => {
    const t = await start();
    for (const title of ['Gym', 'Team Sync', 'Zahnarzt (Dr. Ito)', 'Check-in']) {
      const made = t.ask({ method: 'templateFromItem', item: event(title) }) as ItemTemplate;
      expect(made.id).toBe('');
      t.applyCommand({ kind: 'upsertTemplate', template: { ...made, id: `t-${title}` } });
    }
    const list = t.ask({ method: 'listTemplates' }) as ItemTemplate[];
    expect(list).toHaveLength(4);
    for (const template of list) {
      const parsed = t.parseQuickAdd(`${templateToken(template.name)}tomorrow 7pm`, '2026-12-08T10:00:00', 'UTC');
      const chip = parsed.tokens.find((x) => x.kind === 'template');
      expect(chip?.label, template.name).toBe(template.name);
      expect(parsed.draft.title).toBe(template.title);
      expect(parsed.draft.buffers.travelMin).toBe(10);
    }
  });

  it('replaces a template saved under the same name and undoes it', async () => {
    const t = await start();
    const made = t.ask({ method: 'templateFromItem', item: event('Gym') }) as ItemTemplate;
    t.applyCommand({ kind: 'upsertTemplate', template: { ...made, id: 'one' } });
    t.applyCommand({ kind: 'upsertTemplate', template: { ...made, id: 'two', name: 'gym', durationMin: 30 } });
    const list = t.ask({ method: 'listTemplates' }) as ItemTemplate[];
    expect(list.map((x) => [x.id, x.durationMin])).toEqual([['two', 30]]);
    t.undo();
    expect((t.ask({ method: 'listTemplates' }) as ItemTemplate[]).map((x) => x.id)).toEqual(['one']);
  });
});
