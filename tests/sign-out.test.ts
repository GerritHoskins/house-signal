import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthApiError, AuthRetryableFetchError, AuthUnknownError, createClient } from '@supabase/supabase-js';
import { createSecureSessionStorage } from '../src/auth/secureStorage';
import { signOutLocally } from '../src/auth/signOut';

const authKey = 'sign-out-fixture';
const userId = '10000000-0000-4000-8000-000000000001';

async function fixture(fetch: typeof globalThis.fetch) {
  const values = new Map<string, string>();
  let generation = 0;
  let failedRemoval: string | null = null;
  const storage = createSecureSessionStorage({
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => {
      if (key === failedRemoval) throw new Error('Synthetic credential removal failure');
      values.delete(key);
    },
  }, () => `fixture-${++generation}`);
  await storage.setItem(authKey, JSON.stringify({
    access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token', token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, email: 'fixture@house-signal.invalid', aud: 'authenticated', role: 'authenticated',
      app_metadata: {}, user_metadata: {}, identities: [], created_at: '2026-11-07T00:00:00Z' },
  }));
  const client = createClient('https://house-signal.invalid', 'synthetic-public-key', {
    auth: { storage, storageKey: authKey, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
  assert.equal((await client.auth.getSession()).data.session?.user.id, userId);
  return { client, storage, values, failRemoval: (key: string) => { failedRemoval = key; } };
}

test('successful SDK local sign-out removes chunked credentials without an unconfirmed-server notice', async () => {
  let remoteCalls = 0;
  const f = await fixture(async (_input, init) => {
    remoteCalls++;
    assert.equal(init?.method, 'POST');
    return new Response(null, { status: 204 });
  });
  assert.deepEqual(await signOutLocally(f.client.auth), { serverSignOutUnconfirmed: false });
  assert.equal(remoteCalls, 1);
  assert.equal(f.values.size, 0);
  assert.equal((await f.client.auth.getSession()).data.session, null);
});

test('an offline SDK revoke failure is local success only after persisted credentials are gone', async t => {
  // The SDK logs a fetch exception. Keep this synthetic failure out of test output.
  t.mock.method(console, 'error', () => undefined);
  let remoteCalls = 0;
  const f = await fixture(async () => { remoteCalls++; throw new TypeError('Synthetic offline fetch failure'); });
  assert.deepEqual(await signOutLocally(f.client.auth), { serverSignOutUnconfirmed: true });
  assert.equal(remoteCalls, 1);
  assert.equal(f.values.size, 0);
  const checked = await f.client.auth.getSession();
  assert.equal(checked.error, null);
  assert.equal(checked.data.session, null);
});

test('a real SDK credential cleanup failure is not softened when the main session is already absent', async () => {
  const f = await fixture(async () => new Response(null, { status: 204 }));
  await f.storage.setItem(`${authKey}-user`, JSON.stringify({ user: { id: userId } }));
  const manifest = JSON.parse(f.values.get(`hs.${authKey}-user.manifest`)!);
  const remainingChunk = `hs.${authKey}-user.${manifest.generation}.0`;
  f.failRemoval(remainingChunk);
  await assert.rejects(signOutLocally(f.client.auth), /Synthetic credential removal failure/);
  assert.equal(await f.storage.getItem(authKey), null);
  assert.ok(f.values.has(remainingChunk));
  assert.ok(f.values.has(`hs.${authKey}-user.journal`));
});

test('a returned remote Auth error requires a clean null-session recheck', async () => {
  let checks = 0;
  const result = await signOutLocally({
    signOut: async options => { assert.deepEqual(options, { scope: 'local' }); return { error: new AuthApiError('Synthetic server failure', 500, 'unexpected_failure') }; },
    getSession: async () => { checks++; return { data: { session: null }, error: null }; },
  });
  assert.deepEqual(result, { serverSignOutUnconfirmed: true });
  assert.equal(checks, 1);
});

test('unknown returned failures are not hidden by an empty-session fallback', async () => {
  const failure = new AuthUnknownError('Synthetic cleanup failure', new Error('storage unavailable'));
  let checks = 0;
  await assert.rejects(signOutLocally({
    signOut: async () => ({ error: failure }),
    getSession: async () => { checks++; return { data: { session: null }, error: null }; },
  }), error => error === failure);
  assert.equal(checks, 0);
});

test('remaining sessions and failed session reads cannot produce a local-success result', async () => {
  const remote = new AuthRetryableFetchError('Synthetic offline error', 0);
  const readFailure = new Error('Synthetic secure-storage read failure');
  await assert.rejects(signOutLocally({
    signOut: async () => ({ error: remote }),
    getSession: async () => ({ data: { session: { user: { id: userId } } }, error: null }),
  }), /Local sign-out is incomplete/);
  await assert.rejects(signOutLocally({
    signOut: async () => ({ error: remote }),
    getSession: async () => ({ data: { session: null }, error: readFailure }),
  }), error => error === readFailure);
  await assert.rejects(signOutLocally({
    signOut: async () => ({ error: remote }),
    getSession: async () => { throw readFailure; },
  }), error => error === readFailure);
});
