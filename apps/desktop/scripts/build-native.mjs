import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(desktopRoot, 'native', 'music-unlocker', 'Cargo.toml');
const targetDirectory = path.join(desktopRoot, 'native', 'music-unlocker', 'target', 'release');
const libraryName = process.platform === 'win32'
  ? 'stillalive_desktop_music_unlocker.dll'
  : process.platform === 'darwin'
    ? 'libstillalive_desktop_music_unlocker.dylib'
    : 'libstillalive_desktop_music_unlocker.so';
const result = spawnSync('cargo', ['build', '--release', '--manifest-path', manifest], { stdio: 'inherit', shell: process.platform === 'win32' });
if (result.error) throw result.error;
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);

const source = path.join(targetDirectory, libraryName);
if (!existsSync(source)) throw new Error(`未找到原生解锁库：${source}`);
const destinationDirectory = path.join(desktopRoot, 'native', 'music-unlocker', 'bin');
mkdirSync(destinationDirectory, { recursive: true });
copyFileSync(source, path.join(destinationDirectory, 'stillalive_music_unlocker.node'));
console.log(`[desktop:native] 已生成 stillalive_music_unlocker.node (${process.platform}-${process.arch})`);
