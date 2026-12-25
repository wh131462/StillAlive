import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-ledger-'));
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

let app;
try {
  app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:ledger:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await page.goto('app://stillalive/ledger');
  await page.waitForTimeout(500);

  await page.getByLabel('记一笔').click();
  let dialog = page.getByLabel('记一笔，按 Escape 关闭');
  await dialog.getByLabel('账单金额').fill('32.5');
  await dialog.getByPlaceholder('添加备注（可选）').fill('午饭');
  await dialog.getByLabel('保存这笔').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  await page.getByRole('button', { name: '支出 ¥32.50，餐饮' }).waitFor({ timeout: 10_000 });
  await page.getByText('日期', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByText('类型', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByText('备注', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByText('金额', { exact: true }).waitFor({ timeout: 5_000 });

  await page.getByLabel('记一笔').click();
  dialog = page.getByLabel('记一笔，按 Escape 关闭');
  await dialog.getByText('收入', { exact: true }).click();
  await dialog.getByLabel('账单金额').fill('100');
  await dialog.getByLabel('保存这笔').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  await page.getByRole('button', { name: '收入 ¥100.00，工资' }).waitFor({ timeout: 10_000 });

  await page.getByRole('button', { name: '支出', exact: true }).click();
  await page.getByRole('button', { name: '支出 ¥32.50，餐饮' }).waitFor({ timeout: 5_000 });
  if (await page.getByRole('button', { name: '收入 ¥100.00，工资' }).count()) throw new Error('支出筛选仍显示收入记录');
  await page.getByRole('button', { name: '收入', exact: true }).click();
  await page.getByRole('button', { name: '收入 ¥100.00，工资' }).waitFor({ timeout: 5_000 });
  if (await page.getByRole('button', { name: '支出 ¥32.50，餐饮' }).count()) throw new Error('收入筛选仍显示支出记录');
  await page.getByRole('button', { name: '全部', exact: true }).click();

  await page.getByRole('button', { name: '支出 ¥32.50，餐饮' }).click();
  dialog = page.getByLabel('编辑账单，按 Escape 关闭');
  const amountInput = dialog.getByLabel('账单金额');
  if ((await amountInput.inputValue()) !== '32.50') throw new Error('编辑时金额没有回填');
  await amountInput.fill('45.6');
  await dialog.getByText('交通', { exact: true }).click();
  await dialog.getByLabel('保存修改').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  await page.getByRole('button', { name: '支出 ¥45.60，交通' }).waitFor({ timeout: 10_000 });

  const database = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'), { readOnly: true });
  const rows = database.prepare('SELECT type, amount_cents, category, note FROM ledger_transactions ORDER BY amount_cents').all();
  database.close();
  if (rows.length !== 2 || rows[0].amount_cents !== 4560 || rows[1].amount_cents !== 10000 || rows[0].category !== '交通') {
    throw new Error(`账本保存结果不正确：${JSON.stringify(rows)}`);
  }

  console.log('[e2e:ledger] 桌面账本表格 → 键盘输入新增支出/收入 → 筛选 → 编辑金额与分类 → 数据校验：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
}
