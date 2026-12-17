import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileService } from '../src/main/file-service';

let directory: string;
let files: FileService;

const doc = (relative: string): string => `stillalive-data://document/${relative}`;
const cache = (relative: string): string => `stillalive-data://cache/${relative}`;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-fs-'));
  files = new FileService(path.join(directory, 'data'), path.join(directory, 'cache'));
});

afterEach(() => {
  files.closeAllHandles();
  rmSync(directory, { recursive: true, force: true });
});

describe('FileService', () => {
  it('writes, reads and stats text files inside the data root', () => {
    files.write(doc('hello.txt'), 'hello');
    expect(files.readText(doc('hello.txt'))).toBe('hello');
    expect(files.readBase64(doc('hello.txt'))).toBe('aGVsbG8=');
    expect(Array.from(files.readBytes(doc('hello.txt')))).toEqual([104, 101, 108, 108, 111]);
    expect(files.md5(doc('hello.txt'))).toBe('5d41402abc4b2a76b9719d911017c592');
    expect(files.stat(doc('hello.txt'))).toMatchObject({ exists: true, isDirectory: false, size: 5 });
    expect(files.stat(doc('missing.txt')).exists).toBe(false);
  });

  it('creates directories and lists files and directories', () => {
    files.mkdir(doc('media/'), { intermediates: true });
    files.mkdir(doc('media/'), { intermediates: true, idempotent: true });
    files.write(doc('media/a.txt'), 'a');
    files.mkdir(doc('media/album/'), { intermediates: true });
    const entries = files.list(doc('media/')).map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory }));
    expect(entries).toEqual([
      { name: 'a.txt', isDirectory: false },
      { name: 'album', isDirectory: true }
    ]);
    expect(files.stat(doc('media/album/'))).toMatchObject({ exists: true, isDirectory: true });
  });

  it('copies, moves, renames and removes files', () => {
    files.write(doc('source.txt'), 'original');
    files.copy(doc('source.txt'), doc('copy.txt'));
    expect(files.readText(doc('copy.txt'))).toBe('original');
    expect(() => files.copy(doc('source.txt'), doc('copy.txt'))).toThrow();
    files.copy(doc('source.txt'), doc('copy.txt'), { overwrite: true });
    files.move(doc('copy.txt'), doc('moved.txt'));
    expect(files.stat(doc('copy.txt')).exists).toBe(false);
    expect(files.readText(doc('moved.txt'))).toBe('original');
    const renamed = files.rename(doc('moved.txt'), 'renamed.txt');
    expect(renamed).toBe(doc('renamed.txt'));
    files.remove(doc('renamed.txt'));
    expect(files.stat(doc('renamed.txt')).exists).toBe(false);
    files.remove(doc('renamed.txt'), { idempotent: true });
  });

  it('rejects paths outside the application data roots', () => {
    expect(() => files.stat('stillalive-data://document/../outside.txt')).toThrow();
    expect(() => files.stat('stillalive-data://document/%2e%2e/outside.txt')).toThrow();
    expect(() => files.stat('stillalive-data://other/file.txt')).toThrow();
    expect(() => files.stat('file:///etc/passwd')).toThrow();
    expect(() => files.rename(doc('a.txt'), '../escape.txt')).toThrow();
  });

  it('provides file handles with offset control', () => {
    files.write(doc('handle.txt'), 'hello world');
    const readHandle = files.openHandle(doc('handle.txt'), 'r');
    expect(readHandle.size).toBe(11);
    const first = files.handleRead(readHandle.id, 5);
    expect(Buffer.from(first.bytes).toString('utf8')).toBe('hello');
    expect(first.offset).toBe(5);
    files.handleSeek(readHandle.id, 6);
    const second = files.handleRead(readHandle.id, 5);
    expect(Buffer.from(second.bytes).toString('utf8')).toBe('world');
    files.handleClose(readHandle.id);
    expect(() => files.handleRead(readHandle.id, 1)).toThrow();

    const writeHandle = files.openHandle(doc('written.txt'), 'w');
    files.handleWrite(writeHandle.id, Uint8Array.from(Buffer.from('abc')));
    files.handleWrite(writeHandle.id, Uint8Array.from(Buffer.from('de')));
    files.handleClose(writeHandle.id);
    expect(files.readText(doc('written.txt'))).toBe('abcde');
  });

  it('supports cache URIs and creates both roots on startup', () => {
    files.mkdir(cache('tmp/'), { intermediates: true });
    files.write(cache('tmp/item.txt'), 'cached');
    expect(files.readText(cache('tmp/item.txt'))).toBe('cached');
    expect(files.stat(cache('tmp/')).isDirectory).toBe(true);
  });
});
