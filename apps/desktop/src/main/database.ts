import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { DesktopSqlParam, DesktopSqlRunResult, DesktopSqlValueRow } from '@still-alive/types';

function toSqlValue(value: DesktopSqlParam): SQLInputValue {
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

function toRow(row: unknown): DesktopSqlValueRow | null {
  if (row == null) return null;
  const result: DesktopSqlValueRow = {};
  for (const [key, value] of Object.entries(row as Record<string, unknown>)) result[key] = value;
  return result;
}

/**
 * 主进程 SQLite 服务。一个窗口只使用一个数据库连接；事务通过渲染层的
 * BEGIN / COMMIT / ROLLBACK 语句驱动，保持与 expo-sqlite 相同的调用语义。
 */
export class SqliteService {
  private database: DatabaseSync | null = null;
  private databasePath: string | null = null;

  constructor(private readonly dataDirectory: string) {}

  open(databaseName: string): { path: string; sqliteVersion: string } {
    if (!/^[A-Za-z0-9._-]+\.db$/.test(databaseName)) throw new Error(`无效的数据库文件名：${databaseName}`);
    fs.mkdirSync(this.dataDirectory, { recursive: true });
    const databasePath = path.join(this.dataDirectory, databaseName);
    if (this.database) this.close();
    const database = new DatabaseSync(databasePath);
    database.exec('PRAGMA journal_mode = WAL');
    database.exec('PRAGMA foreign_keys = ON');
    database.exec('PRAGMA busy_timeout = 5000');
    this.database = database;
    this.databasePath = databasePath;
    const version = database.prepare('SELECT sqlite_version() AS version').get() as { version: string };
    return { path: databasePath, sqliteVersion: String(version.version) };
  }

  close(): void {
    this.database?.close();
    this.database = null;
    this.databasePath = null;
  }

  run(sql: string, params: DesktopSqlParam[]): DesktopSqlRunResult {
    const statement = this.requireDatabase().prepare(sql);
    const result = statement.run(...params.map(toSqlValue));
    return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
  }

  get(sql: string, params: DesktopSqlParam[]): DesktopSqlValueRow | null {
    const statement = this.requireDatabase().prepare(sql);
    return toRow(statement.get(...params.map(toSqlValue)));
  }

  all(sql: string, params: DesktopSqlParam[]): DesktopSqlValueRow[] {
    const statement = this.requireDatabase().prepare(sql);
    return statement.all(...params.map(toSqlValue)).map((row) => toRow(row) ?? {});
  }

  exec(sql: string): void {
    this.requireDatabase().exec(sql);
  }

  get currentPath(): string | null {
    return this.databasePath;
  }

  private requireDatabase(): DatabaseSync {
    if (!this.database) throw new Error('桌面数据库尚未打开');
    return this.database;
  }
}
