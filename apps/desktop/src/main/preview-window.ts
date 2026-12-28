import path from 'node:path';
import { app, BrowserWindow, shell, type BrowserWindowConstructorOptions } from 'electron';
import type { AppThemeId, DesktopPreviewFile, DesktopPreviewOptions } from '@still-alive/types';
import { CHANNELS } from '../shared/channels';
import { APP_ORIGIN, getDevServerUrl } from './paths';
import { loadWindowState, trackWindowState } from './window-state';

let previewWindow: BrowserWindow | null = null;
const boundParents = new WeakSet<BrowserWindow>();

const PREVIEW_WINDOW_STATE_OPTIONS = {
  minWidth: 640,
  minHeight: 480,
  defaultWidth: 1160,
  defaultHeight: 800
};

function previewBackgroundColor(file: DesktopPreviewFile | undefined, theme: AppThemeId): string {
  if (file && (file.type.startsWith('image/') || file.type.startsWith('video/'))) {
    return '#111412';
  }
  if (theme === 'midnight') return '#0E1310';
  if (theme === 'sand') return '#E9E1D4';
  return '#EAE8E0';
}

function buildPreviewUrl(files: DesktopPreviewFile[], index: number, theme: AppThemeId): string {
  const params = new URLSearchParams();
  params.set('files', JSON.stringify(files));
  params.set('index', String(index));
  params.set('theme', theme);
  params.set('previewWindow', '1');
  const base = (getDevServerUrl() ?? APP_ORIGIN).replace(/\/+$/u, '');
  return `${base}/file-preview-window?${params.toString()}`;
}

function bindParentClose(parent: BrowserWindow | undefined): void {
  if (!parent || parent.isDestroyed() || boundParents.has(parent)) return;
  boundParents.add(parent);
  parent.once('closed', () => {
    if (previewWindow && !previewWindow.isDestroyed()) previewWindow.close();
  });
}

/**
 * 独立文件预览窗口：复用同一个窗口，与主窗口保持一致的无框/hiddenInset 风格，
 * 让工具栏本身承担标题栏并记忆窗口尺寸与位置。
 */
export function openDesktopPreviewWindow(
  files: DesktopPreviewFile[],
  index = 0,
  parent?: BrowserWindow,
  previewOptions?: DesktopPreviewOptions
): void {
  if (!files.length) throw new Error('没有可预览的文件');
  const safeIndex = Math.max(0, Math.min(files.length - 1, Math.trunc(index) || 0));
  const theme: AppThemeId = previewOptions?.theme === 'sand' || previewOptions?.theme === 'midnight'
    ? previewOptions.theme
    : 'moss';
  const currentFile = files[safeIndex];
  const url = buildPreviewUrl(files, safeIndex, theme);
  const title = currentFile?.name ?? '文件预览';
  const backgroundColor = previewBackgroundColor(currentFile, theme);

  if (previewWindow && !previewWindow.isDestroyed()) {
    bindParentClose(parent);
    previewWindow.setBackgroundColor(backgroundColor);
    previewWindow.setTitle(title);
    void previewWindow.loadURL(url);
    if (previewWindow.isMinimized()) previewWindow.restore();
    previewWindow.show();
    previewWindow.focus();
    return;
  }

  const isMac = process.platform === 'darwin';
  const stateFile = path.join(app.getPath('userData'), 'preview-window-state.json');
  const state = loadWindowState(stateFile, PREVIEW_WINDOW_STATE_OPTIONS);

  const options: BrowserWindowConstructorOptions = {
    width: state.width,
    height: state.height,
    minWidth: PREVIEW_WINDOW_STATE_OPTIONS.minWidth,
    minHeight: PREVIEW_WINDOW_STATE_OPTIONS.minHeight,
    title,
    backgroundColor,
    show: false,
    autoHideMenuBar: true,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 18 } }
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
  previewWindow = window;
  trackWindowState(window, stateFile, PREVIEW_WINDOW_STATE_OPTIONS);
  if (state.x === undefined || state.y === undefined) {
    window.center();
  }

  window.on('maximize', () => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.windowMaximized, true);
  });
  window.on('unmaximize', () => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.windowMaximized, false);
  });

  if (isMac) {
    const syncFullscreenAttr = () => {
      if (window.isDestroyed()) return;
      const value = window.isFullScreen() ? 'true' : 'false';
      void window.webContents.executeJavaScript(
        `document.documentElement.toggleAttribute('data-preview-fullscreen', ${value})`,
      ).catch(() => undefined);
    };
    window.on('enter-full-screen', syncFullscreenAttr);
    window.on('leave-full-screen', syncFullscreenAttr);
    window.webContents.on('did-finish-load', syncFullscreenAttr);
  }

  window.once('ready-to-show', () => {
    if (state.maximized) window.maximize();
    window.show();
  });
  window.on('closed', () => {
    if (previewWindow === window) previewWindow = null;
  });
  bindParentClose(parent);
  window.webContents.setWindowOpenHandler(({ url: next }) => {
    if (/^https?:\/\//u.test(next)) void shell.openExternal(next);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, next) => {
    const trusted = [`${APP_ORIGIN}/`, getDevServerUrl() ?? ''].filter(Boolean);
    if (trusted.some((prefix) => next.startsWith(prefix))) return;
    event.preventDefault();
    if (/^https?:\/\//u.test(next)) void shell.openExternal(next);
  });
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    if (errorCode === -3) return;
    console.error(`[desktop:preview] 文件预览窗口加载失败：${errorCode} ${errorDescription}`);
  });

  void window.loadURL(url);
}
