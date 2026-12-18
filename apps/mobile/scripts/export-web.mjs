import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expoBin = path.join(mobileRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'expo.cmd' : 'expo');

const result = spawnSync(expoBin, ['export', '--platform', 'web', '--output-dir', 'dist/web'], {
  cwd: mobileRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    EXPO_NO_BUNDLE_SPLITTING: '1',
    STILL_ALIVE_DESKTOP_WEB: '1'
  },
  shell: process.platform === 'win32'
});

if (result.error) throw result.error;
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);

// pdf.js 在独立 Worker 中解析 PDF。Electron 的 app:// 协议会静态提供
// dist/web 下的文件，因此导出后把 worker 放到同一个目录。
copyFileSync(
  path.join(mobileRoot, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
  path.join(mobileRoot, 'dist', 'web', 'pdf.worker.min.mjs')
);

// 文件预览窗口使用 @eternalheart/react-file-preview 内置的 pdf.js。Electron
// 的 CSP 禁止加载 CDN 脚本，这里把对应的 legacy worker 与字符资源拷贝到本地目录。
const require = createRequire(import.meta.url);
const previewEntry = require.resolve('@eternalheart/react-file-preview', { paths: [mobileRoot] });
const previewRoot = path.resolve(path.dirname(previewEntry), '..');
const previewRequire = createRequire(path.join(previewRoot, 'package.json'));
const previewPdfRoot = path.dirname(previewRequire.resolve('pdfjs-dist/package.json'));
const previewPdfTarget = path.join(mobileRoot, 'dist', 'web', 'pdfjs');
mkdirSync(previewPdfTarget, { recursive: true });
copyFileSync(path.join(previewPdfRoot, 'legacy', 'build', 'pdf.worker.min.mjs'), path.join(previewPdfTarget, 'pdf.worker.min.mjs'));
for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(path.join(previewPdfRoot, directory), path.join(previewPdfTarget, directory), { recursive: true });
}
