import type { Operation, OperationResult, Snapshot } from '../domain/types';
import type { LocalStore } from '../storage/localStore';

export interface SyncRemote {
  pull(householdId: string, cursor: number): Promise<Snapshot>;
  /** Null when the household is still at `cursor`; asked only while that copy is saved here. */
  pullIfChanged?(householdId: string, cursor: number): Promise<Snapshot | null>;
  apply(operation: Operation): Promise<OperationResult>;
}
export class SyncError extends Error {
  constructor(readonly kind: 'unauthorized' | 'revoked' | 'network' | 'server', message: string) {
    super(message);
    this.name = 'SyncError';
  }
}
export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'session-expired' | 'revoked' | 'error';
export interface SyncCallbacks {
  onChange?: () => void | Promise<void>;
  onStatus?: (status: SyncStatus, message?: string) => void;
  /** Synchronous owner-generation fence for status recovery when storage cannot be read. */
  isCurrent?: () => boolean;
}

/** Realtime is only a signal. Every run starts with an authorized durable snapshot. */
export class SyncCoordinator {
  private flight: Promise<void> | null = null;
  private requestedAgain = false;
  private stopped = false;
  /** Ended access is reported once per coordinator; later triggers must not re-raise it. */
  private revokedReported = false;
  constructor(private store: LocalStore, private remote: SyncRemote, private callbacks: SyncCallbacks = {}) {}

  sync(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.flight) { this.requestedAgain = true; return this.flight; }
    this.flight = this.run().finally(() => { this.flight = null; });
    return this.flight;
  }

  /**
   * A change signal naming the household revision it announces. The app's own writes come back
   * as such a signal; once the running sync has saved that revision there is nothing to fetch.
   */
  async signal(revision: unknown): Promise<void> {
    if (typeof revision === 'number' && Number.isSafeInteger(revision)) {
      while (this.flight) await this.flight;
      if (this.stopped) return;
      try {
        const { cursor } = await this.store.syncState();
        if (cursor !== null && cursor >= revision) return;
      } catch { /* The sync below reports unreadable storage. */ }
    }
    return this.sync();
  }

  stop(): void { this.stopped = true; this.requestedAgain = false; }

  /**
   * Returns false when this run was retired and must end silently. The store also refuses a
   * snapshot older than its own; while the run is still current that is a regressed server
   * state, which must surface as an error instead of leaving the status at syncing.
   */
  private async save(snapshot: Snapshot, results: readonly OperationResult[], token: ReturnType<LocalStore['captureToken']>, active: () => Promise<boolean>): Promise<boolean> {
    if (!await active()) return false;
    if (await this.store.applySnapshot(snapshot, results, token, () => !this.stopped)) return true;
    if (await active()) throw new Error('The household service returned data older than the copy saved on this phone. Try syncing again.');
    return false;
  }

  private async run(): Promise<void> {
    do {
      this.requestedAgain = false;
      const token = this.store.captureToken();
      const active = async () => {
        if (this.stopped) return false;
        const current = await this.store.isCurrent(token);
        return !this.stopped && current;
      };
      try {
        if (!await active()) return;
        const local = await this.store.syncState();
        if (local.accessRevoked) {
          if (!this.revokedReported) { this.revokedReported = true; this.callbacks.onStatus?.('revoked'); }
          return;
        }
        this.callbacks.onStatus?.('syncing');
        const household = this.store.scope.householdId;
        const before = local.cursor !== null && this.remote.pullIfChanged
          ? await this.remote.pullIfChanged(household, local.cursor)
          : await this.remote.pull(household, local.cursor ?? 0);
        if (before) {
          if (!await this.save(before, [], token, active)) return;
          await this.callbacks.onChange?.();
        } else if (!await active()) return;
        // Nothing new: the saved copy stands, so nothing is rewritten or announced.
        const queued = (await this.store.syncState()).pending;
        const results: OperationResult[] = [];
        let failure: { error: unknown } | null = null;
        for (const operation of queued) {
          if (!await active()) return;
          try {
            const result = await this.remote.apply(operation);
            if (result.operationId !== operation.id) throw new Error('The server acknowledged a different operation.');
            results.push(result);
          } catch (error) {
            // Stop at the first failure so later operations keep their order.
            failure = { error };
            break;
          }
        }
        if (!await active()) return;
        // Earlier acknowledgements are still valid after a later upload fails. Reconcile them
        // unless the failure means the next pull cannot succeed or must not be attempted.
        const reconcile = results.length > 0 && !(failure && failure.error instanceof SyncError && failure.error.kind !== 'server');
        if (reconcile) {
          try {
            const after = await this.remote.pull(household, before?.cursor ?? local.cursor ?? 0);
            if (!await this.save(after, results, token, active)) return;
            await this.callbacks.onChange?.();
          } catch (error) {
            // Report the upload failure that came first; the retained operations retry idempotently.
            if (!failure) throw error;
          }
        }
        if (failure) throw failure.error;
        this.callbacks.onStatus?.('idle');
      } catch (error) {
        try {
          if (!await active()) return;
          const message = error instanceof Error ? error.message : 'Synchronization failed.';
          if (error instanceof SyncError && error.kind === 'revoked') {
            await this.store.markRevoked(message, token, () => !this.stopped);
            if (this.stopped) return;
            this.revokedReported = true;
            this.callbacks.onStatus?.('revoked', message);
            await this.callbacks.onChange?.();
            return;
          }
          this.callbacks.onStatus?.(error instanceof SyncError ?
            (error.kind === 'unauthorized' ? 'session-expired' : error.kind === 'network' ? 'offline' : 'error') : 'error', message);
        } catch {
          // A failed token read cannot prove persisted scope. Only the owning
          // app generation may report this error; never mutate unknown storage.
          if (!this.stopped && this.callbacks.isCurrent?.() === true) {
            this.callbacks.onStatus?.('error', 'Saved data could not be accessed. Synchronization stopped. Try syncing again.');
          }
        }
        // Keep the same operations, including ones accepted before a lost response.
        return;
      }
    } while (this.requestedAgain && !this.stopped);
  }
}
