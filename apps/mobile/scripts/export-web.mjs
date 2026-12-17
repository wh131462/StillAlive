import { spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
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
