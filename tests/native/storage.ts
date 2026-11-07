import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import type { SecureDriver } from '../../src/auth/secureStorage';
import type { SqlDatabase, SqlExecutor, SqlValue } from '../../src/storage/localStore';
import { testDatabaseUri } from './paths';

// A different service AND per-run key prefix isolate the harness from the app's session keys.
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainService: 'dev.housesignal.native-integration.v1',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const REGISTRY = 'hs-native-integration-registry-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SYNTHETIC_USER = '10000000-0000-4000-8000-000000000001';
export const LOGICAL_KEYS = [
  'utf8', 'read', 'write', 'missing', 'remove', 'synthetic-auth', 'synthetic-auth-user',
  'synthetic-auth-code-verifier', 'active-person', `household.${SYNTHETIC_USER}`, 'restart',
] as const;
export interface RunState {
  version: 1;
  id: string;
  stage: 'running' | 'restart-ready';
  preparedBy: string;
  owned: string[];
  completed: number[];
  database: boolean;
}
type CleanupStage = 'registry validation' | 'secure keys' | 'database path' | 'database inspection' |
  'database removal' | 'sidecar cleanup' | 'database absence' | 'registry update' | 'registry removal' | 'registry absence';
class CleanupError extends Error {
  constructor(readonly stages: CleanupStage[]) { super('Test cleanup failed.'); }
}
export function cleanupFailureLabel(error: unknown): string {
  return error instanceof CleanupError ? error.stages.join(', ') : 'test setup or cleanup';
}

export function requireCheck(condition: unknown): asserts condition {
  if (!condition) throw new Error('Native integration assertion failed.');
}
function validSuffix(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^([0-9a])-(manifest|journal|g[1-9][0-9]?\.([0-9]{1,3}))$/.exec(value);
  return !!match && (match[3] === undefined || Number(match[3]) < 128);
}
function validateState(value: unknown): asserts value is RunState {
  requireCheck(!!value && typeof value === 'object');
  const state = value as RunState;
  requireCheck(Object.keys(state).sort().join(',') === 'completed,database,id,owned,preparedBy,stage,version');
  requireCheck(state.version === 1 && UUID.test(state.id) && UUID.test(state.preparedBy));
  requireCheck(state.stage === 'running' || state.stage === 'restart-ready');
  requireCheck(typeof state.database === 'boolean' && Array.isArray(state.owned) && state.owned.length <= 100);
  requireCheck(state.owned.every(validSuffix) && new Set(state.owned).size === state.owned.length);
  requireCheck(Array.isArray(state.completed) && state.completed.length <= 8);
  requireCheck(state.completed.every((id, index) => id === index));
}
export async function loadRun(): Promise<RunState | null> {
  const raw = await SecureStore.getItemAsync(REGISTRY, OPTIONS);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  validateState(value); return value;
}
export async function saveRun(state: RunState): Promise<void> {
  validateState(state);
  const raw = JSON.stringify(state);
  requireCheck(raw.length < 1800); // ASCII metadata stays below historical native item limits.
  await SecureStore.setItemAsync(REGISTRY, raw, OPTIONS);
}
export async function newRun(runtime: string): Promise<RunState> {
  requireCheck(await loadRun() === null);
  const state: RunState = { version: 1, id: Crypto.randomUUID(), stage: 'running', preparedBy: runtime, owned: [], completed: [], database: false };
  await saveRun(state); return state;
}
function physicalKey(state: RunState, suffix: string): string {
  requireCheck(UUID.test(state.id) && validSuffix(suffix));
  return `hsni.${state.id}.${suffix}`;
}
function suffixFor(rawKey: string): string {
  for (const [index, logical] of LOGICAL_KEYS.entries()) {
    const prefix = `hs.${logical}.`;
    if (rawKey.startsWith(prefix)) {
      const suffix = `${index.toString(36)}-${rawKey.slice(prefix.length)}`;
      requireCheck(validSuffix(suffix)); return suffix;
    }
  }
  throw new Error('Storage access outside the native test namespace was refused.');
}
export function nativeDriver(state: RunState): SecureDriver {
  return {
    getItem: rawKey => SecureStore.getItemAsync(physicalKey(state, suffixFor(rawKey)), OPTIONS),
    setItem: async (rawKey, value) => {
      const suffix = suffixFor(rawKey);
      if (!state.owned.includes(suffix)) {
        state.owned.push(suffix);
        // Record ownership durably before creating a chunk, including interrupted writes.
        await saveRun(state);
      }
      await SecureStore.setItemAsync(physicalKey(state, suffix), value, OPTIONS);
    },
    removeItem: rawKey => SecureStore.deleteItemAsync(physicalKey(state, suffixFor(rawKey)), OPTIONS),
  };
}

function databaseName(state: RunState): string {
  requireCheck(UUID.test(state.id)); return `hs-native-${state.id}.sqlite`;
}
function executor(db: Pick<SQLite.SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'>): SqlExecutor {
  return {
    exec: sql => db.execAsync(sql),
    run: async (sql, params = []) => { await db.runAsync(sql, [...params]); },
    getFirst: <T>(sql: string, params: readonly SqlValue[] = []) => db.getFirstAsync<T>(sql, [...params]),
    getAll: <T>(sql: string, params: readonly SqlValue[] = []) => db.getAllAsync<T>(sql, [...params]),
  };
}
// Deliberately does not import openHouseholdDatabase: that function opens the real app database.
export async function openTestDatabase(state: RunState): Promise<SqlDatabase> {
  state.database = true;
  await saveRun(state);
  const raw = await SQLite.openDatabaseAsync(databaseName(state));
  try { await raw.execAsync('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;'); }
  catch (error) { await raw.closeAsync(); throw error; }
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  return {
    ...executor(raw),
    transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const run = tail.then(async () => {
        requireCheck(!closed);
        let value!: T;
        await raw.withExclusiveTransactionAsync(async tx => { value = await work(executor(tx)); });
        return value;
      });
      tail = run.catch(() => undefined); return run;
    },
    close: async () => { await tail; if (!closed) { await raw.closeAsync(); closed = true; } },
  };
}

/** Only listed keys in our service/prefix and the UUID-derived test database are removed. */
export async function cleanupRun(state: RunState): Promise<void> {
  try { validateState(state); } catch { throw new CleanupError(['registry validation']); }
  const failures = new Set<CleanupStage>();
  for (const suffix of state.owned) {
    try {
      const key = physicalKey(state, suffix);
      await SecureStore.deleteItemAsync(key, OPTIONS);
      requireCheck(await SecureStore.getItemAsync(key, OPTIONS) === null);
    } catch { failures.add('secure keys'); }
  }
  if (state.database) {
    let stage: CleanupStage = 'database path';
    try {
      const name = databaseName(state);
      // Expo SQLite throws for a missing DB. A prior interrupted cleanup may already
      // have removed it; retry must still check/remove only our exact sidecar files.
      const databaseFile = new File(testDatabaseUri(SQLite.defaultDatabaseDirectory, name));
      stage = 'database inspection';
      const exists = databaseFile.info().exists;
      stage = 'database removal';
      if (exists) await SQLite.deleteDatabaseAsync(name);
      for (const suffix of ['', '-journal', '-wal', '-shm']) {
        stage = 'database path';
        const file = new File(testDatabaseUri(SQLite.defaultDatabaseDirectory, name + suffix));
        stage = 'sidecar cleanup';
        if (file.info().exists) file.delete();
        stage = 'database absence';
        requireCheck(!file.info().exists);
      }
      state.database = false;
      stage = 'registry update';
      await saveRun(state);
    } catch { failures.add(stage); }
  }
  if (failures.size) throw new CleanupError([...failures]);
  try { await SecureStore.deleteItemAsync(REGISTRY, OPTIONS); }
  catch { throw new CleanupError(['registry removal']); }
  try { requireCheck(await SecureStore.getItemAsync(REGISTRY, OPTIONS) === null); }
  catch { throw new CleanupError(['registry absence']); }
}
