import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const portalDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = path.resolve(portalDir, '../..');
const sourceDir = path.join(portalDir, 'src');
const outputDir = path.join(portalDir, 'dist');
const releasePath = path.join(rootDir, 'release/latest.json');
const desktopReleasePath = path.join(rootDir, 'release/latest-desktop.json');
const base = normalizeBase(process.env.PORTAL_BASE || '/');

const release = JSON.parse(await readFile(releasePath, 'utf8'));
assertRelease(release);
const desktopRelease = JSON.parse(await readFile(desktopReleasePath, 'utf8'));
assertDesktopRelease(desktopRelease);

await rm(outputDir, { recursive: true, force: true });
await mkdir(path.join(outputDir, 'assets'), { recursive: true });
await mkdir(path.join(outputDir, 'collect'), { recursive: true });
await mkdir(path.join(outputDir, 'receive'), { recursive: true });
await mkdir(path.join(outputDir, 'privacy'), { recursive: true });
await mkdir(path.join(outputDir, 'video'), { recursive: true });
await mkdir(path.join(outputDir, 'assets/google-check'), { recursive: true });
await mkdir(path.join(outputDir, 'assets/desktop'), { recursive: true });

const template = await readFile(path.join(sourceDir, 'index.html'), 'utf8');
const html = template
  .replaceAll('__BASE__', escapeHtml(base))
  .replaceAll('__VERSION__', escapeHtml(release.versionName))
  .replaceAll('__APK_URL__', escapeHtml(release.apkUrl))
  .replaceAll('__RELEASE_NOTES__', escapeHtml(release.releaseNotes || '查看 GitHub Release 获取本次更新详情。'))
  .replaceAll('__DESKTOP_VERSION__', escapeHtml(desktopRelease.versionName))
  .replaceAll('__DESKTOP_NOTES__', escapeHtml(desktopRelease.releaseNotes || '查看 GitHub Release 获取本次更新详情。'))
  .replaceAll('__MAC_ARM64_URL__', escapeHtml(desktopRelease.downloads['darwin-arm64']))
  .replaceAll('__MAC_X64_URL__', escapeHtml(desktopRelease.downloads['darwin-x64']))
  .replaceAll('__WIN_X64_URL__', escapeHtml(desktopRelease.downloads['win32-x64']))
  .replaceAll('__LINUX_APPIMAGE_URL__', escapeHtml(desktopRelease.downloads['linux-x64']))
  .replaceAll('__LINUX_DEB_URL__', escapeHtml(desktopRelease.downloads['linux-x64-deb']));
const collectHtml = (await readFile(path.join(sourceDir, 'collect/index.html'), 'utf8')).replaceAll('__BASE__', escapeHtml(base));
const receiveHtml = (await readFile(path.join(sourceDir, 'receive/index.html'), 'utf8')).replaceAll('__BASE__', escapeHtml(base));
const privacyHtml = (await readFile(path.join(sourceDir, 'privacy/index.html'), 'utf8')).replaceAll('__BASE__', escapeHtml(base));
const videoHtml = (await readFile(path.join(sourceDir, 'video/index.html'), 'utf8')).replaceAll('__BASE__', escapeHtml(base));
const css = await bundleCss(path.join(sourceDir, 'styles.css'));
const privacyCss = await bundleCss(path.join(sourceDir, 'privacy.css'));
const collectionCss = await bundleCss(path.join(sourceDir, 'collection.css'));

await Promise.all([
  writeFile(path.join(outputDir, 'index.html'), html),
  writeFile(path.join(outputDir, 'collect/index.html'), collectHtml),
  writeFile(path.join(outputDir, 'receive/index.html'), receiveHtml),
  writeFile(path.join(outputDir, 'privacy/index.html'), privacyHtml),
  writeFile(path.join(outputDir, 'video/index.html'), videoHtml),
  writeFile(path.join(outputDir, 'styles.css'), css),
  writeFile(path.join(outputDir, 'privacy.css'), privacyCss),
  writeFile(path.join(outputDir, 'collection.css'), collectionCss),
  cp(path.join(sourceDir, 'app.js'), path.join(outputDir, 'app.js')),
  cp(path.join(sourceDir, 'collect.js'), path.join(outputDir, 'collect.js')),
  cp(path.join(sourceDir, 'receive.js'), path.join(outputDir, 'receive.js')),
  cp(path.join(sourceDir, 'video.js'), path.join(outputDir, 'video.js')),
  cp(path.join(sourceDir, 'video.css'), path.join(outputDir, 'video.css')),
  cp(path.join(sourceDir, 'robots.txt'), path.join(outputDir, 'robots.txt')),
  cp(path.join(sourceDir, 'favicon.svg'), path.join(outputDir, 'assets/favicon.svg')),
  cp(path.join(sourceDir, 'assets/noise.svg'), path.join(outputDir, 'assets/noise.svg')),
  cp(path.join(sourceDir, 'assets/google-check/音乐播放.mp4'), path.join(outputDir, 'assets/google-check/音乐播放.mp4')),
  cp(path.join(sourceDir, 'assets/google-check/前台常驻.mp4'), path.join(outputDir, 'assets/google-check/前台常驻.mp4')),
  cp(path.join(sourceDir, 'assets/desktop/desktop-space.webp'), path.join(outputDir, 'assets/desktop/desktop-space.webp')),
  cp(path.join(sourceDir, 'assets/desktop/desktop-people.webp'), path.join(outputDir, 'assets/desktop/desktop-people.webp')),
  cp(path.join(sourceDir, 'assets/desktop/desktop-calendar.webp'), path.join(outputDir, 'assets/desktop/desktop-calendar.webp')),
  cp(path.join(sourceDir, 'assets/desktop/desktop-command.webp'), path.join(outputDir, 'assets/desktop/desktop-command.webp')),
  mkdir(path.join(outputDir, 'release'), { recursive: true }).then(() => Promise.all([
    cp(releasePath, path.join(outputDir, 'release/latest.json')),
    cp(desktopReleasePath, path.join(outputDir, 'release/latest-desktop.json')),
  ])),
]);

console.log(`门户已构建：Android v${release.versionName} / 桌面端 v${desktopRelease.versionName}，base=${base}`);

function normalizeBase(value) {
  const withLeadingSlash = value.startsWith('/') ? value : `/${value}`;
  return withLeadingSlash.endsWith('/') ? withLeadingSlash : `${withLeadingSlash}/`;
}

/** 按声明顺序内联入口文件里的 @import，输出单文件样式；入口只允许包含注释与 @import。 */
async function bundleCss(entryPath) {
  const entry = await readFile(entryPath, 'utf8');
  const imports = [...entry.matchAll(/^@import "(.+?)";$/gm)];
  if (entry.replace(/^\/\*.*?\*\/$/gm, '').replace(/^@import ".+?";$/gm, '').trim()) throw new Error(`${path.basename(entryPath)} 只能包含注释与 @import`);
  const parts = await Promise.all(imports.map(([, file]) => readFile(path.join(path.dirname(entryPath), file), 'utf8')));
  if (!parts.length) throw new Error(`${path.basename(entryPath)} 没有可合并的样式`);
  return parts.join('\n');
}

function assertRelease(value) {
  if (!value || typeof value !== 'object') throw new Error('release/latest.json 内容无效');
  if (typeof value.versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(value.versionName)) {
    throw new Error('release/latest.json 缺少有效的 versionName');
  }
  if (typeof value.apkUrl !== 'string' || !value.apkUrl.startsWith('https://github.com/')) {
    throw new Error('release/latest.json 缺少有效的 GitHub Release APK 地址');
  }
}

function assertDesktopRelease(value) {
  if (!value || typeof value !== 'object') throw new Error('release/latest-desktop.json 内容无效');
  if (typeof value.versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(value.versionName)) {
    throw new Error('release/latest-desktop.json 缺少有效的 versionName');
  }
  const requiredDownloads = ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64', 'linux-x64-deb'];
  if (!value.downloads || typeof value.downloads !== 'object') {
    throw new Error('release/latest-desktop.json 缺少 downloads');
  }
  for (const key of requiredDownloads) {
    const url = value.downloads[key];
    if (typeof url !== 'string' || !url.startsWith('https://github.com/')) {
      throw new Error(`release/latest-desktop.json 缺少有效的 ${key} 下载地址`);
    }
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
