import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { _electron as electron } from 'playwright-core';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.resolve(desktopRoot, '../mobile/dist/web');
const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-e2e-reader-'));
const profile = path.join(directory, 'profile');
const dataDirectory = path.join(profile, 'data');
mkdirSync(dataDirectory, { recursive: true });
const seed = new DatabaseSync(path.join(dataDirectory, 'still-alive.db'));
seed.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
seed.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('onboardingCompleted', 'true')").run();
seed.close();

const epubPath = path.join(directory, 'desktop-reader-test.epub');
const txtPath = path.join(directory, '测试书.txt');
const pdfPath = path.join(directory, 'desktop-reader-test-outline.pdf');
writeFileSync(txtPath, '第一章 开始\n\n这是桌面端书架的测试内容。\n\n第二章 继续\n\n阅读进度应能保存。\n');
writeFileSync(pdfPath, Buffer.from(readFileSync(new URL('./fixtures/desktop-reader-test.pdf.base64', import.meta.url), 'utf8').trim(), 'base64'));
const container = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
const opf = '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:stillalive-desktop-test</dc:identifier><dc:title>桌面 EPUB 测试</dc:title><dc:creator>StillAlive</dc:creator><dc:language>zh-CN</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>';
const navigation = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>目录</title></head><body><nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="c1.xhtml">第一章 初见</a></li><li><a href="c2.xhtml">第二章 再见</a></li></ol></nav></body></html>';
const chapterOne = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章 初见</h1><p>这是桌面 EPUB 阅读器的第一段内容。</p><p>它应该通过 epub.js 在 iframe 中排版显示。</p></body></html>';
const chapterTwo = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head><body><h1>第二章 再见</h1><p>这是第二章，用于验证翻页与阅读进度。</p><p>结束。</p></body></html>';
writeFileSync(epubPath, Buffer.from(zipSync({
  mimetype: [strToU8('application/epub+zip'), { level: 0 }],
  'META-INF/container.xml': strToU8(container),
  'OEBPS/content.opf': strToU8(opf),
  'OEBPS/nav.xhtml': strToU8(navigation),
  'OEBPS/c1.xhtml': strToU8(chapterOne),
  'OEBPS/c2.xhtml': strToU8(chapterTwo)
})));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.STILL_ALIVE_DESKTOP_SMOKE;
env.STILL_ALIVE_DESKTOP_USER_DATA = profile;
env.STILL_ALIVE_DESKTOP_RENDERER = rendererRoot;

let app;
try {
  app = await electron.launch({ args: process.platform === 'linux' ? ['.', '--no-sandbox'] : ['.'], cwd: desktopRoot, env });
  const page = await app.firstWindow();
  const pageErrors = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
    console.error('[e2e:reader:pageerror]', error.message);
  });
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: '新建记录' }).first().waitFor({ timeout: 20_000 });
  await page.goto('app://stillalive/bookshelf');
  await page.waitForTimeout(400);

  await app.evaluate(({ dialog }, sources) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: sources });
  }, [epubPath, txtPath, pdfPath]);
  await page.getByRole('button', { name: '导入书籍' }).first().click();
  await page.getByText('选择多本书籍', { exact: true }).click();
  await page.getByText('导入完成').waitFor({ timeout: 20_000 });
  await page.getByText(/已导入 3 本/).waitFor({ timeout: 5_000 });
  await page.getByRole('button', { name: '知道了' }).click();
  await page.getByText('desktop-reader-test', { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByText('测试书', { exact: true }).waitFor({ timeout: 10_000 });

  await page.getByText('desktop-reader-test', { exact: true }).click();
  const waitForContent = async (text) => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 15_000) {
      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        if (await frame.getByText(text, { exact: true }).count().catch(() => 0)) return frame;
      }
      await page.waitForTimeout(200);
    }
    throw new Error(`未在阅读 iframe 中找到：${text}`);
  };
  const waitForBodyText = (text, timeout = 10_000) => page.waitForFunction((value) => document.body.innerText.includes(value), text, { timeout });

  // 1. 初始打开：沉浸居中，顶栏与进度坞可见，左右悬浮抽屉默认关闭
  let contentFrame = await waitForContent('第一章 初见');
  if (await page.getByLabel('返回书架').count()) throw new Error('桌面阅读页仍显示返回书架按钮');
  if (await page.getByRole('link', { name: '空间' }).count()) throw new Error('桌面阅读页仍显示应用壳');
  await page.waitForFunction(() => {
    const bar = document.querySelector('[data-testid="desktop-reader-topbar"]');
    return Boolean(bar) && getComputedStyle(bar).pointerEvents !== 'none';
  }, null, { timeout: 10_000 });
  await page.getByTestId('desktop-reader-progress-dock').waitFor({ timeout: 10_000 });
  if (await page.getByTestId('desktop-reader-toc').count()) throw new Error('桌面阅读页默认不应展开目录抽屉');
  if (await page.getByTestId('desktop-reader-notes').count()) throw new Error('桌面阅读页默认不应展开书摘抽屉');

  // 2. 悬浮抽屉零布局抖动验证：展开目录前后正文宽度一致
  const canvasBoxBefore = await page.getByTestId('desktop-reader-canvas').boundingBox();
  await page.getByRole('button', { name: '目录', exact: true }).first().click();
  await page.getByTestId('desktop-reader-toc').waitFor({ timeout: 5_000 });
  const canvasBoxAfter = await page.getByTestId('desktop-reader-canvas').boundingBox();
  if (!canvasBoxBefore || !canvasBoxAfter || Math.abs(canvasBoxBefore.width - canvasBoxAfter.width) > 1) {
    throw new Error(`打开悬浮目录抽屉导致正文宽度变化：${canvasBoxBefore?.width} -> ${canvasBoxAfter?.width}`);
  }
  await page.getByRole('button', { name: '关闭侧栏' }).click();

  // 3. 滚轮翻页到第二章（50%）
  await contentFrame.evaluate(() => {
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 320, bubbles: true, cancelable: true }));
  });
  contentFrame = await waitForContent('第二章 再见');
  await page.getByText('100%', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });

  // 4. 书内全文搜索 + 返回上一位置
  await page.getByRole('button', { name: '书内搜索' }).click();
  const searchPanel = page.getByTestId('desktop-reader-search');
  await searchPanel.waitFor({ timeout: 5_000 });
  await searchPanel.getByPlaceholder('搜索本书正文…').fill('初见');
  await searchPanel.getByText('第一章 初见').first().waitFor({ timeout: 8_000 });
  await searchPanel.getByRole('button', { name: /初见/ }).first().click();
  await waitForContent('第一章 初见');
  const jumpBack = page.getByTestId('reader-jump-back');
  await jumpBack.waitFor({ timeout: 5_000 });
  await jumpBack.getByRole('button', { name: /^返回上一位置/ }).click();
  contentFrame = await waitForContent('第二章 再见');
  await page.getByRole('button', { name: '关闭侧栏' }).click();

  // 5. 热更新主题、字号与三种阅读方式（仿真 / 左右 / 上下）
  await page.getByRole('button', { name: '阅读设置' }).click();
  const displayDrawer = page.getByTestId('desktop-reader-display-drawer');
  await displayDrawer.waitFor({ timeout: 5_000 });
  await displayDrawer.getByRole('button', { name: '暖黄' }).click();
  await displayDrawer.getByRole('button', { name: '增大' }).first().click();
  await displayDrawer.getByRole('button', { name: '仿真', exact: true }).click();
  await page.getByTestId('reader-curl-corner-next').waitFor({ timeout: 5_000 });
  await displayDrawer.getByRole('button', { name: '上下', exact: true }).click();
  await page.waitForTimeout(350);
  if (await page.getByTestId('desktop-reader-edge-prev').count()) {
    throw new Error('上下滚动模式不应显示左右边缘翻页箭标');
  }
  await displayDrawer.getByRole('button', { name: '左右', exact: true }).click();
  await page.waitForTimeout(350);
  contentFrame = await waitForContent('第二章 再见');
  await page.getByRole('button', { name: '关闭显示设置' }).click();

  // 6. 划词原地悬浮胶囊 + 实时正文高亮
  await contentFrame.evaluate(() => {
    const paragraph = document.querySelector('p');
    if (!paragraph) throw new Error('未找到段落');
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 80, clientY: 80 }));
  });
  const selectionPopover = page.getByTestId('reader-selection-popover');
  await selectionPopover.waitFor({ timeout: 10_000 });
  await selectionPopover.getByRole('button', { name: '高亮摘抄' }).click();
  await page.getByText('书摘 1', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => document.querySelectorAll('.still-epub-hl').length > 0, null, { timeout: 8_000 });

  // 7. 通过目录跳转第一章，再从悬浮书摘抽屉跳回第二章
  await page.getByRole('button', { name: '目录', exact: true }).first().click();
  await page.getByTestId('desktop-reader-toc').getByText('第一章 初见', { exact: true }).click();
  await waitForContent('第一章 初见');
  await page.getByRole('button', { name: '关闭侧栏' }).click();
  await page.getByRole('button', { name: '书摘 1', exact: true }).first().click();
  await page.getByTestId('desktop-reader-notes').getByRole('button', { name: /^跳到书摘位置：这是第二章/ }).click();
  await waitForContent('第二章 再见');
  console.log('[e2e:reader:jump] 点击书摘跳回原文位置');
  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await page.waitForURL('**/bookshelf', { timeout: 10_000 });

  // 8. 书架全部书摘核验 + 重开 EPUB 恢复 100%
  await page.getByRole('button', { name: '查看全部书摘' }).click();
  if (new URL(page.url()).pathname !== '/bookshelf') throw new Error('全部书摘应在书架右侧内容区展示');
  await page.getByText('这是第二章，用于验证翻页与阅读进度。', { exact: true }).waitFor({ timeout: 5_000 });
  await page.getByRole('button', { name: '全部书籍' }).click();
  await page.waitForTimeout(300);

  await page.getByText('桌面 EPUB 测试', { exact: true }).filter({ visible: true }).first().click();
  await waitForContent('第二章 再见');
  await page.getByText('100%', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await page.waitForURL('**/bookshelf', { timeout: 10_000 });

  // 9. TXT 重排格式验证
  await page.getByText('测试书', { exact: true }).filter({ visible: true }).first().click();
  await waitForContent('这是桌面端书架的测试内容。');
  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await page.waitForURL('**/bookshelf', { timeout: 10_000 });

  // 10. PDF 渲染、翻页、悬浮目录跳转与手动摘抄
  await page.getByText('desktop-reader-test-outline', { exact: true }).filter({ visible: true }).first().click();
  await waitForBodyText('1 / 2', 15_000);
  await page.keyboard.press('PageDown');
  await waitForBodyText('2 / 2', 10_000);

  await page.getByRole('button', { name: '目录', exact: true }).first().click();
  const desktopToc = page.getByTestId('desktop-reader-toc');
  await desktopToc.getByText('Chapter One', { exact: true }).waitFor({ timeout: 10_000 });
  await desktopToc.getByText('Chapter Two', { exact: true }).waitFor({ timeout: 5_000 });
  await desktopToc.getByText('Chapter One', { exact: true }).click();
  await waitForBodyText('1 / 2');
  await desktopToc.getByText('Chapter Two', { exact: true }).click();
  await waitForBodyText('2 / 2');
  await page.getByRole('button', { name: '关闭侧栏' }).click();

  await page.getByRole('button', { name: /^书摘/ }).first().click();
  const desktopNotes = page.getByTestId('desktop-reader-notes');
  await desktopNotes.getByPlaceholder('输入摘抄内容').fill('PDF 手动摘抄测试');
  await desktopNotes.getByText('保存书摘', { exact: true }).click();
  await page.getByText('书摘 1', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });

  // 验证 PDF 三种阅读方式（上下连续滚动 / 仿真）
  await page.getByRole('tab', { name: '排版' }).click();
  const pdfDisplay = page.getByTestId('desktop-reader-display-drawer');
  await pdfDisplay.getByRole('button', { name: '上下', exact: true }).click();
  await page.getByTestId('desktop-pdf-scroll-container').waitFor({ timeout: 8_000 });
  await pdfDisplay.getByRole('button', { name: '仿真', exact: true }).click();
  await page.getByTestId('reader-curl-corner-next').waitFor({ timeout: 8_000 });
  await pdfDisplay.getByRole('button', { name: '左右', exact: true }).click();
  await page.getByRole('button', { name: '关闭显示设置' }).click();

  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await page.waitForURL('**/bookshelf', { timeout: 10_000 });

  await page.getByText('desktop-reader-test-outline', { exact: true }).filter({ visible: true }).first().click();
  await waitForBodyText('2 / 2', 15_000);

  if (pageErrors.length > 0) {
    throw new Error(`发现页面运行时错误：${pageErrors.join(' | ')}`);
  }

  console.log('[e2e:reader] 沉浸居中画布 → 悬浮抽屉零布局抖动 → 滚轮翻页 → 书内搜索与返回 → 热更新主题字号 → 原地选区高亮 → 目录/书摘跳转 → 重开恢复进度 → TXT/PDF 全流程：通过');
} finally {
  if (app) await app.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
}
