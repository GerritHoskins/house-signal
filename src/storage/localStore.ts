import type { LocalState, Operation, OperationResult, OutboxEntry, Snapshot } from '../domain/types';
import { parseOperation, parseSnapshot } from '../domain/parse';
import { validateCardConfig } from '../domain/rules';

export type SqlValue = string | number | null;
export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  getFirst<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  getAll<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
}
export interface SqlDatabase extends SqlExecutor {
  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export interface LocalScope { userId: string; householdId: string }
export interface StoreToken { readonly scope: string; readonly generation: number }
interface Meta { scope: string; generation: number; access_revoked: number }
interface SnapshotRow { body: string; cursor: number; synced_at: string }
interface OutboxRow { operation: string; status: OutboxEntry['status']; error: string | null; created_at: string }
class WriteCancelled extends Error {}

const EMPTY: LocalState = { snapshot: null, outbox: [], lastSyncedAt: null, accessRevoked: false };
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hs_meta (id INTEGER PRIMARY KEY CHECK(id=1), scope TEXT NOT NULL, generation INTEGER NOT NULL, access_revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS hs_snapshot (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, cursor INTEGER NOT NULL, synced_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hs_outbox (ordinal INTEGER PRIMARY KEY AUTOINCREMENT, operation_id TEXT UNIQUE NOT NULL, operation TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','rejected','conflict')), error TEXT, created_at TEXT NOT NULL);
PRAGMA user_version = 1;`;

/**
 * Deleted rows stay readable in the write-ahead log until it is checkpointed and truncated.
 * The wipe is already committed when this runs, so a busy log never fails it; the next wipe
 * or the next launch truncates the log instead.
 */
export async function truncateLog(db: SqlExecutor): Promise<void> {
  try { await db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* retried by the next wipe or launch */ }
}

/** Called before exposing another account, including when no household has been opened yet. */
export async function clearAllLocalData(db: SqlDatabase): Promise<void> {
  await db.transaction(async tx => {
    const version = await tx.getFirst<{ user_version: number }>('PRAGMA user_version');
    if ((version?.user_version ?? 0) > 1) throw new Error('This database needs a newer app before cleanup.');
    await tx.exec(SCHEMA);
    await tx.exec("DELETE FROM hs_snapshot; DELETE FROM hs_outbox; UPDATE hs_meta SET scope='',generation=generation+1,access_revoked=0 WHERE id=1;");
  });
  await truncateLog(db);
  // Logical deletion and generation fencing above are authoritative; file cleanup is best effort
  // and offline devices cannot be remotely erased.
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
}

export class LocalStore {
  private token: StoreToken;
  private constructor(private db: SqlDatabase, readonly scope: LocalScope, generation: number) {
    this.token = { scope: JSON.stringify([scope.userId, scope.householdId]), generation };
  }

  static async open(db: SqlDatabase, scope: LocalScope): Promise<LocalStore> {
    if (!scope.userId || !scope.householdId) throw new Error('Local data must belong to a person and household.');
    const key = JSON.stringify([scope.userId, scope.householdId]);
    let wiped = false;
    const generation = await db.transaction(async tx => {
      const version = await tx.getFirst<{ user_version: number }>('PRAGMA user_version');
      if ((version?.user_version ?? 0) > 1) throw new Error('This database needs a newer app.');
      await tx.exec(SCHEMA);
      const meta = await tx.getFirst<Meta>('SELECT scope, generation, access_revoked FROM hs_meta WHERE id=1');
      if (!meta) {
        await tx.run('INSERT INTO hs_meta(id,scope,generation) VALUES(1,?,1)', [key]);
        return 1;
      }
      if (meta.scope !== key) {
        await tx.exec('DELETE FROM hs_snapshot; DELETE FROM hs_outbox;');
        await tx.run('UPDATE hs_meta SET scope=?,generation=generation+1,access_revoked=0 WHERE id=1', [key]);
        wiped = true;
        return meta.generation + 1;
      }
      return meta.generation;
    });
    if (wiped) await truncateLog(db);
    return new LocalStore(db, { ...scope }, generation);
  }

  captureToken(): StoreToken { return { ...this.token }; }

  private async matches(tx: SqlExecutor, token: StoreToken): Promise<boolean> {
    const meta = await tx.getFirst<Meta>('SELECT scope,generation,access_revoked FROM hs_meta WHERE id=1');
    return meta?.scope === token.scope && meta.generation === token.generation;
  }

  async isCurrent(token: StoreToken): Promise<boolean> { return this.matches(this.db, token); }

  async read(): Promise<LocalState> {
    return this.db.transaction(async tx => {
      if (!await this.matches(tx, this.token)) return { ...EMPTY, outbox: [] };
      const meta = await tx.getFirst<Meta>('SELECT scope,generation,access_revoked FROM hs_meta WHERE id=1');
      const snapshot = await tx.getFirst<SnapshotRow>('SELECT body,cursor,synced_at FROM hs_snapshot WHERE id=1');
      const rows = await this.readable(tx, await tx.getAll<OutboxRow & { ordinal: number }>('SELECT ordinal,operation,status,error,created_at FROM hs_outbox ORDER BY ordinal'));
      let saved: Snapshot | null = null;
      if (snapshot) {
        try { saved = parseSnapshot(JSON.parse(snapshot.body)); }
        // A damaged copy is dropped with its cursor, so the next sync fetches everything again.
        catch { await tx.run('DELETE FROM hs_snapshot WHERE id=1'); }
      }
      return {
        snapshot: saved,
        lastSyncedAt: saved ? snapshot?.synced_at ?? null : null,
        accessRevoked: Boolean(meta?.access_revoked),
        outbox: rows.map(({ row, operation }) => ({ operation, status: row.status, error: row.error, createdAt: row.created_at })),
      };
    });
  }

  /** A queued change that cannot be read can never be shared: it is marked rejected and left out. */
  private async readable<Row extends { ordinal: number; operation: string }>(tx: SqlExecutor, rows: Row[]): Promise<{ row: Row; operation: Operation }[]> {
    const kept: { row: Row; operation: Operation }[] = [];
    for (const row of rows) {
      try { kept.push({ row, operation: parseOperation(JSON.parse(row.operation)) }); }
      catch { await tx.run("UPDATE hs_outbox SET status='rejected',error=? WHERE ordinal=?", ['This saved change could not be read and was not shared.', row.ordinal]); }
    }
    return kept;
  }

  /** What a sync needs before it talks to the server, without parsing the saved snapshot. */
  async syncState(): Promise<{ cursor: number | null; accessRevoked: boolean; pending: Operation[] }> {
    return this.db.transaction(async tx => {
      if (!await this.matches(tx, this.token)) return { cursor: null, accessRevoked: false, pending: [] };
      const meta = await tx.getFirst<Meta>('SELECT scope,generation,access_revoked FROM hs_meta WHERE id=1');
      const snapshot = await tx.getFirst<{ cursor: number }>('SELECT cursor FROM hs_snapshot WHERE id=1');
      const rows = await tx.getAll<{ ordinal: number; operation: string }>("SELECT ordinal,operation FROM hs_outbox WHERE status='pending' ORDER BY ordinal");
      return { cursor: snapshot?.cursor ?? null, accessRevoked: Boolean(meta?.access_revoked),
        pending: (await this.readable(tx, rows)).map(({ operation }) => operation) };
    });
  }

  async enqueue(operation: Operation): Promise<void> {
    if (operation.householdId !== this.scope.householdId) throw new Error('This action belongs to another household.');
    if (!operation.id) throw new Error('An action needs a stable operation identifier.');
    if (operation.kind === 'card.upsert') validateCardConfig(operation.payload);
    const serialized = canonical(operation);
    await this.db.transaction(async tx => {
      if (!await this.matches(tx, this.token)) throw new Error('The local session has changed.');
      const meta = await tx.getFirst<Meta>('SELECT scope,generation,access_revoked FROM hs_meta WHERE id=1');
      if (meta?.access_revoked) throw new Error('Household access was removed. This action was not recorded.');
      const existing = await tx.getFirst<{ operation: string }>('SELECT operation FROM hs_outbox WHERE operation_id=?', [operation.id]);
      if (existing) {
        if (existing.operation !== serialized) throw new Error('An operation identifier cannot be reused for a different action.');
        return;
      }
      // A pending report IS this durable row: no separate optimistic record can be orphaned.
      await tx.run('INSERT INTO hs_outbox(operation_id,operation,status,error,created_at) VALUES(?,?,\'pending\',NULL,?)',
        [operation.id, serialized, new Date().toISOString()]);
    });
  }

  async applySnapshot(snapshot: Snapshot, results: readonly OperationResult[] = [], token = this.captureToken(), isActive: () => boolean = () => true): Promise<boolean> {
    if (snapshot.household.id !== this.scope.householdId || !snapshot.members.some(m => m.id === this.scope.userId))
      throw new Error('The shared snapshot does not authorize this local session.');
    if (!Number.isSafeInteger(snapshot.cursor) || snapshot.cursor < 0 || snapshot.cursor !== snapshot.household.revision)
      throw new Error('Invalid synchronization cursor.');
    try { return await this.db.transaction(async tx => {
      if (!await this.matches(tx, token) || !isActive()) return false;
      const current = await tx.getFirst<{ cursor: number }>('SELECT cursor FROM hs_snapshot WHERE id=1');
      if (current && current.cursor > snapshot.cursor) return false;
      await tx.run('INSERT INTO hs_snapshot(id,body,cursor,synced_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,cursor=excluded.cursor,synced_at=excluded.synced_at',
        [JSON.stringify(snapshot), snapshot.cursor, snapshot.serverTime]);
      await tx.run('UPDATE hs_meta SET access_revoked=0 WHERE id=1');
      for (const result of results) {
        if (result.status === 'accepted') {
          if (result.revision !== null && result.revision <= snapshot.cursor)
            await tx.run('DELETE FROM hs_outbox WHERE operation_id=?', [result.operationId]);
        } else if (result.status === 'conflict' && snapshot.activities.some(a => a.operationId === result.operationId)) {
          // The accepted conflict history now owns its resolution UI.
          await tx.run('DELETE FROM hs_outbox WHERE operation_id=?', [result.operationId]);
        } else {
          await tx.run('UPDATE hs_outbox SET status=?,error=? WHERE operation_id=?',
            [result.status, result.reason ?? 'This action was not accepted.', result.operationId]);
        }
      }
      if (!isActive()) throw new WriteCancelled();
      return true;
    }); } catch (error) { if (error instanceof WriteCancelled) return false; throw error; }
  }

  async markRevoked(reason = 'Household access was removed. This action was not shared.', token = this.captureToken(), isActive: () => boolean = () => true): Promise<void> {
    try { const changed = await this.db.transaction(async tx => {
      if (!await this.matches(tx, token) || !isActive()) return false;
      await tx.exec('DELETE FROM hs_snapshot; UPDATE hs_meta SET generation=generation+1,access_revoked=1 WHERE id=1;');
      await tx.run('UPDATE hs_outbox SET status=\'rejected\',error=?', [reason]);
      if (!isActive()) throw new WriteCancelled();
      return true;
    });
    if (changed) { this.token = { ...this.token, generation: this.token.generation + 1 }; await truncateLog(this.db); }
    } catch (error) { if (!(error instanceof WriteCancelled)) throw error; }
  }

  async clear(): Promise<void> {
    await this.db.transaction(async tx => {
      if (!await this.matches(tx, this.token)) return;
      await tx.exec("DELETE FROM hs_snapshot; DELETE FROM hs_outbox; UPDATE hs_meta SET scope='',generation=generation+1,access_revoked=0 WHERE id=1;");
      // Keep the old instance invalid. Responses and taps from it cannot restore deleted data.
    });
    await truncateLog(this.db);
  }

  /** Remove a visibly rejected local draft. Accepted history can only be corrected on the server. */
  async discardRejected(operationId: string): Promise<void> {
    await this.db.transaction(async tx => {
      if (!await this.matches(tx, this.token)) return;
      await tx.run('DELETE FROM hs_outbox WHERE operation_id=? AND status=\'rejected\'', [operationId]);
    });
  }
}
