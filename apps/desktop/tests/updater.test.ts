import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { compareVersions, parseLatestVersion, probeUpdateFeed } from '../src/main/updater';

let server: ReturnType<typeof createServer> | null = null;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
  server = null;
});

describe('desktop update feed', () => {
  it('parses versions and compares numeric segments', () => {
    expect(parseLatestVersion('version: 2.1.0\nfiles: []\n')).toBe('2.1.0');
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.1.29', '1.1.29')).toBe(0);
    expect(compareVersions('1.1.29', '1.2.0')).toBe(-1);
  });

  it('checks a local generic update source', async () => {
    const file = process.platform === 'darwin' ? 'latest-mac.yml' : process.platform === 'win32' ? 'latest.yml' : 'latest-linux.yml';
    server = createServer((request, response) => {
      if (request.url === `/${file}`) {
        response.writeHead(200, { 'Content-Type': 'text/yaml' });
        response.end('version: 9.9.9\nfiles:\n  - url: StillAlive-9.9.9.zip\n');
      } else {
        response.writeHead(404);
        response.end('not found');
      }
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务器未监听');
    const result = await probeUpdateFeed(`http://127.0.0.1:${address.port}`, '1.1.29');
    expect(result.status).toBe('update-available');
    expect(result.latestVersion).toBe('9.9.9');
  });
});
