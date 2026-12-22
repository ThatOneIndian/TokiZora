import type { SyncState } from '../cloud/syncRunner';
import { formatStamp } from './backupText';

const changes = (n: number): string => (n === 1 ? '1 change' : `${n} changes`);

/** One line on how the sync is doing. */
export function syncLine(state: SyncState, pendingCount: number, viewTz: string): string {
  const waiting = pendingCount > 0 ? ` ${changes(pendingCount)} waiting.` : '';
  switch (state.phase) {
    case 'syncing':
      return 'Syncing…';
    case 'offline':
      return `Offline.${waiting || ' Everything here is sent.'}`;
    case 'server':
      return `Sync isn’t working right now. It tries again by itself.${waiting}`;
    case 'idle':
      if (pendingCount > 0) {
        return `Sending ${changes(pendingCount)} in a moment`;
      }
      return state.syncedAtMs === null ? 'Starting…' : `Up to date · ${formatStamp(state.syncedAtMs, viewTz)}`;
  }
}
