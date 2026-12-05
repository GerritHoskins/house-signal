import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalStore } from '../src/storage/localStore';
import { SyncCoordinator, SyncError, type SyncStatus } from '../src/sync/coordinator';
import { ids, nodeDatabase, operation, snapshot } from './storage-helper';

const scope = { userId: ids.user, householdId: ids.household };
const second = '40000000-0000-4000-8000-000000000002';

test('access that ends during an upload clears shared data and asks the server for nothing more', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    await store.enqueue(operation(second));
    const uploads: string[] = [], statuses: [SyncStatus, string?][] = [];
    let pulls = 0, changes = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => { pulls++; return snapshot(); },
      apply: async sent => {
        uploads.push(sent.id);
        if (sent.id === second) throw new SyncError('revoked', 'You were removed from this household.');
        return { status: 'accepted', operationId: sent.id, reason: null, revision: 2 };
      },
    }, { onStatus: (status, detail) => statuses.push([status, detail]), onChange: () => { changes++; } });
    await sync.sync();
    assert.deepEqual(uploads, [ids.operation, second]);
    assert.equal(pulls, 1, 'the accepted upload is not reconciled once access has ended');
    assert.deepEqual(statuses.at(-1), ['revoked', 'You were removed from this household.']);
    const state = await store.read();
    assert.equal(state.snapshot, null);
    assert.equal(state.accessRevoked, true);
    assert.deepEqual(state.outbox.map(entry => entry.status), ['rejected', 'rejected']);
    assert.equal(changes, 2, 'the first pull and the cleared copy are both announced');
    await sync.sync();
    assert.equal(pulls, 1); assert.equal(statuses.filter(([status]) => status === 'revoked').length, 1);
  } finally { await db.close(); }
});

test('an acknowledgement for a different change is an error and the change stays queued', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    await store.enqueue(operation(second));
    const uploads: string[] = [], statuses: [SyncStatus, string?][] = [];
    let pulls = 0;
    const sync = new SyncCoordinator(store, {
      pull: async () => { pulls++; return snapshot(); },
      apply: async sent => { uploads.push(sent.id); return { status: 'accepted', operationId: second, reason: null, revision: 2 }; },
    }, { onStatus: (status, detail) => statuses.push([status, detail]) });
    await sync.sync();
    assert.deepEqual(uploads, [ids.operation], 'later changes wait behind the one that failed');
    assert.equal(pulls, 1, 'nothing was accepted, so nothing is reconciled');
    assert.deepEqual(statuses.at(-1), ['error', 'The server acknowledged a different operation.']);
    const state = await store.read();
    assert.equal(state.snapshot?.household.id, ids.household);
    assert.deepEqual(state.outbox.map(entry => entry.status), ['pending', 'pending']);
  } finally { await db.close(); }
});
