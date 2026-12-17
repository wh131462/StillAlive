import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileService } from '../src/main/file-service';

let directory: string;
let files: FileService;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-legacy-fs-'));
  files = new FileService(path.join(directory, 'data'), path.join(directory, 'cache'));
  const bridgeFs = {
    stat: (uri: string) => files.stat(uri),
    list: (uri: string) => files.list(uri),
    mkdir: (uri: string, options?: { intermediates?: boolean; idempotent?: boolean }) => files.mkdir(uri, options),
    remove: (uri: string, options?: { recursive?: boolean; idempotent?: boolean }) => files.remove(uri, options),
    copy: (fromUri: string, toUri: string, options?: { overwrite?: boolean }) => files.copy(fromUri, toUri, options),
    move: (fromUri: string, toUri: string, options?: { overwrite?: boolean }) => files.move(fromUri, toUri, options),
    rename: (uri: string, newName: string) => files.rename(uri, newName),
    createFile: (uri: string, options?: { intermediates?: boolean; overwrite?: boolean }) => files.createFile(uri, options),
    write: (uri: string, data: string | Uint8Array, options?: { append?: boolean; encoding?: 'utf8' | 'base64' }) => files.write(uri, data, options),
    readText: async (uri: string) => files.readText(uri),
    readTextSync: (uri: string) => files.readText(uri),
    readBase64: async (uri: string) => files.readBase64(uri),
    readBase64Sync: (uri: string) => files.readBase64(uri),
    readBytes: async (uri: string) => files.readBytes(uri),
    readBytesSync: (uri: string) => files.readBytes(uri),
    md5: (uri: string) => files.md5(uri),
    openHandle: (uri: string, mode: 'r' | 'rw' | 'w' | 'wa' | 'wt') => files.openHandle(uri, mode),
    handleRead: (handleId: number, length: number) => files.handleRead(handleId, length),
    handleWrite: (handleId: number, bytes: Uint8Array) => files.handleWrite(handleId, bytes),
    handleSeek: (handleId: number, offset: number) => files.handleSeek(handleId, offset),
    handleClose: (handleId: number) => files.handleClose(handleId)
  };
  (globalThis as unknown as { window: unknown }).window = {
    stillAliveDesktop: {
      paths: { document: 'stillalive-data://document/', cache: 'stillalive-data://cache/' },
      fs: bridgeFs
    }
  };
});

afterEach(() => {
  files.closeAllHandles();
  delete (globalThis as unknown as { window?: unknown }).window;
  rmSync(directory, { recursive: true, force: true });
});

describe('desktop legacy expo-file-system shim', () => {
  it('supports the directory, copy, md5 and text APIs used by media and EPUB bridges', async () => {
    const legacy = await import('../../mobile/src/infrastructure/platform/desktop/expo-file-system-legacy.web');
    const directoryUri = `${legacy.documentDirectory}legacy-test`;
    await legacy.makeDirectoryAsync(directoryUri, { intermediates: true });
    await legacy.writeAsStringAsync(`${directoryUri}/text.txt`, 'legacy text', {});

    const info = await legacy.getInfoAsync(`${directoryUri}/text.txt`, { md5: true });
    expect(info.exists).toBe(true);
    expect(info.isDirectory).toBe(false);
    expect(info.size).toBe(11);
    expect(info.md5).toBe('ee3f82feea087177386b7e5de1a7ee13');
    expect(await legacy.readAsStringAsync(`${directoryUri}/text.txt`)).toBe('legacy text');

    await legacy.copyAsync({ from: `${directoryUri}/text.txt`, to: `${directoryUri}/copy.txt` });
    expect(await legacy.readAsStringAsync(`${directoryUri}/copy.txt`)).toBe('legacy text');
    await legacy.deleteAsync(`${directoryUri}/copy.txt`, { idempotent: true });
    expect((await legacy.getInfoAsync(`${directoryUri}/copy.txt`)).exists).toBe(false);
  });
});
