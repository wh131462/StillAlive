import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell, systemPreferences, type BrowserWindowConstructorOptions } from 'electron';
import type { DesktopMenuPageCommand } from '@still-alive/types';
import { registerBridgeHandlers } from './bridge';
import { SqliteService } from './database';
import { deepLinkUrl, DEEP_LINK_SCHEME, findDeepLinkArgument, parseDeepLink } from './deep-link';
import { FileService } from './file-service';
import { LanSyncService } from './lan-sync';
import { installEditableContextMenu } from './context-menu';
import { installApplicationMenu } from './menu';
import {
  APP_ORIGIN,
  configureUserDataDirectory,
  getAppDirectories,
  getDevServerUrl,
  type AppDirectories
} from './paths';
import { registerAppProtocol, registerDataProtocol, registerPrivilegedSchemes } from './protocol';
import { SecureStoreService } from './secure-store';
import { NotificationService } from './notifications';
import { installApplicationTray } from './tray';
import { installDesktopUpdater, isDesktopUpdateDownloadActive } from './updater';
import { loadWindowState, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, trackWindowState } from './window-state';
import { CHANNELS } from '../shared/channels';

configureUserDataDirectory();
registerPrivilegedSchemes();

let mainWindow: BrowserWindow | null = null;
let directories: AppDirectories | null = null;
let database: SqliteService | null = null;
let files: FileService | null = null;
let lanSync: LanSyncService | null = null;
let pendingDeepLink: string | null = null;
let isQuitting = false;

function normalizedPageMenuCommands(value: unknown): DesktopMenuPageCommand[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') return [];
    const command = entry as { id?: unknown; label?: unknown };
    const label = typeof command.label === 'string' ? command.label.trim().slice(0, 48) : '';
    if (!label) return [];
    const id = typeof command.id === 'string' && command.id ? command.id.slice(0, 24) : String(index);
    return [{ id, label }];
  });
}

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createAppWindow(): BrowserWindow {
  const window = createMainWindow();
  installApplicationMenu(window);
  installEditableContextMenu(window);
  installDesktopUpdater(window);
  return window;
}

function flushPendingDeepLink(window: BrowserWindow): void {
  if (!pendingDeepLink || window !== mainWindow) return;
  const target = deepLinkUrl(pendingDeepLink, getDevServerUrl() ?? APP_ORIGIN);
  pendingDeepLink = null;
  if (target) void window.loadURL(target).catch((error) => console.error('[desktop] 深链跳转失败', error));
}

function openDeepLink(rawUrl: string): void {
  if (!parseDeepLink(rawUrl)) return;
  pendingDeepLink = rawUrl;
  if (!mainWindow) {
    if (directories) createAppWindow();
    return;
  }
  focusMainWindow();
  flushPendingDeepLink(mainWindow);
}

function traceRendererExceptions(window: BrowserWindow): void {
  if (process.env.STILL_ALIVE_DESKTOP_TRACE_ERRORS !== '1') return;
  const debuggerClient = window.webContents.debugger;
  debuggerClient.attach('1.3');
  void debuggerClient.sendCommand('Runtime.enable').catch(() => undefined);
  debuggerClient.on('message', (_event, method, params) => {
    if (method !== 'Runtime.exceptionThrown') return;
    const details = (params as {
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string };
        stackTrace?: { callFrames?: Array<{ functionName?: string; url?: string; lineNumber?: number; columnNumber?: number }> };
      };
    }).exceptionDetails;
    console.error(`[desktop:exception] ${details?.exception?.description ?? details?.text ?? JSON.stringify(params)}`);
    for (const frame of details?.stackTrace?.callFrames ?? []) {
      console.error(`  at ${frame.functionName || '<anonymous>'} (${frame.url ?? ''}:${(frame.lineNumber ?? 0) + 1}:${(frame.columnNumber ?? 0) + 1})`);
    }
  });
}

function createMainWindow(): BrowserWindow {
  if (!directories) throw new Error('应用目录尚未初始化');
  const state = loadWindowState(directories.windowStateFile);
  const isMac = process.platform === 'darwin';
  const options: BrowserWindowConstructorOptions = {
    width: state.width,
    height: state.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    title: '仍在',
    autoHideMenuBar: !isMac,
    backgroundColor: '#F3F2EC',
    // macOS 保留原生红绿灯并把内容延伸到标题栏下；Windows/Linux 使用
    // 无边框窗口，页面单层顶栏承载拖拽区域与自绘窗口控制。
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } }
      : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  };
  if (state.x !== undefined && state.y !== undefined) {
    options.x = state.x;
    options.y = state.y;
  }
  const window = new BrowserWindow(options);
  mainWindow = window;
  traceRendererExceptions(window);
  trackWindowState(window, directories.windowStateFile);
  window.on('maximize', () => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.windowMaximized, true);
  });
  window.on('unmaximize', () => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.windowMaximized, false);
  });
  const syncFullscreenDataset = (fullscreen: boolean): void => {
    if (window.isDestroyed()) return;
    void window.webContents.executeJavaScript(`document.documentElement.dataset.desktopFullscreen = ${JSON.stringify(String(fullscreen))}`).catch(() => undefined);
  };
  window.on('enter-full-screen', () => syncFullscreenDataset(true));
  window.on('leave-full-screen', () => syncFullscreenDataset(false));
  window.once('ready-to-show', () => {
    if (state.maximized) window.maximize();
    window.show();
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.on('close', (event) => {
    if (!isQuitting && isDesktopUpdateDownloadActive()) {
      event.preventDefault();
      window.hide();
    }
  });

  const allowedPrefixes = [`${APP_ORIGIN}/`];
  const devServerUrl = getDevServerUrl();
  if (devServerUrl) allowedPrefixes.push(devServerUrl);
  const trustedRenderer = (url: string): boolean => allowedPrefixes.some((prefix) => url === prefix.replace(/\/$/, '') || url.startsWith(prefix));

  // 桌面端录音只需要麦克风。媒体权限回调调用 macOS 系统授权，
  // 其它权限保持 Electron 默认的放行行为，避免影响现有的剪贴板等功能。
  window.webContents.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    if (permission !== 'media') return true;
    if (details.mediaType !== 'audio') return false;
    const target = details.requestingUrl ?? details.securityOrigin ?? requestingOrigin;
    if (!trustedRenderer(target)) return false;
    return process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus('microphone') === 'granted';
  });
  window.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission !== 'media') {
      callback(true);
      return;
    }
    const media = details as { mediaTypes?: Array<'audio' | 'video'>; requestingUrl?: string };
    const mediaTypes = media.mediaTypes ?? [];
    if (!mediaTypes.includes('audio') || mediaTypes.includes('video') || !trustedRenderer(media.requestingUrl ?? webContents.getURL())) {
      callback(false);
      return;
    }
    if (process.platform === 'darwin') {
      void systemPreferences.askForMediaAccess('microphone').then((granted) => callback(granted)).catch(() => callback(false));
    } else {
      callback(true);
    }
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (allowedPrefixes.some((prefix) => url.startsWith(prefix))) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    if (errorCode === -3) return; // 导航被取消
    console.error(`[desktop] renderer 加载失败：${errorCode} ${errorDescription}`);
  });
  window.webContents.on('console-message', (details) => {
    const line = `[renderer:${details.level}] ${details.message}`;
    if (details.level === 'error' || details.level === 'warning') console.error(line);
    else console.log(line);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[desktop] renderer 进程退出：${details.reason} (${details.exitCode})`);
  });
  window.webContents.on('did-finish-load', () => {
    console.log('[desktop] renderer 已加载');
    syncFullscreenDataset(window.isFullScreen());
    flushPendingDeepLink(window);
    const smokePath = process.env.STILL_ALIVE_DESKTOP_SMOKE;
    if (!smokePath) return;
    const delay = Number(process.env.STILL_ALIVE_DESKTOP_SMOKE_DELAY ?? 6000);
    setTimeout(() => {
      void (async () => {
        try {
          const text = String(await window.webContents.executeJavaScript('document.body.innerText'));
          const image = await window.webContents.capturePage();
          fs.writeFileSync(`${smokePath}.png`, image.toPNG());
          fs.writeFileSync(`${smokePath}.txt`, text);
          console.log(`[desktop:smoke] 已保存 ${smokePath}.png / ${smokePath}.txt`);
        } catch (error) {
          console.error('[desktop:smoke] 失败', error);
        } finally {
          app.quit();
        }
      })();
    }, delay);
  });

  const entry = path.join(directories.renderer, 'index.html');
  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else if (fs.existsSync(entry)) {
    void window.loadURL(`${APP_ORIGIN}/`);
  } else {
    void window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      '<body style="font-family: sans-serif; padding: 40px"><h1>仍在桌面端</h1><p>尚未找到渲染层构建产物。</p><p>请先运行 pnpm desktop:web，然后重新启动。</p></body>'
    ));
  }
  return window;
}

async function start(): Promise<void> {
  directories = getAppDirectories();
  fs.mkdirSync(directories.data, { recursive: true });
  fs.mkdirSync(directories.cache, { recursive: true });
  database = new SqliteService(directories.data);
  files = new FileService(directories.data, directories.cache);
  const secureStore = new SecureStoreService(path.join(directories.userData, 'secure-store.json'));
  const notifications = new NotificationService();
  const activeFiles = files;
  lanSync = new LanSyncService(
    {
      resolveUriToPath: (uri) => activeFiles.resolveUri(uri).absolutePath,
      pathToUri: (root, absolutePath) => activeFiles.uriFor(root, absolutePath, false),
      getRootDir: (root) => activeFiles.roots[root],
    },
    (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(CHANNELS.lanEvent, event);
      }
    },
  );

  registerAppProtocol(directories.renderer);
  registerDataProtocol(files);
  registerBridgeHandlers({
    paths: { document: 'stillalive-data://document/', cache: 'stillalive-data://cache/' },
    database,
    files,
    secureStore,
    notifications,
    lanSync
  });
  ipcMain.on(CHANNELS.menuPageCommands, (event, commands) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window !== mainWindow) return;
    installApplicationMenu(window, normalizedPageMenuCommands(commands));
  });

  createAppWindow();
  installApplicationTray(() => mainWindow);
  // macOS / Linux 的协议关联由 electron-builder 写入，Windows 需要应用自己注册。
  if (app.isPackaged) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('open-url', (event, url) => {
    event.preventDefault();
    openDeepLink(url);
  });
  app.on('second-instance', (_event, commandLine) => {
    focusMainWindow();
    const deepLink = findDeepLinkArgument(commandLine);
    if (deepLink) openDeepLink(deepLink);
  });
  const initialDeepLink = findDeepLinkArgument(process.argv);
  if (initialDeepLink) openDeepLink(initialDeepLink);
  app.whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error('[desktop] 启动失败', error);
      dialog.showErrorBox('仍在桌面端启动失败', error instanceof Error ? error.message : String(error));
      app.quit();
    });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && directories) {
      createAppWindow();
    } else {
      focusMainWindow();
    }
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', () => {
    isQuitting = true;
    void lanSync?.stop();
    files?.closeAllHandles();
    database?.close();
  });
}
