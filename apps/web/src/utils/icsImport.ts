import type { AsyncCoreBridgeTransport, ImportIcsSummary } from '../bridge';
import { describeEngineError, type EngineFailure } from './engineErrors';

/** Where users get `.ics` exports from; shown in the import help text. */
export const ICS_SOURCES = [
  'Google Calendar',
  'Apple iCloud',
  'Outlook',
  'Proton Calendar',
  'Fastmail',
] as const;

export const ICS_HELP_TEXT = `Export a calendar as .ics from ${ICS_SOURCES.slice(0, -1).join(', ')} or ${ICS_SOURCES[ICS_SOURCES.length - 1]}, then drop it here. Everything stays on this device — nothing is uploaded.`;

/** Largest .ics we will read in the browser; beyond this the file is almost certainly not a calendar. */
export const MAX_ICS_BYTES = 25 * 1024 * 1024;

export interface IcsFileLike {
  name: string;
  size?: number;
  type?: string;
  text(): Promise<string>;
}

export function isIcsFile(file: { name: string; type?: string }): boolean {
  const name = file.name.toLowerCase();
  if (name.endsWith('.ics') || name.endsWith('.ical') || name.endsWith('.ifb')) {
    return true;
  }
  return (file.type ?? '').toLowerCase().startsWith('text/calendar');
}

/** First `.ics` file in a list (drag-drop `DataTransfer.files` or an `<input>`'s `files`). */
export function pickIcsFile<T extends { name: string; type?: string }>(
  files: ArrayLike<T> | null | undefined,
): T | null {
  if (!files) {
    return null;
  }
  for (let i = 0; i < files.length; i += 1) {
    if (isIcsFile(files[i])) {
      return files[i];
    }
  }
  return null;
}

export interface ImportReport {
  fileName: string;
  layerId: string;
  layerName: string;
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
  warnings: { uid: string; message: string }[];
  /** Engine undo label (what the toast Undo reverts). */
  undoLabel: string;
  /** Nothing changed (idempotent re-import), so there is nothing to undo. */
  noChanges: boolean;
}

export type IcsImportOutcome =
  | { ok: true; report: ImportReport; summary: ImportIcsSummary }
  | { ok: false; failure: EngineFailure };

export function buildImportReport(
  fileName: string,
  summary: ImportIcsSummary,
): ImportReport {
  return {
    fileName,
    layerId: summary.layerId,
    layerName: summary.layerName,
    imported: summary.imported,
    updated: summary.updated,
    skipped: summary.skipped,
    failed: summary.failed,
    warnings: summary.warnings.map((w) => ({ uid: w.uid, message: w.message })),
    undoLabel: summary.mutation.undoLabel,
    noChanges: summary.mutation.affectedIds.length === 0,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 added · 1 updated · 2 unchanged · 1 skipped" (zero parts omitted, never empty). */
export function formatImportCounts(report: ImportReport): string {
  const parts: string[] = [];
  if (report.imported > 0) parts.push(`${report.imported} added`);
  if (report.updated > 0) parts.push(`${report.updated} updated`);
  if (report.skipped > 0) parts.push(`${report.skipped} unchanged`);
  if (report.failed > 0) parts.push(`${report.failed} couldn't be imported`);
  return parts.length > 0 ? parts.join(' · ') : 'Nothing to import';
}

export function formatImportHeadline(report: ImportReport): string {
  if (
    report.imported + report.updated + report.skipped + report.failed === 0
  ) {
    return `No events found in ${report.fileName}`;
  }
  if (report.noChanges && report.failed === 0) {
    return `${report.layerName} is already up to date`;
  }
  const total = report.imported + report.updated;
  return `Imported ${plural(total, 'event', 'events')} into ${report.layerName}`;
}

/**
 * Reads the file and imports it in one engine step. All failures (unreadable file, oversized,
 * invalid ICS, read-only target layer) resolve to a structured `ok: false` for a Warm Coral toast.
 */
export async function runIcsImport(
  transport: Pick<AsyncCoreBridgeTransport, 'importIcs'>,
  file: IcsFileLike,
  options: { layerId?: string | null; calendarName?: string | null } = {},
  nowMs: number = Date.now(),
): Promise<IcsImportOutcome> {
  if (typeof file.size === 'number' && file.size > MAX_ICS_BYTES) {
    return {
      ok: false,
      failure: {
        kind: 'invalidIcs',
        title: 'File is too large',
        detail: `That file is over ${Math.round(MAX_ICS_BYTES / 1024 / 1024)} MB, which is far bigger than a calendar export.`,
      },
    };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return {
      ok: false,
      failure: {
        kind: 'unknown',
        title: "Couldn't read that file",
        detail: 'The browser could not open it. Try exporting the .ics again.',
      },
    };
  }
  try {
    const summary = await transport.importIcs(
      text,
      {
        layerId: options.layerId ?? null,
        calendarName:
          options.calendarName ?? fileNameToCalendarName(file.name) ?? null,
      },
      nowMs,
    );
    return { ok: true, summary, report: buildImportReport(file.name, summary) };
  } catch (err) {
    return { ok: false, failure: describeEngineError(err) };
  }
}

/** "japan-trip_2026.ics" -> "Japan trip 2026" (fallback layer name when X-WR-CALNAME is absent). */
export function fileNameToCalendarName(fileName: string): string | null {
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!stem) {
    return null;
  }
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}
