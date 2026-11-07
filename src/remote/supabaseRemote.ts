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
  return {
    async apply(operation: Operation): Promise<OperationResult> {
      const { data, error, status } = await client.rpc('hs_apply_operation', { p_operation: operation });
      if (error) throw remoteError({ ...error, status });
      if (!data || !['accepted', 'rejected', 'conflict'].includes(data.status) || data.operationId !== operation.id) {
        throw new Error('The server returned an invalid acknowledgement. Your report remains queued.');
      }
      return data as OperationResult;
    },
    async pull(householdId: string, cursor: number): Promise<Snapshot> {
      const { data, error, status } = await client.rpc('hs_snapshot', { p_household_id: householdId, p_cursor: cursor });
      if (error) throw remoteError({ ...error, status });
      if (!data?.household || data.household.id !== householdId || !Number.isSafeInteger(data.cursor) ||
          !Array.isArray(data.cards) || !Array.isArray(data.activities) || !Array.isArray(data.members)) {
        throw new Error('The server returned an invalid household snapshot.');
      }
      return data as Snapshot;
    },
  };
}
