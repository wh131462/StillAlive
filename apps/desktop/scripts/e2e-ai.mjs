import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-ai-'));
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
  await app.context().addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.__aiTestCalls = [];
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url ?? '';
      if (url.startsWith('https://ai.local.test/')) {
        window.__aiTestCalls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : null });
        if (url.endsWith('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'mock-model' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({
          choices: [{ message: { content: '这是本地模拟的 AI 回复。' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 12, completion_tokens: 6 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input, init);
    };
  });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:ai:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await page.goto('app://stillalive/ai-settings');
  await page.waitForTimeout(500);

  await page.getByRole('switch').first().click();
  await page.getByText('添加服务商', { exact: true }).click();
  await page.getByPlaceholder(/可选，默认/).fill('本地模拟');
  await page.getByPlaceholder('https://api.deepseek.com').fill('https://ai.local.test');
  await page.getByPlaceholder('可以先留空，保存后再选择').fill('mock-model');
  await page.getByPlaceholder('粘贴 API Key').fill('local-test-key');
  await page.getByText('保存', { exact: true }).last().click();
  await page.getByText('本地模拟', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByText('已连接').waitFor({ timeout: 10_000 });
  await page.getByText('默认', { exact: true }).waitFor({ timeout: 5_000 });

  await page.goto('app://stillalive/ai');
  await page.waitForTimeout(700);
  const sidebar = page.getByTestId('desktop-ai-history');
  await sidebar.waitFor({ timeout: 10_000 });
  await sidebar.getByText('还没有历史对话', { exact: true }).waitFor({ timeout: 5_000 });
  if (await page.getByRole('button', { name: '历史对话', exact: true }).count()) throw new Error('桌面端仍保留移动端历史弹窗入口');
  if (await page.getByRole('button', { name: '新对话', exact: true }).count() !== 1) throw new Error('桌面端新对话按钮应只有一个');
  if (await page.getByText('新对话', { exact: true }).count()) throw new Error('桌面端新对话按钮不应再显示文字');
  if (await page.getByTestId('desktop-page-header').getByRole('button', { name: '收起历史对话' }).count()) throw new Error('收起历史对话入口不应放在页面头部');
  await sidebar.getByRole('button', { name: '收起历史对话' }).waitFor({ timeout: 5_000 });

  await page.getByPlaceholder('问点什么…').fill('本地测试问题');
  const composerOutline = await page.getByPlaceholder('问点什么…').evaluate((element) => getComputedStyle(element).outlineStyle);
  if (composerOutline !== 'none') throw new Error(`桌面端聊天输入框聚焦仍显示轮廓：${composerOutline}`);
  await page.getByLabel('发送', { exact: true }).click();
  await page.getByText('这是本地模拟的 AI 回复。', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await sidebar.getByText('本地测试问题', { exact: true }).waitFor({ timeout: 10_000 });
  const calls = await page.evaluate(() => window.__aiTestCalls ?? []);
  const chatCall = calls.find((call) => call.url === 'https://ai.local.test/chat/completions' && call.body?.includes('本地测试问题'));
  if (!chatCall) throw new Error('没有捕捉到带本地问题的 AI 请求');

  await page.getByRole('button', { name: '新对话', exact: true }).click();
  await sidebar.getByText('本地测试问题', { exact: true }).click();
  await page.getByText('这是本地模拟的 AI 回复。', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });

  await sidebar.getByRole('button', { name: '收起历史对话' }).click();
  if (await sidebar.count()) throw new Error('收起后历史列表仍然显示');
  await page.getByTestId('desktop-page-header-leading').getByRole('button', { name: '显示历史对话' }).click();
  await sidebar.waitFor({ timeout: 5_000 });

  console.log('[e2e:ai] 桌面 AI 设置 → 添加服务商 → 侧栏会话列表 → 发送本地模拟请求 → 显示回复 → 切换历史会话 → 收起/展开历史列表：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
}
