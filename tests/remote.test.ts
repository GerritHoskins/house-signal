import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authError, createRemote, remoteError } from '../src/remote/supabaseRemote';
import { SyncCoordinator, SyncError, type SyncStatus } from '../src/sync/coordinator';
import { LocalStore } from '../src/storage/localStore';
import type { Operation, OperationResult } from '../src/domain/types';
import { activity, ids, nodeDatabase, operation, snapshot } from './storage-helper';

interface RpcResult { data: unknown; error: { message: string; code?: string } | null; status: number }
type RpcQuery = PromiseLike<RpcResult> & { abortSignal(signal: AbortSignal): RpcQuery };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function rpcClient(handler: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<RpcResult>) {
  return { rpc: (name: string, args: Record<string, unknown>) => {
    let signal = new AbortController().signal;
    const query: RpcQuery = {
      abortSignal: next => { signal = next; return query; },
      then: (fulfilled, rejected) => Promise.resolve().then(() => handler(name, args, signal)).then(fulfilled, rejected),
    };
    return query;
  } } as unknown as SupabaseClient;
}
const ok = (data: unknown): RpcResult => ({ data, error: null, status: 200 });
const networkTimeout = (error: unknown) => error instanceof SyncError && error.kind === 'network' && /timed out/.test(error.message);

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

test('successful pull and apply settle normally and cancel their deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals: AbortSignal[] = [];
  const report = operation();
  const receipt: OperationResult = { operationId: report.id, status: 'accepted', revision: 2, reason: null };
  const remote = createRemote(rpcClient(async (name, args, signal) => {
    signals.push(signal);
    if (name === 'hs_snapshot') {
      assert.deepEqual(args, { p_household_id: ids.household, p_cursor: 0 });
      return ok(snapshot());
    }
    assert.deepEqual(args, { p_operation: report });
    return ok(receipt);
  }));
  assert.deepEqual(await remote.pull(ids.household, 0), snapshot());
  assert.deepEqual(await remote.apply(report), receipt);
  t.mock.timers.tick(40_000);
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => !signal.aborted));
});

test('a request that ignores abort times out and its late response cannot replace a fresh result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = deferred<RpcResult>();
  const started = deferred<AbortSignal>();
  let calls = 0;
  const remote = createRemote(rpcClient(async (_name, _args, signal) => {
    if (++calls === 1) { started.resolve(signal); return hung.promise; }
    return ok(snapshot(3));
  }));
  const first = remote.pull(ids.household, 0);
  const failed = assert.rejects(first, networkTimeout);
  const signal = await started.promise;
  let settled = false;
  void first.then(() => { settled = true; }, () => { settled = true; });
  t.mock.timers.tick(19_999);
  await Promise.resolve();
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await failed;
  assert.equal(signal.aborted, true);
  assert.deepEqual(await remote.pull(ids.household, 0), snapshot(3));
  hung.resolve(ok(snapshot(2)));
  await new Promise<void>(resolve => setImmediate(resolve));
  await assert.rejects(first, networkTimeout);
  assert.equal(calls, 2);
});

test('a late native rejection after timeout is consumed without an unhandled rejection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = deferred<RpcResult>();
  const started = deferred<AbortSignal>();
  const remote = createRemote(rpcClient(async (_name, _args, signal) => { started.resolve(signal); return hung.promise; }));
  const pending = remote.apply(operation());
  const failed = assert.rejects(pending, networkTimeout);
  const signal = await started.promise;
  t.mock.timers.tick(20_000);
  await failed;
  assert.equal(signal.aborted, true);
  hung.reject(new Error('Late native network failure'));
  await new Promise<void>(resolve => setImmediate(resolve));
  // The test runner also fails on any unhandled rejection after this test.
  await assert.rejects(pending, networkTimeout);
});

test('a timed-out accepted upload releases the sync flight and retries the durable operation exactly once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const db = nodeDatabase();
  try {
    const store = await LocalStore.open(db, { userId: ids.user, householdId: ids.household });
    const report = operation();
    await store.enqueue(report);
    const accepted = new Map<string, OperationResult>();
    const submitted: Operation[] = [];
    const lostResponse = deferred<RpcResult>();
    const firstAccepted = deferred<AbortSignal>();
    const remote = createRemote(rpcClient(async (name, args, signal) => {
      if (name === 'hs_snapshot') return ok(accepted.size ? snapshot(2, [activity()]) : snapshot());
      const op = args.p_operation as Operation;
      submitted.push(structuredClone(op));
      const receipt = accepted.get(op.id) ?? { operationId: op.id, status: 'accepted', revision: 2, reason: null };
      accepted.set(op.id, receipt);
      if (submitted.length === 1) { firstAccepted.resolve(signal); return lostResponse.promise; }
      return ok(receipt);
    }));
    const statuses: SyncStatus[] = [];
    const sync = new SyncCoordinator(store, remote, { onStatus: status => statuses.push(status) });
    const first = sync.sync();
    const signal = await firstAccepted.promise;
    t.mock.timers.tick(20_000);
    await first;
    assert.equal(signal.aborted, true);
    assert.equal(statuses.at(-1), 'offline');
    assert.equal((await store.read()).outbox[0]?.status, 'pending');
    assert.equal((await store.read()).snapshot?.cursor, 1);
    await sync.sync();
    assert.equal(statuses.at(-1), 'idle');
    assert.equal(accepted.size, 1);
    assert.deepEqual(submitted, [report, report]);
    const state = await store.read();
    assert.equal(state.outbox.length, 0);
    assert.equal(state.snapshot?.activities.length, 1);
    assert.equal(state.snapshot?.cursor, 2);
    lostResponse.resolve(ok(accepted.get(report.id)!));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(await store.read(), state);
  } finally { await db.close(); }
});

test('infrastructure text never becomes the message people read', () => {
  const expired = remoteError({ code: 'PGRST303', status: 401, message: 'JWT expired' });
  assert.match(expired.message, /session has expired/i);
  const offline = remoteError({ status: 0, message: 'TypeError: Network request failed' });
  assert.match(offline.message, /could not be reached/);
  assert.notEqual(expired.message, offline.message, 'an ended session and a transport failure read differently');
  const missing = remoteError({ code: 'PGRST202', status: 404, message: 'Could not find the function public.hs_export in the schema cache' });
  assert.equal(missing.kind, 'server');
  assert.doesNotMatch(missing.message, /schema cache|function public/);
  const denied = remoteError({ code: '42501', status: 403, message: 'permission denied for table cards' });
  assert.equal(denied.kind, 'revoked');
  assert.doesNotMatch(denied.message, /table cards/);
  assert.doesNotMatch(remoteError({ code: '42501', status: 403, message: 'new row violates row-level security policy for table "cards"' }).message, /row-level/);
  assert.doesNotMatch(remoteError({ code: '23505', status: 409, message: 'duplicate key value violates unique constraint "cards_pkey"' }).message, /cards_pkey/);
});

test('wording the household service wrote for people is kept', () => {
  assert.equal(remoteError({ code: '22023', status: 400, message: 'Invitation has expired.' }).message, 'Invitation has expired.');
  const owner = remoteError({ code: '42501', status: 403, message: 'Only the owner can invite.' });
  assert.equal(owner.message, 'Only the owner can invite.');
  assert.equal(owner.kind, 'revoked');
});

test('sign-in failures are explained without provider wording', () => {
  const code = authError({ code: 'otp_expired', status: 403, message: 'Token has expired or is invalid' });
  assert.match(code.message, /code/);
  assert.doesNotMatch(code.message, /Token has/);
  assert.match(authError({ status: 401, message: 'Token has expired or is invalid' }).message, /code/, 'older services omit the error code');
  assert.match(authError({ code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' }).message, /Too many attempts/);
  assert.match(authError({ name: 'AuthRetryableFetchError', status: 0, message: 'Network request failed' }).message, /could not be reached/);
  assert.match(authError({ code: 'email_address_invalid', status: 400, message: 'Email address "x" is invalid' }).message, /valid email address/);
  const unknown = authError({ code: 'unexpected_failure', status: 500, message: 'pq: connection refused' });
  assert.doesNotMatch(unknown.message, /pq:/);
});

test('an opted-in pull sends the flag and reports an unchanged household as null', async () => {
  const sent: Record<string, unknown>[] = [];
  let answer: unknown = { unchanged: true, cursor: 4, serverTime: '2026-11-07T08:01:00.000Z' };
  const remote = createRemote(rpcClient(async (_name, args) => { sent.push(args); return ok(answer); }));
  assert.equal(await remote.pullIfChanged(ids.household, 4), null);
  assert.deepEqual(sent[0], { p_household_id: ids.household, p_cursor: 4, p_unchanged_ok: true });
  answer = snapshot(5);
  assert.deepEqual(await remote.pullIfChanged(ids.household, 4), snapshot(5));
  answer = { unchanged: true, cursor: 5 };
  await assert.rejects(remote.pullIfChanged(ids.household, 4), /invalid household snapshot/);
  await assert.rejects(remote.pull(ids.household, 5), /invalid household snapshot/, 'a plain pull never accepts the short answer');
});

test('a server without the unchanged flag is asked the old way, once and from then on', async () => {
  const sent: Record<string, unknown>[] = [];
  const remote = createRemote(rpcClient(async (_name, args) => {
    sent.push(args);
    return 'p_unchanged_ok' in args
      ? { data: null, error: { message: 'Could not find the function public.hs_snapshot', code: 'PGRST202' }, status: 404 }
      : ok(snapshot(4));
  }));
  assert.deepEqual(await remote.pullIfChanged(ids.household, 4), snapshot(4));
  assert.deepEqual(await remote.pullIfChanged(ids.household, 4), snapshot(4));
  assert.deepEqual(sent.map(args => 'p_unchanged_ok' in args), [true, false, false]);
});

test('a snapshot or acknowledgement with a malformed record is refused when it arrives', async () => {
  const damaged = [
    { ...snapshot(2), cards: [{ ...snapshot(2).cards[0], id: 12 }] },
    { ...snapshot(2), activities: [{ ...activity(), action: 'deleted' }] },
    { ...snapshot(2), members: [{ id: ids.user, role: 'owner' }] },
    { ...snapshot(2), serverTime: null },
  ];
  for (const data of damaged) {
    const remote = createRemote(rpcClient(async () => ok(data)));
    await assert.rejects(remote.pull(ids.household, 0), /invalid household snapshot/);
    await assert.rejects(remote.pullIfChanged(ids.household, 0), /invalid household snapshot/);
  }
  const whole = snapshot(2, [activity()]);
  await assert.rejects(createRemote(rpcClient(async () => ok(whole))).pull(ids.other, 0), /invalid household snapshot/, 'a snapshot of another household');
  assert.equal(await createRemote(rpcClient(async () => ok(whole))).pull(ids.household, 0), whole);
  for (const data of [{ status: 'accepted', operationId: ids.record, reason: null, revision: 2 }, { status: 'accepted', operationId: ids.operation, reason: 7, revision: 2 }, { status: 'accepted', operationId: ids.operation, reason: null, revision: 'two' }]) {
    await assert.rejects(createRemote(rpcClient(async () => ok(data))).apply(operation()), /invalid acknowledgement/);
  }
});

test('an answer that is not a snapshot or an acknowledgement is refused, and service failures keep their kind', async () => {
  for (const data of [null, 'ok', [], { unchanged: 'true', cursor: 4 }, { unchanged: false, cursor: 4 }]) {
    const remote = createRemote(rpcClient(async () => ok(data)));
    await assert.rejects(remote.pull(ids.household, 4), /invalid household snapshot/);
    await assert.rejects(remote.pullIfChanged(ids.household, 4), /invalid household snapshot/);
    await assert.rejects(remote.apply(operation()), /invalid acknowledgement\. Your report remains queued\./);
  }
  const failing = (error: { message: string; code?: string }, status: number) => createRemote(rpcClient(async () => ({ data: null, error, status })));
  const kind = (expected: SyncError['kind']) => (error: unknown) => error instanceof SyncError && error.kind === expected;
  const removed = failing({ message: 'You are no longer a member of this household.', code: '42501' }, 403);
  for (const call of [() => removed.pull(ids.household, 0), () => removed.pullIfChanged(ids.household, 0), () => removed.apply(operation())]) await assert.rejects(call(), kind('revoked'));
  const expired = failing({ message: 'JWT expired', code: 'PGRST301' }, 401);
  await assert.rejects(expired.pullIfChanged(ids.household, 0), kind('unauthorized'));
  await assert.rejects(expired.apply(operation()), kind('unauthorized'));
  await assert.rejects(failing({ message: 'boom', code: 'XX000' }, 500).apply(operation()), kind('server'));
});
