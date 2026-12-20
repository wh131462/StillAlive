import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

function cachePathForMedia(uri) {
  const parsed = new URL(uri);
  if (parsed.protocol !== 'stillalive-data:' || parsed.hostname !== 'document') throw new Error(`媒体路径不在应用数据目录：${uri}`);
  return path.join(dataDirectory, decodeURIComponent(parsed.pathname).replace(/^\/+/, ''));
}

async function pasteClipboard(page, { files = [], html = '', text = '' }) {
  const result = await page.evaluate(({ files, html, text }) => {
    const editor = document.querySelector('[contenteditable="true"][aria-label="正文编辑器"]');
    if (!editor) throw new Error('找不到正文编辑器');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const transfer = new DataTransfer();
    for (const file of files) {
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    if (html) transfer.setData('text/html', html);
    if (text) transfer.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer });
    editor.dispatchEvent(event);
    return { defaultPrevented: event.defaultPrevented };
  }, { files, html, text });
  if (!result.defaultPrevented) throw new Error('富文本粘贴事件未被编辑器接管');
}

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

  const iconBase64 = readFileSync(pickedImage).toString('base64');
  const wavBase64 = readFileSync(path.join(dataDirectory, 'audio-test.wav')).toString('base64');
  await pasteClipboard(page, { files: [{ name: 'pasted-image.png', type: 'image/png', data: iconBase64 }], text: '文件优先于文本' });
  await page.waitForFunction(() => [...document.images].filter((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0).length >= 3, undefined, { timeout: 15_000 });

  await pasteClipboard(page, {
    files: [
      { name: '粘贴文本.txt', type: 'text/plain', data: Buffer.from('粘贴文件第一行\n第二行').toString('base64') },
      { name: '粘贴笔记.md', type: 'text/markdown', data: Buffer.from('## 粘贴标题\n\n**粗体内容**').toString('base64') },
      { name: 'voice-clip.wav', type: 'audio/wav', data: wavBase64 },
    ],
  });
  await page.waitForFunction(() => {
    const editor = document.querySelector('[contenteditable="true"][aria-label="正文编辑器"]');
    return Boolean(editor?.textContent?.includes('粘贴文件第一行')
      && editor.textContent.includes('第二行')
      && editor.querySelector('h2')?.textContent === '粘贴标题'
      && editor.querySelector('strong')?.textContent === '粗体内容'
      && editor.querySelector('.audio-frame'));
  }, undefined, { timeout: 15_000 });

  await pasteClipboard(page, {
    html: `<p>HTML 粘贴开头 <strong>HTML 粗体</strong></p><p><img src="data:image/png;base64,${iconBase64}" alt="内嵌图片"></p><p>HTML 粘贴结尾</p>`,
    text: 'HTML fallback',
  });
  await page.waitForFunction(() => {
    const editor = document.querySelector('[contenteditable="true"][aria-label="正文编辑器"]');
    return [...document.images].filter((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0).length >= 4
      && Boolean(editor?.textContent?.includes('HTML 粘贴开头') && editor.textContent.includes('HTML 粘贴结尾'));
  }, undefined, { timeout: 15_000 });

  await pasteClipboard(page, { text: '剪贴板纯文本' });
  await page.waitForFunction(() => document.querySelector('[contenteditable="true"][aria-label="正文编辑器"]')?.textContent?.includes('剪贴板纯文本'), undefined, { timeout: 10_000 });

  await page.locator('[contenteditable="true"]').first().click();
  await page.keyboard.type('桌面端图片记录');
  await page.getByRole('button', { name: '从侧栏完成记录' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await page.waitForFunction(() => [...document.images].some((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0), undefined, { timeout: 15_000 });
  await page.getByText('桌面端图片记录').filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => [...document.images].filter((image) => image.src.startsWith('stillalive-data:') && image.complete && image.naturalWidth > 0).length >= 4, undefined, { timeout: 15_000 });
  const database = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'), { readOnly: true });
  const post = database.prepare('SELECT id, body_markdown FROM posts ORDER BY created_at DESC LIMIT 1').get();
  const mediaRows = database.prepare('SELECT id, local_path, mime_type, kind, original_name, checksum, size_bytes FROM media ORDER BY created_at').all();
  database.close();
  if (!post?.id) throw new Error('未找到保存后的记录');
  const imageRefs = [...post.body_markdown.matchAll(/!\[[^\]]*\]\(media:\/\/([^)]+)\)/g)].map((match) => match[1]);
  const audioRefs = [...post.body_markdown.matchAll(/!\[语音\]\(audio:\/\/([^)?]+)(?:\?duration=\d+)?\)/g)].map((match) => match[1]);
  if (imageRefs.length !== 4) throw new Error(`粘贴保存后图片引用数量异常：${JSON.stringify(imageRefs)}`);
  if (audioRefs.length !== 1) throw new Error(`粘贴保存后音频引用数量异常：${JSON.stringify(audioRefs)}`);
  for (const expected of ['桌面端图片记录', '粘贴文件第一行', '第二行', '## 粘贴标题', '**粗体内容**', 'HTML 粘贴开头', 'HTML 粘贴结尾', '![内嵌图片]']) {
    if (!post.body_markdown.includes(expected)) throw new Error(`粘贴保存后的 Markdown 缺少内容：${expected}`);
  }
  const pastedTextIndex = post.body_markdown.indexOf('粘贴文件第一行');
  const pastedMarkdownIndex = post.body_markdown.indexOf('## 粘贴标题');
  const pastedAudioIndex = post.body_markdown.indexOf('![语音]');
  if (!(pastedTextIndex >= 0 && pastedTextIndex < pastedMarkdownIndex && pastedMarkdownIndex < pastedAudioIndex)) {
    throw new Error(`混合文件粘贴没有保持原顺序：text=${pastedTextIndex}, markdown=${pastedMarkdownIndex}, audio=${pastedAudioIndex}`);
  }
  if (post.body_markdown.includes('data:image/') || post.body_markdown.includes('blob:')) throw new Error('粘贴保存后的 Markdown 仍包含临时图片地址');
  if (mediaRows.length !== 5) throw new Error(`粘贴后媒体记录数量异常：${mediaRows.length}`);
  if (post.body_markdown.includes('文件优先于文本')) throw new Error('图片文件粘贴时不应再插入同一次剪贴板的文本回退');
  if (!post.body_markdown.includes('剪贴板纯文本')) throw new Error('普通纯文本粘贴回归失败');
  const imageRows = mediaRows.filter((row) => row.mime_type.startsWith('image/'));
  const audioRows = mediaRows.filter((row) => row.mime_type.startsWith('audio/'));
  if (imageRows.length !== 4 || audioRows.length !== 1) throw new Error(`粘贴媒体类型数量异常：images=${imageRows.length}, audio=${audioRows.length}`);
  for (const row of mediaRows) {
    if (!row.local_path.startsWith('stillalive-data://document/media/')) throw new Error(`粘贴媒体未保存到应用媒体目录：${row.local_path}`);
    const absolutePath = cachePathForMedia(row.local_path);
    if (!existsSync(absolutePath)) throw new Error(`粘贴媒体文件不存在：${absolutePath}`);
    const bytes = readFileSync(absolutePath);
    if (!bytes.length || bytes.length !== statSync(absolutePath).size) throw new Error(`粘贴媒体文件为空：${absolutePath}`);
    if (row.size_bytes !== bytes.length) throw new Error(`粘贴媒体大小不一致：${row.id}`);
    if (row.checksum !== createHash('md5').update(bytes).digest('hex')) throw new Error(`粘贴媒体校验和异常：${row.id}`);
  }
  if (!imageRefs.every((id) => imageRows.some((row) => row.id === id))) throw new Error('保存后的图片引用没有对应媒体记录');
  if (!audioRefs.every((id) => audioRows.some((row) => row.id === id))) throw new Error('保存后的音频引用没有对应媒体记录');
  if (!mediaRows.some((row) => row.original_name === 'pasted-image.png')) throw new Error('粘贴图片没有保留原文件名');
  if (!mediaRows.some((row) => row.original_name === 'voice-clip.wav')) throw new Error('粘贴音频没有保留原文件名');
  const leftoverCache = readdirSync(path.join(userData, 'cache')).filter((name) => name.startsWith('pasted-media-') || name.startsWith('pasted-audio-'));
  if (leftoverCache.length) throw new Error(`粘贴临时缓存未清理：${JSON.stringify(leftoverCache)}`);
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
  if (!clip.includes('粘贴文件第一行') || !clip.includes('HTML 粘贴结尾')) throw new Error('粘贴内容没有进入保存后的记录全文');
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

  console.log('[e2e:media] 本地图片选择 + 拖放 + 剪贴板图片/文件/HTML内嵌图/音频粘贴 → 落盘与引用校验 → 保存后展示 → 复制全文 → 音频协议加载：通过');
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
}
