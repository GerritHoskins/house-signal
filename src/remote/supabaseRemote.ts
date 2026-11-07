import type { SupabaseClient } from '@supabase/supabase-js';
import type { Operation, OperationResult, Snapshot } from '../domain/types';
import { SyncError } from '../sync/coordinator';

export function remoteError(error: { message: string; code?: string; status?: number }): SyncError {
  const kind = error.code === 'PGRST301' || error.code === 'PGRST303' || error.status === 401 ? 'unauthorized'
    : error.code === '42501' ? 'revoked'
    : error.status === 0 || (error.status === undefined && !error.code) ? 'network'
    : 'server';
  return new SyncError(kind, error.message);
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
  return {
    async apply(operation: Operation): Promise<OperationResult> {
      const { data, error, status } = await request('hs_apply_operation', { p_operation: operation });
      if (error) throw remoteError({ ...error, status });
      if (!data || !['accepted', 'rejected', 'conflict'].includes(data.status) || data.operationId !== operation.id) {
        throw new Error('The server returned an invalid acknowledgement. Your report remains queued.');
      }
      return data as OperationResult;
    },
    async pull(householdId: string, cursor: number): Promise<Snapshot> {
      const { data, error, status } = await request('hs_snapshot', { p_household_id: householdId, p_cursor: cursor });
      if (error) throw remoteError({ ...error, status });
      if (!data?.household || data.household.id !== householdId || !Number.isSafeInteger(data.cursor) ||
          !Array.isArray(data.cards) || !Array.isArray(data.activities) || !Array.isArray(data.members)) {
        throw new Error('The server returned an invalid household snapshot.');
      }
      return data as Snapshot;
    },
  };
}
