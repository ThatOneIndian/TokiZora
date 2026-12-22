import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isTauriRuntime, type CloudKeep, type CloudStatus } from '../bridge';
import { account } from '../cloud/account';
import { offersSync } from '../cloud/offered';
import { supabase, supabaseServer } from '../cloud/supabase';
import { SyncRunner, type SyncState } from '../cloud/syncRunner';
import { SIGN_IN_EVENT, subscribe } from '../desktop/shell';
import { createItemId } from '../utils/dates';
import { useEngine } from './engineContext';

/** The account that said no to syncing this calendar, so that it is offered once. */
export const SYNC_DECLINED_KEY = 'tokizora.v1.syncDeclined';

export interface CloudUser {
  id: string;
  email: string;
}

export interface CloudSync {
  /** Null while signed out. */
  user: CloudUser | null;
  /** The person came back from a reset mail and has to choose a new password. */
  recovering: boolean;
  /** What the engine knows: its account, unsent changes, conflicts. Null until it is asked. */
  status: CloudStatus | null;
  state: SyncState;
  /** This calendar syncs with the account that is signed in. */
  isOn: boolean;
  turnOn: () => Promise<void>;
  /** The calendar stays here and on the server; they go separate ways. */
  turnOff: () => Promise<void>;
  syncNow: () => void;
  resolve: (itemId: string, keep: CloudKeep) => Promise<void>;
  setPassword: (password: string) => Promise<void>;
  signOut: (options: { clear: boolean }) => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const CloudContext = createContext<CloudSync | null>(null);
export const CloudProvider = CloudContext.Provider;

export function useCloud(): CloudSync {
  const cloud = useContext(CloudContext);
  if (!cloud) {
    throw new Error('useCloud needs a CloudProvider above it.');
  }
  return cloud;
}

const IDLE: SyncState = { phase: 'idle', syncedAtMs: null };

/** Signing in and keeping this window's calendar the same as the account's. Used once, by the main window. */
export function useCloudSync(): CloudSync {
  const { loading, revision, ask, askQuietly, clearCalendar, refresh, showChange, showError, showInfo } = useEngine();
  const [user, setUser] = useState<CloudUser | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [state, setState] = useState<SyncState>(IDLE);
  const runner = useRef<SyncRunner | null>(null);

  useEffect(() => {
    if (!offersSync()) {
      return undefined;
    }
    const { data } = supabase().auth.onAuthStateChange((event, session) => {
      const next = session?.user;
      // Every hour the session is renewed: the same user must stay the same object.
      setUser((now) => (now && next && now.id === next.id ? now : next ? { id: next.id, email: next.email ?? '' } : null));
      if (event === 'PASSWORD_RECOVERY') {
        setRecovering(true);
      } else if (event === 'SIGNED_OUT') {
        setRecovering(false);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(
    () =>
      isTauriRuntime()
        ? subscribe<string>(SIGN_IN_EVENT, (link) => {
            account.finishInApp(link).catch((err: Error) => showInfo('Not signed in', err.message));
          })
        : undefined,
    [showInfo],
  );

  const reload = useCallback(async (): Promise<void> => {
    setStatus(await askQuietly({ method: 'cloudStatus' }).catch(() => null));
  }, [askQuietly]);

  useEffect(() => {
    if (!loading) {
      void reload();
    }
  }, [loading, reload, revision, state]);

  const isOn = user !== null && status?.userId === user.id;
  const userId = isOn ? user.id : null;

  useEffect(() => {
    if (!userId) {
      return undefined;
    }
    const current = new SyncRunner({
      userId,
      server: supabaseServer(),
      ask: askQuietly,
      onState: setState,
      onChanged: refresh,
      onConflicts: (ids) =>
        showInfo(
          ids.length === 1 ? 'Changed on two devices' : `${ids.length} items changed on two devices`,
          'Choose which version to keep in Settings, Sync.',
        ),
    });
    runner.current = current;
    current.start();
    const look = (): void => {
      if (document.visibilityState !== 'hidden') {
        void current.sync();
      }
    };
    window.addEventListener('online', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('online', look);
      document.removeEventListener('visibilitychange', look);
      current.stop();
      runner.current = null;
      setState(IDLE);
    };
  }, [userId, askQuietly, refresh, showInfo]);

  useEffect(() => {
    void runner.current?.edited();
  }, [revision]);

  return useMemo<CloudSync>(() => {
    const unlink = async (): Promise<void> => {
      runner.current?.stop();
      await askQuietly({ method: 'cloudUnlink' });
      await reload();
    };
    return {
      user,
      recovering,
      status,
      state,
      isOn,
      turnOn: async () => {
        if (!user) {
          return;
        }
        try {
          if (status?.userId) {
            await askQuietly({ method: 'cloudUnlink' });
          }
          setStatus(await askQuietly({ method: 'cloudLink', userId: user.id }));
        } catch (err) {
          showError(err);
        }
      },
      turnOff: async () => {
        if (user) {
          localStorage.setItem(SYNC_DECLINED_KEY, user.id);
        }
        await unlink();
      },
      syncNow: () => void runner.current?.sync(),
      resolve: async (itemId, keep) => {
        const res = await ask({ method: 'cloudResolve', itemId, keep, newId: createItemId('item') });
        if (res) {
          showChange(res);
        }
        await reload();
      },
      setPassword: async (password) => {
        await account.setPassword(password);
        setRecovering(false);
        showInfo('Password changed');
      },
      signOut: async ({ clear }) => {
        await unlink();
        if (clear) {
          await clearCalendar();
        }
        await account.signOut();
      },
      deleteAccount: async () => {
        await account.deleteAccount();
        await unlink();
      },
    };
  }, [user, recovering, status, state, isOn, ask, askQuietly, clearCalendar, reload, showChange, showError, showInfo]);
}
