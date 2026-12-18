import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const currentVersion = JSON.parse(readFileSync(path.join(desktopRoot, 'package.json'), 'utf8')).version;
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-update-'));
const dataDirectory = path.join(directory, 'data');
mkdirSync(dataDirectory, { recursive: true });
const seed = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seed.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seed.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seed.close();

let manifestVersion = '9.9.9';
let baseUrl = '';
let downloadRequests = 0;
const downloadExtension = process.platform === 'darwin' ? 'dmg' : process.platform === 'win32' ? 'exe' : 'AppImage';
const downloadName = `StillAlive-9.9.9-${process.platform}-${process.arch}.${downloadExtension}`;
const downloadPath = `/download/${downloadName}`;
const downloadBody = Buffer.from('still-alive-update-e2e-payload'.repeat(4096));
const server = createServer((request, response) => {
  if (request.url === downloadPath) {
    downloadRequests += 1;
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(downloadBody.length) });
    const split = Math.floor(downloadBody.length / 2);
    response.write(downloadBody.subarray(0, split));
    setTimeout(() => response.end(downloadBody.subarray(split)), 500);
    return;
  }
  if (request.url !== '/latest-desktop.json') {
    response.writeHead(404);
    response.end('not found');
    return;
  }
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({
    versionName: manifestVersion,
    releaseNotes: '修复更新检查问题\n展示完整更新信息',
    releaseUrl: 'https://example.test/releases/tag/desktop-v9.9.9',
    downloads: { [`${process.platform}-${process.arch}`]: `${baseUrl}${downloadPath}` }
  }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
baseUrl = `http://127.0.0.1:${address.port}`;
const manifestUrl = `${baseUrl}/latest-desktop.json`;

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = directory;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;
env.STILL_ALIVE_DESKTOP_UPDATE_URL = manifestUrl;

let app;
try {
  app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:update:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });

  // 自动检查：启动后应自行弹出更新信息
  await page.getByText('发现新版本 9.9.9', { exact: true }).waitFor({ timeout: 15_000 });
  await page.getByText('修复更新检查问题', { exact: false }).waitFor({ timeout: 5_000 });
  await page.getByRole('button', { name: '稍后', exact: true }).click();
  await page.getByText('发现新版本 9.9.9', { exact: true }).waitFor({ state: 'detached', timeout: 5_000 });

  // 关于页版本号
  await page.goto('app://stillalive/about');
  await page.getByText(`VERSION ${currentVersion}`, { exact: true }).waitFor({ timeout: 10_000 });
  const aboutText = await page.locator('body').innerText();
  if (aboutText.includes('0.1.0')) throw new Error('关于页仍显示 0.1.0 版本');
  if (aboutText.includes(`VERSION ${currentVersion} (`)) throw new Error('桌面端关于页不应显示构建号');
  if (!aboutText.includes('检查更新')) throw new Error('关于页没有检查更新入口');

  // 手动检查：已是最新
  manifestVersion = currentVersion;
  await page.getByRole('button', { name: /检查更新/u }).first().click();
  await page.getByText('当前已是最新版本', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '知道了', exact: true }).click();
  await page.getByText('当前已是最新版本', { exact: true }).waitFor({ state: 'detached', timeout: 5_000 });

  // 手动检查：发现新版本
  manifestVersion = '9.9.9';
  await page.getByRole('button', { name: /检查更新/u }).first().click();
  await page.getByText('发现新版本 9.9.9', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByText('展示完整更新信息', { exact: false }).waitFor({ timeout: 5_000 });

  // 下载：主进程应用内下载，并打开下载好的安装包（stub 掉系统打开动作）
  await app.evaluate(({ shell }) => {
    shell.openPath = async (filePath) => { globalThis.__openedPath = filePath; return ''; };
    shell.openExternal = async (url) => { globalThis.__openedUrl = url; };
  });
  await page.getByRole('button', { name: '下载更新', exact: true }).click();
  await page.getByText('正在下载更新', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByRole('progressbar', { name: '更新下载进度' }).waitFor({ timeout: 5_000 });
  await page.getByText('更新已下载', { exact: true }).waitFor({ timeout: 10_000 });
  const downloaded = path.join(directory, 'updates', downloadName);
  if (!existsSync(downloaded)) throw new Error(`应用内下载的更新包不存在：${downloaded}`);
  if (statSync(downloaded).size !== downloadBody.length) throw new Error('应用内下载的更新包大小不正确');
  if (downloadRequests < 1) throw new Error('没有请求更新安装包');
  await page.getByRole('button', { name: '打开安装包', exact: true }).click();
  await page.getByText('更新已下载', { exact: true }).waitFor({ state: 'detached', timeout: 5000 });
  const opened = await app.evaluate(() => ({ path: globalThis.__openedPath, url: globalThis.__openedUrl }));
  if (opened.path !== downloaded) throw new Error(`未打开已下载的更新包：${opened.path}`);
  if (opened.url) throw new Error(`更新不应跳转外部下载页：${opened.url}`);

  // 菜单手动检查：macOS 在主应用菜单，其他平台在帮助菜单
  const menuClicked = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    for (const top of menu?.items ?? []) {
      const item = top.submenu?.items.find((entry) => entry.label === '检查更新…');
      if (!item) continue;
      item.click();
      return top.label;
    }
    return null;
  });
  if (!menuClicked) throw new Error('未找到「检查更新…」菜单');
  if (process.platform === 'darwin' && menuClicked === '帮助') throw new Error('macOS 的检查更新应在主应用菜单');
  await page.getByText('发现新版本 9.9.9', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '稍后', exact: true }).click();

  console.log('[e2e:update] 自动检查弹窗 → 关于页版本号 → 手动检查已是最新 → 发现新版本与更新说明 → 应用内下载 → 打开安装包 → 菜单检查：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  await new Promise((resolve) => server.close(resolve));
  rmSync(directory, { recursive: true, force: true });
}
