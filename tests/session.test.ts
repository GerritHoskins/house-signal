import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Activity, Card, Operation, Snapshot } from '../src/domain/types';
import type { SqlDatabase } from '../src/storage/localStore';
import type { HouseSignalViewProps } from '../src/ui/types';
import { activity, card, ids, nodeDatabase, snapshot } from './storage-helper';
import { UiHarness } from './ui-harness';

const laundryId = '30000000-0000-4000-8000-000000000002', otherHousehold = '20000000-0000-4000-8000-000000000002';
const alex = { user: { id: ids.user, email: 'alex@example.test' } }, sam = { user: { id: ids.other, email: 'sam@example.test' } };
const unreachable = () => { throw { message: 'Failed to fetch', status: 0 }; };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

/** The real hook, store, coordinator and remote client, over an in-memory database and a scripted service. */
function launch(options: { session?: typeof alex | null; db?: SqlDatabase; secure?: Map<string, string>; opening?: Promise<unknown> } = {}) {
  const ui = new UiHarness(), db = options.db ?? nodeDatabase(), secure = options.secure ?? new Map<string, string>();
  const calls: { name: string; args: any }[] = [];
  const service: Record<string, (args: any) => unknown> = {
    hs_current_household: () => ids.household,
    hs_snapshot: args => ({ ...snapshot(3), household: { ...snapshot(3).household, id: args.p_household_id },
      members: [{ id: ids.user, displayName: 'Alex', role: 'owner' }, { id: ids.other, displayName: 'Sam', role: 'member' }] }),
    hs_apply_operation: args => ({ status: 'accepted', operationId: args.p_operation.id, reason: null, revision: 4 }),
    hs_remove_member: () => null,
  };
  let authChanged: (event: string, session: typeof alex | null) => void = () => {};
  const rpc = (name: string, args?: any) => {
    calls.push({ name, args });
    const answer = async () => {
      try { return { data: await service[name]!(args), error: null, status: 200 }; }
      catch (error: any) { return { data: null, error, status: error.status ?? 500 }; }
    };
    const query: any = { abortSignal: () => query, then: (done: any, failed: any) => answer().then(done, failed) };
    return query;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  ui.mock('src/auth/client', {
    configurationError: null, authStorageKey: 'sb-test-auth-token',
    secureStorage: {
      getItem: async (key: string) => secure.get(key) ?? null,
      setItem: async (key: string, value: string) => { secure.set(key, value); },
      removeItem: async (key: string) => { secure.delete(key); },
    },
    supabase: {
      rpc, channel: () => channel, removeChannel: async () => {}, functions: { invoke: async () => ({ error: null }) },
      auth: {
        getSession: async () => ({ data: { session: options.session === undefined ? alex : options.session }, error: null }),
        onAuthStateChange: (listener: typeof authChanged) => { authChanged = listener; return { data: { subscription: { unsubscribe() {} } } }; },
        startAutoRefresh() {}, stopAutoRefresh() {}, signOut: async () => ({ error: null }),
      },
    },
  });
  ui.mock('src/storage/expoDatabase', { openHouseholdDatabase: async () => { await options.opening; return db; } });
  ui.mock('expo-crypto', { randomUUID });
  ui.mock('expo-network', { addNetworkStateListener: () => ({ remove() {} }), getNetworkStateAsync: async () => ({ isConnected: true }) });
  ui.mock('expo-file-system', { Directory: class { list() { return []; } }, File: class {}, Paths: { cache: 'cache' } });
  ui.mock('expo-sharing', { isAvailableAsync: async () => false });
  const { useHouseholdSession } = ui.load('src/session/useHouseholdSession.ts');
  let view!: HouseSignalViewProps;
  ui.mount(function Probe() { view = useHouseholdSession(); return null; }, {});
  /** Lets storage and the scripted service finish, re-rendering until `ready` holds. */
  const until = async (ready: () => boolean, what: string) => {
    for (let turn = 0; turn < 400; turn++) { await new Promise(resolve => setImmediate(resolve)); ui.render(); if (ready()) return; }
    assert.fail(`Timed out waiting for ${what}. Error shown: ${view.error}; calls: ${calls.map(call => call.name).join(',')}`);
  };
  const idle = async () => { for (let turn = 0; turn < 40; turn++) { await new Promise(resolve => setImmediate(resolve)); ui.render(); } };
  const count = async (table: string) => (await db.getFirst<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))!.n;
  return { ui, db, secure, calls, service, view: () => view, until, idle, count, signIn: (session: typeof alex | null) => { authChanged('SIGNED_IN', session); ui.render(); } };
}
const attached = async (app: ReturnType<typeof launch>, householdId: string = ids.household) =>
  app.until(() => app.view().local.snapshot?.household.id === householdId && !app.view().loading, `household ${householdId}`);
const named = (app: ReturnType<typeof launch>, name: string) => app.calls.filter(call => call.name === name);

test('launch asks which household to open, shows it, and remembers it for the next launch', async () => {
  const first = launch();
  await attached(first);
  await first.until(() => first.secure.get(`household.${ids.user}`) === ids.household, 'the household pointer');
  assert.equal(named(first, 'hs_current_household').length, 1);
  assert.deepEqual({ ...first.view().session }, { userId: ids.user, email: 'alex@example.test' });
  assert.equal(JSON.parse(first.secure.get('active-person')!).userId, ids.user);
  first.ui.dispose();
  const second = launch({ db: first.db, secure: first.secure });
  await attached(second);
  assert.equal(named(second, 'hs_current_household').length, 0, 'the remembered household needs no question');
  second.ui.dispose(); await first.db.close();
});

test('an answer for the previous account cannot attach its household after the account changed', async () => {
  const app = launch(), slow = deferred<string>();
  app.service.hs_current_household = () => named(app, 'hs_current_household').length === 1 ? slow.promise : otherHousehold;
  await app.until(() => named(app, 'hs_current_household').length === 1, 'the first account to ask');
  app.signIn(sam);
  await attached(app, otherHousehold);
  slow.resolve(ids.household); await app.idle();
  assert.equal(app.view().local.snapshot?.household.id, otherHousehold);
  assert.deepEqual(named(app, 'hs_snapshot').map(call => call.args.p_household_id).filter(id => id === ids.household), []);
  assert.equal(app.secure.has(`household.${ids.user}`), false);
  assert.equal(app.view().session?.userId, ids.other);
  // The current account's store and synchronization are still the ones in use.
  const scope = await app.db.getFirst<{ scope: string }>('SELECT scope FROM hs_meta WHERE id=1');
  assert.deepEqual(JSON.parse(scope!.scope), [ids.other, otherHousehold]);
  const applied = named(app, 'hs_apply_operation').length;
  await app.view().onReport(app.view().local.snapshot!.cards[0]!, 'done');
  await app.until(() => named(app, 'hs_apply_operation').length > applied, 'the report to be shared');
  assert.equal(named(app, 'hs_apply_operation').at(-1)!.args.p_operation.householdId, otherHousehold);
  app.ui.dispose(); await app.db.close();
});

test('a launch that the next account overtook neither asks the server nor stays remembered', async () => {
  const opening = deferred<void>(), app = launch({ opening: opening.promise });
  await app.until(() => app.view().session?.userId === ids.user, 'the first account');
  app.signIn(sam);
  opening.resolve(); await attached(app);
  assert.equal(named(app, 'hs_current_household').length, 1, 'only the current account asks');
  assert.equal(JSON.parse(app.secure.get('active-person')!).userId, ids.other);
  assert.equal(app.secure.has(`household.${ids.user}`), false);
  app.ui.dispose(); await app.db.close();
});

test('closing the app while launch is under way attaches nothing afterwards', async () => {
  const app = launch(), slow = deferred<string>();
  app.service.hs_current_household = () => slow.promise;
  await app.until(() => named(app, 'hs_current_household').length === 1, 'the launch question');
  app.ui.dispose();
  slow.resolve(ids.household);
  for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(named(app, 'hs_snapshot').length, 0);
  assert.equal(app.secure.has(`household.${ids.user}`), false);
  await app.db.close();
});

test('switching accounts erases the previous account from this phone even when the new one has no household', async () => {
  const app = launch();
  await attached(app);
  app.service.hs_apply_operation = unreachable;
  await app.view().onReport(app.view().local.snapshot!.cards[0]!, 'done'); await app.idle();
  assert.equal(await app.count('hs_outbox'), 1); assert.equal(await app.count('hs_snapshot'), 1);
  app.service.hs_current_household = () => null;
  app.signIn(sam);
  await app.until(() => app.view().session?.userId === ids.other && !app.view().loading, 'the second account');
  await app.idle();
  assert.equal(await app.count('hs_outbox'), 0); assert.equal(await app.count('hs_snapshot'), 0);
  assert.equal(app.secure.has(`household.${ids.user}`), false);
  assert.equal(app.view().local.snapshot, null); assert.equal(app.view().local.outbox.length, 0);
  assert.equal(JSON.parse(app.secure.get('active-person')!).userId, ids.other);
  app.ui.dispose(); await app.db.close();
});

test('leaving the household clears this phone and a sync that was under way cannot bring it back', async () => {
  const app = launch();
  await attached(app);
  const slow = deferred<Snapshot>();
  app.service.hs_snapshot = () => slow.promise;
  const before = named(app, 'hs_snapshot').length;
  void app.view().onSync().catch(() => undefined);
  await app.until(() => named(app, 'hs_snapshot').length > before, 'the sync to start');
  await app.view().onLeave(); await app.idle();
  assert.deepEqual(named(app, 'hs_remove_member').map(call => ({ ...call.args })), [{ p_household_id: ids.household, p_member_id: ids.user }]);
  slow.resolve(snapshot(9)); await app.idle();
  assert.equal(app.view().local.snapshot, null);
  assert.equal(await app.count('hs_snapshot'), 0); assert.equal(await app.count('hs_outbox'), 0);
  assert.equal(app.secure.has(`household.${ids.user}`), false);
  assert.match(app.view().notice ?? '', /You left the household/);
  app.ui.dispose(); await app.db.close();
});

test('each queued change carries the card revision and laundry cycle the server needs', async () => {
  const app = launch();
  // A cycle id left on a card that is not laundry must not travel with its reports.
  const plants: Card = { ...card({ revision: 4 }), cycleId: 'stale-cycle' };
  const laundry: Card = { ...card({ id: laundryId, revision: 7 }), name: 'Laundry', kind: 'laundry', preset: 'laundry', actionLabel: 'Report started', cycleId: 'cycle-1', phase: 'started' };
  const report: Activity = activity();
  app.service.hs_snapshot = () => ({ ...snapshot(8, [report]), cards: [plants, laundry] });
  app.service.hs_apply_operation = unreachable;
  await attached(app);
  const queue = async (act: (view: HouseSignalViewProps) => Promise<void>): Promise<Operation> => {
    const size = app.view().local.outbox.length;
    await act(app.view()); await app.until(() => app.view().local.outbox.length === size + 1, 'the queued change');
    return app.view().local.outbox.at(-1)!.operation;
  };
  const payload = (operation: Operation) => operation.payload as Record<string, unknown>;

  const done = await queue(view => view.onReport(plants, 'done'));
  assert.deepEqual([done.kind, payload(done).expectedRevision, payload(done).cycleId, payload(done).cardName, payload(done).actionLabel], ['report', 4, null, 'Plants', 'Report watered']);
  const finished = await queue(view => view.onReport(laundry, 'finished'));
  assert.deepEqual([payload(finished).expectedRevision, payload(finished).cycleId], [7, 'cycle-1'], 'a later step stays in the running cycle');
  const started = await queue(view => view.onReport(laundry, 'started'));
  assert.equal(payload(started).expectedRevision, 7);
  assert.match(String(payload(started).cycleId), /^[0-9a-f-]{36}$/, 'a start opens a new cycle');

  for (const [act, kind] of [[(view: HouseSignalViewProps) => view.onCorrect(plants, report), 'correct'], [(view: HouseSignalViewProps) => view.onResolve(plants, report), 'resolve']] as const) {
    const operation = await queue(act);
    assert.deepEqual([operation.kind, payload(operation).expectedRevision, payload(operation).targetId], [kind, null, report.id]);
  }
  for (const act of [(view: HouseSignalViewProps) => view.onCorrect(laundry, report), (view: HouseSignalViewProps) => view.onResolve(laundry, report)]) {
    assert.equal(payload(await queue(act)).expectedRevision, 7, 'laundry order depends on the card revision');
  }

  const edit = await queue(view => view.onSaveCard({ id: plants.id, name: 'Herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null }));
  assert.deepEqual([edit.kind, payload(edit).id, payload(edit).expectedRevision], ['card.upsert', plants.id, 4]);
  const created = await queue(view => view.onSaveCard({ name: 'Filter', kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null }));
  assert.equal(payload(created).expectedRevision, null);
  assert.match(String(payload(created).id), /^[0-9a-f-]{36}$/);
  assert.equal(new Set(app.view().local.outbox.map(entry => entry.operation.id)).size, app.view().local.outbox.length, 'every change has its own id');
  assert.ok(app.view().local.outbox.every(entry => entry.operation.householdId === ids.household && entry.status === 'pending'));
  app.ui.dispose(); await app.db.close();
});
