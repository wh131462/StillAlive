import type { SQLiteDatabase } from 'expo-sqlite';

type QueryableDatabase = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'>;

export type SerializedSQLiteDatabase = QueryableDatabase & {
  withTransactionAsync<T>(operation: (transaction: SQLiteDatabase) => Promise<T>): Promise<T>;
};

interface DatabaseGate {
  run<T>(operation: () => Promise<T>): Promise<T>;
  close(close: () => Promise<void>): Promise<void>;
}

interface RawDatabase {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: unknown[]): Promise<unknown>;
  getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}

const gates = new WeakMap<SQLiteDatabase, DatabaseGate>();
const databases = new WeakMap<SQLiteDatabase, SerializedSQLiteDatabase>();

// expo-sqlite runs async calls concurrently and finalizes all statements when closing.
// Serialize every call on the shared connection and drain the queue before closing it.
function getGate(database: SQLiteDatabase): DatabaseGate {
  const existing = gates.get(database);
  if (existing) return existing;

  let tail: Promise<void> = Promise.resolve();
  let closing = false;
  let closePromise: Promise<void> | null = null;
  const gate: DatabaseGate = {
    run(operation) {
      if (closing) return Promise.reject(new Error('数据库连接正在关闭'));
      const task = tail.then(operation);
      tail = task.then(() => undefined, () => undefined);
      return task;
    },
    close(close) {
      closing = true;
      closePromise ??= tail.then(close);
      return closePromise;
    },
  };

  // SQLiteProvider calls closeAsync on the raw database during unmount.
  const rawClose = database.closeAsync.bind(database);
  database.closeAsync = () => gate.close(rawClose);
  gates.set(database, gate);
  return gate;
}

export function serializeSQLiteDatabase(database: SQLiteDatabase): SerializedSQLiteDatabase {
  const cached = databases.get(database);
  if (cached) return cached;

  const gate = getGate(database);
  const raw = database as unknown as RawDatabase;
  const serialized: SerializedSQLiteDatabase = {
    execAsync: (source) => gate.run(() => raw.execAsync(source)),
    runAsync: ((source: string, ...params: unknown[]) => gate.run(() => raw.runAsync(source, ...params))) as SQLiteDatabase['runAsync'],
    getFirstAsync: (<T,>(source: string, ...params: unknown[]) => gate.run(() => raw.getFirstAsync<T>(source, ...params))) as SQLiteDatabase['getFirstAsync'],
    getAllAsync: (<T,>(source: string, ...params: unknown[]) => gate.run(() => raw.getAllAsync<T>(source, ...params))) as SQLiteDatabase['getAllAsync'],
    withTransactionAsync: async <T,>(operation: (transaction: SQLiteDatabase) => Promise<T>): Promise<T> => gate.run(async () => {
      let result: T | undefined;
      await raw.withTransactionAsync(async () => {
        result = await operation(database);
      });
      return result as T;
    }),
  };
  databases.set(database, serialized);
  return serialized;
}
