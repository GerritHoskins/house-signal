import assert from 'node:assert/strict';
import test from 'node:test';
import { createSecureSessionStorage, type SecureDriver } from '../src/auth/secureStorage';
import { resetDamagedSession, SessionResetError } from '../src/auth/resetSession';

const authKey = 'sb-project-auth-token';
const userId = '10000000-0000-4000-8000-000000000001';

async function fixture() {
  const values = new Map<string, string>();
  let generation = 0;
  let failedRemoval: string | null = null;
  let databaseClears = 0;
  let finished = 0;
  const driver: SecureDriver = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => {
      if (key === failedRemoval) throw new Error('native deletion unavailable');
      values.delete(key);
    },
  };
  const restartStorage = () => createSecureSessionStorage(driver, () => `generation-${++generation}`);
  const storage = restartStorage();
  await storage.setItem(authKey, 'credential'.repeat(120));
  await storage.setItem(`${authKey}-user`, JSON.stringify({ user: { id: userId } }));
  await storage.setItem(`${authKey}-code-verifier`, 'code-verifier');
  await storage.setItem('active-person', JSON.stringify({ userId, email: 'test@house-signal.invalid' }));
  await storage.setItem(`household.${userId}`, '20000000-0000-4000-8000-000000000001');
  const options = {
    storage, authKey,
    clearLocalData: async () => { databaseClears++; },
    finishSupabaseSignOut: async () => {
      // Model the Supabase sign-out implementation reading its storage first.
      assert.equal(await storage.getItem(authKey), null);
      assert.equal(await storage.getItem(`${authKey}-user`), null);
      assert.equal(await storage.getItem(`${authKey}-code-verifier`), null);
      finished++;
    },
  };
  const partKey = (key: string, index = 0) => {
    const manifest = JSON.parse(values.get(`hs.${key}.manifest`)!);
    return `hs.${key}.${manifest.generation}.${index}`;
  };
  return { values, storage, options, partKey, restartStorage,
    failRemoval: (key: string | null) => { failedRemoval = key; },
    counts: () => ({ databaseClears, finished }),
  };
}

test('damaged auth chunks can be erased without reading credentials before Supabase sign-out', async () => {
  const f = await fixture();
  f.values.delete(f.partKey(authKey, 1));
  await assert.rejects(f.storage.getItem(authKey), /incomplete/);
  const reads: string[] = [];
  const storage: SecureDriver = {
    ...f.storage,
    getItem: async key => { reads.push(key); return f.storage.getItem(key); },
  };
  await resetDamagedSession({ ...f.options, storage });
  assert.deepEqual(reads, ['active-person']);
  assert.deepEqual(f.counts(), { databaseClears: 1, finished: 1 });
  assert.equal(f.values.size, 0);
});

test('native credential removal failure is explicit, other cleanup proceeds, and retry succeeds', async () => {
  const f = await fixture();
  f.failRemoval(f.partKey(authKey, 1));
  await assert.rejects(resetDamagedSession(f.options), error => {
    assert.ok(error instanceof SessionResetError);
    assert.equal(error.failures[0]?.step, 'authentication credentials');
    return true;
  });
  assert.deepEqual(f.counts(), { databaseClears: 1, finished: 0 });
  assert.equal(await f.storage.getItem('active-person'), null);
  assert.equal(await f.storage.getItem(`household.${userId}`), null);
  assert.ok(f.values.has(`hs.${authKey}.journal`));
  f.failRemoval(null);
  await resetDamagedSession({ ...f.options, storage: f.restartStorage() });
  assert.deepEqual(f.counts(), { databaseClears: 2, finished: 1 });
  assert.equal(f.values.size, 0);
});

test('failed household cleanup retains identity sources for retry after restart', async () => {
  const f = await fixture();
  f.failRemoval(f.partKey(`household.${userId}`));
  await assert.rejects(resetDamagedSession(f.options), SessionResetError);
  assert.deepEqual(f.counts(), { databaseClears: 0, finished: 0 });
  assert.notEqual(await f.storage.getItem('active-person'), null);
  f.failRemoval(null);
  await resetDamagedSession({ ...f.options, storage: f.restartStorage() });
  assert.deepEqual(f.counts(), { databaseClears: 1, finished: 1 });
  assert.equal(f.values.size, 0);
});

test('a known SQLite account identifier permits cleanup when active-person chunks are damaged', async () => {
  const f = await fixture();
  f.values.delete(f.partKey('active-person'));
  await assert.rejects(f.storage.getItem('active-person'), /incomplete/);
  await resetDamagedSession({ ...f.options, knownUserId: userId });
  assert.equal(f.values.size, 0);
  assert.deepEqual(f.counts(), { databaseClears: 1, finished: 1 });
});

test('unrecoverable identity prevents a false success and preserves SQLite for caller recovery', async () => {
  const f = await fixture();
  f.values.delete(f.partKey('active-person'));
  await assert.rejects(resetDamagedSession(f.options), SessionResetError);
  assert.deepEqual(f.counts(), { databaseClears: 0, finished: 0 });
  assert.equal(await f.storage.getItem(authKey), null);
  await resetDamagedSession({ ...f.options, knownUserId: userId });
  assert.equal(f.values.size, 0);
});

test('independent secure and SQLite cleanup failures are accumulated and never finalize sign-out', async () => {
  const f = await fixture();
  f.failRemoval(f.partKey(`${authKey}-user`));
  await assert.rejects(resetDamagedSession({
    ...f.options,
    clearLocalData: async () => { throw new Error('SQLite unavailable'); },
  }), error => {
    assert.ok(error instanceof SessionResetError);
    assert.deepEqual(error.failures.map(failure => failure.step), ['authentication user', 'local household records']);
    return true;
  });
  assert.equal(f.counts().finished, 0);
});

test('Supabase finalization failure is reported even after local data was erased', async () => {
  const f = await fixture();
  await assert.rejects(resetDamagedSession({
    ...f.options,
    finishSupabaseSignOut: async () => { throw new Error('client cleanup unavailable'); },
  }), error => {
    assert.ok(error instanceof SessionResetError);
    assert.equal(error.failures[0]?.step, 'authentication sign-out');
    return true;
  });
  assert.equal(f.values.size, 0);
  await resetDamagedSession(f.options);
  assert.equal(f.counts().finished, 1);
});
