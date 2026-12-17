import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const masterPassword = 'vault-master-e2e-123';
const profiles = [];

function createProfile() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-vault-backup-'));
  const dataDirectory = path.join(directory, 'data');
  mkdirSync(dataDirectory, { recursive: true });
  const database = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
  database.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  database.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
  database.close();
  profiles.push(directory);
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
  page.on('pageerror', (error) => console.error('[e2e:vault-backup:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  return { app, page };
}

let appA;
let appB;
let pageA;
let pageB;
try {
  const profileA = createProfile();
  ({ app: appA, page: pageA } = await launch(profileA));
  await pageA.goto('app://stillalive/vault');
  await pageA.getByRole('button', { name: '创建密码本' }).waitFor({ timeout: 10_000 });
  await pageA.getByLabel('主密码', { exact: true }).fill(masterPassword);
  await pageA.getByLabel('再次输入主密码', { exact: true }).fill(masterPassword);
  await pageA.getByRole('button', { name: '创建密码本' }).click();
  await pageA.getByRole('button', { name: '立即锁定密码本' }).waitFor({ timeout: 10_000 });

  const exportedPath = path.join(profileA, 'with-vault.zip');
  await appA.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, exportedPath);
  await pageA.goto('app://stillalive/backup');
  await pageA.getByRole('button', { name: /导出备份/ }).first().click();
  const startedAt = Date.now();
  while (!existsSync(exportedPath) && Date.now() - startedAt < 20_000) await new Promise((resolve) => setTimeout(resolve, 200));
  if (!existsSync(exportedPath)) throw new Error('包含密码本的备份未生成');
  await new Promise((resolve) => setTimeout(resolve, 500));
  const archive = unzipSync(new Uint8Array(readFileSync(exportedPath)));
  if (!archive['vault.enc']) throw new Error('导出的备份不包含 vault.enc');
  await appA.close();
  appA = undefined;

  const profileB = createProfile();
  ({ app: appB, page: pageB } = await launch(profileB));
  await appB.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, exportedPath);
  await pageB.goto('app://stillalive/backup');
  await pageB.getByRole('button', { name: /选择备份并开始导入/ }).first().click();
  await pageB.getByText('已通过结构与摘要校验').waitFor({ timeout: 10_000 });
  await pageB.getByText('恢复备份中的密码本', { exact: true }).click();
  await pageB.getByLabel('备份密码本主密码', { exact: true }).fill(masterPassword);
  await pageB.getByText('验证并恢复密码本', { exact: true }).click();
  await pageB.getByText('验证并恢复', { exact: true }).click();
  await pageB.getByText('密码本恢复完成').waitFor({ timeout: 20_000 });
  await pageB.getByRole('button', { name: '知道了' }).click();

  await pageB.goto('app://stillalive/vault');
  await pageB.getByText('输入主密码', { exact: true }).waitFor({ timeout: 10_000 });
  await pageB.getByLabel('主密码', { exact: true }).fill(masterPassword);
  await pageB.getByRole('button', { name: '解锁', exact: true }).click();
  await pageB.getByRole('button', { name: '立即锁定密码本' }).waitFor({ timeout: 10_000 });
  await appB.close();
  appB = undefined;

  console.log('[e2e:vault-backup] 密码本备份包含 vault.enc → 新配置恢复密码本 → 用原主密码解锁：通过');
} finally {
  if (appA) await appA.close().catch(() => undefined);
  if (appB) await appB.close().catch(() => undefined);
  for (const profile of profiles) rmSync(profile, { recursive: true, force: true });
}
