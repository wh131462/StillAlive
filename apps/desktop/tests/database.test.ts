import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteService } from '../src/main/database';

let directory: string;
let database: SqliteService;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-db-'));
  database = new SqliteService(directory);
  database.open('test.db');
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

describe('SqliteService', () => {
  it('creates tables and returns run / get / all results', () => {
    database.exec('CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT, archived INTEGER NOT NULL DEFAULT 0)');
    const inserted = database.run('INSERT INTO items (id, name, archived) VALUES (?, ?, ?)', ['a', 'Alpha', true]);
    expect(inserted).toEqual({ changes: 1, lastInsertRowId: 1 });
    expect(database.get('SELECT id, name, archived FROM items WHERE name = ?', ['Alpha'])).toEqual({ id: 'a', name: 'Alpha', archived: 1 });
    expect(database.get('SELECT id FROM items WHERE id = ?', ['missing'])).toBeNull();
    expect(database.all('SELECT id FROM items ORDER BY id', [])).toEqual([{ id: 'a' }]);
  });

  it('rolls back an explicit transaction when the caller rolls back', () => {
    database.exec('CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT)');
    database.run('INSERT INTO items (id, name) VALUES (?, ?)', ['a', 'before']);
    database.exec('BEGIN IMMEDIATE');
    database.run('UPDATE items SET name = ? WHERE id = ?', ['after', 'a']);
    database.exec('ROLLBACK');
    expect(database.get('SELECT name FROM items WHERE id = ?', ['a'])).toEqual({ name: 'before' });
  });

  it('persists PRAGMA user_version across close and reopen', () => {
    database.exec('PRAGMA user_version = 49');
    database.close();
    database.open('test.db');
    expect(database.get('PRAGMA user_version', [])).toEqual({ user_version: 49 });
  });

  it('rejects database names that escape the data directory', () => {
    expect(() => database.open('../outside.db')).toThrow();
    expect(() => database.open('nested/inside.db')).toThrow();
  });

  it('surfaces SQL errors to the caller', () => {
    expect(() => database.run('INSERT INTO missing_table (id) VALUES (?)', ['a'])).toThrow();
  });
});
