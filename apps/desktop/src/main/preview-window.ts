import path from 'node:path';
import { BrowserWindow, shell, type BrowserWindowConstructorOptions } from 'electron';
import type { DesktopPreviewFile } from '@still-alive/types';
import { APP_ORIGIN, getDevServerUrl } from './paths';

let previewWindow: BrowserWindow | null = null;

function buildPreviewUrl(files: DesktopPreviewFile[], index: number): string {
  const params = new URLSearchParams();
  params.set('files', JSON.stringify(files));
  params.set('index', String(index));
  params.set('previewWindow', '1');
  const base = (getDevServerUrl() ?? APP_ORIGIN).replace(/\/+$/u, '');
  return `${base}/file-preview-window?${params.toString()}`;
}

/**
 * 独立文件预览窗口：复用同一个窗口，使用系统原生标题栏（标题为文件名），
 * 让用户像在微信桌面端里一样边看主界面边预览附件。
 */
export function openDesktopPreviewWindow(files: DesktopPreviewFile[], index = 0, parent?: BrowserWindow): void {
  if (!files.length) throw new Error('没有可预览的文件');
  const safeIndex = Math.max(0, Math.min(files.length - 1, Math.trunc(index) || 0));
  const url = buildPreviewUrl(files, safeIndex);
  const title = files[safeIndex]?.name ?? '文件预览';

  if (previewWindow && !previewWindow.isDestroyed()) {
    if (parent && previewWindow.getParentWindow() !== parent) previewWindow.setParentWindow(parent);
    previewWindow.setTitle(title);
    void previewWindow.loadURL(url);
    previewWindow.show();
    previewWindow.focus();
    return;
  }

  const options: BrowserWindowConstructorOptions = {
    width: 1160,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    title,
    backgroundColor: '#141815',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  };
  if (parent) options.parent = parent;
  const window = new BrowserWindow(options);
  previewWindow = window;
  window.center();

  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    if (previewWindow === window) previewWindow = null;
  });
  if (parent && !parent.isDestroyed()) {
    parent.once('closed', () => {
      if (!window.isDestroyed()) window.close();
    });
  }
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
