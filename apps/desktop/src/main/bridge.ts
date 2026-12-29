import { app, BrowserWindow, clipboard, ClipboardItem, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { AppThemeId, DesktopAppInfo, DesktopNotificationInput, DesktopPreviewFile, DesktopPreviewOptions, DesktopSaveFileOptions, DesktopSqlParam, DesktopPaths, LanSendFileRequest, LanStartConfig } from '@still-alive/types';
import { CHANNELS } from '../shared/channels';
import { SqliteService } from './database';
import { pickDirectoryThroughDialog, pickFilesThroughDialog, saveFileThroughDialog } from './dialogs';
import { FileService, type FileModeValue } from './file-service';
import { APP_ORIGIN, getDevServerUrl } from './paths';
import { SecureStoreService } from './secure-store';
import { NotificationService } from './notifications';
import { unlockDesktopMusic } from './music-unlocker';
import { listSystemFonts } from './fonts';
import { locateByIp } from './location';
import { openDesktopPreviewWindow } from './preview-window';
import { LanSyncService } from './lan-sync';
import { readDesktopClipboardAttachments } from './clipboard-attachments';
import { cancelDesktopUpdateDownload, downloadDesktopUpdate, fetchDesktopUpdateHistory, openDownloadedDesktopUpdate, requestDesktopUpdateCheck } from './updater';
import { buildTrustedPrefixes, isTrustedRendererUrl } from './trust';
import {
  acceptVoiceSamples,
  cancelVoiceModelDownload,
  cancelVoiceSession,
  configureVoiceInput,
  deleteVoiceModel,
  downloadVoiceModel,
  finishVoiceSession,
  getVoiceModelStatus,
  startVoiceSession,
} from './voice-input';

type SenderGuard = (event: IpcMainEvent | IpcMainInvokeEvent) => void;

function createSenderGuard(): SenderGuard {
  const allowedPrefixes = buildTrustedPrefixes(APP_ORIGIN, getDevServerUrl());
  return (event) => {
    const url = event.senderFrame?.url || event.sender.getURL();
    if (!isTrustedRendererUrl(url, allowedPrefixes)) {
      throw new Error(`拒绝来自未信任页面的 IPC 调用：${url}`);
    }
  };
}

function stringArg(args: unknown[], index: number, label: string): string {
  const value = args[index];
  if (typeof value !== 'string') throw new Error(`${label} 必须是字符串`);
  return value;
}

function optionalObjectArg<T extends object>(args: unknown[], index: number): T | undefined {
  const value = args[index];
  if (value == null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('参数必须是对象');
  return value as T;
}

function numberArg(args: unknown[], index: number, label: string): number {
  const value = args[index];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} 必须是数字`);
  return value;
}

function sqlParamsArg(args: unknown[], index: number): DesktopSqlParam[] {
  const value = args[index];
  if (!Array.isArray(value)) throw new Error('SQL 参数必须是数组');
  return value as DesktopSqlParam[];
}

function previewFilesArg(value: unknown): DesktopPreviewFile[] {
  if (!Array.isArray(value) || !value.length) throw new Error('没有可预览的文件');
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('预览文件信息无效');
    const file = entry as Record<string, unknown>;
    if (typeof file.name !== 'string' || !file.name) throw new Error('预览文件名无效');
    if (typeof file.type !== 'string') throw new Error('预览文件类型无效');
    if (typeof file.url !== 'string' || !file.url) throw new Error('预览文件地址无效');
    const preview: DesktopPreviewFile = { name: file.name, type: file.type, url: file.url };
    if (typeof file.size === 'number') preview.size = file.size;
    if (typeof file.width === 'number') preview.width = file.width;
    if (typeof file.height === 'number') preview.height = file.height;
    if (typeof file.createdAt === 'string') preview.createdAt = file.createdAt;
    return preview;
  });
}

function previewOptionsArg(value: unknown): DesktopPreviewOptions | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rawTheme = (value as Record<string, unknown>).theme;
  const theme: AppThemeId | undefined = rawTheme === 'moss' || rawTheme === 'sand' || rawTheme === 'midnight' ? rawTheme : undefined;
  return theme ? { theme } : undefined;
}

function serializeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function handleSync(channel: string, guard: SenderGuard, listener: (...args: unknown[]) => unknown): void {
  ipcMain.on(channel, (event, ...args) => {
    try {
      guard(event);
      event.returnValue = { ok: true, value: listener(...(args as unknown[])) };
    } catch (error) {
      event.returnValue = { ok: false, error: serializeError(error) };
    }
  });
}

function handleInvoke(channel: string, guard: SenderGuard, listener: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    guard(event);
    return listener(...(args as unknown[]));
  });
}

export interface BridgeDependencies {
  paths: DesktopPaths;
  database: SqliteService;
  files: FileService;
  secureStore: SecureStoreService;
  notifications: NotificationService;
  lanSync: LanSyncService;
}

export function registerBridgeHandlers({ paths, database, files, secureStore, notifications, lanSync }: BridgeDependencies): void {
  const guard = createSenderGuard();
  configureVoiceInput(files.resolveUri(paths.cache).absolutePath);

  const appInfo: DesktopAppInfo = {
    version: app.getVersion(),
    electronVersion: process.versions.electron,
    chromeVersion: process.versions.chrome,
    nodeVersion: process.versions.node,
    platform: process.platform
  };

  handleSync(CHANNELS.appInfo, guard, () => appInfo);
  handleSync(CHANNELS.appPaths, guard, () => paths);

  handleInvoke(CHANNELS.dbOpen, guard, (...args) => database.open(stringArg(args, 0, 'databaseName')));
  handleInvoke(CHANNELS.dbClose, guard, () => database.close());
  handleInvoke(CHANNELS.dbRun, guard, (...args) => database.run(stringArg(args, 0, 'sql'), sqlParamsArg(args, 1)));
  handleInvoke(CHANNELS.dbGet, guard, (...args) => database.get(stringArg(args, 0, 'sql'), sqlParamsArg(args, 1)));
  handleInvoke(CHANNELS.dbAll, guard, (...args) => database.all(stringArg(args, 0, 'sql'), sqlParamsArg(args, 1)));
  handleInvoke(CHANNELS.dbExec, guard, (...args) => database.exec(stringArg(args, 0, 'sql')));

  handleSync(CHANNELS.fsStat, guard, (...args) => files.stat(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsList, guard, (...args) => files.list(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsMkdir, guard, (...args) => files.mkdir(stringArg(args, 0, 'uri'), optionalObjectArg(args, 1)));
  handleSync(CHANNELS.fsRemove, guard, (...args) => files.remove(stringArg(args, 0, 'uri'), optionalObjectArg(args, 1)));
  handleSync(CHANNELS.fsCopy, guard, (...args) => files.copy(stringArg(args, 0, 'fromUri'), stringArg(args, 1, 'toUri'), optionalObjectArg(args, 2)));
  handleSync(CHANNELS.fsMove, guard, (...args) => files.move(stringArg(args, 0, 'fromUri'), stringArg(args, 1, 'toUri'), optionalObjectArg(args, 2)));
  handleSync(CHANNELS.fsRename, guard, (...args) => files.rename(stringArg(args, 0, 'uri'), stringArg(args, 1, 'newName')));
  handleSync(CHANNELS.fsCreateFile, guard, (...args) => files.createFile(stringArg(args, 0, 'uri'), optionalObjectArg(args, 1)));
  handleSync(CHANNELS.fsWrite, guard, (...args) => {
    const data = args[1];
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) throw new Error('写入内容必须是字符串或字节数组');
    return files.write(stringArg(args, 0, 'uri'), data, optionalObjectArg(args, 2));
  });
  handleInvoke(CHANNELS.fsReadText, guard, (...args) => files.readText(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsReadTextSync, guard, (...args) => files.readText(stringArg(args, 0, 'uri')));
  handleInvoke(CHANNELS.fsReadBase64, guard, (...args) => files.readBase64(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsReadBase64Sync, guard, (...args) => files.readBase64(stringArg(args, 0, 'uri')));
  handleInvoke(CHANNELS.fsReadBytes, guard, (...args) => files.readBytes(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsReadBytesSync, guard, (...args) => files.readBytes(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsMd5, guard, (...args) => files.md5(stringArg(args, 0, 'uri')));
  handleSync(CHANNELS.fsOpenHandle, guard, (...args) => files.openHandle(stringArg(args, 0, 'uri'), stringArg(args, 1, 'mode') as FileModeValue));
  handleSync(CHANNELS.fsHandleRead, guard, (...args) => files.handleRead(numberArg(args, 0, 'handleId'), numberArg(args, 1, 'length')));
  handleSync(CHANNELS.fsHandleWrite, guard, (...args) => {
    const bytes = args[1];
    if (!(bytes instanceof Uint8Array)) throw new Error('写入内容必须是字节数组');
    return files.handleWrite(numberArg(args, 0, 'handleId'), bytes);
  });
  handleSync(CHANNELS.fsHandleSeek, guard, (...args) => files.handleSeek(numberArg(args, 0, 'handleId'), numberArg(args, 1, 'offset')));
  handleSync(CHANNELS.fsHandleClose, guard, (...args) => files.handleClose(numberArg(args, 0, 'handleId')));

  ipcMain.handle(CHANNELS.dialogPickFiles, async (event, ...args) => {
    guard(event);
    return pickFilesThroughDialog(BrowserWindow.fromWebContents(event.sender), files, optionalObjectArg(args, 0));
  });
  ipcMain.handle(CHANNELS.dialogPickDirectory, async (event, ...args) => {
    guard(event);
    return pickDirectoryThroughDialog(BrowserWindow.fromWebContents(event.sender), files, optionalObjectArg(args, 0));
  });
  ipcMain.handle(CHANNELS.dialogSaveFile, async (event, ...args) => {
    guard(event);
    const options = optionalObjectArg<DesktopSaveFileOptions>(args, 0);
    if (!options || typeof options.sourceUri !== 'string') throw new Error('保存文件需要 sourceUri');
    return saveFileThroughDialog(BrowserWindow.fromWebContents(event.sender), files, options);
  });

  handleInvoke(CHANNELS.secureGet, guard, (...args) => secureStore.get(stringArg(args, 0, 'key')));
  handleInvoke(CHANNELS.secureSet, guard, (...args) => {
    secureStore.set(stringArg(args, 0, 'key'), stringArg(args, 1, 'value'));
  });
  handleInvoke(CHANNELS.secureDelete, guard, (...args) => secureStore.delete(stringArg(args, 0, 'key')));
  handleInvoke(CHANNELS.secureAvailable, guard, () => secureStore.isAvailable());

  handleInvoke(CHANNELS.notificationsPermission, guard, () => notifications.getPermission());
  handleInvoke(CHANNELS.notificationsRequestPermission, guard, () => notifications.requestPermission());
  handleInvoke(CHANNELS.notificationsSchedule, guard, (...args) => {
    const value = optionalObjectArg<Record<string, unknown>>(args, 0);
    if (!value || typeof value.title !== 'string' || typeof value.body !== 'string' || typeof value.triggerAt !== 'number') throw new Error('通知参数无效');
    const input: DesktopNotificationInput = { title: value.title, body: value.body, triggerAt: value.triggerAt };
    if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) input.data = value.data as Record<string, unknown>;
    return notifications.schedule(input);
  });
  handleInvoke(CHANNELS.notificationsCancel, guard, (...args) => notifications.cancel(stringArg(args, 0, 'identifier')));
  handleInvoke(CHANNELS.notificationsList, guard, () => notifications.list());

  handleInvoke(CHANNELS.clipboardWrite, guard, (...args) => {
    clipboard.writeText(stringArg(args, 0, 'text'));
  });
  handleInvoke(CHANNELS.clipboardWriteImage, guard, async (...args) => {
    const dataUrl = stringArg(args, 0, 'dataUrl');
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
    const base64 = match?.[1];
    if (!base64) throw new Error('图片数据格式无效');
    const png = Buffer.from(base64, 'base64');
    if (!png.length) throw new Error('图片数据无效');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(png)], { type: 'image/png' }) })]);
  });
  handleInvoke(CHANNELS.clipboardRead, guard, () => clipboard.readText());
  handleInvoke(CHANNELS.clipboardReadAttachments, guard, () => readDesktopClipboardAttachments(files));

  const loginItemEnabled = (): boolean => {
    try { return app.getLoginItemSettings().openAtLogin; } catch { return false; }
  };
  handleInvoke(CHANNELS.systemGetLoginItem, guard, () => loginItemEnabled());
  handleInvoke(CHANNELS.fontsList, guard, () => listSystemFonts());
  handleInvoke(CHANNELS.locationLocate, guard, () => locateByIp());
  handleInvoke(CHANNELS.updateCheck, guard, () => requestDesktopUpdateCheck());
  handleInvoke(CHANNELS.updateHistory, guard, () => fetchDesktopUpdateHistory());
  ipcMain.handle(CHANNELS.updateDownload, async (event) => {
    guard(event);
    return downloadDesktopUpdate((progress) => {
      if (!event.sender.isDestroyed()) event.sender.send(CHANNELS.updateDownloadProgress, progress);
    });
  });
  handleInvoke(CHANNELS.updateCancelDownload, guard, () => cancelDesktopUpdateDownload());
  handleInvoke(CHANNELS.updateOpenDownloaded, guard, () => openDownloadedDesktopUpdate());

  ipcMain.handle(CHANNELS.previewOpen, async (event, ...args) => {
    guard(event);
    const files = previewFilesArg(args[0]);
    const index = typeof args[1] === 'number' && Number.isFinite(args[1]) ? args[1] : 0;
    const options = previewOptionsArg(args[2]);
    openDesktopPreviewWindow(files, index, BrowserWindow.fromWebContents(event.sender) ?? undefined, options);
  });

  handleInvoke(CHANNELS.lanGenerateKeyPair, guard, () => LanSyncService.generateIdentityKeyPair());
  handleInvoke(CHANNELS.lanStart, guard, (...args) => {
    const config = optionalObjectArg<LanStartConfig>(args, 0);
    if (!config || typeof config.deviceId !== 'string' || typeof config.identityPrivateKeyBase64 !== 'string' || typeof config.identityPublicKeyBase64 !== 'string') {
      throw new Error('局域网服务配置无效');
    }
    return lanSync.start(config);
  });
  handleInvoke(CHANNELS.lanStop, guard, () => lanSync.stop());
  handleInvoke(CHANNELS.lanNodeInfo, guard, () => lanSync.getNodeInfo());
  handleInvoke(CHANNELS.lanSessions, guard, () => lanSync.getSessions());
  handleInvoke(CHANNELS.lanRefreshDiscovery, guard, () => lanSync.refreshDiscovery());
  handleInvoke(CHANNELS.lanConnect, guard, (...args) => lanSync.connect(stringArg(args, 0, 'host'), numberArg(args, 1, 'port')));
  handleInvoke(CHANNELS.lanRespondPairing, guard, (...args) => lanSync.respondPairing(stringArg(args, 0, 'sessionId'), Boolean(args[1]), Boolean(args[2])));
  handleInvoke(CHANNELS.lanDisconnect, guard, (...args) => lanSync.disconnect(stringArg(args, 0, 'sessionId')));
  handleInvoke(CHANNELS.lanSendJson, guard, (...args) => lanSync.sendJson(stringArg(args, 0, 'sessionId'), stringArg(args, 1, 'payload')));
  handleInvoke(CHANNELS.lanSendFile, guard, (...args) => {
    const req = optionalObjectArg<LanSendFileRequest>(args, 0);
    if (!req || typeof req.sessionId !== 'string' || typeof req.transferId !== 'string' || typeof req.fileUri !== 'string' || typeof req.fileName !== 'string') {
      throw new Error('文件发送参数无效');
    }
    return lanSync.sendFile(req);
  });
  handleInvoke(CHANNELS.lanCancelTransfer, guard, (...args) => lanSync.cancelTransfer(stringArg(args, 0, 'sessionId'), stringArg(args, 1, 'transferId')));
  handleInvoke(CHANNELS.lanSetTrustedDevices, guard, (...args) => {
    const trusted = optionalObjectArg<Record<string, string>>(args, 0);
    lanSync.setTrustedDevices(trusted ?? {});
  });

  const windowFor = (event: IpcMainInvokeEvent): BrowserWindow => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('找不到当前窗口');
    return window;
  };
  ipcMain.handle(CHANNELS.windowMinimize, (event) => {
    guard(event);
    windowFor(event).minimize();
  });
  ipcMain.handle(CHANNELS.windowToggleMaximize, (event) => {
    guard(event);
    const window = windowFor(event);
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.handle(CHANNELS.windowClose, (event) => {
    guard(event);
    windowFor(event).close();
  });
  ipcMain.handle(CHANNELS.windowIsMaximized, (event) => {
    guard(event);
    return windowFor(event).isMaximized();
  });

  handleInvoke(CHANNELS.systemSetLoginItem, guard, (...args) => {
    if (typeof args[0] !== 'boolean') throw new Error('登录时启动参数无效');
    try {
      app.setLoginItemSettings({ openAtLogin: args[0] });
    } catch {
      throw new Error('当前系统不支持设置登录时启动');
    }
    return loginItemEnabled();
  });

  handleInvoke(CHANNELS.musicUnlock, guard, (...args) => {
    const inputUri = stringArg(args, 0, 'inputUri');
    const outputUri = stringArg(args, 1, 'outputUri');
    const inputPath = files.resolveUri(inputUri).absolutePath;
    const outputPath = files.resolveUri(outputUri).absolutePath;
    return unlockDesktopMusic(inputPath, outputPath);
  });

  handleInvoke(CHANNELS.voiceInputModelStatus, guard, () => getVoiceModelStatus());
  ipcMain.handle(CHANNELS.voiceInputModelDownload, async (event) => {
    guard(event);
    return downloadVoiceModel((progress) => {
      try { event.sender.send(CHANNELS.voiceInputModelDownloadProgress, progress); } catch { /* 窗口已关闭 */ }
    });
  });
  handleInvoke(CHANNELS.voiceInputModelCancelDownload, guard, () => { cancelVoiceModelDownload(); });
  handleInvoke(CHANNELS.voiceInputModelDelete, guard, () => deleteVoiceModel());
  handleInvoke(CHANNELS.voiceInputStart, guard, () => startVoiceSession());
  handleInvoke(CHANNELS.voiceInputAccept, guard, (...args) => {
    const sessionId = stringArg(args, 0, 'sessionId');
    const sampleRate = numberArg(args, 1, 'sampleRate');
    const raw = args[2];
    let samples: Float32Array;
    if (raw instanceof Float32Array) samples = raw;
    else if (Array.isArray(raw)) samples = Float32Array.from(raw as number[]);
    else throw new Error('语音采样数据无效');
    return acceptVoiceSamples(sessionId, sampleRate, samples);
  });
  handleInvoke(CHANNELS.voiceInputFinish, guard, (...args) => finishVoiceSession(stringArg(args, 0, 'sessionId')));
  handleInvoke(CHANNELS.voiceInputCancel, guard, (...args) => { cancelVoiceSession(stringArg(args, 0, 'sessionId')); });
}
