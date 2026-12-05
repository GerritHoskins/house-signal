import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Session } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';
import * as Network from 'expo-network';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { authStorageKey, configurationError, secureStorage, supabase } from './src/auth/client';
import { resetDamagedSession } from './src/auth/resetSession';
import { signOutLocally } from './src/auth/signOut';
import type { Invitation, LocalState, Operation } from './src/domain/types';
import { parseId, parseIdentity, parseInvitation, parseOptionalId } from './src/domain/parse';
import { validateCardConfig } from './src/domain/rules';
import { authError, createRemote, remoteError } from './src/remote/supabaseRemote';
import { openHouseholdDatabase } from './src/storage/expoDatabase';
import { removeStaleExports } from './src/storage/exportFiles';
import { clearAllLocalData, LocalStore, type SqlDatabase } from './src/storage/localStore';
import { SyncCoordinator, type SyncStatus } from './src/sync/coordinator';
import { createDismissedErrors } from './src/sync/dismissedErrors';
import { HouseSignalView } from './src/ui/HouseSignalView';
import type { HouseSignalActions } from './src/ui/types';

const emptyState = (): LocalState => ({ snapshot: null, outbox: [], lastSyncedAt: null, accessRevoked: false });
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const householdKey = (userId: string) => `household.${userId}`;
const pendingNotice = 'Saved on this phone. Sharing is pending until the server accepts it.';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [cachedIdentity, setCachedIdentity] = useState<{ userId: string; email: string } | null>(null);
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
        else if (next === 'session-expired') { setReauthRequired(true); report('Your session has expired. Queued reports remain on this phone. Re-enter your email code to reconnect.'); }
        else if (next === 'revoked') report('Household access ended. Cached shared records were cleared and queued reports were rejected.');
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
        if (saved) {
          setCachedIdentity(parseIdentity(JSON.parse(saved))); setReauthRequired(true);
        }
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
      if (!userId) {
        return;
      }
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
      const connected = state.isConnected !== false && state.isInternetReachable !== false;
      setOnline(connected);
      if (connected) void coordinator.current?.sync();
    });
    void Network.getNetworkStateAsync().then(state => setOnline(state.isConnected !== false && state.isInternetReachable !== false)).catch(() => undefined);
    const timer = setInterval(() => { if (AppState.currentState === 'active') void coordinator.current?.sync(); }, 30_000);
    supabase?.auth.startAutoRefresh();
    return () => { appSubscription.remove(); networkSubscription.remove(); clearInterval(timer); supabase?.auth.stopAutoRefresh(); };
  }, []);

  const householdId = local.snapshot?.household.id;
  useEffect(() => {
    if (!supabase || !householdId || local.accessRevoked) return;
    const channel = supabase.channel(`household-${householdId}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'households', filter: `id=eq.${householdId}`,
    }, change => { void coordinator.current?.signal((change.new as { revision?: unknown } | null)?.revision); }).subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [householdId, local.accessRevoked]);

  const run = (work: () => Promise<void>) => async () => {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); } catch (failure) { setError(message(failure)); throw failure; }
    finally { setBusy(false); }
  };
  /** The result is unchecked; each caller parses what it expects. */
  const rpc = async (name: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (!supabase) throw new Error(configurationError ?? 'Connection is not configured.');
    const { data, error: failure, status: httpStatus } = await supabase.rpc(name, args);
    if (failure) {
      // Same classifier as synchronization: an ended session is never shown as a transport failure.
      const problem = remoteError({ ...failure, status: httpStatus });
      if (problem.kind === 'unauthorized') setReauthRequired(true);
      throw problem;
    }
    return data;
  };
  const requireHousehold = () => {
    if (!store.current || !local.snapshot || local.accessRevoked) throw new Error('Open an authorized household first.');
    return local.snapshot.household.id;
  };
  const enqueue = async (operation: Operation) => {
    const current = store.current;
    if (!current) throw new Error('Your household is not ready.');
    await current.enqueue(operation);
    setLocal(await current.read());
    setNotice(pendingNotice);
    void coordinator.current?.sync();
  };
  const forgetHousehold = async () => {
    ++epoch.current;
    coordinator.current?.stop(); coordinator.current = null;
    await clearAllLocalData(await getDatabase());
    store.current = null;
    if (userId) await secureStorage.removeItem(householdKey(userId));
    setLocal(emptyState()); setInvitation(null); setStatus('idle');
  };
  const actions: HouseSignalActions = {
    onResetLocalSession: run(async () => {
      if (!supabase || !authStorageKey) throw new Error('Sign-in is not configured.');
      const client = supabase;
      ++epoch.current;
      coordinator.current?.stop(); coordinator.current = null;
      supabase.auth.stopAutoRefresh();
      const db = await getDatabase();
      let knownUserId = userId ?? activeUser.current;
      if (!knownUserId) {
        // The scoped SQLite metadata is available even when credential chunks cannot be read.
        const meta = await db.getFirst<{ scope: string }>('SELECT scope FROM hs_meta WHERE id=1').catch(() => null);
        if (meta) {
          try {
            const storedScope: unknown = JSON.parse(meta.scope);
            if (Array.isArray(storedScope) && typeof storedScope[0] === 'string') knownUserId = storedScope[0];
          } catch { /* no usable persisted identity; the helper also checks active-person */ }
        }
      }
      await resetDamagedSession({
        storage: secureStorage, authKey: authStorageKey, knownUserId,
        clearLocalData: async () => { await clearAllLocalData(db); store.current = null; setLocal(emptyState()); },
        finishSupabaseSignOut: async () => {
          explicitSignOut.current = true;
          const result = await client.auth.signOut({ scope: 'local' });
          if (result.error) throw authError(result.error);
        },
      });
      activeUser.current = null;
      setCachedIdentity(null); setSession(null); setReauthRequired(false); setCredentialFailure(false);
      setInvitation(null); setStatus('idle'); setLoading(false);
      setNotice('Damaged sign-in data and phone-only reports were cleared. Sign in again to download shared history.');
      supabase.auth.startAutoRefresh();
    }),
    onSendCode: email => run(async () => {
      if (!supabase) throw new Error(configurationError!);
      const { error: failure } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
      if (failure) throw authError(failure);
      setNotice('Sign-in code sent. A fresh code also recovers access to an existing account.');
    })(),
    onVerifyCode: (email, code) => run(async () => {
      if (!supabase) throw new Error(configurationError!);
      const { error: failure } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
      if (failure) throw authError(failure);
      setReauthRequired(false);
      void coordinator.current?.sync();
    })(),
    onCreateHousehold: (name, displayName) => run(async () => {
      if (!userId) throw new Error('Sign in first.');
      const id = parseId(await rpc('hs_create_household', { p_name: name.trim(), p_display_name: displayName.trim() }));
      await attachHousehold(userId, id, epoch.current);
    })(),
    onJoinHousehold: (token, displayName) => run(async () => {
      if (!userId) throw new Error('Sign in first.');
      const id = parseOptionalId(await rpc('hs_accept_invite', { p_token: token.trim(), p_display_name: displayName.trim() }));
      if (!id) throw new Error('Invitation unavailable or too many attempts. Check the code or try again later.');
      await attachHousehold(userId, id, epoch.current, true);
    })(),
    onSaveCard: draft => run(async () => {
      const config = validateCardConfig({ ...draft, id: draft.id ?? Crypto.randomUUID() });
      const current = local.snapshot?.cards.find(card => card.id === config.id);
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'card.upsert', payload: { ...config, expectedRevision: current?.revision ?? null } });
    })(),
    onReport: (card, action) => run(async () => {
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'report', payload: {
        cardId: card.id, cardName: card.name, action, actionLabel: card.actionLabel, eventAt: new Date().toISOString(),
        cycleId: card.kind === 'laundry' ? (action === 'started' ? Crypto.randomUUID() : card.cycleId) : null,
        expectedRevision: card.revision,
      } });
    })(),
    onCorrect: (card, activity) => run(async () => {
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'correct', payload: {
        cardId: card.id, targetId: activity.id, eventAt: new Date().toISOString(), expectedRevision: card.kind === 'laundry' ? card.revision : null,
      } });
    })(),
    onResolve: (card, activity) => run(async () => {
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'resolve', payload: {
        cardId: card.id, targetId: activity.id, eventAt: new Date().toISOString(), expectedRevision: card.kind === 'laundry' ? card.revision : null,
      } });
    })(),
    onSync: run(async () => {
      dismissedErrors.reset();
      if (coordinator.current && !local.accessRevoked) await coordinator.current.sync();
      else if (userId) {
        const id = parseOptionalId(await rpc('hs_current_household'));
        if (id) await attachHousehold(userId, id, epoch.current, true);
        else setNotice('No current household membership. Create a household or accept a new invitation.');
      }
    }),
    onInvite: run(async () => { setInvitation(parseInvitation(await rpc('hs_create_invite', { p_household_id: requireHousehold() }))); }),
    onRevokeInvites: run(async () => { await rpc('hs_revoke_invites', { p_household_id: requireHousehold() }); setInvitation(null); setNotice('Outstanding invitations revoked.'); }),
    onRemoveMember: memberId => run(async () => { await rpc('hs_remove_member', { p_household_id: requireHousehold(), p_member_id: memberId }); await coordinator.current?.sync(); })(),
    onLeave: run(async () => { await rpc('hs_remove_member', { p_household_id: requireHousehold(), p_member_id: userId }); await forgetHousehold(); setNotice('You left the household. Local household records were cleared.'); }),
    onExport: run(async () => {
      const data = await rpc('hs_export', { p_household_id: requireHousehold() });
      if (!await Sharing.isAvailableAsync()) throw new Error('Sharing files is unavailable on this device.');
      const file = new File(Paths.cache, `house-signal-export-${Crypto.randomUUID()}.json`);
      try {
        file.create(); file.write(JSON.stringify({ format: 'house-signal-v1', exportedAt: new Date().toISOString(), data }, null, 2));
        await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Export household records' });
      } finally { if (file.exists) file.delete(); }
    }),
    onDeleteHousehold: run(async () => { await rpc('hs_delete_household', { p_household_id: requireHousehold() }); await forgetHousehold(); setNotice('The household and its shared records were deleted. Offline copies clear when they reconnect.'); }),
    onDeleteAccount: run(async () => {
      if (!supabase) return;
      const { error: failure } = await supabase.functions.invoke('delete-account', { body: { confirm: true } });
      if (failure) {
        // The function returns a safe, actionable explanation, including partial deletion.
        const detail = failure.context instanceof Response
          ? await failure.context.json().catch(() => null) as { error?: unknown; code?: unknown } | null : null;
        // Nothing has been deleted yet: the email-code screen opens, and deletion can be chosen again afterwards.
        if (detail?.code === 'reauthentication_required') setReauthRequired(true);
        throw new Error(typeof detail?.error === 'string' ? detail.error.slice(0,300) : 'Your account could not be deleted. Please try again.');
      }
      await forgetHousehold();
      explicitSignOut.current = true;
      await secureStorage.removeItem('active-person');
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
      if (signOutError) throw authError(signOutError);
      setCachedIdentity(null); setSession(null); setReauthRequired(false); setNotice('Your account was deleted. Shared reports retain anonymized attribution.');
    }),
    onSignOut: run(async () => {
      if (!supabase) throw new Error('Sign-in is not configured.');
      coordinator.current?.stop();
      await forgetHousehold();
      explicitSignOut.current = true;
      await secureStorage.removeItem('active-person');
      const result = await signOutLocally(supabase.auth);
      setCachedIdentity(null); setSession(null); setReauthRequired(false);
      setNotice(result.serverSignOutUnconfirmed
        ? 'Signed out on this phone. Cached records and pending reports were erased. Server sign-out could not be confirmed.'
        : 'Signed out. Cached records and pending reports were erased from this phone.');
    }),
    onClearMessage: () => { dismissedErrors.dismiss(error); setError(null); setNotice(null); },
  };

  return <SafeAreaProvider>
    <StatusBar barStyle="dark-content" />
    <HouseSignalView {...actions} configured={!configurationError} loading={loading} busy={busy}
      session={userId ? { userId, email } : null}
      local={local} sessionExpired={reauthRequired} credentialFailure={credentialFailure} syncing={status === 'syncing'} online={online && status !== 'offline'}
      error={error} notice={notice} invitation={invitation} />
  </SafeAreaProvider>;
}
