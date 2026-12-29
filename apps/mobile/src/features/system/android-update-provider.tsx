import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { AndroidUpdateDialog } from './android-update-dialog';
import type { AndroidUpdateNotice, AndroidUpdatePhase, AndroidUpdateProgressView } from './android-update-dialog';
import {
  checkForAndroidUpdate,
  clearAndroidUpdateDownloaded,
  downloadAndroidUpdate,
  getCurrentAndroidVersion,
  installDownloadedAndroidUpdate,
  notifyAndroidUpdateDownloaded,
  startGooglePlayAndroidUpdate,
  type AndroidUpdateDownloadProgress,
  type AndroidUpdateManifest,
} from './android-update';
import { writePersistentError, writePersistentLog } from '../../infrastructure/platform/persistent-log';

interface AndroidUpdateCheckOptions {
  silent?: boolean;
}

interface AndroidUpdateContextValue {
  checking: boolean;
  check(options?: AndroidUpdateCheckOptions): void;
  /** 开发者工具：用模拟下载预览更新流程。 */
  preview(manifest: AndroidUpdateManifest): void;
}

const AndroidUpdateContext = createContext<AndroidUpdateContextValue | null>(null);
const EMPTY_PROGRESS: AndroidUpdateProgressView = { bytesWritten: 0, totalBytes: null, bytesPerSecond: null };

export function AndroidUpdateProvider({ children }: PropsWithChildren) {
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [manifest, setManifest] = useState<AndroidUpdateManifest | null>(null);
  const [notice, setNotice] = useState<AndroidUpdateNotice | null>(null);
  const [phase, setPhase] = useState<AndroidUpdatePhase>('ready');
  const [progress, setProgress] = useState<AndroidUpdateProgressView>(EMPTY_PROGRESS);
  const [error, setError] = useState('');
  const [contentUri, setContentUri] = useState<string | null>(null);
  const abortController = useRef<AbortController | null>(null);
  const speedSample = useRef({ bytes: 0, time: 0 });
  const downloadingRef = useRef(false);
  const previewRef = useRef(false);
  const runRef = useRef(0);
  const busyRef = useRef(false);
  const phaseRef = useRef(phase);
  const manifestRef = useRef(manifest);
  const checkingRef = useRef(checking);
  phaseRef.current = phase;
  manifestRef.current = manifest;
  checkingRef.current = checking;

  useEffect(() => () => abortController.current?.abort(), []);
  useEffect(() => {
    if (phase !== 'downloaded') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void clearAndroidUpdateDownloaded();
    });
    return () => subscription.remove();
  }, [phase]);

  const handleProgress = useCallback((next: AndroidUpdateDownloadProgress) => {
    const now = Date.now();
    const elapsed = now - speedSample.current.time;
    const bytesPerSecond = elapsed >= 500 && speedSample.current.time > 0
      ? Math.max(0, (next.bytesWritten - speedSample.current.bytes) / (elapsed / 1_000))
      : null;
    if (elapsed >= 500 || speedSample.current.time === 0) speedSample.current = { bytes: next.bytesWritten, time: now };
    setProgress((current) => ({ ...next, bytesPerSecond: bytesPerSecond ?? current.bytesPerSecond }));
  }, []);

  const dismiss = useCallback(() => {
    if (checkingRef.current) return;
    setVisible(false);
  }, []);

  const check = useCallback((options?: AndroidUpdateCheckOptions) => {
    const silent = options?.silent ?? false;
    if (phaseRef.current === 'downloading' || downloadingRef.current) {
      if (!silent) setVisible(true);
      return;
    }
    if (silent && busyRef.current) return;
    const run = ++runRef.current;
    busyRef.current = true;
    if (!silent) {
      setChecking(true);
      setVisible(true);
      setManifest(null);
      setNotice(null);
      setPhase('ready');
      setProgress(EMPTY_PROGRESS);
      setError('');
      setContentUri(null);
      previewRef.current = false;
    }
    void checkForAndroidUpdate().then((result) => {
      if (runRef.current !== run) return;
      if (result.status === 'available') {
        setManifest(result.manifest);
        setNotice(null);
        setPhase('ready');
        setProgress(EMPTY_PROGRESS);
        setError('');
        setContentUri(null);
        setVisible(true);
        previewRef.current = false;
        return;
      }
      if (silent) return;
      const currentVersion = getCurrentAndroidVersion();
      if (result.status === 'not-configured') {
        setNotice({ title: '更新服务未配置', message: '请先填写 Android 更新清单地址。' });
      } else if (result.status === 'unsupported') {
        setNotice({ title: '当前平台不支持', message: '应用内更新仅支持 Android 正式安装包。' });
      } else {
        setNotice({ title: '已是最新版本', message: `当前版本 v${currentVersion.versionName}。` });
      }
    }).catch((cause: unknown) => {
      if (runRef.current !== run || silent) return;
      setNotice({ title: '检查更新失败', message: errorMessage(cause), error: true });
    }).finally(() => {
      if (runRef.current !== run) return;
      busyRef.current = false;
      if (!silent) setChecking(false);
    });
  }, []);

  const preview = useCallback((nextManifest: AndroidUpdateManifest) => {
    if (phaseRef.current === 'downloading' || downloadingRef.current) return;
    runRef.current += 1;
    busyRef.current = false;
    checkingRef.current = false;
    setChecking(false);
    previewRef.current = true;
    setManifest(nextManifest);
    setNotice(null);
    setPhase('ready');
    setProgress(EMPTY_PROGRESS);
    setError('');
    setContentUri(null);
    setVisible(true);
  }, []);

  const download = useCallback(async () => {
    const currentManifest = manifestRef.current;
    if (!currentManifest || downloadingRef.current || phaseRef.current === 'downloading') return;
    const simulate = previewRef.current;
    writePersistentLog('INFO', 'update.dialog.download.requested', { versionCode: currentManifest.versionCode, versionName: currentManifest.versionName, simulateDownload: simulate });
    const controller = new AbortController();
    abortController.current = controller;
    downloadingRef.current = true;
    speedSample.current = { bytes: 0, time: 0 };
    setProgress(EMPTY_PROGRESS);
    setError('');
    setPhase('downloading');
    setVisible(true);
    try {
      if (simulate) {
        await runSimulatedDownload(controller.signal, handleProgress);
        setPhase('ready');
        setProgress(EMPTY_PROGRESS);
        setVisible(false);
        return;
      }
      if (currentManifest.channel === 'play') {
        await startGooglePlayAndroidUpdate();
        setPhase('ready');
        setVisible(false);
        return;
      }
      const nextContentUri = await downloadAndroidUpdate(currentManifest, { onProgress: handleProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      setContentUri(nextContentUri);
      setPhase('downloaded');
      setVisible(true);
      if (AppState.currentState !== 'active') void notifyAndroidUpdateDownloaded(currentManifest.versionName);
    } catch (cause) {
      if (controller.signal.aborted) return;
      writePersistentError('update.dialog.download.failed', cause, { versionCode: currentManifest.versionCode, versionName: currentManifest.versionName });
      setError(errorMessage(cause));
      setPhase('error');
      setVisible(true);
    } finally {
      downloadingRef.current = false;
      if (abortController.current === controller) abortController.current = null;
    }
  }, [handleProgress]);

  const pauseDownload = useCallback(() => {
    if (phaseRef.current === 'downloading') {
      abortController.current?.abort();
      setPhase('ready');
      setProgress(EMPTY_PROGRESS);
      setError('');
    }
    setVisible(false);
  }, []);

  const install = useCallback(async () => {
    if (!contentUri) {
      await download();
      return;
    }
    try {
      const result = await installDownloadedAndroidUpdate(contentUri);
      if (result === 'started') {
        setPhase('ready');
        setVisible(false);
      } else {
        setPhase('permission');
      }
    } catch (cause) {
      writePersistentError('update.dialog.install.failed', cause, { versionCode: manifestRef.current?.versionCode, versionName: manifestRef.current?.versionName });
      setError(errorMessage(cause));
      setPhase('error');
    }
  }, [contentUri, download]);

  const value = useMemo<AndroidUpdateContextValue>(() => ({ checking, check, preview }), [check, checking, preview]);

  return (
    <AndroidUpdateContext.Provider value={value}>
      {children}
      <AndroidUpdateDialog
        checking={checking}
        error={error}
        manifest={manifest}
        notice={notice}
        onDismiss={dismiss}
        onDownload={() => void download()}
        onInstall={() => void install()}
        onPauseDownload={pauseDownload}
        open={visible}
        phase={phase}
        progress={progress}
      />
    </AndroidUpdateContext.Provider>
  );
}

export function useAndroidUpdate(): AndroidUpdateContextValue {
  const context = useContext(AndroidUpdateContext);
  if (!context) throw new Error('useAndroidUpdate must be used inside AndroidUpdateProvider');
  return context;
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : '请检查网络后重试。';
}

function runSimulatedDownload(signal: AbortSignal, onProgress: (progress: AndroidUpdateDownloadProgress) => void) {
  const totalBytes = 42 * 1_048_576;
  const startedAt = Date.now();
  return new Promise<void>((resolve, reject) => {
    const tick = () => {
      if (signal.aborted) {
        const error = new Error('下载已取消');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      const fraction = Math.min(1, (Date.now() - startedAt) / 5_000);
      onProgress({ bytesWritten: Math.round(totalBytes * fraction), totalBytes });
      if (fraction === 1) resolve();
      else setTimeout(tick, 120);
    };
    tick();
  });
}
