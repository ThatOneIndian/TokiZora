import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Tokizora's hosted Supabase project (cloud sync, accounts).
 *
 * Both values are public: the URL and the publishable key are safe to ship in
 * the web bundle, and Row Level Security decides what each signed-in user can
 * read. Expo inlines `EXPO_PUBLIC_*` variables at build time from
 * `apps/web/.env.local` (git-ignored) or the host's build settings.
 *
 * When they are missing the app stays fully local-first and `supabase` is null,
 * so nothing in the calendar depends on the network.
 */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const isCloudConfigured = Boolean(url && publishableKey);

export const supabase: SupabaseClient | null = isCloudConfigured
  ? createClient(url as string, publishableKey as string, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: typeof window !== 'undefined',
        // Passkeys are experimental in Supabase Auth and need this opt-in.
        experimental: { passkey: true },
      },
    })
  : null;
