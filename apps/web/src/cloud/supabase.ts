import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isTauriRuntime, type CloudChange, type CloudReceipt, type CloudRecord } from '../bridge';
import { CloudError, PAGE_SIZE, type CloudServer } from './syncRunner';

/**
 * Tokizora's hosted Supabase project (docs/SUPABASE.md). Both values are public: they ship in every
 * build, and Row Level Security decides what a signed-in user can read. `EXPO_PUBLIC_*` variables
 * point a build at another project.
 */
const PROJECT_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://slcmgxjqikichsekvylu.supabase.co';
const PUBLISHABLE_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_al8SFvFGrDlXvH-Dt_krIg_F7tC3mLa';

let client: SupabaseClient | null = null;

/** Made when first needed. Without a session it makes no request by itself. */
export function supabase(): SupabaseClient {
  // The Mac gets its answer from the browser as a link, which must carry only a one-time code.
  client ??= createClient(PROJECT_URL, PUBLISHABLE_KEY, {
    auth: {
      flowType: isTauriRuntime() ? 'pkce' : 'implicit',
      detectSessionInUrl: !isTauriRuntime(),
      // Passkeys are experimental in Supabase Auth and need this opt-in.
      experimental: { passkey: true },
    },
  });
  return client;
}

/** For mails asked for on the Mac: their link opens in a browser, which knows nothing of the app's codes. */
export function mailClient(): SupabaseClient {
  return createClient(PROJECT_URL, PUBLISHABLE_KEY, {
    auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'tokizora-mail' },
  });
}

/** A refused session also ends up here; `onAuthStateChange` tells when it is really gone. */
function failure(error: { message: string }, status: number): CloudError {
  return new CloudError(status === 0 ? 'offline' : 'server', error.message);
}

/** The two calls of `supabase/migrations/*_account_sync.sql`, and its change feed. */
export function supabaseServer(db: SupabaseClient = supabase()): CloudServer {
  return {
    async pull(cursor) {
      const { data, error, status } = await db
        .from('sync_records')
        .select('kind,id,revision,body')
        .gt('revision', cursor)
        .order('revision')
        .limit(PAGE_SIZE);
      if (error) {
        throw failure(error, status);
      }
      return data as CloudRecord[];
    },
    async push(changes: CloudChange[]) {
      const { data, error, status } = await db.rpc('sync_push', { p_changes: changes });
      if (error) {
        throw failure(error, status);
      }
      return data as CloudReceipt[];
    },
    listen(userId, onNews) {
      const channel = db
        .channel(`sync:${userId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'sync_accounts', filter: `user_id=eq.${userId}` },
          (payload) => onNews((payload.new as { revision?: number }).revision),
        )
        // Connected again: something may have been missed.
        .subscribe((state) => state === 'SUBSCRIBED' && onNews());
      return () => void db.removeChannel(channel);
    },
  };
}
