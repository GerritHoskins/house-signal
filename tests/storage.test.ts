import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeStaleExports } from '../src/storage/exportFiles';
import { clearAllLocalData, LocalStore } from '../src/storage/localStore';
import { activity, ids, nodeDatabase, operation, snapshot } from './storage-helper';

const scope = { userId: ids.user, householdId: ids.household };

test('queued operations and snapshot survive closing and reopening a real SQLite database', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'house-signal-storage-'));
  const file = join(dir, 'test.sqlite');
  let db = nodeDatabase(file);
  try {
    let store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    await store.applySnapshot(snapshot());
    await db.close();
    db = nodeDatabase(file);
    store = await LocalStore.open(db, scope);
    const state = await store.read();
    assert.equal(state.outbox[0]?.operation.id, ids.operation);
    assert.equal(state.outbox[0]?.status, 'pending');
    assert.equal(state.snapshot?.cursor, 1);
    assert.equal(state.lastSyncedAt, snapshot().serverTime);
  } finally { await db.close(); await rm(dir, { recursive: true }); }
});

test('snapshot, cursor, and acknowledgement roll back together on interruption', async () => {
  let fail = false;
  const db = nodeDatabase(':memory:', sql => {
    if (fail && sql.startsWith('DELETE FROM hs_outbox WHERE')) throw new Error('simulated interruption');
  });
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    fail = true;
    await assert.rejects(store.applySnapshot(snapshot(2, [activity()]), [
      { operationId: ids.operation, status: 'accepted', revision: 2, reason: null },
    ]), /interruption/);
    const state = await store.read();
    assert.equal(state.snapshot?.cursor, 1);
    assert.equal(state.snapshot?.activities.length, 0);
    assert.equal(state.outbox.length, 1);
    fail = false;
    await store.applySnapshot(snapshot(2, [activity()]), [
      { operationId: ids.operation, status: 'accepted', revision: 2, reason: null },
    ]);
    assert.equal((await store.read()).outbox.length, 0);
  } finally { await db.close(); }
});

test('failed local persistence cannot acknowledge or leave an orphan pending report', async () => {
  const db = nodeDatabase(':memory:', sql => {
    if (sql.startsWith('INSERT INTO hs_outbox')) throw new Error('disk full');
  });
  try {
    const store = await LocalStore.open(db, scope);
    await assert.rejects(store.enqueue(operation()), /disk full/);
    assert.equal((await store.read()).outbox.length, 0);
  } finally { await db.close(); }
});

test('repeated local operation IDs are stable and payload reuse is rejected', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    await store.enqueue(operation());
    assert.equal((await store.read()).outbox.length, 1);
    const altered = operation();
    altered.payload.cardId = 'another-card';
    await assert.rejects(store.enqueue(altered), /different action/);
  } finally { await db.close(); }
});

test('account changes and sign-out fence late responses from restoring previous data', async () => {
  const db = nodeDatabase();
  try {
    const previous = await LocalStore.open(db, scope);
    const token = previous.captureToken();
    await previous.enqueue(operation());
    const other = await LocalStore.open(db, { ...scope, userId: ids.other });
    assert.equal((await other.read()).outbox.length, 0);
    assert.equal(await previous.applySnapshot(snapshot(), [], token), false);
    await assert.rejects(previous.enqueue(operation()), /session has changed/);
    const current = await LocalStore.open(db, scope);
    const currentToken = current.captureToken();
    await current.applySnapshot(snapshot());
    await clearAllLocalData(db);
    assert.equal(await current.applySnapshot(snapshot(), [], currentToken), false);
    assert.equal((await current.read()).snapshot, null);
    assert.equal((await db.getFirst<{ scope: string }>('SELECT scope FROM hs_meta WHERE id=1'))?.scope, '');
  } finally { await db.close(); }
});

test('revocation removes shared history, rejects queued actions, and fences prior responses', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    const token = store.captureToken();
    await store.markRevoked();
    assert.equal(await store.applySnapshot(snapshot(2), [], token), false);
    const state = await store.read();
    assert.equal(state.accessRevoked, true);
    assert.equal(state.snapshot, null);
    assert.equal(state.outbox[0]?.status, 'rejected');
    await assert.rejects(store.enqueue(operation('new-operation')), /access was removed/);
  } finally { await db.close(); }
});

test('snapshots reject unauthorized scope and never roll back to an older cursor', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot(4));
    assert.equal(await store.applySnapshot(snapshot(3)), false);
    await assert.rejects(store.applySnapshot({ ...snapshot(5), members: [] }), /authorize/);
    assert.equal((await store.read()).snapshot?.cursor, 4);
  } finally { await db.close(); }
});

test('a disposed synchronization request rolls back a snapshot already being applied', async () => {
  let active = true;
  const db = nodeDatabase(':memory:', sql => {
    if (sql.startsWith('INSERT INTO hs_snapshot')) active = false;
  });
  try {
    const store = await LocalStore.open(db, scope);
    assert.equal(await store.applySnapshot(snapshot(), [], store.captureToken(), () => active), false);
    assert.equal((await store.read()).snapshot, null);
  } finally { await db.close(); }
});

test('a disposed revocation response cannot erase a still-active session', async () => {
  let active = true;
  let interrupt = false;
  const db = nodeDatabase(':memory:', sql => {
    if (interrupt && sql.startsWith('UPDATE hs_outbox SET status=')) active = false;
  });
  try {
    const store = await LocalStore.open(db, scope);
    await store.applySnapshot(snapshot());
    await store.enqueue(operation());
    interrupt = true;
    await store.markRevoked('Late response', store.captureToken(), () => active);
    const state = await store.read();
    assert.equal(state.accessRevoked, false);
    assert.equal(state.snapshot?.cursor, 1);
    assert.equal(state.outbox[0]?.status, 'pending');
  } finally { await db.close(); }
});

test('newer local schemas are refused without downgrading or deleting queued reports', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    await store.enqueue(operation());
    await db.exec('PRAGMA user_version=2');
    await assert.rejects(LocalStore.open(db, scope), /newer app/);
    assert.equal((await store.read()).outbox.length, 1);
    assert.equal((await db.getFirst<{ user_version: number }>('PRAGMA user_version'))?.user_version, 2);
  } finally { await db.close(); }
});

test('every wipe leaves no household text in the database file or its write-ahead log', async () => {
  const marker = 'MARKER-HOUSEHOLD-7731';
  const marked = { ...snapshot(), household: { ...snapshot().household, name: marker } };
  const wipes: Record<string, (db: ReturnType<typeof nodeDatabase>, store: LocalStore) => Promise<unknown>> = {
    'sign-out': db => clearAllLocalData(db),
    'leaving the household': (_db, store) => store.clear(),
    'ended access': (_db, store) => store.markRevoked(),
    'another account': db => LocalStore.open(db, { userId: ids.other, householdId: ids.household }),
  };
  for (const [name, wipe] of Object.entries(wipes)) {
    const dir = await mkdtemp(join(tmpdir(), 'house-signal-wipe-'));
    const file = join(dir, 'test.sqlite');
    const db = nodeDatabase(file);
    try {
      await db.exec('PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;');
      const store = await LocalStore.open(db, scope);
      await store.applySnapshot(marked);
      assert.ok((await readFile(`${file}-wal`)).includes(marker), `${name}: the log holds the household before the wipe`);
      await wipe(db, store);
      const log = await readFile(`${file}-wal`).catch(() => Buffer.alloc(0));
      assert.equal(log.length, 0, `${name}: the log is truncated`);
      assert.ok(!(await readFile(file)).includes(marker), `${name}: the database file holds no household text`);
    } finally { await db.close(); await rm(dir, { recursive: true }); }
  }
});

test('a wipe still succeeds when the log cannot be truncated', async () => {
  const db = nodeDatabase(':memory:', sql => { if (/wal_checkpoint/i.test(sql)) throw new Error('database is locked'); });
  const store = await LocalStore.open(db, scope);
  await store.applySnapshot(snapshot());
  await clearAllLocalData(db);
  assert.equal(await db.getFirst('SELECT 1 FROM hs_snapshot'), null);
  await db.close();
});

test('only leftover export files are removed at launch, and one failure does not stop the rest', () => {
  const removed: string[] = [];
  const entry = (name: string, fail = false) => ({ name, delete: () => { if (fail) throw new Error('busy'); removed.push(name); } });
  const count = removeStaleExports([
    entry('house-signal-export-0f8fad5b-d9cb-469f-a165-70867728950e.json'), entry('house-signal-export-locked.json', true),
    entry('house-signal-export-second.json'), entry('house-signal.sqlite'), entry('export.json'), entry('house-signal-export-folder'),
  ]);
  assert.equal(count, 2);
  assert.deepEqual(removed, ['house-signal-export-0f8fad5b-d9cb-469f-a165-70867728950e.json', 'house-signal-export-second.json']);
});

test('sync state reads the cursor and pending operations without parsing the saved snapshot', async () => {
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, scope);
    assert.deepEqual(await store.syncState(), { cursor: null, accessRevoked: false, pending: [] });
    await store.applySnapshot(snapshot(4));
    await store.enqueue(operation());
    await store.enqueue(operation('40000000-0000-4000-8000-000000000002'));
    await store.applySnapshot(snapshot(4), [{ operationId: ids.operation, status: 'rejected', revision: null, reason: 'No' }]);
    await db.run("UPDATE hs_snapshot SET body='not json'");
    const state = await store.syncState();
    assert.equal(state.cursor, 4);
    assert.deepEqual(state.pending.map(op => op.id), ['40000000-0000-4000-8000-000000000002']);
    await store.markRevoked();
    assert.deepEqual(await store.syncState(), { cursor: null, accessRevoked: true, pending: [] });
  } finally { await db.close(); }
});

test('a damaged saved snapshot is dropped so the next sync fetches a whole copy', async () => {
  for (const body of ['not json', '{"household":{}}', JSON.stringify({ ...snapshot(3), cards: [{ id: 5 }] })]) {
    const db = nodeDatabase();
    try {
      const store = await LocalStore.open(db, scope);
      await store.enqueue(operation()); await store.applySnapshot(snapshot(3));
      await db.run('UPDATE hs_snapshot SET body=? WHERE id=1', [body]);
      const state = await store.read();
      assert.equal(state.snapshot, null); assert.equal(state.lastSyncedAt, null);
      assert.equal(state.outbox.length, 1, 'queued work is kept');
      assert.equal((await store.syncState()).cursor, null, 'the next sync asks for everything');
      assert.equal(await store.applySnapshot(snapshot(3)), true);
      assert.equal((await store.read()).snapshot?.cursor, 3);
    } finally { await db.close(); }
  }
});
test('an unreadable queued change is set aside as rejected and the rest stay usable', async () => {
  const second = '40000000-0000-4000-8000-000000000002';
  for (const damage of ['{"id":1}', 'not json']) {
    const db = nodeDatabase();
    try {
      const store = await LocalStore.open(db, scope);
      await store.enqueue(operation()); await store.enqueue(operation(second));
      await db.run('UPDATE hs_outbox SET operation=? WHERE operation_id=?', [damage, ids.operation]);
      assert.deepEqual((await store.syncState()).pending.map(item => item.id), [second]);
      assert.deepEqual((await store.read()).outbox.map(entry => entry.operation.id), [second]);
      const row = await db.getFirst<{ status: string; error: string }>('SELECT status,error FROM hs_outbox WHERE operation_id=?', [ids.operation]);
      assert.equal(row?.status, 'rejected'); assert.match(row?.error ?? '', /could not be read/);
    } finally { await db.close(); }
  }
});
