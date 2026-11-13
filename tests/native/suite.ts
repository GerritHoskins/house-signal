import { createSecureSessionStorage, type SecureDriver } from '../../src/auth/secureStorage';
import { resetDamagedSession, SessionResetError } from '../../src/auth/resetSession';
import { clearAllLocalData, LocalStore, type SqlDatabase } from '../../src/storage/localStore';
import { SyncCoordinator, SyncError, type SyncStatus } from '../../src/sync/coordinator';
import type { Activity, Operation, Snapshot } from '../../src/domain/types';
import { cleanupFailureLabel, cleanupRun, loadRun, nativeDriver, newRun, openTestDatabase, requireCheck, saveRun,
  SYNTHETIC_USER, type RunState } from './storage';

export const CASE_NAMES = [
  'Native Unicode session round trip',
  'Injected read failure and retry',
  'Interrupted replacement preserves committed data',
  'Missing native chunk is explicit',
  'Failed deletion journal and retry',
  'Damaged sign-out cleanup and generation fence',
  'SQLite rollback and synthetic expiry recovery',
  'Restart preserves journal and queued record',
] as const;
export interface Result { name: string; status: 'PASS' | 'FAIL' }
export interface Report {
  phase: 'ready' | 'running' | 'restart-required' | 'cleanup-required' | 'passed' | 'failed';
  results: Result[];
  message: string;
}
const HOUSEHOLD = '20000000-0000-4000-8000-000000000001';
const CARD = '30000000-0000-4000-8000-000000000001';
const OPERATION = '40000000-0000-4000-8000-000000000001';
const RESTART_OPERATION = '40000000-0000-4000-8000-000000000002';
const RECORD = '50000000-0000-4000-8000-000000000001';
const TIME = '2026-01-01T10:00:00.000Z';
const SCOPE = { userId: SYNTHETIC_USER, householdId: HOUSEHOLD };
const OLD = 'previous-synthetic'.repeat(40);
const NEXT = 'replacement-synthetic'.repeat(80);
const AUTH_KEYS = ['synthetic-auth', 'synthetic-auth-user', 'synthetic-auth-code-verifier', 'active-person', `household.${SYNTHETIC_USER}`];
const generation = (start = 0) => () => `g${++start}`;
const session = (driver: SecureDriver, start = 0) => createSecureSessionStorage(driver, generation(start));
class InjectedFault extends Error { constructor() { super('Synthetic native-driver fault.'); } }
async function rejects(work: () => Promise<unknown>, expected?: (error: unknown) => boolean): Promise<void> {
  try { await work(); }
  catch (error) { requireCheck(!expected || expected(error)); return; }
  throw new Error('Expected test failure did not occur.');
}
type Method = 'get' | 'set' | 'remove';
function faultDriver(base: SecureDriver, inject: (method: Method, key: string, point: 'before' | 'after') => void): SecureDriver {
  return {
    getItem: async key => { inject('get', key, 'before'); const value = await base.getItem(key); inject('get', key, 'after'); return value; },
    setItem: async (key, value) => { inject('set', key, 'before'); await base.setItem(key, value); inject('set', key, 'after'); },
    removeItem: async key => { inject('remove', key, 'before'); await base.removeItem(key); inject('remove', key, 'after'); },
  };
}
function stoppedAfterWrite(base: SecureDriver, target: string): SecureDriver {
  let stopped = false;
  return faultDriver(base, (method, key, point) => {
    if (stopped) throw new InjectedFault();
    if (method === 'set' && key === target && point === 'after') { stopped = true; throw new InjectedFault(); }
  });
}
function operation(id = OPERATION): Extract<Operation, { kind: 'report' }> {
  return { id, householdId: HOUSEHOLD, kind: 'report', payload: { cardId: CARD, cardName: 'Synthetic plant',
    action: 'done', actionLabel: 'Synthetic watering', eventAt: TIME, cycleId: null, expectedRevision: 1 } };
}
function snapshot(accepted = false): Snapshot {
  const activities: Activity[] = accepted ? [{ id: RECORD, operationId: OPERATION, householdId: HOUSEHOLD,
    cardId: CARD, cardName: 'Synthetic plant', actorId: SYNTHETIC_USER, actorName: 'Synthetic owner', action: 'done',
    actionLabel: 'Synthetic watering', source: 'human', eventAt: TIME, acceptedAt: TIME, revision: 2,
    cycleId: null, targetId: null, status: 'accepted', reason: null }] : [];
  return { household: { id: HOUSEHOLD, name: 'Synthetic native storage test', ownerId: SYNTHETIC_USER, revision: accepted ? 2 : 1 },
    members: [{ id: SYNTHETIC_USER, displayName: 'Synthetic owner', role: 'owner' }],
    cards: [{ id: CARD, householdId: HOUSEHOLD, name: 'Synthetic plant', kind: 'last_done', preset: 'plants',
      actionLabel: 'Synthetic watering', freshnessHours: 24, revision: 1, cycleId: null, phase: 'idle' }],
    activities, cursor: accepted ? 2 : 1, serverTime: TIME };
}
function passedResults(state: RunState): Result[] { return state.completed.map(id => ({ name: CASE_NAMES[id]!, status: 'PASS' })); }
const restartReport = (state: RunState): Report => ({ phase: 'restart-required', results: passedResults(state),
  message: 'Restart required: force-stop this test build, reopen it, then press Run tests. The operator must verify the native process restart.' });
export async function inspectRun(): Promise<Report> {
  const state = await loadRun();
  if (!state) return { phase: 'ready', results: [], message: 'Ready. Only synthetic test storage will be used.' };
  if (state.stage === 'restart-ready' && state.completed.length === 7) return restartReport(state);
  return { phase: 'cleanup-required', results: passedResults(state), message: 'An interrupted test run remains. Clean up test data before starting again.' };
}
export async function cleanInterruptedRun(): Promise<Report> {
  const state = await loadRun();
  if (state) await cleanupRun(state);
  return { phase: 'ready', results: [], message: 'Test data cleanup passed. Ready for a new run.' };
}

export async function runNativeTests(runtime: string, update: (report: Report) => void): Promise<Report> {
  let state = await loadRun();
  if (state?.stage === 'running' || state?.completed.length === 8) return inspectRun();
  if (state?.stage === 'restart-ready' && state.preparedBy === runtime) return restartReport(state);
  state ??= await newRun(runtime);
  const driver = nativeDriver(state);
  let database: SqlDatabase | null = null;
  const getDatabase = async () => database ??= await openTestDatabase(state);
  let active = state.completed.length;
  let failure = false;
  let waiting = false;
  let cleanupFailed = false;
  let cleanupStage = '';
  const results = passedResults(state);
  const complete = async (id: number) => {
    state.completed.push(id); await saveRun(state);
    results.push({ name: CASE_NAMES[id]!, status: 'PASS' });
    update({ phase: 'running', results: [...results], message: 'Running synthetic native integration checks.' });
  };
  try {
    if (state.stage === 'restart-ready') {
      requireCheck(state.completed.length === 7 && state.preparedBy !== runtime);
      active = 7;
      const store = await LocalStore.open(await getDatabase(), SCOPE);
      const saved = await store.read();
      requireCheck(saved.snapshot?.cursor === 2 && saved.snapshot.activities[0]?.id === RECORD);
      requireCheck(saved.outbox.length === 1 && saved.outbox[0]?.operation.id === RESTART_OPERATION && saved.outbox[0].status === 'pending');
      requireCheck(await driver.getItem('hs.restart.journal') !== null);
      requireCheck(await driver.getItem('hs.restart.g2.0') !== null);
      const restarted = session(driver, 2);
      requireCheck(await restarted.getItem('restart') === OLD);
      await restarted.setItem('restart', 'recovered-synthetic');
      requireCheck(await restarted.getItem('restart') === 'recovered-synthetic');
      for (const suffix of ['journal', 'g1.0', 'g1.1', 'g2.0']) requireCheck(await driver.getItem(`hs.restart.${suffix}`) === null);
      await complete(7);
    } else {
      const cases: Array<() => Promise<void>> = [
        async () => {
          const storage = session(driver);
          const value = 'x'.repeat(399) + '🌱'.repeat(600) + ' synthetic';
          await storage.setItem('utf8', value);
          requireCheck(await session(driver).getItem('utf8') === value);
          await storage.removeItem('utf8'); requireCheck(await storage.getItem('utf8') === null);
        },
        async () => {
          const storage = session(driver); await storage.setItem('read', 'synthetic-persisted-value');
          const faulty = session(faultDriver(driver, (method, key, point) => {
            if (method === 'get' && key === 'hs.read.g1.0' && point === 'before') throw new InjectedFault();
          }));
          await rejects(() => faulty.getItem('read'), error => error instanceof InjectedFault);
          requireCheck(await storage.getItem('read') === 'synthetic-persisted-value');
          await storage.removeItem('read');
        },
        async () => {
          const storage = session(driver); await storage.setItem('write', OLD);
          const beforeWrite = session(faultDriver(driver, (method, key, point) => {
            if (method === 'set' && key === 'hs.write.g2.1' && point === 'before') throw new InjectedFault();
          }), 1);
          await rejects(() => beforeWrite.setItem('write', NEXT), error => error instanceof InjectedFault);
          requireCheck(await storage.getItem('write') === OLD && await driver.getItem('hs.write.journal') === null);
          const interrupted = session(stoppedAfterWrite(driver, 'hs.write.g3.1'), 2);
          await rejects(() => interrupted.setItem('write', NEXT), error => error instanceof AggregateError);
          requireCheck(await driver.getItem('hs.write.journal') !== null && await storage.getItem('write') === OLD);
          const freshAdapter = session(driver, 3); await freshAdapter.setItem('write', 'third-synthetic-value');
          requireCheck(await freshAdapter.getItem('write') === 'third-synthetic-value');
          for (const suffix of ['journal', 'g1.0', 'g1.1', 'g2.0', 'g3.0', 'g3.1']) requireCheck(await driver.getItem(`hs.write.${suffix}`) === null);
        },
        async () => {
          const storage = session(driver); await storage.setItem('missing', NEXT);
          await driver.removeItem('hs.missing.g1.1');
          await rejects(() => storage.getItem('missing'), error => error instanceof Error && error.message.includes('incomplete'));
          await storage.removeItem('missing'); requireCheck(await storage.getItem('missing') === null);
        },
        async () => {
          const storage = session(driver); await storage.setItem('remove', NEXT);
          const faulty = session(faultDriver(driver, (method, key, point) => {
            if (method === 'remove' && key === 'hs.remove.g1.1' && point === 'before') throw new InjectedFault();
          }));
          await rejects(() => faulty.removeItem('remove'), error => error instanceof InjectedFault);
          requireCheck(await driver.getItem('hs.remove.journal') !== null && await driver.getItem('hs.remove.g1.1') !== null);
          await session(driver).removeItem('remove');
          requireCheck(await driver.getItem('hs.remove.journal') === null && await driver.getItem('hs.remove.g1.1') === null);
          requireCheck(await storage.getItem('remove') === null);
        },
        async () => {
          const db = await getDatabase();
          const store = await LocalStore.open(db, SCOPE); await store.applySnapshot(snapshot()); await store.enqueue(operation());
          const token = store.captureToken();
          const storage = session(driver);
          for (const [index, key] of AUTH_KEYS.entries()) {
            await storage.setItem(key, index === 3 ? JSON.stringify({ userId: SYNTHETIC_USER }) : index === 4 ? HOUSEHOLD : NEXT);
          }
          await driver.removeItem('hs.synthetic-auth.g1.1');
          let finalized = 0;
          const options = { authKey: 'synthetic-auth', knownUserId: SYNTHETIC_USER,
            clearLocalData: () => clearAllLocalData(db),
            finishSupabaseSignOut: async () => {
              for (const key of AUTH_KEYS) requireCheck(await storage.getItem(key) === null);
              finalized++;
            } };
          const faulty = session(faultDriver(driver, (method, key, point) => {
            if (method === 'remove' && key === `hs.household.${SYNTHETIC_USER}.g5.0` && point === 'before') throw new InjectedFault();
          }));
          await rejects(() => resetDamagedSession({ ...options, storage: faulty }), error => error instanceof SessionResetError);
          requireCheck(finalized === 0 && await storage.getItem('active-person') !== null);
          requireCheck((await store.read()).snapshot?.cursor === 1 && (await store.read()).outbox.length === 1);
          await resetDamagedSession({ ...options, storage: session(driver) });
          requireCheck(Number(finalized) === 1 && !await store.isCurrent(token));
          requireCheck((await store.read()).snapshot === null && (await store.read()).outbox.length === 0);
        },
        async () => {
          const db = await getDatabase(); const store = await LocalStore.open(db, SCOPE);
          await store.applySnapshot(snapshot()); await store.enqueue(operation());
          await rejects(() => db.transaction(async tx => { await tx.exec('DELETE FROM hs_outbox'); throw new InjectedFault(); }), error => error instanceof InjectedFault);
          requireCheck((await store.read()).outbox[0]?.operation.id === OPERATION);
          let authorized = false; let accepted = false; let applied = 0;
          const statuses: SyncStatus[] = [];
          const coordinator = new SyncCoordinator(store, {
            pull: async () => { if (!authorized) throw new SyncError('unauthorized', 'Synthetic expired session.'); return snapshot(accepted); },
            apply: async item => {
              requireCheck(authorized && item.id === OPERATION); applied++; accepted = true;
              return { operationId: OPERATION, status: 'accepted', reason: null, revision: 2 };
            },
          }, { onStatus: status => { statuses.push(status); }, isCurrent: () => true });
          try {
            await coordinator.sync();
            requireCheck(statuses.at(-1) === 'session-expired' && applied === 0);
            let saved = await store.read();
            requireCheck(saved.snapshot?.cursor === 1 && saved.outbox.length === 1 && saved.outbox[0]?.status === 'pending' && !saved.accessRevoked);
            authorized = true; await coordinator.sync(); saved = await store.read();
            requireCheck(statuses.at(-1) === 'idle' && Number(applied) === 1 && saved.outbox.length === 0 && saved.snapshot?.activities[0]?.id === RECORD);
          } finally { coordinator.stop(); }
        },
      ];
      for (const [id, work] of cases.entries()) { active = id; await work(); await complete(id); }
      active = 7;
      const storage = session(driver); await storage.setItem('restart', OLD);
      await rejects(() => session(stoppedAfterWrite(driver, 'hs.restart.g2.0'), 1).setItem('restart', NEXT), error => error instanceof AggregateError);
      requireCheck(await driver.getItem('hs.restart.journal') !== null && await storage.getItem('restart') === OLD);
      const store = await LocalStore.open(await getDatabase(), SCOPE); await store.enqueue(operation(RESTART_OPERATION));
      state.stage = 'restart-ready'; state.preparedBy = runtime; await saveRun(state);
      waiting = true;
    }
  } catch {
    failure = true;
    results.push({ name: CASE_NAMES[active] ?? 'Test setup', status: 'FAIL' });
  } finally {
    try { if (database) await (database as SqlDatabase).close(); }
    catch { failure = true; waiting = false; cleanupFailed = true; cleanupStage = 'database close'; }
    if (!waiting) {
      try { await cleanupRun(state); }
      catch (error) { cleanupFailed = true; cleanupStage = [cleanupStage, cleanupFailureLabel(error)].filter(Boolean).join(', '); }
    }
  }
  if (waiting) return restartReport(state);
  if (cleanupFailed) return { phase: 'cleanup-required', results, message: `FAIL: Test cleanup is incomplete (${cleanupStage}). Retry cleanup; no app credential keys were accessed.` };
  return { phase: failure ? 'failed' : 'passed', results,
    message: failure ? 'FAIL: A native integration check failed. Test data cleanup passed.' : 'PASS: Eight native integration checks and test data cleanup passed.' };
}
