import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalStore } from '../src/storage/localStore';
import { SyncCoordinator, type SyncRemote } from '../src/sync/coordinator';
import type { OperationResult } from '../src/domain/types';
import { activity, ids, nodeDatabase, operation, snapshot } from './storage-helper';

const scope = { userId: ids.user, householdId: ids.household };

/** A household service at `revision`; a report moves it to `afterReport` once `release` settles. */
function service(revision: number, afterReport = revision + 1, release: Promise<void> = Promise.resolve()) {
  const state = { revision, snapshots: 0, uploads: 0 };
  const full = () => { state.snapshots++; return snapshot(state.revision, state.revision > 1 ? [activity({ revision: 2 })] : []); };
  const remote: SyncRemote = {
    pull: async () => full(),
    pullIfChanged: async (_household, cursor) => { if (cursor === state.revision) { state.snapshots++; return null; } return full(); },
    apply: async op => {
      state.uploads++;
      await release;
      state.revision = afterReport;
      return { operationId: op.id, status: 'accepted', revision: 2, reason: null } satisfies OperationResult;
    },
  };
  return { state, remote };
}

test('a change signal at or behind the saved revision asks the server nothing', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    const { state, remote } = service(4);
    const sync = new SyncCoordinator(store, remote);
    await sync.signal(4);
    await sync.signal(3);
    assert.equal(state.snapshots, 0);
  } finally { await db.close(); }
});

test('a partner\'s change, or a signal that names no revision, still triggers a sync', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    const { state, remote } = service(5);
    const sync = new SyncCoordinator(store, remote);
    await sync.signal(5);
    assert.equal(state.snapshots, 1);
    assert.equal((await store.read()).snapshot?.cursor, 5);
    for (const vague of [undefined, null, '6', 5.5, Number.NaN]) await sync.signal(vague);
    assert.equal(state.snapshots, 6);
  } finally { await db.close(); }
});

test('one report costs two snapshot calls even when its own echo arrives mid-sync', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(1));
    await store.enqueue(operation());
    let release!: () => void;
    const { state, remote } = service(1, 2, new Promise<void>(resolve => { release = resolve; }));
    const sync = new SyncCoordinator(store, remote);
    const tap = sync.sync();
    while (state.uploads === 0) await new Promise<void>(resolve => setImmediate(resolve));
    const echo = sync.signal(2);
    release();
    await Promise.all([tap, echo]);
    assert.equal(state.snapshots, 2);
    assert.equal((await store.read()).outbox.length, 0);
  } finally { await db.close(); }
});

test('a signal ahead of what the running sync saved starts another sync', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(1));
    await store.enqueue(operation());
    let release!: () => void;
    const { state, remote } = service(1, 2, new Promise<void>(resolve => { release = resolve; }));
    const sync = new SyncCoordinator(store, remote);
    const tap = sync.sync();
    while (state.uploads === 0) await new Promise<void>(resolve => setImmediate(resolve));
    const partner = sync.signal(3);
    release();
    await tap;
    state.revision = 3;
    await partner;
    assert.equal(state.snapshots, 3);
    assert.equal((await store.read()).snapshot?.cursor, 3);
  } finally { await db.close(); }
});

test('a signal after stop does nothing', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(1));
    const { state, remote } = service(2);
    const sync = new SyncCoordinator(store, remote);
    sync.stop();
    await sync.signal(2);
    assert.equal(state.snapshots, 0);
  } finally { await db.close(); }
});

test('a dismissed sync failure stays silent until the cause changes or a sync is asked for', async () => {
  const { createDismissedErrors } = await import('../src/sync/dismissedErrors');
  const errors = createDismissedErrors();
  assert.equal(errors.shows('Synchronization failed.'), true);
  errors.dismiss('Synchronization failed.');
  assert.equal(errors.shows('Synchronization failed.'), false, 'the next background retry repeats the same failure');
  assert.equal(errors.shows('Your session has expired.'), true, 'a different failure is new information');
  errors.dismiss(null);
  assert.equal(errors.shows('Synchronization failed.'), false, 'clearing an empty banner forgets nothing');
  errors.reset();
  assert.equal(errors.shows('Synchronization failed.'), true);
});
