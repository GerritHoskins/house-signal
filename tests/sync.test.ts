import assert from 'node:assert/strict';
import test from 'node:test';
import { clearAllLocalData, LocalStore, type SqlDatabase, type SqlValue } from '../src/storage/localStore';
import { SyncCoordinator, SyncError, type SyncRemote, type SyncStatus } from '../src/sync/coordinator';
import type { OperationResult } from '../src/domain/types';
import { activity, ids, nodeDatabase, operation, snapshot } from './storage-helper';

const scope = { userId: ids.user, householdId: ids.household };
const storageFailureMessage = 'Saved data could not be accessed. Synchronization stopped. Try syncing again.';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('server failure is visible and preserves the cached snapshot and pending queue', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    const statuses: [SyncStatus,string?][] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => { throw new SyncError('server','Household service is unavailable.'); },
      apply: async () => { throw new Error('Must not upload before authorization.'); },
    }, { onStatus: (status, detail) => statuses.push([status,detail]) });
    await sync.sync();
    assert.deepEqual(statuses.at(-1), ['error','Household service is unavailable.']);
    assert.equal((await store.read()).snapshot?.household.id, ids.household);
    assert.equal((await store.read()).outbox[0]?.status, 'pending');
  } finally { await db.close(); }
});

test('lost response after server acceptance retries the same operation without a second event', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    const receipts = new Map<string, OperationResult>();
    let attempts = 0;
    let lost = true;
    const remote: SyncRemote = {
      pull: async () => snapshot(receipts.size + 1, receipts.size ? [activity()] : []),
      apply: async op => {
        attempts++;
        const result: OperationResult = receipts.get(op.id) ??
          { operationId: op.id, status: 'accepted', revision: 2, reason: null };
        receipts.set(op.id, result);
        if (lost) { lost = false; throw new SyncError('network', 'Connection lost after acceptance'); }
        return result;
      },
    };
    const statuses: SyncStatus[] = [];
    const sync = new SyncCoordinator(store, remote, { onStatus: status => statuses.push(status) });
    await sync.sync();
    assert.equal((await store.read()).outbox[0]?.status, 'pending');
    assert.equal(statuses.at(-1), 'offline');
    await sync.sync();
    assert.equal(receipts.size, 1);
    assert.equal(attempts, 2);
    assert.equal((await store.read()).outbox.length, 0);
    assert.equal((await store.read()).snapshot?.activities.length, 1);
  } finally { await db.close(); }
});

test('overlapping signals have a single upload flight and perform a catch-up pass', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    let pulls = 0;
    let uploads = 0;
    const remote: SyncRemote = {
      pull: async () => {
        pulls++;
        if (pulls === 1) { entered(); await gate; }
        return uploads ? snapshot(2, [activity()]) : snapshot();
      },
      apply: async op => { uploads++; return { operationId: op.id, status: 'accepted', revision: 2, reason: null }; },
    };
    const sync = new SyncCoordinator(store, remote);
    const first = sync.sync();
    await started;
    const second = sync.sync();
    const third = sync.sync();
    assert.equal(first, second);
    assert.equal(second, third);
    release();
    await first;
    assert.equal(uploads, 1);
    assert.equal(pulls, 3);
  } finally { await db.close(); }
});

test('revoked membership is checked before uploads and clears cached shared data', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    let uploads = 0;
    const statuses: SyncStatus[] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => { throw new SyncError('revoked', 'Membership removed'); },
      apply: async () => { uploads++; throw new Error('Must not upload'); },
    }, { onStatus: status => statuses.push(status) });
    await sync.sync();
    assert.equal(uploads, 0);
    assert.equal(statuses.at(-1), 'revoked');
    const state = await store.read();
    assert.equal(state.snapshot, null);
    assert.equal(state.outbox[0]?.status, 'rejected');
  } finally { await db.close(); }
});

test('expired auth remains distinct from revocation and leaves pending actions available for reauthentication', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    let status: SyncStatus = 'idle';
    const sync = new SyncCoordinator(store, {
      pull: async () => { throw new SyncError('unauthorized', 'Sign in again'); },
      apply: async () => { throw new Error('Must not upload'); },
    }, { onStatus: next => { status = next; } });
    await sync.sync();
    assert.equal(status, 'session-expired');
    const state = await store.read();
    assert.equal(state.accessRevoked, false);
    assert.equal(state.outbox[0]?.status, 'pending');
    assert.notEqual(state.snapshot, null);
  } finally { await db.close(); }
});

test('sign-out while a pull is in flight cannot restore cleared history or upload queued actions', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    let uploads = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => { entered(); await gate; return snapshot(); },
      apply: async () => { uploads++; throw new Error('Must not upload'); },
    });
    const flight = sync.sync();
    await started;
    sync.stop();
    await clearAllLocalData(db);
    release();
    await flight;
    const reopened = await LocalStore.open(db, scope);
    assert.equal((await reopened.read()).snapshot, null);
    assert.equal((await reopened.read()).outbox.length, 0);
    assert.equal(uploads, 0);
  } finally { await db.close(); }
});

test('rejected uploads stay visibly rejected; conflict attempts move into shared history', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    const rejectedId = 'rejected-operation';
    await store.enqueue(operation(rejectedId));
    await store.enqueue(operation());
    let uploaded = false;
    const sync = new SyncCoordinator(store, {
      pull: async () => uploaded ? snapshot(2, [activity({ status: 'conflict', reason: 'Cycle changed' })]) : snapshot(),
      apply: async op => {
        uploaded = true;
        return op.id === rejectedId ? { operationId: op.id, status: 'rejected', revision: null, reason: 'Invalid card' }
          : { operationId: op.id, status: 'conflict', revision: 2, reason: 'Cycle changed' };
      },
    });
    await sync.sync();
    const state = await store.read();
    assert.equal(state.outbox.length, 1);
    assert.equal(state.outbox[0]?.status, 'rejected');
    assert.equal(state.outbox[0]?.error, 'Invalid card');
    assert.equal(state.snapshot?.activities[0]?.status, 'conflict');
  } finally { await db.close(); }
});

test('failure after uploads but before final snapshot retains operations for idempotent reconciliation', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    let pulls = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => { if (++pulls > 1) throw new SyncError('network', 'Lost pull'); return snapshot(); },
      apply: async op => ({ operationId: op.id, status: 'accepted', revision: 2, reason: null }),
    });
    await sync.sync();
    assert.equal((await store.read()).outbox.length, 1);
    assert.equal((await store.read()).snapshot?.cursor, 1);
  } finally { await db.close(); }
});

test('persistent token-read failure reports an owned storage error and leaves durable reports retryable', async () => {
  const raw = nodeDatabase();
  let unreadable = false;
  const db: SqlDatabase = { ...raw, getFirst: async <T>(sql: string, params?: readonly SqlValue[]) => {
    if (unreadable) throw new Error('Synthetic token read failed');
    return raw.getFirst<T>(sql, params);
  } };
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    const original = await store.read();
    let failPull = true;
    let accepted = false;
    const submitted: string[] = [];
    const statuses: [SyncStatus, string?][] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => {
        if (failPull) { unreadable = true; throw new SyncError('network', 'Synthetic interrupted connection'); }
        return accepted ? snapshot(2, [activity()]) : snapshot();
      },
      apply: async op => {
        submitted.push(op.id); accepted = true;
        return { operationId: op.id, status: 'accepted', revision: 2, reason: null };
      },
    }, { isCurrent: () => true, onStatus: (status, detail) => statuses.push([status, detail]) });
    await sync.sync();
    assert.deepEqual(statuses.at(-1), ['error', storageFailureMessage]);
    assert.deepEqual(await store.read(), original);
    assert.deepEqual(submitted, []);
    unreadable = false; failPull = false;
    await sync.sync();
    assert.equal(statuses.at(-1)?.[0], 'idle');
    assert.deepEqual(submitted, [ids.operation]);
    assert.equal((await store.read()).outbox.length, 0);
    assert.equal((await store.read()).snapshot?.activities.length, 1);
  } finally { await db.close(); }
});

test('failed recovery validation cannot notify a retired generation or modify the replacement account', async () => {
  const raw = nodeDatabase();
  const guardStarted = deferred<void>();
  const failedGuard = deferred<never>();
  let failGuard = false;
  const db: SqlDatabase = { ...raw, getFirst: async <T>(sql: string, params?: readonly SqlValue[]) => {
    if (failGuard) { guardStarted.resolve(); return failedGuard.promise; }
    return raw.getFirst<T>(sql, params);
  } };
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    let activeStore = store;
    let epoch = 1;
    const generation = epoch;
    const statuses: SyncStatus[] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => { failGuard = true; throw new SyncError('network', 'Synthetic interrupted connection'); },
      apply: async () => { throw new Error('Retired scope must not upload'); },
    }, { isCurrent: () => generation === epoch && activeStore === store, onStatus: status => statuses.push(status) });
    const flight = sync.sync();
    await guardStarted.promise;
    epoch++;
    activeStore = await LocalStore.open(db, { ...scope, userId: ids.other });
    await activeStore.enqueue(operation('replacement-account-operation'));
    const replacement = await activeStore.read();
    failedGuard.reject(new Error('Synthetic token read failed after account replacement'));
    await flight;
    assert.deepEqual(statuses, ['syncing']);
    assert.deepEqual(await activeStore.read(), replacement);
  } finally { await db.close(); }
});

test('stop during a successful asynchronous token read prevents any later status or network work', async () => {
  const raw = nodeDatabase();
  const guardStarted = deferred<void>();
  const guardResult = deferred<void>();
  let pause = false;
  const db: SqlDatabase = { ...raw, getFirst: async <T>(sql: string, params?: readonly SqlValue[]) => {
    const result = await raw.getFirst<T>(sql, params);
    if (pause) { guardStarted.resolve(); await guardResult.promise; }
    return result;
  } };
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    pause = true;
    const statuses: SyncStatus[] = [];
    let pulls = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => { pulls++; return snapshot(); },
      apply: async () => { throw new Error('Stopped scope must not upload'); },
    }, { isCurrent: () => true, onStatus: status => statuses.push(status) });
    const flight = sync.sync();
    await guardStarted.promise;
    sync.stop();
    guardResult.resolve();
    await flight;
    assert.deepEqual(statuses, []);
    assert.equal(pulls, 0);
    assert.equal((await store.read()).outbox[0]?.status, 'pending');
  } finally { await db.close(); }
});

test('revocation cleanup storage failure rolls back and reports error without claiming cached data was cleared', async () => {
  let failCleanup = false;
  const db = nodeDatabase(':memory:', sql => {
    if (failCleanup && sql.startsWith('UPDATE hs_outbox SET status=')) throw new Error('Synthetic revocation write failed');
  });
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    const original = await store.read();
    const statuses: [SyncStatus, string?][] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => { failCleanup = true; throw new SyncError('revoked', 'Membership removed'); },
      apply: async () => { throw new Error('Revoked scope must not upload'); },
    }, { isCurrent: () => true, onStatus: (status, detail) => statuses.push([status, detail]) });
    await sync.sync();
    assert.deepEqual(statuses.at(-1), ['error', storageFailureMessage]);
    assert.equal(statuses.some(([status]) => status === 'revoked'), false);
    assert.deepEqual(await store.read(), original);
    failCleanup = false;
  } finally { await db.close(); }
});

test('an already revoked household reports once and stays quiet on later sync triggers', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    const statuses: SyncStatus[] = [];
    let pulls = 0;
    const remote: SyncRemote = {
      pull: async () => { pulls++; throw new SyncError('revoked', 'Membership removed'); },
      apply: async () => { throw new Error('Must not upload after revocation.'); },
    };
    const sync = new SyncCoordinator(store, remote, { onStatus: status => statuses.push(status) });
    await sync.sync();
    assert.deepEqual(statuses, ['syncing', 'revoked']);
    await sync.sync(); await sync.sync(); await sync.sync();
    assert.deepEqual(statuses, ['syncing', 'revoked'], 'timer, foreground and network triggers must not re-raise the ended-access error');
    assert.equal(pulls, 1);

    const relaunched: SyncStatus[] = [];
    const next = new SyncCoordinator(store, remote, { onStatus: status => relaunched.push(status) });
    await next.sync(); await next.sync();
    assert.deepEqual(relaunched, ['revoked'], 'a new app run learns the stored state once, without claiming to sync');
    assert.equal(pulls, 1);
  } finally { await db.close(); }
});

test('a server failure mid-queue still reconciles the operations accepted before it', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation('first'));
    await store.enqueue(operation('second'));
    await store.enqueue(operation('third'));
    const attempts: string[] = [];
    let accepted = false;
    const statuses: [SyncStatus, string?][] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => accepted ? snapshot(2, [activity({ operationId: 'first' })]) : snapshot(),
      apply: async op => {
        attempts.push(op.id);
        if (op.id !== 'first') throw new SyncError('server', 'Household service is unavailable.');
        accepted = true;
        return { operationId: op.id, status: 'accepted', revision: 2, reason: null };
      },
    }, { onStatus: (status, detail) => statuses.push([status, detail]) });
    await sync.sync();
    assert.deepEqual(attempts, ['first', 'second'], 'operations after the failure are not attempted out of order');
    assert.deepEqual(statuses.at(-1), ['error', 'Household service is unavailable.']);
    let state = await store.read();
    assert.deepEqual(state.outbox.map(entry => [entry.operation.id, entry.status]), [['second', 'pending'], ['third', 'pending']]);
    assert.equal(state.snapshot?.cursor, 2);
    await sync.sync();
    assert.deepEqual(attempts, ['first', 'second', 'second'], 'the accepted operation is not sent again');
    state = await store.read();
    assert.equal(state.outbox.length, 2);
  } finally { await db.close(); }
});

test('a server response older than the saved copy ends in a visible error, never a stuck syncing state', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    await store.enqueue(operation());
    let uploads = 0;
    const statuses: [SyncStatus, string?][] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => snapshot(3),
      apply: async op => { uploads++; return { operationId: op.id, status: 'accepted', revision: 4, reason: null }; },
    }, { onStatus: (status, detail) => statuses.push([status, detail]) });
    await sync.sync();
    assert.equal(statuses.at(-1)?.[0], 'error');
    assert.match(statuses.at(-1)?.[1] ?? '', /older than the copy saved on this phone/);
    assert.equal(uploads, 0, 'nothing is uploaded against a regressed server state');
    const state = await store.read();
    assert.equal(state.snapshot?.cursor, 4);
    assert.equal(state.outbox[0]?.status, 'pending');
  } finally { await db.close(); }
});


test('an idle sync with nothing new writes no snapshot and announces no change', async () => {
  const writes: string[] = [];
  const db = nodeDatabase(':memory:', sql => { if (/hs_snapshot/.test(sql)) writes.push(sql); });
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    writes.length = 0;
    let changes = 0;
    const asked: number[] = [];
    const statuses: SyncStatus[] = [];
    const sync = new SyncCoordinator(store, {
      pull: async () => { throw new Error('An idle sync must ask whether anything changed.'); },
      pullIfChanged: async (_household, cursor) => { asked.push(cursor); return null; },
      apply: async () => { throw new Error('Nothing is queued.'); },
    }, { onChange: () => { changes++; }, onStatus: status => statuses.push(status) });
    await sync.sync();
    assert.deepEqual(asked, [4]);
    assert.deepEqual(writes, []);
    assert.equal(changes, 0);
    assert.deepEqual(statuses, ['syncing', 'idle']);
  } finally { await db.close(); }
});

test('queued reports still upload after an unchanged answer, and the first sync always asks for everything', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    const calls: string[] = [];
    let revision = 1;
    const remote: SyncRemote = {
      pull: async (_household, cursor) => { calls.push(`pull ${cursor}`); return snapshot(revision, revision > 1 ? [activity()] : []); },
      pullIfChanged: async (_household, cursor) => { calls.push(`ifChanged ${cursor}`); return cursor === revision ? null : snapshot(revision); },
      apply: async op => { calls.push('apply'); revision = 2; return { operationId: op.id, status: 'accepted', revision: 2, reason: null }; },
    };
    let changes = 0;
    const sync = new SyncCoordinator(store, remote, { onChange: () => { changes++; } });
    await sync.sync();
    assert.deepEqual(calls, ['pull 0'], 'without a saved copy the short answer is never requested');
    await store.enqueue(operation());
    calls.length = 0; changes = 0;
    await sync.sync();
    assert.deepEqual(calls, ['ifChanged 1', 'apply', 'pull 1']);
    assert.equal(changes, 1);
    const state = await store.read();
    assert.equal(state.snapshot?.cursor, 2);
    assert.equal(state.outbox.length, 0);
  } finally { await db.close(); }
});

test('a full snapshot from a server that cannot answer unchanged is applied as before', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    let changes = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => snapshot(4),
      pullIfChanged: async () => ({ ...snapshot(5, [activity({ revision: 5 })]), serverTime: '2026-11-08T09:00:00.000Z' }),
      apply: async () => { throw new Error('Nothing is queued.'); },
    }, { onChange: () => { changes++; } });
    await sync.sync();
    const state = await store.read();
    assert.equal(state.snapshot?.cursor, 5);
    assert.equal(state.lastSyncedAt, '2026-11-08T09:00:00.000Z');
    assert.equal(changes, 1);
  } finally { await db.close(); }
});
