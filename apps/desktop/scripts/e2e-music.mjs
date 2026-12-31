import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-music-'));
const profile = path.join(directory, 'profile');
const dataDirectory = path.join(profile, 'data');
mkdirSync(dataDirectory, { recursive: true });
const seed = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seed.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seed.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seed.close();

function writeTestWav(filePath, frequency) {
  const sampleRate = 16000;
  const sampleCount = sampleRate * 2;
  const buffer = Buffer.alloc(44 + sampleCount * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + sampleCount * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(sampleCount * 2, 40);
  for (let index = 0; index < sampleCount; index += 1) {
    buffer.writeInt16LE(Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * frequency) * 4000), 44 + index * 2);
  }
  writeFileSync(filePath, buffer);
}

const firstWav = path.join(directory, 'music-a.wav');
const secondWav = path.join(directory, 'music-b.wav');
const qmcFixture = path.join(directory, 'qmc0-fixture.qmc0');
writeTestWav(firstWav, 330);
writeTestWav(secondWav, 440);
const qmcTestData = path.resolve(desktopRoot, '../mobile/modules/stillalive-music-unlocker/native/src/algo/qmc/testdata');
writeFileSync(qmcFixture, Buffer.concat([
  readFileSync(path.join(qmcTestData, 'qmc0_static_raw.bin')),
  readFileSync(path.join(qmcTestData, 'qmc0_static_suffix.bin'))
]));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = profile;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;

let app;
try {
  app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:music:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await page.goto('app://stillalive/music-box');
  await page.waitForTimeout(500);

  await app.evaluate(({ dialog }, sources) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: sources });
  }, [firstWav, secondWav]);
  await page.getByRole('button', { name: '导入音乐' }).first().click();
  await page.getByText('2 首音乐', { exact: true }).waitFor({ timeout: 15_000 });
  await page.getByText('music-a', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByText('music-b', { exact: true }).waitFor({ timeout: 10_000 });

  await page.getByText('music-a', { exact: true }).first().click();
  if (new URL(page.url()).pathname !== '/music-box') throw new Error('桌面曲库单击歌曲应就地播放');
  const initialMusicBar = page.getByTestId('desktop-music-bar');
  await initialMusicBar.waitFor({ timeout: 10_000 });
  if (!(await initialMusicBar.innerText()).includes('music-a')) throw new Error('底部播放栏未显示当前播放曲目 music-a');
  await initialMusicBar.getByLabel('暂停音乐').waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => document.body.innerText.includes('0:01'), null, { timeout: 10_000 });
  await initialMusicBar.getByLabel('打开音乐播放页').click();
  await page.waitForURL('**/music-player', { timeout: 10_000 });
  await page.getByLabel('暂停', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  const pausedBefore = await page.locator('text=/^0:0[0-9]$/').allInnerTexts();
  await page.getByLabel('暂停', { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel('播放', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
  await page.waitForTimeout(700);
  const pausedAfter = await page.locator('text=/^0:0[0-9]$/').allInnerTexts();
  if (pausedAfter[0] !== pausedBefore[0]) throw new Error('暂停后播放时间仍在前进');
  await page.getByLabel('播放', { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel('暂停', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });

  await page.getByLabel('下一首').click();
  await page.getByText('music-b', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.getByRole('link', { name: '空间' }).first().click();
  await page.waitForURL('app://stillalive/', { timeout: 10_000 });
  if (await page.getByTestId('desktop-music-bar').count()) throw new Error('非音乐页面不应显示底部播放栏');
  const musicBubble = page.getByTestId('desktop-music-bubble');
  await musicBubble.waitFor({ timeout: 10_000 });
  const beforeBox = await musicBubble.boundingBox();
  if (!beforeBox) throw new Error('无法读取悬浮气泡位置');
  await page.mouse.move(beforeBox.x + beforeBox.width / 2, beforeBox.y + beforeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(beforeBox.x + beforeBox.width / 2 - 120, beforeBox.y + beforeBox.height / 2 - 60, { steps: 8 });
  await page.mouse.up();
  if (await page.getByTestId('desktop-music-bubble-expanded').count()) throw new Error('拖拽悬浮气泡不应触发自动展开');
  const afterBox = await musicBubble.boundingBox();
  if (!afterBox || beforeBox.x - afterBox.x < 80) throw new Error(`悬浮气泡拖拽未生效：${JSON.stringify({ beforeBox, afterBox })}`);
  await musicBubble.click();
  const expandedBubble = page.getByTestId('desktop-music-bubble-expanded');
  await expandedBubble.waitFor({ timeout: 5_000 });
  if (!(await expandedBubble.innerText()).includes('music-b')) throw new Error('跨页面悬浮气泡丢失当前曲目');
  await expandedBubble.getByLabel('暂停音乐').waitFor({ timeout: 5_000 });
  await expandedBubble.getByLabel('播放队列').click();
  await page.getByLabel('播放队列，按 Escape 关闭').waitFor({ timeout: 5_000 });
  if (new URL(page.url()).pathname !== '/') throw new Error('打开播放队列不应跳转到播放详情');
  await page.keyboard.press('Escape');
  await page.getByLabel('播放队列，按 Escape 关闭').waitFor({ state: 'detached', timeout: 5_000 });
  await expandedBubble.getByLabel('打开音乐播放页').click();
  await page.waitForURL('**/music-player', { timeout: 10_000 });
  await page.getByText('music-b', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.getByLabel('暂停', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });

  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, qmcFixture);
  await page.goto('app://stillalive/music-box');
  await page.waitForTimeout(400);
  if (await page.getByTestId('desktop-music-bubble').count()) throw new Error('音乐页不应显示悬浮气泡');
  await page.getByRole('button', { name: '导入音乐' }).first().click();
  await page.getByText('3 首音乐', { exact: true }).waitFor({ timeout: 20_000 });
  const hqBadge = page.getByLabel('音质 HQ').filter({ visible: true }).first();
  await hqBadge.waitFor({ timeout: 10_000 });
  await hqBadge.click();
  if (new URL(page.url()).pathname !== '/music-box') throw new Error('桌面曲库点击 HQ 曲目应就地播放');
  const hqMusicBar = page.getByTestId('desktop-music-bar');
  await hqMusicBar.getByLabel('暂停音乐').waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => document.body.innerText.includes('0:01'), null, { timeout: 10_000 });
  await hqMusicBar.getByLabel('打开音乐播放页').click();
  await page.waitForURL('**/music-player', { timeout: 10_000 });
  await page.getByLabel('暂停', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });

  await page.getByLabel('更多播放操作').click();
  await page.locator('[role="menu"]').waitFor({ timeout: 5_000 });
  const moreMenuBounds = await page.evaluate(() => {
    const menu = document.querySelector('[role="menu"]')?.getBoundingClientRect();
    const button = [...document.querySelectorAll('[role="button"]')].find((el) => el.getAttribute('aria-label') === '更多播放操作')?.getBoundingClientRect();
    return menu && button ? { menu: { top: menu.top, right: menu.right }, button: { top: button.top, right: button.right, bottom: button.bottom } } : null;
  });
  if (!moreMenuBounds) throw new Error('找不到更多菜单或其触发按钮');
  if (Math.abs(moreMenuBounds.menu.right - moreMenuBounds.button.right) > 2 || Math.abs(moreMenuBounds.menu.top - moreMenuBounds.button.bottom - 4) > 3) throw new Error(`更多菜单错位：${JSON.stringify(moreMenuBounds)}`);

  console.log('[e2e:music] 桌面 WAV/QMC0 导入 → Rust N-API 解锁 → expo-audio 播放/暂停 → 下一首切换 → 跨页面迷你播放器保持状态 → 返回播放页：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
}
