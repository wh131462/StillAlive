import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const fixturePath = path.join(desktopRoot, 'scripts/fixtures/v17-backup-sample.zip');
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-backup-fixture-'));
const dataDirectory = path.join(directory, 'data');
mkdirSync(dataDirectory, { recursive: true });
const seed = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seed.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seed.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seed.close();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = directory;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;

function verifyArchive(filePath) {
  const files = unzipSync(new Uint8Array(readFileSync(filePath)));
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  const data = JSON.parse(strFromU8(files['data.json']));
  if (manifest.schemaVersion !== 17) throw new Error(`fixture schemaVersion 不是 17: ${manifest.schemaVersion}`);
  for (const entry of manifest.files) {
    const bytes = files[entry.path];
    if (!bytes) throw new Error(`fixture 缺少文件：${entry.path}`);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    if (checksum !== entry.checksum) throw new Error(`fixture 校验和不匹配：${entry.path}`);
  }
  return { data, files, manifest };
}

async function waitForFile(filePath, timeout = 20_000) {
  const startedAt = Date.now();
  let previousSize = -1;
  while (Date.now() - startedAt < timeout) {
    if (existsSync(filePath)) {
      const size = statSync(filePath).size;
      if (size > 0 && size === previousSize) return;
      previousSize = size;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待导出文件超时：${filePath}`);
}

const original = verifyArchive(fixturePath);
let app;
try {
  app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:backup-fixture:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, fixturePath);
  await page.goto('app://stillalive/backup');
  await page.getByRole('button', { name: /选择备份并开始导入/ }).first().click();
  await page.getByText('已通过结构与摘要校验').waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '继续选择导入方式' }).click();
  await page.getByRole('button', { name: '覆盖恢复' }).click();
  await page.getByRole('button', { name: '覆盖并恢复' }).click();
  await page.getByText('恢复完成').waitFor({ timeout: 20_000 });
  await page.getByRole('button', { name: '知道了' }).click();

  const exportedPath = path.join(directory, 'roundtrip.zip');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, exportedPath);
  await page.getByRole('button', { name: /导出备份/ }).first().click();
  await waitForFile(exportedPath);
  const roundtrip = verifyArchive(exportedPath);
  if (JSON.stringify(roundtrip.data.posts.map((post) => post.id)) !== JSON.stringify(original.data.posts.map((post) => post.id))) throw new Error('往返后记录不一致');
  for (const key of ['posts', 'people', 'media', 'checkIns']) {
    if (roundtrip.data[key].length !== original.data[key].length) throw new Error(`往返后 ${key} 数量不一致`);
  }
  if (!roundtrip.data.posts.some((post) => post.bodyMarkdown.includes('桌面端完整备份互导记录'))) throw new Error('fixture 记录没有恢复');
  if (Object.keys(original.files).some((name) => name.startsWith('markdown/')) && !Object.keys(roundtrip.files).some((name) => name.startsWith('markdown/'))) throw new Error('往返后缺少 markdown 文件');

  await page.getByRole('link', { name: '空间' }).first().click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await page.getByText('桌面端完整备份互导记录').filter({ visible: true }).first().waitFor({ timeout: 10_000 });

  console.log('[e2e:backup-fixture] v17 共享导出样本（记录/人物/媒体/打卡数量与 manifest 校验和）→ 桌面导入恢复 → 桌面再导出 → 同一校验函数与数量断言：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
}
