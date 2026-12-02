import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecureSessionStorage, type SecureDriver } from '../src/auth/secureStorage';

function fixture(nativeUtf8 = false) {
  const values = new Map<string, string>();
  let sequence = 0;
  let failure: string | null = null;
  const calls = { reads: 0, writes: 0 };
  const driver: SecureDriver = {
    getItem: async key => { calls.reads++; return values.get(key) ?? null; },
    setItem: async (key, value) => {
      calls.writes++;
      if (key.includes(failure ?? '\u0000')) throw new Error('storage unavailable');
      values.set(key, nativeUtf8 ? Buffer.from(value, 'utf8').toString('utf8') : value);
    },
    removeItem: async key => { calls.writes++; values.delete(key); },
  };
  /** A new wrapper over the same stored values models the next app launch. */
  const restart = () => createSecureSessionStorage(driver, () => `generation-${++sequence}`);
  return { values, driver, calls, restart, storage: restart(), fail: (key: string) => { failure = key; } };
}

/** A stopped driver models process death: no catch/finally cleanup can reach storage. */
function crashFixture() {
  const values = new Map<string, string>();
  let sequence = 0;
  let stopped = false;
  let crash: { method: 'set' | 'remove'; key: string } | null = null;
  let removeFailure: string | null = null;
  const available = () => { if (stopped) throw new Error('device stopped'); };
  const interrupt = (method: 'set' | 'remove', key: string) => {
    if (crash?.method === method && crash.key === key) {
      stopped = true;
      throw new Error('device stopped');
    }
  };
  const driver: SecureDriver = {
    getItem: async key => { available(); return values.get(key) ?? null; },
    setItem: async (key, value) => { available(); values.set(key, value); interrupt('set', key); },
    removeItem: async key => {
      available();
      if (removeFailure === key) throw new Error('secure deletion unavailable');
      values.delete(key);
      interrupt('remove', key);
    },
  };
  const create = () => createSecureSessionStorage(driver, () => `generation-${++sequence}`);
  return {
    values, storage: create(),
    crashAfter: (method: 'set' | 'remove', key: string) => { crash = { method, key }; },
    failRemoval: (key: string | null) => { removeFailure = key; },
    restart: () => { stopped = false; crash = null; return create(); },
  };
}

test('large sessions round trip without exceeding secure-store chunk bounds and sign-out erases chunks', async () => {
  const f = fixture();
  const session = JSON.stringify({ access_token: 'x'.repeat(5000), name: '🌱'.repeat(600) });
  await f.storage.setItem('sb-session', session);
  assert.equal(await f.storage.getItem('sb-session'), session);
  assert.ok([...f.values.values()].every(value => Buffer.byteLength(value) <= 1600));
  await f.storage.removeItem('sb-session');
  assert.equal(await f.storage.getItem('sb-session'), null);
  assert.equal(f.values.size, 0);
});

test('emoji spanning a chunk boundary survive separate native UTF-8 encoding of every chunk', async () => {
  const f = fixture(true);
  // The first emoji starts at UTF-16 index 399, where a naive 400-unit slice cuts its pair.
  const session = 'x'.repeat(399) + '🌱'.repeat(600) + ' household';
  await f.storage.setItem('sb-session', session);
  assert.equal(await f.storage.getItem('sb-session'), session);
  assert.ok([...f.values.values()].every(value => Buffer.byteLength(value, 'utf8') <= 1600));
  assert.ok([...f.values.values()].every(value => !value.includes('\ufffd')));
  await f.storage.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('empty values remain a single readable chunk after codepoint-safe splitting', async () => {
  const f = fixture(true);
  await f.storage.setItem('sb-session', '');
  assert.equal(await f.storage.getItem('sb-session'), '');
  assert.equal(f.values.size, 2);
});

test('failed replacement does not expose partial credentials or lose the previous session', async () => {
  const f = fixture();
  await f.storage.setItem('sb-session', 'previous');
  f.fail('generation-2.1');
  await assert.rejects(f.storage.setItem('sb-session', 'n'.repeat(1000)), /storage unavailable/);
  assert.equal(await f.storage.getItem('sb-session'), 'previous');
  assert.ok([...f.values.keys()].every(key => !key.includes('generation-2')));
});

test('missing credentials fail explicitly instead of silently using a truncated token', async () => {
  const f = fixture();
  await f.storage.setItem('sb-session', 'x'.repeat(1000));
  f.values.delete('hs.sb-session.generation-1.1');
  await assert.rejects(f.storage.getItem('sb-session'), /incomplete/);
});

test('a relaunch that saves the same values performs no secure-store writes', async () => {
  const f = fixture();
  const session = JSON.stringify({ access_token: 'x'.repeat(1500) });
  await f.storage.setItem('sb-session', session);
  await f.storage.setItem('active-person', '{"userId":"u1","email":"a@example.com"}');
  await f.storage.setItem('household.u1', 'h1');
  const stored = new Map(f.values);
  const relaunched = f.restart();
  f.calls.writes = 0;
  assert.equal(await relaunched.getItem('sb-session'), session);
  await relaunched.setItem('active-person', '{"userId":"u1","email":"a@example.com"}');
  assert.equal(await relaunched.getItem('household.u1'), 'h1');
  await relaunched.setItem('household.u1', 'h1');
  assert.equal(f.calls.writes, 0);
  assert.deepEqual(f.values, stored);
});

test('a value is read from the keystore once, and again only after it changes', async () => {
  const f = fixture();
  await f.storage.setItem('sb-session', 'x'.repeat(1000));
  const relaunched = f.restart();
  assert.equal(await relaunched.getItem('sb-session'), 'x'.repeat(1000));
  f.calls.reads = 0;
  assert.equal(await relaunched.getItem('sb-session'), 'x'.repeat(1000));
  assert.equal(f.calls.reads, 0);
  await relaunched.setItem('sb-session', 'changed');
  assert.equal(await relaunched.getItem('sb-session'), 'changed');
  f.calls.reads = 0;
  assert.equal(await relaunched.getItem('sb-session'), 'changed');
  assert.equal(f.calls.reads, 0);
  await relaunched.removeItem('sb-session');
  assert.equal(await relaunched.getItem('sb-session'), null);
  assert.equal(f.values.size, 0);
});

test('saving an unchanged value still finishes an interrupted cleanup', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'previous'.repeat(200));
  f.crashAfter('set', 'hs.sb-session.manifest');
  await assert.rejects(f.storage.setItem('sb-session', 'next'), /cleanup is pending/);
  const restarted = f.restart();
  await restarted.setItem('sb-session', 'next');
  assert.equal(await restarted.getItem('sb-session'), 'next');
  assert.equal(f.values.size, 2, 'the journal and the orphaned generation are gone');
});

test('saving the value an incomplete session should hold repairs it', async () => {
  const f = fixture();
  await f.storage.setItem('sb-session', 'x'.repeat(1000));
  f.values.delete('hs.sb-session.generation-1.1');
  const relaunched = f.restart();
  await relaunched.setItem('sb-session', 'x'.repeat(1000));
  assert.equal(await f.restart().getItem('sb-session'), 'x'.repeat(1000));
});

test('a failed write is not remembered as the saved value', async () => {
  const f = fixture();
  await f.storage.setItem('sb-session', 'previous');
  f.fail('generation-2.0');
  await assert.rejects(f.storage.setItem('sb-session', 'next'), /storage unavailable/);
  assert.equal(await f.storage.getItem('sb-session'), 'previous');
  f.fail('\u0001');
  await f.storage.setItem('sb-session', 'next');
  assert.equal(await f.restart().getItem('sb-session'), 'next');
});

test('concurrent updates are serialized and obsolete chunks are removed', async () => {
  const f = fixture();
  await Promise.all([f.storage.setItem('sb-session', 'first'.repeat(300)), f.storage.setItem('sb-session', 'second')]);
  assert.equal(await f.storage.getItem('sb-session'), 'second');
  assert.equal(f.values.size, 2);
});

test('sign-out after a crash before the first manifest removes otherwise unreachable credential chunks', async () => {
  const f = crashFixture();
  f.crashAfter('set', 'hs.sb-session.generation-1.0');
  await assert.rejects(f.storage.setItem('sb-session', 'initial'.repeat(200)), /cleanup is pending/);
  assert.ok(f.values.has('hs.sb-session.journal'));
  const restarted = f.restart();
  assert.equal(await restarted.getItem('sb-session'), null);
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('reads retain the previous committed session after an interrupted replacement; sign-out erases both generations', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'previous');
  f.crashAfter('set', 'hs.sb-session.generation-2.1');
  await assert.rejects(f.storage.setItem('sb-session', 'next'.repeat(300)), /cleanup is pending/);
  const restarted = f.restart();
  const countBeforeRead = f.values.size;
  assert.equal(await restarted.getItem('sb-session'), 'previous');
  assert.equal(f.values.size, countBeforeRead, 'reads do not mutate the recovery journal');
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('a crash after the manifest swap preserves the new session and next write removes orphaned generations', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'previous'.repeat(200));
  f.crashAfter('set', 'hs.sb-session.manifest');
  await assert.rejects(f.storage.setItem('sb-session', 'next'), /cleanup is pending/);
  const restarted = f.restart();
  assert.equal(await restarted.getItem('sb-session'), 'next');
  assert.ok([...f.values.keys()].some(key => key.includes('generation-1')));
  await restarted.setItem('sb-session', 'third');
  assert.equal(await restarted.getItem('sb-session'), 'third');
  assert.deepEqual([...f.values.keys()].sort(), ['hs.sb-session.generation-3.0', 'hs.sb-session.manifest']);
});

test('interrupted obsolete-chunk cleanup resumes after restart without removing active credentials', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'previous'.repeat(200));
  f.crashAfter('remove', 'hs.sb-session.generation-1.0');
  await assert.rejects(f.storage.setItem('sb-session', 'next'), /device stopped/);
  const restarted = f.restart();
  assert.equal(await restarted.getItem('sb-session'), 'next');
  assert.ok(f.values.has('hs.sb-session.generation-1.1'));
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('interrupted sign-out retains a deletion journal after removing its manifest', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'credential'.repeat(150));
  f.crashAfter('remove', 'hs.sb-session.manifest');
  await assert.rejects(f.storage.removeItem('sb-session'), /device stopped/);
  const restarted = f.restart();
  assert.equal(await restarted.getItem('sb-session'), null);
  assert.ok(f.values.has('hs.sb-session.journal'));
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('cleanup failures remain explicit and recoverable across repeated sign-out attempts', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'credential'.repeat(150));
  f.failRemoval('hs.sb-session.generation-1.1');
  await assert.rejects(f.storage.removeItem('sb-session'), /secure deletion unavailable/);
  assert.ok(f.values.has('hs.sb-session.journal'));
  const restarted = f.restart();
  await assert.rejects(restarted.removeItem('sb-session'), /secure deletion unavailable/);
  assert.ok(f.values.has('hs.sb-session.journal'));
  f.failRemoval(null);
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});

test('interruption before removal of the journal remains recoverable after all chunks are gone', async () => {
  const f = crashFixture();
  await f.storage.setItem('sb-session', 'credential');
  f.failRemoval('hs.sb-session.journal');
  await assert.rejects(f.storage.removeItem('sb-session'), /secure deletion unavailable/);
  assert.deepEqual([...f.values.keys()], ['hs.sb-session.journal']);
  const restarted = f.restart();
  f.failRemoval(null);
  await restarted.setItem('sb-session', 'replacement');
  assert.equal(await restarted.getItem('sb-session'), 'replacement');
  await restarted.removeItem('sb-session');
  assert.equal(f.values.size, 0);
});
