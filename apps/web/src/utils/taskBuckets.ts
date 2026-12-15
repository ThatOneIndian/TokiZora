import type { BucketSpan, CalendarItem, TaskBuckets } from '../bridge';

export type ItemBucket = NonNullable<CalendarItem['bucket']>;
export type BucketKey = keyof TaskBuckets;

/** Where an unscheduled item can be put: a name for the sections, the "Move to…" menu and the form. */
export interface Place {
  key: Exclude<BucketKey, 'later'>;
  title: string;
  span: BucketSpan | null;
  empty: string;
}

export const PLACES: readonly Place[] = [
  { key: 'thisWeek', title: 'This week', span: 'week', empty: 'Nothing for this week.' },
  { key: 'thisMonth', title: 'This month', span: 'month', empty: 'Nothing for this month.' },
  { key: 'someday', title: 'Someday', span: null, empty: 'Nothing for someday.' },
];

/** What an item gets when it is put in a place: its week or month starts at `today`, none for someday. */
export function bucketFor(span: BucketSpan | null, today: string): ItemBucket | null {
  return span ? { span, from: today } : null;
}

/** The places an item can go to from the section it is in: all but the one it is in. */
export function moveTargets(section: BucketKey): readonly Place[] {
  return PLACES.filter((place) => place.key !== section);
}

/** The place a draft says it is in, for the form's chips. */
export function placeOf(item: Pick<CalendarItem, 'bucket'>): Place['key'] {
  return item.bucket?.span === 'week' ? 'thisWeek' : item.bucket?.span === 'month' ? 'thisMonth' : 'someday';
}

/** Sections folded by the user stay folded while the app is open; "Later" starts folded. */
const folded = new Set<BucketKey>(['later']);

export function isFolded(key: BucketKey): boolean {
  return folded.has(key);
}

export function setFolded(key: BucketKey, value: boolean): void {
  if (value) {
    folded.add(key);
  } else {
    folded.delete(key);
  }
}

/** The word for a draft's bucket in Quick Add's preview. */
export function bucketWords(bucket: CalendarItem['bucket']): string | null {
  return bucket ? (bucket.span === 'week' ? 'This week' : 'This month') : null;
}
