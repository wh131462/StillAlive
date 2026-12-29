import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAppInfo, DesktopBridge, DesktopPaths, DesktopUpdateCheckResult, DesktopUpdateDownloadProgress, DesktopVoiceInputDownloadProgress, LanTransportEvent } from '@still-alive/types';
import { CHANNELS } from '../shared/channels';

interface SyncResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

function sync<T>(channel: string, ...args: unknown[]): T {
  const result = ipcRenderer.sendSync(channel, ...args) as SyncResult<T>;
  if (!result?.ok) throw new Error(result?.error ?? `桌面桥调用失败：${channel}`);
  return result.value as T;
}

const paths = sync<DesktopPaths>(CHANNELS.appPaths);
const appInfo = sync<DesktopAppInfo>(CHANNELS.appInfo);

let lastNotificationResponse: { data: Record<string, unknown> } | null = null;
const notificationResponseListeners = new Set<(data: Record<string, unknown>) => void>();
ipcRenderer.on(CHANNELS.notificationResponse, (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object' || !('data' in payload)) return;
  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return;
  lastNotificationResponse = { data: data as Record<string, unknown> };
  for (const listener of notificationResponseListeners) listener(lastNotificationResponse.data);
});

const api: DesktopBridge = {
  apiVersion: 1,
  paths,
  app: appInfo,
  db: {
    open: (databaseName) => ipcRenderer.invoke(CHANNELS.dbOpen, databaseName),
    close: () => ipcRenderer.invoke(CHANNELS.dbClose),
    run: (sql, params) => ipcRenderer.invoke(CHANNELS.dbRun, sql, params),
    get: (sql, params) => ipcRenderer.invoke(CHANNELS.dbGet, sql, params),
    all: (sql, params) => ipcRenderer.invoke(CHANNELS.dbAll, sql, params),
    exec: (sql) => ipcRenderer.invoke(CHANNELS.dbExec, sql)
  },
  fs: {
    stat: (uri) => sync(CHANNELS.fsStat, uri),
    list: (uri) => sync(CHANNELS.fsList, uri),
    mkdir: (uri, options) => sync(CHANNELS.fsMkdir, uri, options),
    remove: (uri, options) => sync(CHANNELS.fsRemove, uri, options),
    copy: (fromUri, toUri, options) => sync(CHANNELS.fsCopy, fromUri, toUri, options),
    move: (fromUri, toUri, options) => sync(CHANNELS.fsMove, fromUri, toUri, options),
    rename: (uri, newName) => sync(CHANNELS.fsRename, uri, newName),
    createFile: (uri, options) => sync(CHANNELS.fsCreateFile, uri, options),
    write: (uri, data, options) => sync(CHANNELS.fsWrite, uri, data, options),
    readText: (uri) => ipcRenderer.invoke(CHANNELS.fsReadText, uri),
    readTextSync: (uri) => sync(CHANNELS.fsReadTextSync, uri),
    readBase64: (uri) => ipcRenderer.invoke(CHANNELS.fsReadBase64, uri),
    readBase64Sync: (uri) => sync(CHANNELS.fsReadBase64Sync, uri),
    readBytes: (uri) => ipcRenderer.invoke(CHANNELS.fsReadBytes, uri),
    readBytesSync: (uri) => sync(CHANNELS.fsReadBytesSync, uri),
    md5: (uri) => sync(CHANNELS.fsMd5, uri),
    openHandle: (uri, mode) => sync(CHANNELS.fsOpenHandle, uri, mode),
    handleRead: (handleId, length) => sync(CHANNELS.fsHandleRead, handleId, length),
    handleWrite: (handleId, bytes) => sync(CHANNELS.fsHandleWrite, handleId, bytes),
    handleSeek: (handleId, offset) => sync(CHANNELS.fsHandleSeek, handleId, offset),
    handleClose: (handleId) => sync(CHANNELS.fsHandleClose, handleId)
  },
  dialog: {
    pickFiles: (options) => ipcRenderer.invoke(CHANNELS.dialogPickFiles, options),
    pickDirectory: (options) => ipcRenderer.invoke(CHANNELS.dialogPickDirectory, options),
    saveFile: (options) => ipcRenderer.invoke(CHANNELS.dialogSaveFile, options)
  },
  secure: {
    get: (key) => ipcRenderer.invoke(CHANNELS.secureGet, key),
    set: (key, value) => ipcRenderer.invoke(CHANNELS.secureSet, key, value),
    delete: (key) => ipcRenderer.invoke(CHANNELS.secureDelete, key),
    isAvailable: () => ipcRenderer.invoke(CHANNELS.secureAvailable),
    canUseBiometricAuthentication: () => false
  },
  notifications: {
    getPermission: () => ipcRenderer.invoke(CHANNELS.notificationsPermission),
    requestPermission: () => ipcRenderer.invoke(CHANNELS.notificationsRequestPermission),
    schedule: (input) => ipcRenderer.invoke(CHANNELS.notificationsSchedule, input),
    cancel: (identifier) => ipcRenderer.invoke(CHANNELS.notificationsCancel, identifier),
    list: () => ipcRenderer.invoke(CHANNELS.notificationsList),
    getLastResponse: () => lastNotificationResponse,
    onResponse: (listener) => {
      notificationResponseListeners.add(listener);
      return () => {
        notificationResponseListeners.delete(listener);
      };
    }
  },
  music: {
    unlock: (inputUri, outputUri) => ipcRenderer.invoke(CHANNELS.musicUnlock, inputUri, outputUri)
  },
  voiceInput: {
    modelStatus: () => ipcRenderer.invoke(CHANNELS.voiceInputModelStatus),
    downloadModel: () => ipcRenderer.invoke(CHANNELS.voiceInputModelDownload),
    cancelModelDownload: () => ipcRenderer.invoke(CHANNELS.voiceInputModelCancelDownload),
    deleteModel: () => ipcRenderer.invoke(CHANNELS.voiceInputModelDelete),
    onModelDownloadProgress: (listener) => {
      const handler = (_event: unknown, progress: unknown): void => {
        if (progress && typeof progress === 'object') listener(progress as DesktopVoiceInputDownloadProgress);
      };
      ipcRenderer.on(CHANNELS.voiceInputModelDownloadProgress, handler);
      return () => ipcRenderer.removeListener(CHANNELS.voiceInputModelDownloadProgress, handler);
    },
    start: () => ipcRenderer.invoke(CHANNELS.voiceInputStart),
    accept: (sessionId, sampleRate, samples) => ipcRenderer.invoke(CHANNELS.voiceInputAccept, sessionId, sampleRate, samples),
    finish: (sessionId) => ipcRenderer.invoke(CHANNELS.voiceInputFinish, sessionId),
    cancel: (sessionId) => ipcRenderer.invoke(CHANNELS.voiceInputCancel, sessionId)
  },
  clipboard: {
    writeText: (text) => ipcRenderer.invoke(CHANNELS.clipboardWrite, text),
    writeImage: (dataUrl) => ipcRenderer.invoke(CHANNELS.clipboardWriteImage, dataUrl),
    readText: () => ipcRenderer.invoke(CHANNELS.clipboardRead),
    readAttachments: () => ipcRenderer.invoke(CHANNELS.clipboardReadAttachments)
  },
  system: {
    getLoginItemEnabled: () => ipcRenderer.invoke(CHANNELS.systemGetLoginItem),
    setLoginItemEnabled: (enabled) => ipcRenderer.invoke(CHANNELS.systemSetLoginItem, enabled)
  },
  fonts: {
    list: () => ipcRenderer.invoke(CHANNELS.fontsList)
  },
  window: {
    minimize: () => ipcRenderer.invoke(CHANNELS.windowMinimize),
    toggleMaximize: () => ipcRenderer.invoke(CHANNELS.windowToggleMaximize),
    close: () => ipcRenderer.invoke(CHANNELS.windowClose),
    isMaximized: () => ipcRenderer.invoke(CHANNELS.windowIsMaximized),
    onMaximizedChange: (listener) => {
      const handler = (_event: unknown, maximized: unknown): void => {
        if (typeof maximized === 'boolean') listener(maximized);
      };
      ipcRenderer.on(CHANNELS.windowMaximized, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.windowMaximized, handler);
      };
    }
  },
  location: {
    locate: () => ipcRenderer.invoke(CHANNELS.locationLocate)
  },
  updater: {
    check: () => ipcRenderer.invoke(CHANNELS.updateCheck),
    history: () => ipcRenderer.invoke(CHANNELS.updateHistory),
    download: () => ipcRenderer.invoke(CHANNELS.updateDownload),
    cancelDownload: () => ipcRenderer.invoke(CHANNELS.updateCancelDownload),
    openDownloaded: () => ipcRenderer.invoke(CHANNELS.updateOpenDownloaded),
    onDownloadProgress: (listener) => {
      const handler = (_event: unknown, progress: unknown): void => {
        if (progress && typeof progress === 'object') listener(progress as DesktopUpdateDownloadProgress);
      };
      ipcRenderer.on(CHANNELS.updateDownloadProgress, handler);
      return () => ipcRenderer.removeListener(CHANNELS.updateDownloadProgress, handler);
    },
    onUpdateAvailable: (listener) => {
      const handler = (_event: unknown, result: unknown): void => {
        if (result && typeof result === 'object') listener(result as DesktopUpdateCheckResult);
      };
      ipcRenderer.on(CHANNELS.updateAvailable, handler);
      return () => ipcRenderer.removeListener(CHANNELS.updateAvailable, handler);
    }
  },
  preview: {
    open: (files, index = 0, options) => ipcRenderer.invoke(CHANNELS.previewOpen, files, index, options)
  },
  lan: {
    generateIdentityKeyPair: () => ipcRenderer.invoke(CHANNELS.lanGenerateKeyPair),
    start: (config) => ipcRenderer.invoke(CHANNELS.lanStart, config),
    stop: () => ipcRenderer.invoke(CHANNELS.lanStop),
    getNodeInfo: () => ipcRenderer.invoke(CHANNELS.lanNodeInfo),
    getSessions: () => ipcRenderer.invoke(CHANNELS.lanSessions),
    refreshDiscovery: () => ipcRenderer.invoke(CHANNELS.lanRefreshDiscovery),
    connect: (host, port) => ipcRenderer.invoke(CHANNELS.lanConnect, host, port),
    respondPairing: (sessionId, accept, trust) => ipcRenderer.invoke(CHANNELS.lanRespondPairing, sessionId, accept, trust),
    disconnect: (sessionId) => ipcRenderer.invoke(CHANNELS.lanDisconnect, sessionId),
    sendJson: (sessionId, payload) => ipcRenderer.invoke(CHANNELS.lanSendJson, sessionId, payload),
    sendFile: (request) => ipcRenderer.invoke(CHANNELS.lanSendFile, request),
    cancelTransfer: (sessionId, transferId) => ipcRenderer.invoke(CHANNELS.lanCancelTransfer, sessionId, transferId),
    setTrustedDevices: (trustedDevices) => ipcRenderer.invoke(CHANNELS.lanSetTrustedDevices, trustedDevices),
    onEvent: (listener) => {
      const handler = (_event: unknown, payload: unknown): void => {
        if (payload && typeof payload === 'object') listener(payload as LanTransportEvent);
      };
      ipcRenderer.on(CHANNELS.lanEvent, handler);
      return () => ipcRenderer.removeListener(CHANNELS.lanEvent, handler);
    }
  },
  menu: {
    setPageCommands: (commands) => {
      ipcRenderer.send(CHANNELS.menuPageCommands, commands);
    }
  },
  onMenuAction(listener) {
    const handler = (_event: unknown, action: unknown): void => {
      if (typeof action === 'string') listener(action);
    };
    ipcRenderer.on(CHANNELS.menuAction, handler);
    return () => ipcRenderer.removeListener(CHANNELS.menuAction, handler);
  }
};

contextBridge.exposeInMainWorld('stillAliveDesktop', api);
