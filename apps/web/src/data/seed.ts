import type { Buffers, CalendarItem, TimeMode } from '../bridge';

export const DEFAULT_VIEW_TZ = 'America/Los_Angeles';

export const DEFAULT_SECONDARY_TZS: readonly string[] = ['Asia/Tokyo'];

export const PREVIEW_TIMEZONES = [
  'America/Los_Angeles',
  'Asia/Tokyo',
  'America/New_York',
  'America/Chicago',
  'Europe/London',
  'Europe/Paris',
  'Asia/Seoul',
  'Australia/Sydney',
  'UTC',
] as const;

export type PreviewTimezone = (typeof PREVIEW_TIMEZONES)[number];

const EMPTY_BUFFERS: Buffers = {
  prepMin: 0,
  travelMin: 0,
  recoveryMin: 0,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getAnchorDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  return `${year}-${month}-${day}`;
}

function parseDateParts(dateStr: string): [number, number, number] {
  const parts = dateStr.split('-').map((p) => Number(p));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  return [parts[0], parts[1], parts[2]];
}

function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = parseDateParts(dateStr);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

function getMondayOfWeek(dateStr: string): string {
  const [y, m, d] = parseDateParts(dateStr);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utc.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDays(dateStr, offsetToMonday);
}

function getZonedWallClockParts(
  utcMs: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

function zonedLocalToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): string {
  const [y, m, d] = parseDateParts(dateStr);
  const [hh, mm, ss] = timeStr.split(':').map((p) => Number(p));
  const targetAsUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss);

  let utcMs = targetAsUtcMs;
  for (let i = 0; i < 2; i += 1) {
    const z = getZonedWallClockParts(utcMs, timeZone);
    const zonedAsUtcMs = Date.UTC(
      z.year,
      z.month - 1,
      z.day,
      z.hour,
      z.minute,
      z.second,
    );
    const diffMs = targetAsUtcMs - zonedAsUtcMs;
    if (diffMs === 0) {
      break;
    }
    utcMs += diffMs;
  }

  return new Date(utcMs).toISOString().replace('.000Z', 'Z');
}

function fixedUtcRange(
  dateStr: string,
  startTime: string,
  endTime: string,
  tz: string = DEFAULT_VIEW_TZ,
): TimeMode {
  return {
    kind: 'fixedUtc',
    startUtc: zonedLocalToUtcIso(dateStr, startTime, tz),
    endUtc: zonedLocalToUtcIso(dateStr, endTime, tz),
  };
}

function floatingRange(
  dateStr: string,
  startTime: string,
  endTime: string,
  originTz: string | null = null,
): TimeMode {
  return {
    kind: 'floatingLocal',
    startLocal: `${dateStr}T${startTime}`,
    endLocal: `${dateStr}T${endTime}`,
    originTz,
  };
}

function makeItem(
  partial: Partial<CalendarItem> &
    Pick<CalendarItem, 'id' | 'kind' | 'title' | 'timeMode'>,
): CalendarItem {
  return {
    calendarId: 'tokizora-local',
    externalId: null,
    icalUid: null,
    notes: '',
    location: '',
    buffers: { ...EMPTY_BUFFERS },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'localOnly',
    ...partial,
  };
}

export function createDemoSeed(
  anchorDateStr: string = getAnchorDateString(),
): CalendarItem[] {
  const weekStart = getMondayOfWeek(anchorDateStr);
  const wednesday = addDays(weekStart, 2);
  const thursday = addDays(weekStart, 3);
  const friday = addDays(weekStart, 4);
  const saturday = addDays(weekStart, 5);
  const nextDay = addDays(anchorDateStr, 1);

  const w2Start = addDays(weekStart, 7);
  const w3Start = addDays(weekStart, 14);
  const w4Start = addDays(weekStart, 21);

  return [
    // 1. Multi-day Context ribbons (AllDay is inclusive in Rust)
    makeItem({
      id: 'seed-ctx-tokyo-summit',
      kind: 'context',
      title: 'Tokyo Architecture Summit',
      notes: 'Multi-day architectural focus block & travel preparation window.',
      location: 'Tokyo / Remote',
      timeMode: {
        kind: 'allDay',
        startDate: weekStart,
        endDate: friday,
      },
      colorHex: '#E8C87A',
    }),
    makeItem({
      id: 'seed-ctx-q4-sprint',
      kind: 'context',
      title: 'Q4 Launch Sprint',
      notes: 'Release hardening, QA pass, and cross-platform polish.',
      location: 'Hoshizora Studio',
      timeMode: {
        kind: 'allDay',
        startDate: w2Start,
        endDate: addDays(w2Start, 4),
      },
      colorHex: '#E8C87A',
    }),
    makeItem({
      id: 'seed-ctx-quiet-studio',
      kind: 'context',
      title: 'Year-End Quiet Studio',
      notes: 'Deep work & documentation sprint before winter break.',
      timeMode: {
        kind: 'allDay',
        startDate: w3Start,
        endDate: addDays(w3Start, 4),
      },
      colorHex: '#7C9EF8',
    }),

    // 2. Recurring weekly standup (Mon/Wed/Fri) + Wednesday override + Friday cancellation
    makeItem({
      id: 'seed-standup-master',
      kind: 'event',
      title: 'Weekly Studio Standup',
      notes: '15-30m sync across Hoshizora suite (Tokizora, Xpenzes, Kotonoha).',
      location: 'Studio Meet · Room B',
      timeMode: fixedUtcRange(weekStart, '08:30:00', '09:00:00', DEFAULT_VIEW_TZ),
      rrule: 'TZID=America/Los_Angeles;FREQ=WEEKLY;BYDAY=MO,WE,FR',
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-standup-override-wed',
      kind: 'event',
      title: 'Studio Standup (Extended Q&A)',
      notes: 'Moved +1h for Tokyo & SF architecture walkthrough.',
      location: 'Studio Meet · Main Hall',
      timeMode: fixedUtcRange(wednesday, '09:30:00', '10:15:00', DEFAULT_VIEW_TZ),
      recurrenceMasterId: 'seed-standup-master',
      originalStartUtc: zonedLocalToUtcIso(wednesday, '08:30:00', DEFAULT_VIEW_TZ),
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-standup-cancel-fri',
      kind: 'event',
      title: 'Weekly Studio Standup',
      timeMode: fixedUtcRange(friday, '08:30:00', '09:00:00', DEFAULT_VIEW_TZ),
      recurrenceMasterId: 'seed-standup-master',
      originalStartUtc: zonedLocalToUtcIso(friday, '08:30:00', DEFAULT_VIEW_TZ),
      isCancelled: true,
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),

    // 3. Anchor day FixedUtc work meetings
    makeItem({
      id: 'seed-design-review',
      kind: 'event',
      title: 'Hoshizora Design Review',
      notes: 'Reviewing Yozora / Asazora contrast tokens and timeline rhythm.',
      location: 'Studio Meet · Room A',
      timeMode: fixedUtcRange(anchorDateStr, '09:30:00', '10:30:00', DEFAULT_VIEW_TZ),
      buffers: { prepMin: 10, travelMin: 0, recoveryMin: 0 },
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-rust-sync',
      kind: 'event',
      title: 'Rust Core Sync w/ Kenji',
      notes: 'Verify jiff tzdb projection, recurrence overrides, and buffer layout.',
      location: 'SF / Tokyo Bridge',
      timeMode: fixedUtcRange(anchorDateStr, '14:00:00', '15:00:00', DEFAULT_VIEW_TZ),
      buffers: { prepMin: 15, travelMin: 0, recoveryMin: 15 },
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-investor-demo',
      kind: 'event',
      title: 'Investor Product Demo',
      notes: 'Live demo of timezone switching, buffers, and Cmd+K quick-add.',
      location: 'Boardroom East',
      timeMode: fixedUtcRange(nextDay, '11:00:00', '12:00:00', DEFAULT_VIEW_TZ),
      buffers: { prepMin: 20, travelMin: 0, recoveryMin: 10 },
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),

    // 4. Scheduled Task with interactive checklist
    makeItem({
      id: 'seed-task-wasm-audit',
      kind: 'task',
      title: 'Finalize Tokizora WASM Audit',
      notes: 'Confirm coarse-grained boundary and localStorage snapshot roundtrip.',
      timeMode: fixedUtcRange(anchorDateStr, '11:00:00', '12:00:00', DEFAULT_VIEW_TZ),
      checklist: [
        { id: 'chk-wasm-1', label: 'Verify #![forbid(unsafe_code)] in core', done: true },
        { id: 'chk-wasm-2', label: 'Benchmark 4-week projection latency', done: false },
        { id: 'chk-wasm-3', label: 'Verify 5s sync debounce cancellation', done: false },
      ],
      colorHex: '#E8C87A',
    }),

    // 5. FloatingLocal travel & local events (wall-clock pinned regardless of view_tz)
    //    Notice Dentist starts 15:30 with 30m travel (effective start 15:00), colliding
    //    with Rust Core Sync's 15m recovery (effective end 15:15) -> buffer collision!
    makeItem({
      id: 'seed-dentist',
      kind: 'event',
      title: 'Dentist Appointment',
      notes: 'Routine checkup — pinned to local wall-clock time.',
      location: '240 Sutter St, Suite 410',
      timeMode: floatingRange(anchorDateStr, '15:30:00', '16:30:00', 'America/Los_Angeles'),
      buffers: { prepMin: 0, travelMin: 30, recoveryMin: 0 },
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-tokyo-dinner',
      kind: 'event',
      title: 'Tokyo Dinner — Omotesando',
      notes: 'Pinned at 19:00 local wall-clock regardless of active preview timezone.',
      location: 'Minami-Aoyama 5-chome',
      timeMode: floatingRange(anchorDateStr, '19:00:00', '20:30:00', 'Asia/Tokyo'),
      buffers: { prepMin: 0, travelMin: 25, recoveryMin: 15 },
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-shinkansen',
      kind: 'event',
      title: 'Morning Shinkansen Check-in',
      notes: 'Nozomi #14 — car 7, seat 12E.',
      location: 'Tokyo Station · Track 18',
      timeMode: floatingRange(thursday, '08:30:00', '09:15:00', 'Asia/Tokyo'),
      buffers: { prepMin: 0, travelMin: 20, recoveryMin: 0 },
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-tea-walk',
      kind: 'event',
      title: 'Quiet Tea Walk',
      notes: 'Slow afternoon stroll and matcha pause.',
      location: 'Japanese Tea Garden',
      timeMode: floatingRange(saturday, '16:00:00', '17:00:00', 'America/Los_Angeles'),
      colorHex: '#E684A7',
    }),

    // 6. Unscheduled TbdDraft & Task items (for TBD & Tasks Drawer)
    makeItem({
      id: 'seed-tbd-sam',
      kind: 'tbdDraft',
      title: 'Dinner with Sam (Shibuya)',
      notes: 'Confirm ramen spot near Miyashita Park.',
      location: 'Shibuya, Tokyo',
      timeMode: { kind: 'unscheduled' },
      buffers: { prepMin: 0, travelMin: 20, recoveryMin: 0 },
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-tbd-aoi',
      kind: 'tbdDraft',
      title: 'Coffee chat w/ Aoi — pick afternoon',
      notes: 'Hold 45m slot later this week.',
      location: 'Kiyosumi-Shirakawa',
      timeMode: { kind: 'unscheduled' },
      colorHex: '#E684A7',
    }),
    makeItem({
      id: 'seed-task-nex',
      kind: 'task',
      title: 'Book Narita Express seats',
      notes: 'Reserve luggage compartment seats for return leg.',
      timeMode: { kind: 'unscheduled' },
      checklist: [
        { id: 'chk-nex-1', label: 'Check terminal departure gate', done: true },
        { id: 'chk-nex-2', label: 'Download QR ticket to Wallet', done: false },
      ],
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-task-uniffi',
      kind: 'task',
      title: 'Review iOS UniFFI spec',
      notes: 'Verify coarse-grained Swift async bridge signatures.',
      timeMode: { kind: 'unscheduled' },
      checklist: [
        { id: 'chk-uniffi-1', label: 'Audit App Group SQLite schema', done: false },
        { id: 'chk-uniffi-2', label: 'Verify WidgetKit timeline refresh', done: false },
      ],
      colorHex: '#7C9EF8',
    }),
    makeItem({
      id: 'seed-task-retro',
      kind: 'task',
      title: 'Prepare Q4 retrospective slides',
      notes: 'Collect Hoshizora suite latency & retention metrics.',
      timeMode: { kind: 'unscheduled' },
      checklist: [
        { id: 'chk-retro-1', label: 'Summarize Rust core test coverage', done: true },
        { id: 'chk-retro-2', label: 'Draft Phase 2 desktop roadmap', done: false },
      ],
      colorHex: '#E8C87A',
    }),

    // 7. Weeks 2-4 events so Rolling 4-Week view shows scannable title pills across all weeks
    makeItem({
      id: 'seed-w2-design-crit',
      kind: 'event',
      title: 'Hoshizora Design Crit',
      location: 'Studio Meet',
      timeMode: fixedUtcRange(addDays(w2Start, 1), '10:00:00', '11:00:00', DEFAULT_VIEW_TZ),
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-w2-kyoto-gallery',
      kind: 'event',
      title: 'Kyoto Gallery Visit',
      location: 'Higashiyama Ward',
      timeMode: floatingRange(addDays(w2Start, 3), '14:00:00', '15:30:00', 'Asia/Tokyo'),
      buffers: { prepMin: 0, travelMin: 20, recoveryMin: 0 },
      colorHex: '#64D2C5',
    }),
    makeItem({
      id: 'seed-w2-rc-freeze',
      kind: 'task',
      title: 'Release Candidate Freeze',
      timeMode: fixedUtcRange(addDays(w2Start, 4), '15:00:00', '16:00:00', DEFAULT_VIEW_TZ),
      colorHex: '#E8C87A',
    }),
    makeItem({
      id: 'seed-w3-a11y-audit',
      kind: 'event',
      title: 'Accessibility & Contrast Audit',
      location: 'Studio QA',
      timeMode: fixedUtcRange(w3Start, '13:00:00', '14:30:00', DEFAULT_VIEW_TZ),
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-w3-solstice-dinner',
      kind: 'event',
      title: 'Solstice Rooftop Dinner',
      location: 'Aoyama Terrace',
      timeMode: floatingRange(addDays(w3Start, 3), '18:30:00', '20:30:00', 'Asia/Tokyo'),
      colorHex: '#E684A7',
    }),
    makeItem({
      id: 'seed-w4-roadmap',
      kind: 'event',
      title: '2027 Roadmap Sketching',
      location: 'Studio Commons',
      timeMode: fixedUtcRange(addDays(w4Start, 1), '10:00:00', '11:30:00', DEFAULT_VIEW_TZ),
      colorHex: '#7C9EF8',
      syncState: 'clean',
    }),
    makeItem({
      id: 'seed-w4-flight',
      kind: 'event',
      title: 'Winter Break Flight NRT → SFO',
      location: 'Narita Terminal 1',
      timeMode: floatingRange(addDays(w4Start, 4), '17:00:00', '19:30:00', 'Asia/Tokyo'),
      buffers: { prepMin: 0, travelMin: 45, recoveryMin: 0 },
      colorHex: '#64D2C5',
    }),
  ];
}
