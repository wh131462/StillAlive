import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DesktopSqlParam } from '@still-alive/types';
import { requireDesktopBridge } from './desktop-bridge';

export interface DesktopSqlRunResult {
  changes: number;
  lastInsertRowId: number;
}

function toParams(params: unknown[]): DesktopSqlParam[] {
  if (params.length === 1) {
    const only = params[0];
    if (Array.isArray(only)) return only as DesktopSqlParam[];
    if (only !== null && typeof only === 'object' && !(only instanceof Uint8Array)) {
      throw new Error('桌面端暂不支持命名 SQL 参数');
    }
  }
  return params as DesktopSqlParam[];
}

export class DesktopSQLiteDatabase {
  async execAsync(source: string): Promise<void> {
    await requireDesktopBridge().db.exec(source);
  }

  async runAsync(source: string, ...params: unknown[]): Promise<DesktopSqlRunResult> {
    const result = await requireDesktopBridge().db.run(source, toParams(params));
    return { changes: result.changes, lastInsertRowId: result.lastInsertRowId };
  }

  async getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null> {
    const row = await requireDesktopBridge().db.get(source, toParams(params));
    return (row as T | null) ?? null;
  }

  async getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]> {
    const rows = await requireDesktopBridge().db.all(source, toParams(params));
    return rows as T[];
  }

  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    const database = requireDesktopBridge().db;
    await database.exec('BEGIN IMMEDIATE');
    try {
      await task();
      await database.exec('COMMIT');
    } catch (cause) {
      try {
        await database.exec('ROLLBACK');
      } catch {
        // 优先把原始错误交给调用方。
      }
      throw cause;
    }
  }

  async closeAsync(): Promise<void> {
    await requireDesktopBridge().db.close();
  }
}

const SQLiteContext = createContext<DesktopSQLiteDatabase | null>(null);

export interface SQLiteProviderProps {
  children: ReactNode;
  databaseName: string;
  onInit?: (database: DesktopSQLiteDatabase) => Promise<void>;
  onError?: (error: Error) => void;
  useSuspense?: boolean;
  options?: unknown;
  assetSource?: unknown;
  directory?: string;
}

export function SQLiteProvider({ children, databaseName, onInit, onError }: SQLiteProviderProps) {
  const [database, setDatabase] = useState<DesktopSQLiteDatabase | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    const nextDatabase = new DesktopSQLiteDatabase();
    void (async () => {
      try {
        await requireDesktopBridge().db.open(databaseName);
        await onInit?.(nextDatabase);
        if (!cancelled) setDatabase(nextDatabase);
      } catch (cause) {
        const nextError = cause instanceof Error ? cause : new Error(String(cause));
        if (!cancelled) {
          onError?.(nextError);
          setError(nextError);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [databaseName, onInit, onError]);

  if (error) throw error;
  if (!database) return null;
  return <SQLiteContext.Provider value={database}>{children}</SQLiteContext.Provider>;
}

export function useSQLiteContext(): DesktopSQLiteDatabase {
  const database = useContext(SQLiteContext);
  if (!database) throw new Error('useSQLiteContext must be used within a <SQLiteProvider>');
  return database;
}
