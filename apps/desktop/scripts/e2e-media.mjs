import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const pickedImage = path.resolve(desktopRoot, '../mobile/assets/icon.png');
const userData = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-media-'));
const dataDirectory = path.join(userData, 'data');

mkdirSync(dataDirectory, { recursive: true });
const seeded = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seeded.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seeded.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seeded.close();

function writableTestWav(filePath) {
  const sampleRate = 16000;
  const sampleCount = 1600;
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
    buffer.writeInt16LE(Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * 440) * 3000), 44 + index * 2);
  }
  writeFileSync(filePath, buffer);
}

writableTestWav(path.join(dataDirectory, 'audio-test.wav'));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = userData;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;

let electronApp;
try {
  electronApp = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await electronApp.firstWindow();
  page.on('pageerror', (error) => console.error('[e2e:media:pageerror]', error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1024, 720);
  });
  await page.waitForTimeout(400);

  await page.getByRole('button', { name: /打卡/ }).nth(1).click();
  await page.getByText('写一条记录', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '新建记录' }).first().click();
  await page.waitForURL('**/editor', { timeout: 10_000 });
  await page.getByLabel('添加地点').click();
  await page.getByText('当前城市由网络 IP 估算，也可以手动填写。', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByText('使用当前城市（网络估算）', { exact: true }).waitFor({ timeout: 5_000 });
  if (await page.getByText('使用详细地址', { exact: true }).count()) throw new Error('桌面编辑器仍显示自动详细地址入口');
  await page.keyboard.press('Escape');

  await electronApp.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, pickedImage);
  await page.getByRole('button', { name: '插入图片或视频' }).click();
  await page.getByText('从电脑选择图片或视频', { exact: true }).click();
  await page.waitForFunction(() => [...document.images].some((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0), undefined, { timeout: 15_000 });

  await page.evaluate(async ({ data, name }) => {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const file = new File([bytes], name, { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, { data: readFileSync(pickedImage).toString('base64'), name: 'desktop-dropped.png' });
  await page.waitForFunction(() => [...document.images].filter((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0).length >= 2, undefined, { timeout: 15_000 });

  await page.locator('[contenteditable="true"]').first().click();
  await page.keyboard.type('桌面端图片记录');
  await page.getByRole('button', { name: '从侧栏完成记录' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await page.waitForFunction(() => [...document.images].some((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0), undefined, { timeout: 15_000 });
  await page.getByText('桌面端图片记录').filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => [...document.images].filter((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0).length >= 2, undefined, { timeout: 15_000 });
  const database = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'), { readOnly: true });
  const post = database.prepare('SELECT id FROM posts ORDER BY created_at DESC LIMIT 1').get();
  database.close();
  if (!post?.id) throw new Error('未找到保存后的记录');
  await page.goto(`app://stillalive/post/${post.id}`);
  await page.getByLabel('更多记录操作').waitFor({ timeout: 10_000 });
  const previewWindowPromise = electronApp.waitForEvent('window');
  await page.getByRole('button', { name: '照片', exact: true }).first().click();
  const previewWindow = await previewWindowPromise;
  previewWindow.on('pageerror', (error) => console.error('[e2e:media:preview:pageerror]', error.message));
  await previewWindow.waitForLoadState('domcontentloaded');
  await previewWindow.waitForFunction(() => [...document.images].some((image) => image.src.startsWith('stillalive-data:') && image.naturalWidth > 0), undefined, { timeout: 20_000 });
  if (!previewWindow.url().includes('/file-preview-window')) throw new Error('图片预览没有打开独立窗口');
  if (await previewWindow.getByRole('link', { name: '空间' }).count()) throw new Error('独立预览窗口仍显示桌面壳');
  if (!(await previewWindow.locator('body').innerText()).includes('icon.png')) throw new Error('独立预览窗口未显示文件信息');
  await previewWindow.close();
  await page.waitForTimeout(300);
  await page.getByLabel('更多记录操作').click();
  await page.getByText('复制全文', { exact: true }).click();
  await page.getByText('已复制全文').waitFor({ timeout: 5_000 });
  const clip = await page.evaluate(() => window.stillAliveDesktop.clipboard.readText());
  if (!clip.includes('桌面端图片记录')) throw new Error('复制全文没有写入系统剪贴板');
  const audioLoaded = await page.evaluate(async () => {
    const audio = new Audio('stillalive-data://document/audio-test.wav');
    audio.preload = 'metadata';
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 5000);
      audio.addEventListener('loadedmetadata', () => {
        clearTimeout(timer);
        resolve({ ok: audio.duration > 0, duration: audio.duration });
      });
      audio.addEventListener('error', () => {
        clearTimeout(timer);
        resolve({ ok: false, reason: `code ${audio.error?.code ?? 'unknown'}` });
      });
      audio.load();
    });
  });
  if (!audioLoaded.ok) throw new Error(`桌面媒体协议加载音频失败：${JSON.stringify(audioLoaded)}`);

  console.log('[e2e:media] 本地图片选择 + 拖放导入 → 复制到桌面数据目录 → 受控协议显示 → 保存到记录 → 复制全文写入剪贴板 → 音频协议加载：通过');
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
}
