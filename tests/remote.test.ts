import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createRemote, remoteError } from '../src/remote/supabaseRemote';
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
