import type { Operation, OperationResult, Snapshot } from '../domain/types';
import type { LocalStore } from '../storage/localStore';

export interface SyncRemote {
  pull(householdId: string, cursor: number): Promise<Snapshot>;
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
}

/** Realtime is only a signal. Every run starts with an authorized durable snapshot. */
export class SyncCoordinator {
  private flight: Promise<void> | null = null;
  private requestedAgain = false;
  private stopped = false;
  constructor(private store: LocalStore, private remote: SyncRemote, private callbacks: SyncCallbacks = {}) {}

  sync(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.flight) { this.requestedAgain = true; return this.flight; }
    this.flight = this.run().finally(() => { this.flight = null; });
    return this.flight;
  }

  stop(): void { this.stopped = true; this.requestedAgain = false; }

  private async run(): Promise<void> {
    do {
      this.requestedAgain = false;
      const token = this.store.captureToken();
      const active = async () => !this.stopped && await this.store.isCurrent(token);
      try {
        if (!await active()) return;
        this.callbacks.onStatus?.('syncing');
        const local = await this.store.read();
        if (local.accessRevoked) { this.callbacks.onStatus?.('revoked'); return; }
        const before = await this.remote.pull(this.store.scope.householdId, local.snapshot?.cursor ?? 0);
        if (!await active() || !await this.store.applySnapshot(before, [], token, () => !this.stopped)) return;
        await this.callbacks.onChange?.();
        const queued = (await this.store.read()).outbox.filter(entry => entry.status === 'pending');
        const results: OperationResult[] = [];
        for (const entry of queued) {
          if (!await active()) return;
          const result = await this.remote.apply(entry.operation);
          if (result.operationId !== entry.operation.id) throw new Error('The server acknowledged a different operation.');
          results.push(result);
        }
        if (!await active()) return;
        if (results.length) {
          const after = await this.remote.pull(this.store.scope.householdId, before.cursor);
          if (!await active() || !await this.store.applySnapshot(after, results, token, () => !this.stopped)) return;
          await this.callbacks.onChange?.();
        }
        this.callbacks.onStatus?.('idle');
      } catch (error) {
        if (!await active()) return;
        const message = error instanceof Error ? error.message : 'Synchronization failed.';
        if (error instanceof SyncError && error.kind === 'revoked') {
          await this.store.markRevoked(message, token, () => !this.stopped);
          if (this.stopped) return;
          this.callbacks.onStatus?.('revoked', message);
          await this.callbacks.onChange?.();
          return;
        }
        this.callbacks.onStatus?.(error instanceof SyncError ?
          (error.kind === 'unauthorized' ? 'session-expired' : error.kind === 'network' ? 'offline' : 'error') : 'error', message);
        // Keep the same operations, including ones accepted before a lost response.
        return;
      }
    } while (this.requestedAgain && !this.stopped);
  }
}
