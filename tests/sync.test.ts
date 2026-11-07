import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalStore } from '../src/storage/localStore';
import { SyncCoordinator, SyncError, type SyncRemote, type SyncStatus } from '../src/sync/coordinator';
import type { OperationResult } from '../src/domain/types';
import { activity, ids, nodeDatabase, operation, snapshot } from './storage-helper';

const scope = { userId: ids.user, householdId: ids.household };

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
    await store.clear();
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
