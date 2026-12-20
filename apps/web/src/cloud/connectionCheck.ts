import { supabase } from './supabase';

export type ConnectionCheck =
  | { ok: true; titles: string[] }
  | { ok: false; reason: string };

/**
 * Reads the temporary `todos` table (one public row) to prove the app can
 * reach the hosted project. Remove together with that table.
 */
export async function checkCloudConnection(): Promise<ConnectionCheck> {
  if (!supabase) return { ok: false, reason: 'Supabase is not configured' };
  const { data, error } = await supabase.from('todos').select('title').limit(5);
  if (error) return { ok: false, reason: error.message };
  return { ok: true, titles: (data ?? []).map((row) => String(row.title)) };
}
