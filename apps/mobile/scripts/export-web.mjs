import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyWebPdfAssets } from './web-pdf-assets.mjs';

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

copyWebPdfAssets(path.join(mobileRoot, 'dist', 'web'));
