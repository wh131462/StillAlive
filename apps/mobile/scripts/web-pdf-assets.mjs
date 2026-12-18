import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// pdf.js 在独立 Worker 中解析 PDF。桌面端的 app:// 协议与 Expo Web dev
// server 都按根路径提供这些文件，所以导出和实时预览使用同一份拷贝逻辑。
export function copyWebPdfAssets(targetDirectory) {
  mkdirSync(targetDirectory, { recursive: true });
  copyFileSync(
    path.join(mobileRoot, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
    path.join(targetDirectory, 'pdf.worker.min.mjs')
  );

  // 文件预览窗口使用 @eternalheart/react-file-preview 内置的 pdf.js。Electron
  // 的 CSP 禁止加载 CDN 脚本，这里把对应的 legacy worker 与字符资源拷贝到本地目录。
  const require = createRequire(import.meta.url);
  const previewEntry = require.resolve('@eternalheart/react-file-preview', { paths: [mobileRoot] });
  const previewRoot = path.resolve(path.dirname(previewEntry), '..');
  const previewRequire = createRequire(path.join(previewRoot, 'package.json'));
  const previewPdfRoot = path.dirname(previewRequire.resolve('pdfjs-dist/package.json'));
  const previewPdfTarget = path.join(targetDirectory, 'pdfjs');
  mkdirSync(previewPdfTarget, { recursive: true });
  copyFileSync(path.join(previewPdfRoot, 'legacy', 'build', 'pdf.worker.min.mjs'), path.join(previewPdfTarget, 'pdf.worker.min.mjs'));
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    cpSync(path.join(previewPdfRoot, directory), path.join(previewPdfTarget, directory), { recursive: true });
  }
}
