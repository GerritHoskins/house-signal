import type { SupabaseClient } from '@supabase/supabase-js';
import type { Operation, OperationResult, Snapshot } from '../domain/types';
import { parseOperationResult, parseSnapshot } from '../domain/parse';
import { SyncError } from '../sync/coordinator';

const unreachable = 'The household service could not be reached. Check your connection and try again.';

/**
 * The household service raises 22023 and 42501 with wording written for people. Everything else,
 * including Postgres' own permission text under 42501, is infrastructure detail.
 */
function writtenForPeople(error: { message: string; code?: string }): boolean {
  return (error.code === '22023' || error.code === '42501') && error.message.trim().length > 0
    && !/^permission denied|row-level security/i.test(error.message);
}

/** The single classifier for household service failures: a kind to act on and a message to show. */
export function remoteError(error: { message: string; code?: string; status?: number }): SyncError {
  const kind = error.code === 'PGRST301' || error.code === 'PGRST303' || error.status === 401 ? 'unauthorized'
    : error.code === '42501' ? 'revoked'
    : error.status === 0 || (error.status === undefined && !error.code) ? 'network'
    : 'server';
  const message = kind === 'unauthorized' ? 'Your session has expired. Sign in again to reconnect.'
    : kind === 'network' ? unreachable
    : writtenForPeople(error) ? error.message
    : kind === 'revoked' ? 'You no longer have access to do that.'
    : 'The household service could not complete that. Please try again.';
  return new SyncError(kind, message);
}

/** Sign-in provider failures, explained without the provider's wording. */
export function authError(error: { message: string; code?: string; status?: number; name?: string }): Error {
  const client = error.status !== undefined && error.status >= 400 && error.status < 500;
  return new Error(error.status === 429 || /rate_limit/.test(error.code ?? '') ? 'Too many attempts. Wait a minute, then try again.'
    : error.name === 'AuthRetryableFetchError' || error.status === 0 || (error.status === undefined && !error.code) ? unreachable
    : error.code === 'otp_expired' || (client && /token|otp/i.test(error.message)) ? 'That code is invalid or has expired. Request a new code and try again.'
    : error.code === 'email_address_invalid' || error.code === 'validation_failed' ? 'Enter a valid email address.'
    : 'Sign-in could not be completed. Please try again.');
}

export function createRemote(client: SupabaseClient) {
  const request = async (name: 'hs_apply_operation' | 'hs_snapshot', args: Record<string, unknown>) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new SyncError('network', 'Synchronization timed out. Saved reports remain on this phone and will retry.'));
        controller.abort();
      }, 20_000);
    });
    // Race the entire SDK call, including session lookup. Abort alone cannot
    // settle an auth wait or a native request that ignores its abort signal.
    // The race also consumes a late rejection without changing its result.
    const pending = Promise.resolve().then(() => client.rpc(name, args).abortSignal(controller.signal));
    try { return await Promise.race([pending, deadline]); }
    finally { clearTimeout(timer); }
  };
  const invalidSnapshot = 'The server returned an invalid household snapshot.';
  const full = (data: unknown, householdId: string): Snapshot => {
    let snapshot: Snapshot;
    try { snapshot = parseSnapshot(data); } catch { throw new Error(invalidSnapshot); }
    if (snapshot.household.id !== householdId) throw new Error(invalidSnapshot);
    return snapshot;
  };
  const pull = async (householdId: string, cursor: number): Promise<Snapshot> => {
    const { data, error, status } = await request('hs_snapshot', { p_household_id: householdId, p_cursor: cursor });
    if (error) throw remoteError({ ...error, status });
    return full(data, householdId);
  };
  /** False once the server has shown it predates the unchanged answer. */
  let canAnswerUnchanged = true;
  return {
    async apply(operation: Operation): Promise<OperationResult> {
      const { data, error, status } = await request('hs_apply_operation', { p_operation: operation });
      if (error) throw remoteError({ ...error, status });
      const invalid = 'The server returned an invalid acknowledgement. Your report remains queued.';
      let result: OperationResult;
      try { result = parseOperationResult(data); } catch { throw new Error(invalid); }
      if (result.operationId !== operation.id) throw new Error(invalid);
      return result;
    },
    pull,
    /** Null when the household is still at `cursor`. Only for a caller that holds that copy. */
    async pullIfChanged(householdId: string, cursor: number): Promise<Snapshot | null> {
      if (!canAnswerUnchanged) return pull(householdId, cursor);
      const { data, error, status } = await request('hs_snapshot',
        { p_household_id: householdId, p_cursor: cursor, p_unchanged_ok: true });
      if (error?.code === 'PGRST202') {
        // The server has no function taking the flag. Ask the way it understands.
        canAnswerUnchanged = false;
        return pull(householdId, cursor);
      }
      if (error) throw remoteError({ ...error, status });
      if (data?.unchanged !== true) return full(data, householdId);
      if (data.cursor !== cursor) throw new Error(invalidSnapshot);
      return null;
    },
  };
}
