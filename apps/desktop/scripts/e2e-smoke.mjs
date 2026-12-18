import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const userData = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-'));
const dataDirectory = path.join(userData, 'data');

mkdirSync(dataDirectory, { recursive: true });
const seeded = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seeded.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seeded.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seeded.close();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = userData;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;

let electronApp;
try {
  electronApp = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await electronApp.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:pageerror]', error.stack ?? error.message));
  page.on('console', (message) => { if (message.type() === 'error') console.error('[e2e:console]', message.text()); });
  electronApp.process().stderr?.on('data', (chunk) => console.error('[e2e:main:stderr]', String(chunk)));
  electronApp.process().stdout?.on('data', (chunk) => console.error('[e2e:main:stdout]', String(chunk)));
  await page.waitForLoadState('domcontentloaded');
  await electronApp.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.setSize(1440, 900); });
  await page.waitForTimeout(400);
  try {
    await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  } catch (error) {
    console.error('[e2e:diagnostic:url]', page.url());
    console.error('[e2e:diagnostic:body]', await page.locator('body').innerText().catch(() => '<body read failed>'));
    throw error;
  }

  const bodyText = await page.locator('body').innerText();
  if (!bodyText.includes('空间')) throw new Error('桌面首页未渲染');
  const calendarLinks = await page.getByRole('link', { name: '日历' }).count();
  if (calendarLinks < 1) throw new Error('桌面侧栏没有日历入口');
  if (await page.getByText('记录活跃度', { exact: true }).count() < 1) throw new Error('桌面空间页没有日历侧栏（双栏布局缺失）');

  // 记录入口依赖今日打卡，先通过与移动端相同的入口完成打卡。
  const checkInButtons = page.getByRole('button', { name: /打卡/ });
  await checkInButtons.nth(1).click();
  await page.getByText('写一条记录', { exact: true }).waitFor({ timeout: 10_000 });

  const menuClicked = await electronApp.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const fileMenu = menu?.items.find((item) => item.label === '文件');
    const item = fileMenu?.submenu?.items.find((entry) => entry.label === '新建记录');
    item?.click();
    return Boolean(item);
  });
  if (!menuClicked) throw new Error('未找到文件 → 新建记录菜单');
  await page.waitForURL('**/editor', { timeout: 10_000 });
  await page.getByRole('button', { name: '从侧栏完成记录' }).waitFor({ timeout: 5_000 });

  const toggled = await electronApp.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const viewMenu = menu?.items.find((item) => item.label === '视图');
    const item = viewMenu?.submenu?.items.find((entry) => entry.label === '切换侧栏');
    item?.click();
    return Boolean(item);
  });
  if (!toggled) throw new Error('未找到视图 → 切换侧栏菜单');
  const brand = page.getByTestId('desktop-sidebar-brand');
  await brand.getByRole('button', { name: '展开侧栏' }).waitFor({ timeout: 5_000 });
  if (await brand.getByRole('button').count() !== 1) throw new Error('侧栏收起后顶部应只保留头像入口');
  const collapsedWidth = await page.getByTestId('desktop-sidebar').evaluate((element) => Math.round(element.getBoundingClientRect().width));
  if (collapsedWidth > 100) throw new Error(`侧栏收起后宽度异常：${collapsedWidth}`);
  await brand.getByRole('button', { name: '展开侧栏' }).click();
  await page.getByRole('button', { name: '收起侧栏' }).waitFor({ timeout: 5_000 });
  const expandedWidth = await page.getByTestId('desktop-sidebar').evaluate((element) => Math.round(element.getBoundingClientRect().width));
  if (expandedWidth <= 100) throw new Error('点击头像后侧栏仍未展开');
  await page.getByRole('button', { name: '收起侧栏' }).click();
  await brand.getByRole('button', { name: '展开侧栏' }).waitFor({ timeout: 5_000 });

  await clickMenuHelper(electronApp, '搜索…');
  const searchInput = page.getByPlaceholder('搜索记录、人物或功能');
  await searchInput.waitFor({ timeout: 5_000 });
  await searchInput.fill('设置');
  await page.getByRole('button', { name: '页面：设置' }).waitFor({ timeout: 5_000 });
  await searchInput.press('Enter');
  await page.waitForURL('**/settings', { timeout: 10_000 });

  await clickMenuHelper(electronApp, '搜索…');
  await page.getByPlaceholder('搜索记录、人物或功能').waitFor({ timeout: 5_000 });
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('搜索记录、人物或功能').waitFor({ state: 'detached', timeout: 5_000 });

  const topbarSearch = page.getByRole('button', { name: '搜索', exact: true }).first();
  await topbarSearch.focus();
  await page.keyboard.press('Enter');
  await page.getByPlaceholder('搜索记录、人物或功能').waitFor({ timeout: 5_000 });
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('搜索记录、人物或功能').waitFor({ state: 'detached', timeout: 5_000 });
  await page.waitForTimeout(200);
  const restoredFocus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  if (restoredFocus !== '搜索') throw new Error(`命令面板关闭后焦点未恢复：${restoredFocus}`);

  await page.getByRole('link', { name: '日历' }).click();
  await page.waitForURL('**/time', { timeout: 10_000 });
  const widthAfterNavigation = await page.getByTestId('desktop-sidebar').evaluate((element) => Math.round(element.getBoundingClientRect().width));
  if (widthAfterNavigation > 100) throw new Error('切换页面后侧栏收起状态丢失');
  await page.getByRole('link', { name: '空间' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await page.getByText('记录活跃度', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });

  await page.getByRole('link', { name: '人物' }).click();
  await page.waitForURL('**/people', { timeout: 10_000 });
  await page.getByRole('button', { name: '添加人物' }).click();
  await page.getByPlaceholder('名字').fill('桌面端测试人物');
  await page.getByRole('button', { name: '创建人物' }).click();
  await page.getByRole('button', { name: '查看桌面端测试人物的人物详情' }).click();
  await page.waitForURL('**/person/*', { timeout: 10_000 });
  await page.getByRole('link', { name: '人物列表：桌面端测试人物' }).waitFor({ timeout: 10_000 });
  await page.getByRole('link', { name: '人物列表：桌面端测试人物' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '打开人物详情' }).waitFor({ timeout: 5_000 });
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: '打开人物详情' }).waitFor({ state: 'detached', timeout: 5_000 });
  await page.getByRole('link', { name: '打开关系树' }).click();
  await page.waitForURL('**/relationship-tree', { timeout: 10_000 });
  const zoomValue = page.getByText(/^\d+%$/).filter({ visible: true }).first();
  await zoomValue.waitFor({ timeout: 5_000 });
  const zoomBefore = await zoomValue.innerText();
  await page.getByRole('button', { name: '放大关系树' }).click();
  await page.waitForTimeout(400);
  const zoomAfter = await zoomValue.innerText();
  if (zoomAfter === zoomBefore) throw new Error(`关系树缩放没有生效：${zoomBefore} → ${zoomAfter}`);

  await brand.getByRole('button', { name: '展开侧栏' }).click();
  await brand.getByRole('link').click();
  await page.waitForURL((url) => url.pathname === '/data', { timeout: 10_000 });
  const activeAccountStyle = await brand.getByRole('link').evaluate((element) => {
    const style = getComputedStyle(element);
    return `${style.backgroundColor}|${style.boxShadow}`;
  });
  if (activeAccountStyle !== 'rgba(0, 0, 0, 0)|none') throw new Error(`当前头像不应出现选中高亮：${activeAccountStyle}`);

  console.log('[e2e] 桌面壳 E2E 冒烟通过：首页双栏 / 菜单新建与搜索 / 侧栏状态 / 人物列表并排 / 关系树缩放');
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
}

async function clickMenuHelper(application, label) {
  const clicked = await application.evaluate(({ Menu }, targetLabel) => {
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
