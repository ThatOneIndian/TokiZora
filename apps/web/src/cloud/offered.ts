/** Set to `1` in a browser's storage to try sync before it is offered. */
export const SYNC_PREVIEW_KEY = 'tokizora.v1.syncPreview';

/**
 * Sync waits for its tables on the hosted project (`supabase/migrations/*_account_sync.sql`). Until then
 * nothing in the app mentions it and nobody can sign in. Once they exist, delete this file and its uses.
 */
export function offersSync(): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(SYNC_PREVIEW_KEY) === '1';
}
