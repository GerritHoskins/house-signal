import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlExecutor, SqlValue } from '../src/storage/localStore';
import type { Activity, Card, Operation, Snapshot } from '../src/domain/types';

export const ids = {
  user: '10000000-0000-4000-8000-000000000001',
  other: '10000000-0000-4000-8000-000000000002',
  household: '20000000-0000-4000-8000-000000000001',
  card: '30000000-0000-4000-8000-000000000001',
  operation: '40000000-0000-4000-8000-000000000001',
  record: '50000000-0000-4000-8000-000000000001',
};

export function nodeDatabase(path = ':memory:', fail?: (sql: string) => void): SqlDatabase {
  const raw = new DatabaseSync(path);
  const tx: SqlExecutor = {
    exec: async sql => { fail?.(sql); raw.exec(sql); },
    run: async (sql, params = []) => { fail?.(sql); raw.prepare(sql).run(...params); },
    getFirst: async <T>(sql: string, params: readonly SqlValue[] = []) => raw.prepare(sql).get(...params) as T ?? null,
    getAll: async <T>(sql: string, params: readonly SqlValue[] = []) => raw.prepare(sql).all(...params) as T[],
  };
  let tail: Promise<unknown> = Promise.resolve();
  return {
    ...tx,
    transaction<T>(work: (db: SqlExecutor) => Promise<T>): Promise<T> {
      const run = tail.then(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try { const result = await work(tx); raw.exec('COMMIT'); return result; }
        catch (error) { raw.exec('ROLLBACK'); throw error; }
      });
      tail = run.catch(() => undefined);
      return run;
    },
    close: async () => { await tail; raw.close(); },
  };
}

export function card(overrides: Partial<Card> = {}): Card {
  return { id: ids.card, householdId: ids.household, name: 'Plants', kind: 'last_done', preset: 'plants',
    actionLabel: 'Report watered', freshnessHours: 24, revision: 1, cycleId: null, phase: 'idle', ...overrides };
}

export function activity(overrides: Partial<Activity> = {}): Activity {
  return { id: ids.record, operationId: ids.operation, householdId: ids.household, cardId: ids.card, cardName: 'Plants',
    actorId: ids.user, actorName: 'Alex', action: 'done', actionLabel: 'Report watered', source: 'human',
    eventAt: '2026-11-07T08:00:00.000Z', acceptedAt: '2026-11-07T08:01:00.000Z', revision: 2,
    cycleId: null, targetId: null, status: 'accepted', reason: null, ...overrides };
}

export function snapshot(revision = 1, activities: Activity[] = []): Snapshot {
  return { household: { id: ids.household, name: 'Home', ownerId: ids.user, revision },
    members: [{ id: ids.user, displayName: 'Alex', role: 'owner' }], cards: [card()], activities,
    cursor: revision, serverTime: '2026-11-07T08:01:00.000Z' };
}

export function operation(id = ids.operation): Extract<Operation, { kind: 'report' }> {
  return { id, householdId: ids.household, kind: 'report', payload: { cardId: ids.card, cardName: 'Plants', action: 'done', actionLabel: 'Report watered',
    eventAt: '2026-11-07T08:00:00.000Z', cycleId: null, expectedRevision: 1 } };
}
