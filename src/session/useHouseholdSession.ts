import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import * as Network from 'expo-network';
import { Directory, Paths } from 'expo-file-system';
import { configurationError, secureStorage, supabase } from '../auth/client';
import { parseIdentity, parseOptionalId } from '../domain/parse';
import type { Invitation, LocalState } from '../domain/types';
import { authError, createRemote, remoteError } from '../remote/supabaseRemote';
import { openHouseholdDatabase } from '../storage/expoDatabase';
import { removeStaleExports } from '../storage/exportFiles';
import { clearAllLocalData, LocalStore, type SqlDatabase } from '../storage/localStore';
import { SyncCoordinator, type SyncStatus } from '../sync/coordinator';
import { createDismissedErrors } from '../sync/dismissedErrors';
import type { HouseSignalViewProps } from '../ui/types';
import { createActions, emptyState, householdKey, message, pendingNotice, type Identity } from './actions';

const sessionExpired = 'Your session has expired. Queued reports remain on this phone. Re-enter your email code to reconnect.';
const accessEnded = 'Household access ended. Cached shared records were cleared and queued reports were rejected.';
const connected = (state: Network.NetworkState) => state.isConnected !== false && state.isInternetReachable !== false;

/**
 * Sign-in, the local store and synchronization for one person and one household.
 * Every account or household change raises `epoch`; work started under an older value is dropped.
 */
export function useHouseholdSession(): HouseSignalViewProps {
  const [session, setSession] = useState<Session | null>(null);
  const [cachedIdentity, setCachedIdentity] = useState<Identity | null>(null);
  const [reauthRequired, setReauthRequired] = useState(false);
  const [credentialFailure, setCredentialFailure] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<LocalState>(emptyState);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const database = useRef<Promise<SqlDatabase> | null>(null);
  const store = useRef<LocalStore | null>(null);
  const coordinator = useRef<SyncCoordinator | null>(null);
  const epoch = useRef(0);
  const activeUser = useRef<string | null>(null);
  const explicitSignOut = useRef(false);
  const dismissedErrors = useRef(createDismissedErrors()).current;
  const getDatabase = useCallback(() => database.current ??= openHouseholdDatabase(), []);

  const attachHousehold = useCallback(async (userId: string, householdId: string, generation: number, reauthorize = false) => {
    if (!supabase || generation !== epoch.current) return;
    const db = await getDatabase();
    if (generation !== epoch.current) return;
    const nextStore = await LocalStore.open(db, { userId, householdId });
    if (generation !== epoch.current) return;
    coordinator.current?.stop();
    store.current = nextStore;
    if (reauthorize && (await nextStore.read()).accessRevoked) {
      // A new invitation or reconnect must prove membership before restoring access.
      const fresh = await createRemote(supabase).pull(householdId, 0);
      if (generation !== epoch.current) return;
      await nextStore.applySnapshot(fresh);
    }
    if (generation !== epoch.current) return;
    const refresh = async () => {
      const next = await nextStore.read();
      if (generation === epoch.current) {
        setLocal(next);
        if (!next.outbox.some(entry => entry.status === 'pending')) {
          // Accepted history or a visible rejection now describes the outcome.
          // Do not leave the earlier local-save notice claiming sharing is pending.
          setNotice(current => current === pendingNotice ? null : current);
        }
      }
    };
    await refresh();
    coordinator.current = new SyncCoordinator(nextStore, createRemote(supabase), {
      isCurrent: () => generation === epoch.current && store.current === nextStore,
      onChange: refresh,
      onStatus: (next, detail) => {
        if (generation !== epoch.current) return;
        setStatus(next);
        // Every background retry reports the same failure; a dismissed one stays dismissed.
        const report = (text: string) => { if (dismissedErrors.shows(text)) setError(text); };
        if (next === 'idle') dismissedErrors.reset();
        else if (next === 'session-expired') { setReauthRequired(true); report(sessionExpired); }
        else if (next === 'revoked') report(accessEnded);
        else if (next === 'error') report(detail ?? 'Synchronization failed. Your reports remain queued.');
      },
    });
    setLoading(false);
    void coordinator.current.sync();
    // Remembered after the household is on screen. A relaunch finds the same value and writes
    // nothing; a failure only means the next launch asks the server which household to open.
    if (generation === epoch.current) await secureStorage.setItem(householdKey(userId), householdId);
  }, [getDatabase]);

  useEffect(() => {
    // An export is deleted after sharing; a crash or a killed app can leave household records in the cache.
    try { removeStaleExports(new Directory(Paths.cache).list()); } catch { /* retried at the next launch */ }
  }, []);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); setLoading(false); return; }
    let alive = true;
    void supabase.auth.getSession().then(async ({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(authError(failure).message);
      if (data.session) setCachedIdentity({ userId: data.session.user.id, email: data.session.user.email ?? '' });
      if (!data.session) {
        const saved = await secureStorage.getItem('active-person');
        if (!alive) return;
        if (saved) { setCachedIdentity(parseIdentity(JSON.parse(saved))); setReauthRequired(true); }
      }
      setSession(data.session);
      setAuthReady(true);
    }).catch(failure => { if (alive) { setError(message(failure)); setCredentialFailure(true); setAuthReady(true); } });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!alive || event === 'INITIAL_SESSION') return;
      if (next) {
        explicitSignOut.current = false;
        setCachedIdentity({ userId: next.user.id, email: next.user.email ?? '' });
        setCredentialFailure(false);
        setReauthRequired(false); setSession(next); setAuthReady(true);
      } else if (explicitSignOut.current) {
        setCachedIdentity(null); setSession(null); setAuthReady(true);
      } else {
        // Token expiry must not perform the destructive explicit sign-out flow.
        setSession(null); setReauthRequired(true);
      }
    });
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, []);

  const userId = session?.user.id ?? cachedIdentity?.userId ?? null;
  const email = session?.user.email ?? cachedIdentity?.email ?? '';
  useEffect(() => {
    if (!authReady || !supabase) return;
    const generation = ++epoch.current;
    const previousUser = activeUser.current;
    activeUser.current = userId;
    coordinator.current?.stop();
    coordinator.current = null;
    store.current = null;
    setLocal(emptyState());
    setInvitation(null);
    // The stopped coordinator can no longer correct its last status for the next account.
    setStatus('idle');
    setLoading(true);
    void (async () => {
      const db = await getDatabase();
      if (generation !== epoch.current) return;
      if (!userId) return;
      if (previousUser && previousUser !== userId) {
        await clearAllLocalData(db);
        await secureStorage.removeItem(householdKey(previousUser));
      }
      await secureStorage.setItem('active-person', JSON.stringify({ userId, email }));
      const cachedId = await secureStorage.getItem(householdKey(userId));
      if (generation !== epoch.current) return;
      if (cachedId) { await attachHousehold(userId, cachedId, generation); return; }
      const { data, error: failure, status: httpStatus } = await supabase.rpc('hs_current_household');
      if (failure) {
        const problem = remoteError({ ...failure, status: httpStatus });
        if (problem.kind === 'unauthorized' && generation === epoch.current) setReauthRequired(true);
        throw problem;
      }
      const current = parseOptionalId(data);
      if (current) await attachHousehold(userId, current, generation);
    })().catch(failure => { if (generation === epoch.current) setError(message(failure)); })
      .finally(() => { if (generation === epoch.current) setLoading(false); });
    return () => { ++epoch.current; coordinator.current?.stop(); };
  }, [userId, email, authReady, attachHousehold, getDatabase]);

  useEffect(() => {
    const appSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') { supabase?.auth.startAutoRefresh(); void coordinator.current?.sync(); }
      else supabase?.auth.stopAutoRefresh();
    });
    const networkSubscription = Network.addNetworkStateListener(state => {
      setOnline(connected(state));
      if (connected(state)) void coordinator.current?.sync();
    });
    void Network.getNetworkStateAsync().then(state => setOnline(connected(state))).catch(() => undefined);
    const timer = setInterval(() => { if (AppState.currentState === 'active') void coordinator.current?.sync(); }, 30_000);
    supabase?.auth.startAutoRefresh();
    return () => {
      appSubscription.remove(); networkSubscription.remove(); clearInterval(timer); supabase?.auth.stopAutoRefresh();
    };
  }, []);

  const householdId = local.snapshot?.household.id;
  useEffect(() => {
    if (!supabase || !householdId || local.accessRevoked) return;
    const channel = supabase.channel(`household-${householdId}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'households', filter: `id=eq.${householdId}`,
    }, change => { void coordinator.current?.signal((change.new as { revision?: unknown } | null)?.revision); }).subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [householdId, local.accessRevoked]);

  const actions = createActions({
    userId, local, error, store, coordinator, epoch, activeUser, explicitSignOut, dismissedErrors, getDatabase, attachHousehold,
    setBusy, setError, setNotice, setLocal, setInvitation, setStatus, setLoading,
    setReauthRequired, setCredentialFailure, setCachedIdentity, setSession,
  });
  return {
    ...actions, configured: !configurationError, loading, busy, session: userId ? { userId, email } : null, local,
    sessionExpired: reauthRequired, credentialFailure, syncing: status === 'syncing', online: online && status !== 'offline',
    error, notice, invitation,
  };
}
