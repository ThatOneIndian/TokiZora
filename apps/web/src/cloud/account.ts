import type { AuthError } from '@supabase/supabase-js';
import { isTauriRuntime } from '../bridge';
import { desktopShell } from '../desktop/shell';
import { mailClient, supabase } from './supabase';

/** The site passkeys are made for (`auth.webauthn.rp_id`); browsers refuse them anywhere else. */
const SITE = 'tokizora.hoshizora.app';
const SITE_URL = `https://${SITE}/app/`;
/** Where the browser hands the Mac app its one-time code. */
const APP_URL = 'com.hoshizora.tokizora.app://auth-callback';

const WORDS: Record<string, string> = {
  invalid_credentials: 'That email and password don’t match an account.',
  email_not_confirmed: 'Open the link in the email we sent you first, then sign in.',
  user_already_exists: 'There is already an account with that email. Sign in instead.',
  email_exists: 'There is already an account with that email. Sign in instead.',
  weak_password: 'Use at least 8 characters, with letters and numbers.',
  same_password: 'That is the password you already have.',
  email_address_invalid: 'That email address doesn’t look right.',
  validation_failed: 'That email address doesn’t look right.',
  email_address_not_authorized: 'Tokizora can’t send mail to that address during the beta. Continue with Google instead.',
  over_email_send_rate_limit: 'Too many emails were sent just now. Try again in an hour.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes.',
  webauthn_credential_not_found: 'No account uses that passkey.',
};

/** Why signing in failed, in words. */
export function accountErrorText(error: { code?: string; name?: string; message?: string }): string {
  if (error.name === 'AuthRetryableFetchError') {
    return 'Can’t reach Tokizora sync. Check your connection.';
  }
  if (error.name === 'WebAuthnError' || error.name === 'NotAllowedError') {
    return 'The passkey was not used.';
  }
  return WORDS[error.code ?? ''] ?? 'That didn’t work. Try again in a moment.';
}

function check(result: { error: AuthError | Error | null }): void {
  if (result.error) {
    throw new Error(accountErrorText(result.error));
  }
}

/** The page to come back to, as listed in `additional_redirect_urls`. */
function returnUrl(): string {
  if (isTauriRuntime()) {
    return APP_URL;
  }
  const { origin, pathname } = window.location;
  return pathname.startsWith('/app') ? `${origin}/app/` : origin;
}

export function canUsePasskeys(): boolean {
  return !isTauriRuntime() && window.location.hostname === SITE && 'PublicKeyCredential' in window;
}

/** Each rejects with an `Error` whose message can be shown. */
export const account = {
  signIn: async (email: string, password: string): Promise<void> =>
    check(await supabase().auth.signInWithPassword({ email, password })),

  /** True when signed in at once; false when the address has to be confirmed first. */
  signUp: async (email: string, password: string): Promise<boolean> => {
    const auth = isTauriRuntime() ? mailClient().auth : supabase().auth;
    const result = await auth.signUp({ email, password, options: { emailRedirectTo: isTauriRuntime() ? SITE_URL : returnUrl() } });
    check(result);
    // Supabase does not say outright that the address is taken: the user it answers with has no way to sign in.
    if (result.data.user?.identities?.length === 0) {
      throw new Error(WORDS.user_already_exists);
    }
    return result.data.session !== null;
  },

  sendReset: async (email: string): Promise<void> =>
    check(
      await (isTauriRuntime()
        ? mailClient().auth.resetPasswordForEmail(email, { redirectTo: SITE_URL })
        : supabase().auth.resetPasswordForEmail(email, { redirectTo: returnUrl() })),
    ),

  setPassword: async (password: string): Promise<void> => check(await supabase().auth.updateUser({ password })),

  /** Leaves the page on the web; opens the browser from the Mac app, which gets an answer in `finishInApp`. */
  withGoogle: async (): Promise<void> => {
    const result = await supabase().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: returnUrl(), skipBrowserRedirect: isTauriRuntime() },
    });
    check(result);
    if (isTauriRuntime() && result.data.url) {
      await desktopShell.openSignIn(result.data.url);
    }
  },

  /** Takes the link the browser opened the Mac app with. */
  finishInApp: async (link: string): Promise<void> => {
    const code = new URL(link).searchParams.get('code');
    if (!code) {
      throw new Error('Signing in was cancelled.');
    }
    check(await supabase().auth.exchangeCodeForSession(code));
  },

  withPasskey: async (): Promise<void> => check(await supabase().auth.signInWithPasskey()),
  addPasskey: async (): Promise<void> => check(await supabase().auth.registerPasskey()),

  /** Only this device; the session is dropped even when the server can't be told. */
  signOut: async (): Promise<void> => void (await supabase().auth.signOut({ scope: 'local' })),

  /** The account and everything stored for it on the server. */
  deleteAccount: async (): Promise<void> => {
    const { error } = await supabase().rpc('delete_my_account');
    if (error) {
      throw new Error('Your account was not deleted. Check your connection and try again.');
    }
    await supabase().auth.signOut({ scope: 'local' });
  },
};
