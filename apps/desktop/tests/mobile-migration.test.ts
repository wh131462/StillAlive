import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteService } from '../src/main/database';

vi.mock('../../mobile/src/infrastructure/platform/persistent-log', () => ({
  writePersistentLog: () => undefined,
  writePersistentError: () => undefined
}));

const schemaPath = path.resolve(fileURLToPath(new URL('../../mobile/src/infrastructure/database/sqlite-schema.ts', import.meta.url)));
const schemaSource = readFileSync(schemaPath, 'utf8');
const firstMigration = /if \(currentVersion < 1\) await db\.execAsync\(`([\s\S]*?)`\);/u.exec(schemaSource)?.[1];

let directory: string;
let database: SqliteService;

function normalizeParams(params: unknown[]): (string | number | boolean | null | Uint8Array)[] {
  if (params.length === 1 && Array.isArray(params[0])) return params[0] as (string | number | boolean | null | Uint8Array)[];
  return params as (string | number | boolean | null | Uint8Array)[];
}

function migrateAdapter() {
  return {
    execAsync: async (sql: string) => database.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => database.run(sql, normalizeParams(params)),
    getFirstAsync: async (sql: string, ...params: unknown[]) => database.get(sql, normalizeParams(params)),
    getAllAsync: async (sql: string, ...params: unknown[]) => database.all(sql, normalizeParams(params))
  };
}

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-migration-'));
  database = new SqliteService(directory);
  database.open('migration.db');
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

describe('mobile schema migration on the desktop SQLite service', () => {
  // 迁移需要依次执行 v1 到当前版本的全部 schema，Windows CI 上磁盘同步耗时可能超过默认 5s。
  const migrationTimeout = 30_000;

  it('upgrades a real v1 database from the mobile schema to the current version', async () => {
    if (!firstMigration) throw new Error('未找到 schema 的 v1 迁移段');
    database.exec(firstMigration);
    expect(database.get('PRAGMA user_version', [])).toEqual({ user_version: 1 });
    database.run('INSERT INTO checkins (id, day_key, created_at) VALUES (?, ?, ?)', ['checkin_old', '2026-01-01', '2026-01-01T00:00:00.000Z']);

    const { migrateDatabase } = await import('../../mobile/src/infrastructure/database/sqlite-schema');
    await migrateDatabase(migrateAdapter() as never);

    expect(database.get('PRAGMA user_version', [])).toEqual({ user_version: 50 });
    expect(database.get('SELECT id FROM checkins WHERE id = ?', ['checkin_old'])).toEqual({ id: 'checkin_old' });
    const columns = database.all('PRAGMA table_info(posts)', []).map((column) => column.name);
    expect(columns).toContain('liked');
    expect(columns).toContain('liked_updated_at');
    const lanPeersTable = database.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lan_peers'", []);
    const lanMessagesTable = database.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lan_messages'", []);
    expect(lanPeersTable).toEqual({ name: 'lan_peers' });
    expect(lanMessagesTable).toEqual({ name: 'lan_messages' });
  }, migrationTimeout);

  it('is idempotent when the current version is already applied', async () => {
    const { migrateDatabase } = await import('../../mobile/src/infrastructure/database/sqlite-schema');
    await migrateDatabase(migrateAdapter() as never);
    await migrateDatabase(migrateAdapter() as never);
    expect(database.get('PRAGMA user_version', [])).toEqual({ user_version: 50 });
  }, migrationTimeout);
});
