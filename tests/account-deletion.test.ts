import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccountDeletionHandler, type DeletionAdmin } from '../supabase/functions/delete-account/handler';

const userId = '10000000-0000-4000-8000-000000000001';
const now = Date.parse('2026-11-30T12:00:00Z');
/** An unsigned token shaped like a Supabase access token; the fixture's Auth decides whether it verifies. */
function jwt(amr: unknown): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'ES256' })}.${part({ sub: userId, amr })}.signature`;
}
const signedIn = (secondsAgo: number) => jwt([{ method: 'otp', timestamp: Math.floor(now / 1000) - secondsAgo }]);
const fresh = signedIn(60);
function fixture(options: {
  unavailable?: boolean;
  authError?: boolean;
  missingUser?: boolean;
  cleanupCode?: string;
  deleteFailures?: number;
  throwAt?: 'auth' | 'cleanup' | 'delete';
} = {}) {
  const calls: unknown[][] = [];
  let deleteAttempts = 0;
  const admin: DeletionAdmin = {
    auth: {
      getUser: async token => {
        calls.push(['auth', token]);
        if (options.throwAt === 'auth') throw new Error('sensitive upstream details');
        return { data: { user: options.missingUser ? null : { id: userId } }, error: options.authError ? new Error('invalid JWT') : null };
      },
      admin: {
        deleteUser: async id => {
          calls.push(['delete', id]);
          if (options.throwAt === 'delete') throw new Error('sensitive upstream details');
          deleteAttempts++;
          return { error: deleteAttempts <= (options.deleteFailures ?? 0) ? new Error('admin unavailable') : null };
        },
      },
    },
    rpc: async (name, args) => {
      calls.push(['cleanup', name, args]);
      if (options.throwAt === 'cleanup') throw new Error('sensitive upstream details');
      return { error: options.cleanupCode ? { code: options.cleanupCode } : null };
    },
  };
  const handler = createAccountDeletionHandler({ now: () => now, createAdmin: () => {
    calls.push(['createAdmin']);
    return options.unavailable ? null : admin;
  } });
  return { handler, calls };
}

function request(body: unknown = { confirm: true }, authorization: string | null = `Bearer ${fresh}`) {
  return new Request('https://house-signal.invalid/functions/v1/delete-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorization === null ? {} : { Authorization: authorization }) },
    body: JSON.stringify(body),
  });
}

test('account deletion rejects non-POST requests before accessing Auth', async () => {
  const f = fixture();
  const response = await f.handler(new Request('https://house-signal.invalid/functions/v1/delete-account'));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'POST');
  assert.deepEqual(f.calls, []);
});

test('account deletion rejects missing or malformed bearer credentials without admin work', async () => {
  for (const header of [null, '', 'Basic credentials', 'Bearer', 'Bearer token extra']) {
    const f = fixture();
    assert.equal((await f.handler(request({ confirm: true }, header))).status, 401);
    assert.deepEqual(f.calls, []);
  }
});

test('account deletion requires an explicit boolean confirmation and valid JSON', async () => {
  for (const body of [null, {}, [], { confirm: false }, { confirm: 'true' }, { confirm: 1 }]) {
    const f = fixture();
    assert.equal((await f.handler(request(body))).status, 400);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  const response = await f.handler(new Request('https://house-signal.invalid/functions/v1/delete-account', {
    method: 'POST', headers: { Authorization: `Bearer ${fresh}` }, body: '{broken',
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(f.calls, []);
});

test('invalid or expired JWT and missing Auth user cannot reach cleanup or admin deletion', async () => {
  for (const options of [{ authError: true }, { missingUser: true }]) {
    const f = fixture(options);
    const response = await f.handler(request({ confirm: true }, 'Bearer not-a-valid-jwt'));
    assert.equal(response.status, 401);
    assert.deepEqual(f.calls, [['createAdmin'], ['auth', 'not-a-valid-jwt']]);
  }
});

test('verified Auth identity alone determines both cleanup and deletion, ignoring supplied userId', async () => {
  const f = fixture();
  const response = await f.handler(request({ confirm: true, userId: 'another-person', p_user_id: 'also-ignored' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true });
  assert.deepEqual(f.calls, [
    ['createAdmin'], ['auth', fresh],
    ['cleanup', 'hs_prepare_account_deletion', { p_user_id: userId }], ['delete', userId],
  ]);
});

test('owner household rule blocks Auth deletion with a reviewable outcome', async () => {
  const f = fixture({ cleanupCode: '22023' });
  const response = await f.handler(request());
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Delete your household/);
  assert.ok(!f.calls.some(call => call[0] === 'delete'));
});

test('other cleanup failures do not delete the Auth account or disclose database errors', async () => {
  const f = fixture({ cleanupCode: 'XX000' });
  const response = await f.handler(request());
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /could not be prepared/);
  assert.ok(!f.calls.some(call => call[0] === 'delete'));
});

test('partial admin failure remains explicit and a retry revalidates identity and repeats idempotent cleanup', async () => {
  const f = fixture({ deleteFailures: 1 });
  const first = await f.handler(request());
  assert.equal(first.status, 503);
  assert.match((await first.json()).error, /Shared access is stopped/);
  const retry = await f.handler(request());
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { deleted: true });
  assert.equal(f.calls.filter(call => call[0] === 'auth').length, 2);
  assert.deepEqual(f.calls.filter(call => call[0] === 'cleanup'), [
    ['cleanup', 'hs_prepare_account_deletion', { p_user_id: userId }],
    ['cleanup', 'hs_prepare_account_deletion', { p_user_id: userId }],
  ]);
  assert.deepEqual(f.calls.filter(call => call[0] === 'delete'), [['delete', userId], ['delete', userId]]);
});

test('missing service configuration has a controlled failure and does not access Auth', async () => {
  const f = fixture({ unavailable: true });
  assert.equal((await f.handler(request())).status, 503);
  assert.deepEqual(f.calls, [['createAdmin']]);
});

test('transport exceptions preserve partial-deletion status and never expose upstream details', async () => {
  for (const stage of ['auth', 'cleanup', 'delete'] as const) {
    const f = fixture({ throwAt: stage });
    const response = await f.handler(request());
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.doesNotMatch(body.error, /sensitive/);
    if (stage === 'delete') assert.match(body.error, /Shared access is stopped/);
    else assert.match(body.error, /could not be completed/);
  }
});

test('a sign-in older than ten minutes is refused with a re-authentication prompt before any cleanup', async () => {
  for (const token of [signedIn(601), signedIn(86_400), jwt(undefined), jwt([]), jwt([{ method: 'otp' }]), 'not.a-jwt.value', 'opaque']) {
    const f = fixture();
    const response = await f.handler(request({ confirm: true }, `Bearer ${token}`));
    assert.equal(response.status, 401, token);
    assert.deepEqual(await response.json(), { error: 'Sign in again to confirm account deletion.', code: 'reauthentication_required' });
    assert.deepEqual(f.calls, [['createAdmin'], ['auth', token]]);
  }
});

test('the newest sign-in on the session counts, up to and including the ten-minute boundary', async () => {
  const seconds = Math.floor(now / 1000);
  for (const token of [signedIn(600), jwt([{ method: 'otp', timestamp: seconds - 90_000 }, { method: 'otp', timestamp: seconds - 30 }])]) {
    const f = fixture();
    assert.equal((await f.handler(request({ confirm: true }, `Bearer ${token}`))).status, 200);
  }
});

test('an unverified token never reaches the sign-in age check', async () => {
  const f = fixture({ authError: true });
  const response = await f.handler(request({ confirm: true }, `Bearer ${signedIn(86_400)}`));
  assert.deepEqual(await response.json(), { error: 'Sign in again.' });
});
