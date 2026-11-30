import * as SQLite from 'expo-sqlite';
import { truncateLog, type SqlDatabase, type SqlExecutor, type SqlValue } from './localStore';

function executor(db: Pick<SQLite.SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'>): SqlExecutor {
  return {
    exec: sql => db.execAsync(sql),
    run: async (sql, params = []) => { await db.runAsync(sql, [...params]); },
    getFirst: <T>(sql: string, params: readonly SqlValue[] = []) => db.getFirstAsync<T>(sql, [...params]),
    getAll: <T>(sql: string, params: readonly SqlValue[] = []) => db.getAllAsync<T>(sql, [...params]),
  };
}

export async function openHouseholdDatabase(): Promise<SqlDatabase> {
  const db = await SQLite.openDatabaseAsync('house-signal.sqlite');
  await db.execAsync('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
  const base = executor(db);
  await truncateLog(base); // Finishes a truncation that a crash or a busy database interrupted.
  let tail: Promise<unknown> = Promise.resolve();
  return {
    ...base,
    transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const run = tail.then(async () => {
        let value!: T;
        await db.withExclusiveTransactionAsync(async tx => { value = await work(executor(tx)); });
        return value;
      });
      tail = run.catch(() => undefined);
      return run;
    },
    close: async () => { await tail; await db.closeAsync(); },
  };
}
