import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const createdProfiles = [];

function createProfile() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-backup-'));
  const dataDirectory = path.join(directory, 'data');
  mkdirSync(dataDirectory, { recursive: true });
  const database = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
  database.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  database.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
  database.close();
  createdProfiles.push(directory);
  return directory;
}

function environmentFor(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.STILL_ALIVE_DESKTOP_SMOKE;
  env.STILL_ALIVE_DESKTOP_USER_DATA = profile;
  env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;
  return env;
}

async function launch(profile) {
  const app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env: environmentFor(profile) });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  return { app, page };
}

async function clickMenu(app, label) {
  const clicked = await app.evaluate(({ Menu }, targetLabel) => {
    const menu = Menu.getApplicationMenu();
    for (const item of menu?.items ?? []) {
      const match = item.submenu?.items.find((entry) => entry.label === targetLabel);
      if (match) {
        match.click();
        return true;
      }
    }
    return false;
  }, label);
  if (!clicked) throw new Error(`菜单项不存在：${label}`);
}

async function waitForStableFile(filePath, timeout = 20_000) {
  const startedAt = Date.now();
  let previousSize = -1;
  while (Date.now() - startedAt < timeout) {
    if (existsSync(filePath)) {
      const size = statSync(filePath).size;
      if (size > 0 && size === previousSize) return size;
      previousSize = size;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待导出文件超时：${filePath}`);
}

let appA;
let appB;
let pageA;
let pageB;
try {
  const recordText = '桌面端完整备份互导记录';
  const profileA = createProfile();
  ({ app: appA, page: pageA } = await launch(profileA));
  await appA.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1024, 720);
  });
  await pageA.waitForTimeout(500);

  await pageA.getByRole('button', { name: /打卡/ }).nth(1).click();
  await pageA.getByText('写一条记录', { exact: true }).waitFor({ timeout: 10_000 });
  await pageA.getByRole('button', { name: '新建记录' }).first().click();
  await pageA.waitForURL('**/editor', { timeout: 10_000 });
  await pageA.locator('[contenteditable="true"]').first().click();
  await pageA.keyboard.type(recordText);
  await pageA.getByRole('button', { name: '从侧栏完成记录' }).waitFor({ timeout: 5_000 });
  await pageA.getByRole('button', { name: '从侧栏完成记录' }).click();
  await pageA.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await pageA.getByText(recordText).first().waitFor({ timeout: 10_000 });

  const exportedPath = path.join(profileA, 'desktop-backup.zip');
  await appA.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, exportedPath);
  await clickMenu(appA, '导出备份…');
  await pageA.waitForURL('**/backup', { timeout: 10_000 });
  await pageA.getByRole('button', { name: /导出备份/ }).first().click();
  await waitForStableFile(exportedPath);

  const archive = unzipSync(new Uint8Array(readFileSync(exportedPath)));
  if (!archive['manifest.json'] || !archive['data.json']) throw new Error('导出的备份缺少 manifest.json 或 data.json');
  const manifest = JSON.parse(strFromU8(archive['manifest.json']));
  const data = JSON.parse(strFromU8(archive['data.json']));
  if (manifest.schemaVersion !== 17) throw new Error(`备份 schemaVersion 不是 17：${manifest.schemaVersion}`);
  if (!data.posts.some((post) => post.bodyMarkdown.includes(recordText))) throw new Error('导出的 data.json 缺少测试记录');
  if (!Array.isArray(data.checkIns) || data.checkIns.length === 0) throw new Error('导出的 data.json 缺少打卡记录');
  if (process.env.STILL_ALIVE_DESKTOP_BACKUP_FIXTURE) {
    copyFileSync(exportedPath, path.resolve(process.env.STILL_ALIVE_DESKTOP_BACKUP_FIXTURE));
  }
  await appA.close();
  appA = undefined;

  const profileB = createProfile();
  ({ app: appB, page: pageB } = await launch(profileB));
  await appB.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, exportedPath);
  await clickMenu(appB, '导入备份…');
  await pageB.waitForURL('**/backup', { timeout: 10_000 });
  await pageB.getByRole('button', { name: /选择备份并开始导入/ }).first().click();
  await pageB.getByText('已通过结构与摘要校验').waitFor({ timeout: 10_000 });
  await pageB.getByRole('button', { name: '继续选择导入方式' }).click();
  await pageB.getByRole('button', { name: '覆盖恢复' }).click();
  await pageB.getByRole('button', { name: '覆盖并恢复' }).click();
  await pageB.getByText('恢复完成').waitFor({ timeout: 20_000 });
  await pageB.getByRole('button', { name: '知道了' }).click();

  await pageB.getByRole('button', { name: /选择备份并开始导入/ }).first().click();
  await pageB.getByText('已通过结构与摘要校验').waitFor({ timeout: 10_000 });
  await pageB.getByRole('button', { name: '继续选择导入方式' }).click();
  await pageB.getByRole('button', { name: '合并导入' }).click();
  await pageB.getByText('合并完成').waitFor({ timeout: 20_000 });
  await pageB.getByRole('button', { name: '知道了' }).click();

  const invalidArchive = path.join(profileB, 'not-a-backup.zip');
  writeFileSync(invalidArchive, 'this is not a zip archive');
  await appB.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, invalidArchive);
  await pageB.getByRole('button', { name: /选择备份并开始导入/ }).first().click();
  await pageB.getByText('无法读取备份').waitFor({ timeout: 10_000 });
  await pageB.getByRole('button', { name: '知道了' }).click();

  await pageB.getByRole('link', { name: '空间' }).first().click();
  await pageB.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await pageB.getByText('我的动态', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  try {
    await pageB.getByText(recordText).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  } catch (error) {
    console.error('[e2e:backup] 首页未找到可见测试记录');
    console.error((await pageB.locator('body').innerText()).slice(0, 2000));
    console.error(await pageB.getByText(recordText).evaluateAll((elements) => elements.map((element) => ({
      display: getComputedStyle(element).display,
      html: element.parentElement?.outerHTML.slice(0, 300)
    }))));
    await pageB.screenshot({ path: '/tmp/e2e-backup-failure.png' });
    throw error;
  }
  await appB.close();
  appB = undefined;

  console.log('[e2e:backup] 桌面端导出 → 校验 manifest/data → 全新数据目录导入并恢复记录：通过');
} finally {
  if (appA) await appA.close().catch(() => undefined);
  if (appB) await appB.close().catch(() => undefined);
  for (const directory of createdProfiles) rmSync(directory, { recursive: true, force: true });
}
