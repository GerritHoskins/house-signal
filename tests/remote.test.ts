import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remoteError } from '../src/remote/supabaseRemote';
import { SyncError } from '../src/sync/coordinator';

test('an unauthenticated permission failure requests sign-in instead of erasing queued reports', () => {
  const failure = remoteError({ code: '42501', status: 401, message: 'permission denied' });
  assert.ok(failure instanceof SyncError);
  assert.equal(failure.kind, 'unauthorized');
  assert.equal(remoteError({ code: 'PGRST303', status: 401, message: 'expired JWT' }).kind, 'unauthorized');
});

test('authenticated membership removal is distinguished from transient connectivity failure', () => {
  assert.equal(remoteError({ code: '42501', status: 403, message: 'membership ended' }).kind, 'revoked');
  assert.equal(remoteError({ status: 0, message: 'Failed to fetch' }).kind, 'network');
});

test('backend failures remain visible instead of claiming the phone is offline', () => {
  assert.equal(remoteError({ code: 'PGRST202', status: 404, message: 'Missing RPC' }).kind, 'server');
  assert.equal(remoteError({ status: 500, message: 'Service error' }).kind, 'server');
  assert.equal(remoteError({ status: 429, message: 'Rate limited' }).kind, 'server');
});
