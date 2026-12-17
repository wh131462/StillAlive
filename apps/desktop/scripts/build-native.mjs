import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(desktopRoot, 'native', 'music-unlocker', 'Cargo.toml');
const targetDirectory = path.join(desktopRoot, 'native', 'music-unlocker', 'target');
const libraryName = process.platform === 'win32'
  ? 'stillalive_desktop_music_unlocker.dll'
  : process.platform === 'darwin'
    ? 'libstillalive_desktop_music_unlocker.dylib'
    : 'libstillalive_desktop_music_unlocker.so';
const destinationDirectory = path.join(desktopRoot, 'native', 'music-unlocker', 'bin');
const destination = path.join(destinationDirectory, 'stillalive_music_unlocker.node');
mkdirSync(destinationDirectory, { recursive: true });

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32', env });
  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

const universalMac = process.platform === 'darwin' && process.env.STILL_ALIVE_NATIVE_UNIVERSAL === '1';
if (universalMac) {
  const targets = ['aarch64-apple-darwin', 'x86_64-apple-darwin'];
  for (const target of targets) {
    const arch = target.startsWith('aarch64') ? 'arm64' : 'x86_64';
    // rust-crypto 的 build.rs 通过主机 cc 编译 AES-NI 辅助 C 文件；显式传入 arch 才能交叉编译。
    run('cargo', ['build', '--release', '--manifest-path', manifest, '--target', target], {
      ...process.env,
      [`CC_${target.replaceAll('-', '_')}`]: 'clang',
      [`CFLAGS_${target.replaceAll('-', '_')}`]: `-arch ${arch}`
    });
  }
  const libraries = targets.map((target) => path.join(targetDirectory, target, 'release', libraryName));
  for (const library of libraries) if (!existsSync(library)) throw new Error(`未找到原生解锁库：${library}`);
  run('lipo', ['-create', ...libraries, '-output', destination]);
  console.log('[desktop:native] 已生成 universal stillalive_music_unlocker.node (arm64 + x64)');
} else {
  run('cargo', ['build', '--release', '--manifest-path', manifest]);
  const source = path.join(targetDirectory, 'release', libraryName);
  if (!existsSync(source)) throw new Error(`未找到原生解锁库：${source}`);
  copyFileSync(source, destination);
  console.log(`[desktop:native] 已生成 stillalive_music_unlocker.node (${process.platform}-${process.arch})`);
}
