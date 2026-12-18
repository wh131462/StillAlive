import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareVersions, desktopUpdateFileName, downloadDesktopUpdateFile, evaluateDesktopUpdate, fetchDesktopUpdateCheck, getDesktopUpdateManifestUrls } from '../src/main/updater';

let server: ReturnType<typeof createServer> | null = null;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
  server = null;
});

const payload = {
  versionName: '9.9.9',
  releaseNotes: '测试版更新',
  releaseUrl: 'https://example.test/releases/tag/desktop-v9.9.9',
  downloads: {
    'darwin-arm64': 'https://example.test/StillAlive-9.9.9-mac-arm64.dmg',
    'darwin-x64': 'https://example.test/StillAlive-9.9.9-mac-x64.dmg',
    'win32-x64': 'https://example.test/StillAlive-9.9.9-win-x64.exe',
    'linux-x64': 'https://example.test/StillAlive-9.9.9-linux-x64.AppImage'
  }
};

describe('desktop release-driven updater', () => {
  it('uses the dedicated desktop manifest by default', () => {
    const previous = process.env.STILL_ALIVE_DESKTOP_UPDATE_URL;
    delete process.env.STILL_ALIVE_DESKTOP_UPDATE_URL;
    try {
      expect(getDesktopUpdateManifestUrls().every((url) => url.endsWith('/latest-desktop.json'))).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.STILL_ALIVE_DESKTOP_UPDATE_URL;
      else process.env.STILL_ALIVE_DESKTOP_UPDATE_URL = previous;
    }
  });

  it('compares versions and picks the platform download from latest-desktop.json', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.1.29', '1.1.29')).toBe(0);
    const available = evaluateDesktopUpdate(payload, '1.1.29', 'darwin', 'arm64');
    expect(available.status).toBe('available');
    expect(available.latestVersion).toBe('9.9.9');
    expect(available.downloadUrl).toContain('mac-arm64.dmg');
    expect(evaluateDesktopUpdate(payload, '9.9.9', 'win32', 'x64').status).toBe('current');
  });

  it('fetches a local latest-desktop.json source', async () => {
    server = createServer((request, response) => {
      if (request.url === '/latest-desktop.json') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(payload));
      } else {
        response.writeHead(404);
        response.end('not found');
      }
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务器未监听');
    const result = await fetchDesktopUpdateCheck(`http://127.0.0.1:${address.port}/latest-desktop.json`, '1.1.29', 'linux', 'x64');
    expect(result.status).toBe('available');
    expect(result.downloadUrl).toContain('linux-x64.AppImage');
    expect(result.releaseNotes).toBe('测试版更新');
  });

  it('returns an error when the manifest is invalid', () => {
    const result = evaluateDesktopUpdate({ downloads: {} }, '1.1.29');
    expect(result.status).toBe('error');
    expect(result.latestVersion).toBeNull();
  });

  it('downloads the platform installer with progress', async () => {
    const body = Buffer.from('still-alive-update-payload'.repeat(2048));
    server = createServer((request, response) => {
      if (request.url === '/StillAlive-9.9.9-mac-arm64.dmg') {
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) });
        const split = Math.floor(body.length / 2);
        response.write(body.subarray(0, split));
        setTimeout(() => response.end(body.subarray(split)), 20);
      } else {
        response.writeHead(404);
        response.end('not found');
      }
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务器未监听');
    const directory = await mkdtemp(path.join(tmpdir(), 'stillalive-update-download-'));
    try {
      const progress: Array<{ bytesDownloaded: number; totalBytes: number | null }> = [];
      const downloaded = await downloadDesktopUpdateFile({
        url: `http://127.0.0.1:${address.port}/StillAlive-9.9.9-mac-arm64.dmg`,
        destinationDirectory: directory,
        version: '9.9.9',
        onProgress: (state) => progress.push(state),
      });
      expect(downloaded.version).toBe('9.9.9');
      expect(downloaded.filePath).toBe(path.join(directory, 'StillAlive-9.9.9-mac-arm64.dmg'));
      expect(await readFile(downloaded.filePath)).toEqual(body);
      expect(progress.at(-1)?.bytesDownloaded).toBe(body.length);
      expect(progress.at(-1)?.totalBytes).toBe(body.length);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('derives a safe update filename from the download URL', () => {
    expect(desktopUpdateFileName('https://example.test/StillAlive-9.9.9-mac-arm64.dmg', 'darwin', 'arm64')).toBe('StillAlive-9.9.9-mac-arm64.dmg');
    expect(desktopUpdateFileName('https://example.test/', 'darwin', 'arm64')).toBe('StillAlive-update-darwin-arm64.dmg');
  });
});
