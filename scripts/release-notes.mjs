#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = process.argv[2] || path.join(root, 'release-notes.md');
const target = process.env.RELEASE_TARGET?.trim() || 'all';
if (!['all', 'android', 'desktop'].includes(target)) throw new Error(`发布目标无效：${target}`);
const android = JSON.parse(readFileSync(path.join(root, 'release/latest.json'), 'utf8'));
const desktop = JSON.parse(readFileSync(path.join(root, 'release/latest-desktop.json'), 'utf8'));
const notesParts = [];
if (target !== 'desktop') notesParts.push(String(android.releaseNotes ?? '').trim());
if (target !== 'android') notesParts.push(String(desktop.releaseNotes ?? '').trim());
const fallbackVersion = target === 'desktop' ? desktop.versionName : android.versionName;
const notes = [...new Set(notesParts.filter(Boolean))].join('\n\n') || `版本 ${fallbackVersion}`;
const link = (label, url) => (url ? `[${label}](${url})` : '');
const downloads = desktop.downloads ?? {};
const downloadRows = [];
if (target !== 'desktop') downloadRows.push(['Android', link('APK', android.apkUrl)]);
if (target !== 'android') {
  downloadRows.push(
    ['macOS（Apple 芯片）', link('DMG', downloads['darwin-arm64'])],
    ['macOS（Intel）', link('DMG', downloads['darwin-x64'])],
    ['Windows（x64）', link('安装包', downloads['win32-x64'])],
    ['Linux（x64）', [link('AppImage', downloads['linux-x64']), link('deb', downloads['linux-x64-deb'])].filter(Boolean).join(' / ')]
  );
}
const downloadTable = [
  '| 平台 | 下载 |',
  '| --- | --- |',
  ...downloadRows.filter(([, links]) => links).map(([platform, links]) => `| ${platform} | ${links} |`)
].join('\n');
const macInstall = target === 'android' ? '' : `

## macOS 安装说明（当前构建使用 ad-hoc 本地签名 / 未公证）

当前 DMG 使用 ad-hoc 本地签名，未使用 Developer ID 公证。首次安装时如果 macOS 提示“无法验证开发者”或“已损坏，无法打开”，可以任选下面的方法：

1. 打开 DMG，把“仍在”拖入「应用程序」。
2. 在「终端」中执行 \`sudo spctl --master-disable\`，然后打开「系统设置 → 隐私与安全性 → 安全性」，把“允许从以下位置下载的应用程序”设为“任何来源”，再尝试打开应用。此设置会影响整台 Mac，安装完成后可按需要改回“App Store 与已认可的开发者”。
3. 如果只想对这个应用解除限制，可执行 \`xattr -dr com.apple.quarantine "/Applications/仍在.app"\`，或右键点击应用选择「打开」并确认。
`;
const body = `${notes}

---

## 下载

${downloadTable}${macInstall}`;
writeFileSync(output, `${body}\n`);
console.log(`已生成发布说明：${output}`);
