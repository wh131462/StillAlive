import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyWebPdfAssets } from '../../mobile/scripts/web-pdf-assets.mjs';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobileRoot = path.resolve(desktopRoot, '..', 'mobile');
const expoCli = path.join(mobileRoot, 'node_modules', 'expo', 'bin', 'cli');
const devPublicFolder = path.join(mobileRoot, '.expo', 'desktop-web-public');
const electronBinary = createRequire(import.meta.url)('electron');
const isWindows = process.platform === 'win32';

let expoProcess = null;
let electronProcess = null;
let buildProcess = null;
let sourceWatcher = null;
let buildTimer = null;
let buildInFlight = false;
let buildQueued = false;
let shuttingDown = false;
let devServerUrl = '';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function choosePort() {
  const configured = process.env.STILL_ALIVE_DESKTOP_DEV_PORT;
  if (configured) {
    const port = Number(configured);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`STILL_ALIVE_DESKTOP_DEV_PORT 不是有效端口：${configured}`);
    }
    if (!(await isPortFree(port))) throw new Error(`端口 ${port} 已被占用`);
    return port;
  }
  if (await isPortFree(8081)) return 8081;
  return findFreePort();
}

function canConnectHost(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    let settled = false;
    const finish = (connected) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(connected);
    };
    socket.setTimeout(500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function canConnect(port) {
  for (const host of ['127.0.0.1', '::1']) {
    if (await canConnectHost(port, host)) return true;
  }
  return false;
}

async function waitForPort(port, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await canConnect(port)) return;
    await wait(200);
  }
  throw new Error(`等待 Expo Web dev server（端口 ${port}）超时`);
}

function buildDesktop() {
  return new Promise((resolve) => {
    const child = spawn('pnpm', ['run', 'build'], {
      cwd: desktopRoot,
      stdio: 'inherit',
      shell: isWindows
    });
    buildProcess = child;
    const finish = (ok) => {
      if (buildProcess === child) buildProcess = null;
      resolve(ok);
    };
    child.once('error', (error) => {
      console.error('[desktop:live] 无法执行 pnpm run build：', error);
      finish(false);
    });
    child.once('exit', (code) => finish(code === 0));
  });
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

async function terminate(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (await waitForExit(child, 3000)) return;
  child.kill('SIGKILL');
  await waitForExit(child, 2000);
}

function startElectron() {
  const env = { ...process.env, STILL_ALIVE_DESKTOP_DEV_URL: devServerUrl };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronBinary, ['.'], {
    cwd: desktopRoot,
    stdio: 'inherit',
    env
  });
  electronProcess = child;
  child.once('error', (error) => {
    console.error('[desktop:live] 无法启动 Electron：', error);
    if (electronProcess === child) electronProcess = null;
    void shutdown(1);
  });
  child.once('exit', (code, signal) => {
    if (electronProcess !== child) return;
    electronProcess = null;
    if (shuttingDown) return;
    console.log(`[desktop:live] Electron 已退出（${signal ?? code ?? '未知'}）`);
    void shutdown(code ?? 0);
  });
}

async function stopElectron() {
  const child = electronProcess;
  electronProcess = null;
  await terminate(child);
}

async function stopExpo() {
  const child = expoProcess;
  expoProcess = null;
  await terminate(child);
}

async function stopBuild() {
  const child = buildProcess;
  buildProcess = null;
  await terminate(child);
}

async function restartElectron() {
  if (shuttingDown) return;
  await stopElectron();
  if (shuttingDown) return;
  startElectron();
  console.log('[desktop:live] Electron 已重启');
}

function scheduleRebuild() {
  if (shuttingDown) return;
  clearTimeout(buildTimer);
  buildTimer = setTimeout(() => void rebuildAndRestart(), 200);
}

async function rebuildAndRestart() {
  if (shuttingDown) return;
  if (buildInFlight) {
    buildQueued = true;
    return;
  }
  buildInFlight = true;
  try {
    console.log('[desktop:live] 主进程或 preload 源码变化，重新编译…');
    const ok = await buildDesktop();
    if (ok) {
      if (shuttingDown) return;
      await restartElectron();
    } else {
      console.error('[desktop:live] 编译失败，保留上一次构建的 Electron');
    }
  } finally {
    buildInFlight = false;
    if (buildQueued) {
      buildQueued = false;
      scheduleRebuild();
    }
  }
}

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(buildTimer);
  sourceWatcher?.close();
  await Promise.all([stopElectron(), stopExpo(), stopBuild()]);
  process.exit(code);
}

async function main() {
  console.log('[desktop:live] 首次编译主进程与 preload…');
  if (!(await buildDesktop())) process.exit(1);

  const port = await choosePort();
  devServerUrl = `http://localhost:${port}`;
  copyWebPdfAssets(devPublicFolder);
  console.log(`[desktop:live] 启动 Expo Web dev server：${devServerUrl}`);
  const expoChild = spawn(
    process.execPath,
    [expoCli, 'start', '--web', '--host', 'localhost', '--port', String(port)],
    {
      cwd: mobileRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        STILL_ALIVE_DESKTOP_WEB: '1',
        BROWSER: 'none',
        EXPO_PUBLIC_FOLDER: path.relative(mobileRoot, devPublicFolder)
      }
    }
  );
  expoProcess = expoChild;
  expoChild.once('error', (error) => {
    console.error('[desktop:live] 无法启动 Expo dev server：', error);
    if (expoProcess === expoChild) expoProcess = null;
    void shutdown(1);
  });
  expoChild.once('exit', (code, signal) => {
    if (expoProcess !== expoChild) return;
    expoProcess = null;
    if (shuttingDown) return;
    console.error(`[desktop:live] Expo dev server 已退出（${signal ?? code ?? '未知'}）`);
    void shutdown(code ?? 1);
  });

  await waitForPort(port);
  if (shuttingDown) return;
  console.log('[desktop:live] 启动 Electron');
  startElectron();

  sourceWatcher = watch(path.join(desktopRoot, 'src'), { recursive: true }, () => {
    scheduleRebuild();
  });
  sourceWatcher.once('error', (error) => {
    console.error('[desktop:live] 监听主进程源码失败：', error);
    void shutdown(1);
  });
  console.log('[desktop:live] 渲染层使用 Expo Fast Refresh；主进程与 preload 变化会自动重启 Electron');
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

main().catch((error) => {
  console.error('[desktop:live] 启动失败：', error);
  void shutdown(1);
});
