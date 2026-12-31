import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const userData = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-routes-'));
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

const routes = [
  '/', '/time', '/people', '/data', '/ai', '/settings', '/backup', '/bookshelf', '/music-box', '/ledger',
  '/vault', '/lan-sync', '/tag-management', '/relationship-tree', '/about', '/privacy-policy', '/excerpts', '/book-list',
  '/music-playlist', '/ai-memory', '/ai-settings', '/ai-usage', '/permissions', '/debug', '/ledger-summary', '/reader'
];
const desktopPrimaryRoutes = ['/', '/time', '/people', '/data', '/ai', '/settings', '/bookshelf', '/music-box', '/ledger', '/vault', '/lan-sync'];

let electronApp;
try {
  electronApp = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await electronApp.firstWindow();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });

  const secureResult = await page.evaluate(async () => {
    const secure = window.stillAliveDesktop.secure;
    const available = await secure.isAvailable();
    await secure.set('e2e:secret', '明文测试值');
    const value = await secure.getItem?.('e2e:secret') ?? await secure.get('e2e:secret');
    await secure.delete('e2e:secret');
    const afterDelete = await secure.get('e2e:secret');
    return { available, value, afterDelete, biometric: secure.canUseBiometricAuthentication() };
  });
  const secureFile = path.join(userData, 'secure-store.json');
  if (secureResult.available) {
    if (secureResult.value !== '明文测试值') throw new Error('安全存储读写往返失败');
    if (secureResult.afterDelete !== null) throw new Error('安全存储删除失败');
    if (!existsSync(secureFile) || readFileSync(secureFile, 'utf8').includes('明文测试值')) throw new Error('安全存储把明文写入了磁盘');
  }

  const notificationResult = await page.evaluate(async () => {
    const notifications = window.stillAliveDesktop.notifications;
    const permission = await notifications.getPermission();
    if (permission !== 'granted') return { permission };
    const scheduledId = await notifications.schedule({ title: 'e2e 通知', body: '计划取消', triggerAt: Date.now() + 60_000 });
    const listed = await notifications.list();
    await notifications.cancel(scheduledId);
    const afterCancel = await notifications.list();
    await notifications.schedule({ title: 'e2e 通知', body: '到点触发', triggerAt: Date.now() + 300 });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const afterFiring = await notifications.list();
    return {
      permission,
      scheduledId,
      listedCount: listed.length,
      afterCancelCount: afterCancel.length,
      afterFiringCount: afterFiring.length
    };
  });
  if (notificationResult.permission === 'granted') {
    if (notificationResult.listedCount < 1 || notificationResult.afterCancelCount !== 0) throw new Error('桌面通知调度或取消失败');
    if (notificationResult.afterFiringCount !== 0) throw new Error('桌面通知到点后仍未从计划中移除');
  }

  const fontResult = await page.evaluate(async () => {
    const fonts = await window.stillAliveDesktop.fonts.list();
    return { count: fonts.length, sample: fonts[0] ?? null };
  });
  if (!fontResult.count) throw new Error('桌面系统字体枚举为空');

  const failures = [];
  for (const route of routes) {
    pageErrors.length = 0;
    await page.goto(`app://stillalive${route}`);
    await page.waitForTimeout(600);
    const pathname = new URL(page.url()).pathname;
    const textLength = await page.evaluate(() => document.body.innerText.trim().length);
    const backButtons = await page.getByRole('button', { name: '返回', exact: true }).count();
    // 阅读器、独立预览页与未传 id 的书单/歌单页需要具体参数，空参数下只显示缺失提示。
    const requiresParams = route === '/reader' || route === '/file-preview';
    const emptyDetailRoute = route === '/book-list' || route === '/music-playlist';
    const primaryRoute = desktopPrimaryRoutes.includes(route);
    const needsBackButton = !primaryRoute && !requiresParams;
    const minTextLength = emptyDetailRoute ? 40 : 100;
    if (pageErrors.length > 0 || (!requiresParams && textLength < minTextLength) || (primaryRoute && backButtons > 0) || (needsBackButton && backButtons === 0)) failures.push({ route, pathname, textLength, backButtons, errors: [...pageErrors] });
  }
  if (failures.length > 0) {
    throw new Error(`桌面路由冒烟失败：${JSON.stringify(failures, null, 2)}`);
  }

  await page.goto('app://stillalive/settings');
  await page.getByText('登录时启动', { exact: true }).waitFor({ timeout: 10_000 });
  const settingsText = await page.locator('body').innerText();
  if (settingsText.includes('系统权限') || settingsText.includes('APK') || settingsText.includes('Google Play')) throw new Error('桌面设置仍显示移动端入口');

  await page.goto('app://stillalive/vault');
  await page.getByRole('button', { name: '创建密码本' }).waitFor({ timeout: 10_000 });
  await page.getByLabel('主密码', { exact: true }).fill('e2e-master-pass');
  await page.getByLabel('再次输入主密码', { exact: true }).fill('e2e-master-pass');
  await page.getByRole('button', { name: '创建密码本' }).click();
  await page.getByRole('button', { name: '立即锁定密码本' }).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '立即锁定密码本' }).click();
  await page.getByLabel('主密码', { exact: true }).fill('e2e-master-pass');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('button', { name: '立即锁定密码本' }).waitFor({ timeout: 10_000 });

  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('stillalive:notifications:response', { data: { postId: 'notification-click-target' } });
  });
  await page.waitForURL('**/post/notification-click-target', { timeout: 10_000 });

  console.log(`[e2e:routes] ${routes.length} 个桌面路由渲染通过；安全存储往返通过（可用：${secureResult.available}）；通知调度/触发/取消与响应跳转通过（${notificationResult.permission}）；系统字体 ${fontResult.count} 个；密码本创建/锁定/解锁通过`);
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
}
