import type { Session } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { authStorageKey, configurationError, secureStorage, supabase } from '../auth/client';
import { resetDamagedSession } from '../auth/resetSession';
import { signOutLocally } from '../auth/signOut';
import { parseId, parseInvitation, parseOptionalId } from '../domain/parse';
import { validateCardConfig } from '../domain/rules';
import type { Invitation, LocalState, Operation } from '../domain/types';
import { authError, remoteError } from '../remote/supabaseRemote';
import { clearAllLocalData, type LocalStore, type SqlDatabase } from '../storage/localStore';
import type { SyncCoordinator, SyncStatus } from '../sync/coordinator';
import type { createDismissedErrors } from '../sync/dismissedErrors';
import type { HouseSignalActions } from '../ui/types';

export const emptyState = (): LocalState => ({ snapshot: null, outbox: [], lastSyncedAt: null, accessRevoked: false });
export const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
export const householdKey = (userId: string) => `household.${userId}`;
export const pendingNotice = 'Saved on this phone. Sharing is pending until the server accepts it.';

export interface Identity { userId: string; email: string }
interface Ref<T> { current: T }

/** What the actions read and change. The hook rebuilds it on every render, so values are current. */
export interface SessionContext {
  userId: string | null;
  local: LocalState;
  error: string | null;
  store: Ref<LocalStore | null>;
  coordinator: Ref<SyncCoordinator | null>;
  /** Raised whenever the account or household changes; work started under an older value is dropped. */
  epoch: Ref<number>;
  activeUser: Ref<string | null>;
  /** True only while the person has asked to sign out, so token expiry is not treated as one. */
  explicitSignOut: Ref<boolean>;
  dismissedErrors: ReturnType<typeof createDismissedErrors>;
  getDatabase(): Promise<SqlDatabase>;
  attachHousehold(userId: string, householdId: string, generation: number, reauthorize?: boolean): Promise<void>;
  setBusy(value: boolean): void;
  setError(value: string | null): void;
  setNotice(value: string | null): void;
  setLocal(value: LocalState): void;
  setInvitation(value: Invitation | null): void;
  setStatus(value: SyncStatus): void;
  setLoading(value: boolean): void;
  setReauthRequired(value: boolean): void;
  setCredentialFailure(value: boolean): void;
  setCachedIdentity(value: Identity | null): void;
  setSession(value: Session | null): void;
}

export function createActions(context: SessionContext): HouseSignalActions {
  const { userId, local, store, coordinator, epoch, activeUser, explicitSignOut } = context;
  const { dismissedErrors, getDatabase, attachHousehold } = context;
  const { setBusy, setError, setNotice, setLocal, setInvitation, setStatus, setLoading } = context;
  const { setReauthRequired, setCredentialFailure, setCachedIdentity, setSession } = context;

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
  /** A withdrawal or dismissal is tied to the card revision only for laundry, where order matters. */
  const audit = (kind: 'correct' | 'resolve'): HouseSignalActions['onCorrect'] => (card, activity) => run(async () => {
    await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind, payload: {
      cardId: card.id, targetId: activity.id, eventAt: new Date().toISOString(),
      expectedRevision: card.kind === 'laundry' ? card.revision : null,
    } });
  })();

  return {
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
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'card.upsert',
        payload: { ...config, expectedRevision: current?.revision ?? null } });
    })(),
    onReport: (card, action) => run(async () => {
      await enqueue({ id: Crypto.randomUUID(), householdId: requireHousehold(), kind: 'report', payload: {
        cardId: card.id, cardName: card.name, action, actionLabel: card.actionLabel, eventAt: new Date().toISOString(),
        cycleId: card.kind === 'laundry' ? (action === 'started' ? Crypto.randomUUID() : card.cycleId) : null,
        expectedRevision: card.revision,
      } });
    })(),
    onCorrect: audit('correct'),
    onResolve: audit('resolve'),
    onSync: run(async () => {
      dismissedErrors.reset();
      if (coordinator.current && !local.accessRevoked) await coordinator.current.sync();
      else if (userId) {
        const id = parseOptionalId(await rpc('hs_current_household'));
        if (id) await attachHousehold(userId, id, epoch.current, true);
        else setNotice('No current household membership. Create a household or accept a new invitation.');
      }
    }),
    onInvite: run(async () => {
      setInvitation(parseInvitation(await rpc('hs_create_invite', { p_household_id: requireHousehold() })));
    }),
    onRevokeInvites: run(async () => {
      await rpc('hs_revoke_invites', { p_household_id: requireHousehold() });
      setInvitation(null); setNotice('Outstanding invitations revoked.');
    }),
    onRemoveMember: memberId => run(async () => {
      await rpc('hs_remove_member', { p_household_id: requireHousehold(), p_member_id: memberId });
      await coordinator.current?.sync();
    })(),
    onLeave: run(async () => {
      await rpc('hs_remove_member', { p_household_id: requireHousehold(), p_member_id: userId });
      await forgetHousehold();
      setNotice('You left the household. Local household records were cleared.');
    }),
    onExport: run(async () => {
      const data = await rpc('hs_export', { p_household_id: requireHousehold() });
      if (!await Sharing.isAvailableAsync()) throw new Error('Sharing files is unavailable on this device.');
      const file = new File(Paths.cache, `house-signal-export-${Crypto.randomUUID()}.json`);
      try {
        file.create();
        file.write(JSON.stringify({ format: 'house-signal-v1', exportedAt: new Date().toISOString(), data }, null, 2));
        await Sharing.shareAsync(file.uri,
          { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Export household records' });
      } finally { if (file.exists) file.delete(); }
    }),
    onDeleteHousehold: run(async () => {
      await rpc('hs_delete_household', { p_household_id: requireHousehold() });
      await forgetHousehold();
      setNotice('The household and its shared records were deleted. Offline copies clear when they reconnect.');
    }),
    onDeleteAccount: run(async () => {
      if (!supabase) return;
      const { error: failure } = await supabase.functions.invoke('delete-account', { body: { confirm: true } });
      if (failure) {
        // The function returns a safe, actionable explanation, including partial deletion.
        const detail = failure.context instanceof Response
          ? await failure.context.json().catch(() => null) as { error?: unknown; code?: unknown } | null : null;
        // Nothing has been deleted yet: the email-code screen opens, and deletion can be chosen again afterwards.
        if (detail?.code === 'reauthentication_required') setReauthRequired(true);
        throw new Error(typeof detail?.error === 'string' ? detail.error.slice(0, 300)
          : 'Your account could not be deleted. Please try again.');
      }
      await forgetHousehold();
      explicitSignOut.current = true;
      await secureStorage.removeItem('active-person');
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
      if (signOutError) throw authError(signOutError);
      setCachedIdentity(null); setSession(null); setReauthRequired(false);
      setNotice('Your account was deleted. Shared reports retain anonymized attribution.');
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
    onClearMessage: () => { dismissedErrors.dismiss(context.error); setError(null); setNotice(null); },
  };
}
