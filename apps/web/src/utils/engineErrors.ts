import type { CoreErrorKind } from '../bridge';

/** A user-presentable engine failure (never thrown into React; shown as a Warm Coral toast). */
export interface EngineFailure {
  kind: CoreErrorKind | 'unknown';
  title: string;
  detail: string;
}

const READ_ONLY_COPY =
  'This calendar is read-only for you. Ask the owner for editor access, or remove your local copy.';

/**
 * Maps any thrown value (WasmEngine `TokizoraWasmError`, Tauri `TokizoraIpcError`, or a plain
 * Error) onto calm, specific copy. Engine rejections are expected control flow here, so callers
 * convert them to a toast instead of letting them crash a handler.
 */
export function describeEngineError(err: unknown): EngineFailure {
  const raw = err as { kind?: unknown; message?: unknown } | null | undefined;
  const kind = (typeof raw?.kind === 'string' ? raw.kind : 'unknown') as
    | CoreErrorKind
    | 'unknown';
  const message =
    typeof raw?.message === 'string' && raw.message.trim()
      ? raw.message
      : typeof err === 'string'
        ? err
        : 'Something went wrong.';

  switch (kind) {
    case 'layerReadOnly':
      return { kind, title: 'Read-only calendar', detail: READ_ONLY_COPY };
    case 'layerNotFound':
      return {
        kind,
        title: 'Calendar not found',
        detail: 'That calendar no longer exists on this device.',
      };
    case 'invalidLayer':
      return { kind, title: 'Calendar not saved', detail: message };
    case 'invalidIcs':
      return {
        kind,
        title: "Couldn't read that file",
        detail:
          'It does not look like an iCalendar (.ics) export. Try the file you downloaded from Google, Apple, Outlook, Proton or Fastmail.',
      };
    case 'invalidBackup':
      // Written for the user by the engine: shown as it is.
      return { kind, title: "Couldn't read that file", detail: message.charAt(0).toUpperCase() + message.slice(1) };
    case 'seriesDaysFixed':
      return {
        kind,
        title: 'This repeats on set days',
        detail: 'All of them can’t move to another day together. Move only this one instead.',
      };
    case 'itemNotFound':
      return {
        kind,
        title: 'Item not found',
        detail: 'That item was already removed.',
      };
    default:
      return { kind, title: 'Action not completed', detail: message };
  }
}

/** True for the read-only rejection, so UIs can disable instead of retry. */
export function isReadOnlyError(err: unknown): boolean {
  return (err as { kind?: unknown } | null)?.kind === 'layerReadOnly';
}
