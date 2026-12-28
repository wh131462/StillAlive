import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { writePersistentError, writePersistentLog } from '../../infrastructure/platform/persistent-log';

const GITHUB_RELEASE_BASE_URL = 'https://github.com/wh131462/StillAlive/releases/latest/download';
const GITHUB_PROXY_BASE_URL = 'https://gh-proxy.com/';
const LATEST_ANDROID_MANIFEST_URL = `${GITHUB_RELEASE_BASE_URL}/latest.json`;
const APK_SOURCE_PROBE_TIMEOUT_MS = 8_000;
const MIN_ANDROID_UPDATE_BYTES = 1024 * 1024;
const UPDATE_SOURCE_UNAVAILABLE_MESSAGE = '更新源暂不可用，请稍后重试';
const UPDATE_DOWNLOAD_FAILED_MESSAGE = '所有更新源均下载失败，请稍后重试';

interface AndroidUpdateSource {
  name: string;
  manifestUrl: string;
  resolveApkUrl(apkUrl: string): string;
}

export const ANDROID_UPDATE_SOURCES: readonly AndroidUpdateSource[] = [
  {
    name: 'GitHub Proxy',
    manifestUrl: `${GITHUB_PROXY_BASE_URL}${LATEST_ANDROID_MANIFEST_URL}`,
    resolveApkUrl: (apkUrl) => apkUrl.startsWith('https://github.com/') ? `${GITHUB_PROXY_BASE_URL}${apkUrl}` : apkUrl,
  },
  {
    name: 'GitHub',
    manifestUrl: LATEST_ANDROID_MANIFEST_URL,
    resolveApkUrl: (apkUrl) => apkUrl,
  },
];

export interface AndroidUpdateManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  apkUrls?: string[];
  releaseNotes?: string;
  channel?: 'github' | 'play';
}

export type AndroidUpdateCheckResult =
  | { status: 'unsupported' }
  | { status: 'not-configured' }
  | { status: 'current' }
  | { status: 'available'; manifest: AndroidUpdateManifest };

export interface AndroidUpdateDownloadProgress {
  bytesWritten: number;
  totalBytes: number | null;
}

export interface AndroidUpdateDownloadOptions {
  onProgress?(progress: AndroidUpdateDownloadProgress): void;
  signal?: AbortSignal;
}

export interface AndroidUpdateInstallResult {
  status: 'started' | 'permission-required';
  contentUri: string;
}

interface ApkInstallerModule {
  nativeVersion: string;
  nativeBuildVersion: number;
  installApkAsync(contentUri: string): Promise<'started' | 'permission-required'>;
  beginUpdateDownloadAsync?(): Promise<void>;
  endUpdateDownloadAsync?(): Promise<void>;
  notifyUpdateDownloadedAsync?(versionName: string): Promise<void>;
  clearUpdateDownloadedAsync?(): Promise<void>;
}

interface PlayInAppUpdateModule {
  checkAsync(): Promise<{ available: boolean; immediateAllowed: boolean; flexibleAllowed: boolean }>;
  startAsync(immediate: boolean): Promise<boolean>;
}

const apkInstaller = Platform.OS === 'android'
  ? requireOptionalNativeModule<ApkInstallerModule>('StillAliveApkInstaller')
  : null;
const playUpdate = Platform.OS === 'android'
  ? requireOptionalNativeModule<PlayInAppUpdateModule>('StillAlivePlayInAppUpdate')
  : null;
const updateChannel: 'github' | 'play' = Constants.expoConfig?.extra?.updateChannel === 'github' ? 'github' : 'play';

export function getCurrentAndroidVersion() {
  return {
    versionName: apkInstaller?.nativeVersion || '0.1.0',
    versionCode: Number(apkInstaller?.nativeBuildVersion) || 1,
  };
}

export async function checkForAndroidUpdate(): Promise<AndroidUpdateCheckResult> {
  writePersistentLog('INFO', 'update.check.started', { platform: Platform.OS });
  if (Platform.OS !== 'android') {
    writePersistentLog('INFO', 'update.check.finished', { status: 'unsupported' });
    return { status: 'unsupported' };
  }
  if (updateChannel === 'play') {
    if (!playUpdate) return { status: 'unsupported' };
    const state = await playUpdate.checkAsync();
    if (!state.available || !state.immediateAllowed) return { status: 'current' };
    return { status: 'available', manifest: { versionCode: getCurrentAndroidVersion().versionCode + 1, versionName: 'Google Play', apkUrl: '', releaseNotes: 'Google Play 检测到可用更新。', channel: 'play' } };
  }
  if (!apkInstaller) return { status: 'unsupported' };
  const sources = ANDROID_UPDATE_SOURCES.filter((source) => source.manifestUrl.trim());
  if (!sources.length) {
    writePersistentLog('WARN', 'update.check.finished', { status: 'not-configured' });
    return { status: 'not-configured' };
  }

  try {
    const checks = await Promise.all(sources.map(async (source) => {
      try {
        return { manifest: await fetchAndroidUpdateManifest(source), source };
      } catch (cause) {
        writePersistentError('update.check.source-failed', cause, { source: source.name, manifestUrl: source.manifestUrl });
        return { cause, source };
      }
    }));
    const successfulChecks = checks.filter((check): check is { manifest: AndroidUpdateManifest; source: AndroidUpdateSource } => 'manifest' in check);
    if (!successfulChecks.length) {
      const lastCause = checks.at(-1)?.cause;
      throw lastCause instanceof Error ? lastCause : new Error('所有更新源均不可用');
    }
    successfulChecks.sort((left, right) => right.manifest.versionCode - left.manifest.versionCode);
    const currentVersionCode = getCurrentAndroidVersion().versionCode;
    let advertisedUnreachable = false;
    for (const check of successfulChecks) {
      if (check.manifest.versionCode <= currentVersionCode) break;
      const manifest = resolveManifestDownloadSources(check.manifest, check.source, sources);
      const probe = await orderApkSourcesByAvailability(getManifestApkUrls(manifest));
      if (probe.availableCount === 0) {
        advertisedUnreachable = true;
        writePersistentLog('WARN', 'update.check.apk-unavailable', {
          source: check.source.name,
          versionCode: manifest.versionCode,
          versionName: manifest.versionName,
          apkUrls: manifest.apkUrls,
        });
        continue;
      }
      const readyManifest = {
        ...manifest,
        apkUrl: probe.apkUrls[0] ?? manifest.apkUrl,
        apkUrls: probe.apkUrls,
      };
      writePersistentLog('INFO', 'update.check.finished', {
        source: check.source.name,
        status: 'available',
        versionCode: readyManifest.versionCode,
        versionName: readyManifest.versionName,
      });
      return { status: 'available', manifest: readyManifest };
    }
    if (advertisedUnreachable) {
      writePersistentLog('WARN', 'update.check.unavailable', { checkedSources: successfulChecks.map((check) => check.source.name) });
      throw new Error(UPDATE_SOURCE_UNAVAILABLE_MESSAGE);
    }
    const latestCheck = successfulChecks[0];
    writePersistentLog('INFO', 'update.check.finished', {
      source: latestCheck?.source.name,
      status: 'current',
      versionCode: latestCheck?.manifest.versionCode,
      versionName: latestCheck?.manifest.versionName,
    });
    return { status: 'current' };
  } catch (cause) {
    writePersistentError('update.check.failed', cause);
    throw cause;
  }
}

export async function downloadAndroidUpdate(
  manifest: AndroidUpdateManifest,
  options: AndroidUpdateDownloadOptions = {},
): Promise<string> {
  let keepAliveStarted = false;
  try {
    if (Platform.OS !== 'android' || !apkInstaller) throw new Error('当前环境不支持 APK 更新');
    writePersistentLog('INFO', 'update.download.started', { versionCode: manifest.versionCode, versionName: manifest.versionName });
    const apkUrls = getManifestApkUrls(manifest);
    if (!FileSystem.cacheDirectory) throw new Error('无法访问应用缓存目录');

    const destination = `${FileSystem.cacheDirectory}still-alive-${manifest.versionCode}.apk`;
    const marker = `${destination}.complete.json`;
    const partialMarker = `${destination}.partial.json`;
    if (options.signal?.aborted) throw cancelledError();
    const cachedContentUri = await getCachedUpdateContentUri(destination, marker, manifest);
    if (options.signal?.aborted) throw cancelledError();
    if (cachedContentUri) {
      writePersistentLog('INFO', 'update.download.cache-hit', { versionCode: manifest.versionCode, versionName: manifest.versionName });
      writePersistentLog('INFO', 'update.download.finished', { versionCode: manifest.versionCode, versionName: manifest.versionName, cached: true });
      return cachedContentUri;
    }

    keepAliveStarted = await beginUpdateDownloadKeepAlive();
    if (options.signal?.aborted) throw cancelledError();
    const probe = await orderApkSourcesByAvailability(apkUrls, options.signal);
    if (probe.availableCount === 0) {
      writePersistentLog('WARN', 'update.download.no-ready-source', {
        versionCode: manifest.versionCode,
        versionName: manifest.versionName,
        apkUrls,
      });
      throw new Error(UPDATE_SOURCE_UNAVAILABLE_MESSAGE);
    }

    let downloadedUri: string | null = null;
    let downloadedApkUrl: string | null = null;
    let lastCause: unknown;
    for (const apkUrl of probe.apkUrls) {
      try {
        downloadedUri = await downloadAndroidUpdateApk(apkUrl, destination, marker, partialMarker, manifest, options);
        downloadedApkUrl = apkUrl;
        break;
      } catch (cause) {
        if (options.signal?.aborted) throw cancelledError();
        lastCause = cause;
        writePersistentError('update.download.source-failed', cause, { apkUrl, versionCode: manifest.versionCode });
        await deleteUpdateFiles(destination, marker, partialMarker);
      }
    }
    if (!downloadedUri || !downloadedApkUrl) {
      throw lastCause instanceof ApkDownloadSourceError
        ? new Error(UPDATE_DOWNLOAD_FAILED_MESSAGE)
        : lastCause instanceof Error ? lastCause : new Error(UPDATE_DOWNLOAD_FAILED_MESSAGE);
    }

    const fileInfo = await FileSystem.getInfoAsync(downloadedUri);
    if (!fileInfo.exists || fileInfo.isDirectory || fileInfo.size <= 0) throw new Error('下载的 APK 文件为空');
    await FileSystem.writeAsStringAsync(marker, JSON.stringify({
      apkUrl: downloadedApkUrl,
      size: fileInfo.size,
      versionCode: manifest.versionCode,
    }));
    await FileSystem.deleteAsync(partialMarker, { idempotent: true });
    const contentUri = await FileSystem.getContentUriAsync(downloadedUri);
    if (options.signal?.aborted) throw cancelledError();
    writePersistentLog('INFO', 'update.download.finished', { versionCode: manifest.versionCode, versionName: manifest.versionName });
    return contentUri;
  } catch (cause) {
    const normalizedCause = options.signal?.aborted ? cancelledError() : cause;
    if (options.signal?.aborted) {
      writePersistentLog('INFO', 'update.download.cancelled', { versionCode: manifest.versionCode, versionName: manifest.versionName });
    } else {
      writePersistentError('update.download.failed', normalizedCause, { versionCode: manifest.versionCode, versionName: manifest.versionName });
    }
    throw normalizedCause;
  } finally {
    if (keepAliveStarted) await endUpdateDownloadKeepAlive();
  }
}

export async function startGooglePlayAndroidUpdate(): Promise<void> {
  if (!playUpdate) throw new Error('当前版本未包含 Google Play 更新模块');
  const started = await playUpdate.startAsync(true);
  if (!started) throw new Error('Google Play 当前无法启动更新，请稍后重试。');
}

export async function notifyAndroidUpdateDownloaded(versionName: string): Promise<void> {
  try {
    await apkInstaller?.notifyUpdateDownloadedAsync?.(versionName);
  } catch (cause) {
    writePersistentLog('WARN', 'update.notification.failed', { reason: cause instanceof Error ? cause.message : String(cause) });
  }
}

export async function clearAndroidUpdateDownloaded(): Promise<void> {
  try {
    await apkInstaller?.clearUpdateDownloadedAsync?.();
  } catch (cause) {
    writePersistentLog('WARN', 'update.notification.clear-failed', { reason: cause instanceof Error ? cause.message : String(cause) });
  }
}

async function fetchAndroidUpdateManifest(source: AndroidUpdateSource) {
  assertHttpsUrl(source.manifestUrl, '更新服务器地址');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(source.manifestUrl, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`更新服务器返回 ${response.status}`);
    return parseManifest(await response.json());
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') throw new Error(`${source.name} 检查更新超时`);
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

function resolveManifestDownloadSources(manifest: AndroidUpdateManifest, preferredSource: AndroidUpdateSource, sources: AndroidUpdateSource[]): AndroidUpdateManifest {
  const orderedSources = [preferredSource, ...sources.filter((source) => source !== preferredSource)];
  const publishedApkUrls = [...new Set([manifest.apkUrl, ...(manifest.apkUrls ?? [])].map((apkUrl) => apkUrl.trim()).filter(Boolean))];
  const latestApkUrl = `${GITHUB_RELEASE_BASE_URL}/still-alive-pro-v${encodeURIComponent(manifest.versionName)}.apk`;
  const apkUrls = [...new Set(orderedSources.flatMap((source) => [
    ...publishedApkUrls.map((apkUrl) => source.resolveApkUrl(apkUrl)),
    source.resolveApkUrl(latestApkUrl),
  ]))].filter(Boolean);
  apkUrls.forEach((apkUrl) => assertHttpsUrl(apkUrl, 'APK 下载地址'));
  return { ...manifest, apkUrl: apkUrls[0] ?? manifest.apkUrl, apkUrls };
}

function getManifestApkUrls(manifest: AndroidUpdateManifest) {
  const apkUrls = [...new Set([...(manifest.apkUrls || []), manifest.apkUrl].map((apkUrl) => apkUrl.trim()).filter(Boolean))];
  if (!apkUrls.length) throw new Error('没有可用的 APK 下载地址');
  apkUrls.forEach((apkUrl) => assertHttpsUrl(apkUrl, 'APK 下载地址'));
  return apkUrls;
}

class ApkDownloadSourceError extends Error {
  constructor(readonly status: number) {
    super(`APK 下载失败，服务器返回 ${status}`);
    this.name = 'ApkDownloadSourceError';
  }
}

async function probeApkSource(apkUrl: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, APK_SOURCE_PROBE_TIMEOUT_MS);
  const abortProbe = () => controller.abort();
  signal?.addEventListener('abort', abortProbe, { once: true });
  try {
    const response = await fetch(apkUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      signal: controller.signal,
    });
    if (response.status !== 200 && response.status !== 206) {
      writePersistentLog('WARN', 'update.source.unavailable', { apkUrl, status: response.status });
      return false;
    }
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      writePersistentLog('WARN', 'update.source.unavailable', { apkUrl, status: response.status, contentType });
      return false;
    }
    const totalBytes = getApkTotalBytes(response);
    if (totalBytes !== null && totalBytes < MIN_ANDROID_UPDATE_BYTES) {
      writePersistentLog('WARN', 'update.source.unavailable', { apkUrl, status: response.status, totalBytes });
      return false;
    }
    writePersistentLog('INFO', 'update.source.available', { apkUrl, status: response.status, totalBytes });
    return true;
  } catch (cause) {
    if (!signal?.aborted) {
      writePersistentLog('WARN', 'update.source.probe-failed', {
        apkUrl,
        reason: timedOut ? 'timeout' : cause instanceof Error ? cause.message : String(cause),
      });
    }
    return false;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abortProbe);
    controller.abort();
  }
}

function getApkTotalBytes(response: Response): number | null {
  const contentRange = response.headers.get('content-range');
  const rangeMatch = contentRange ? /\/(\d+)$/u.exec(contentRange) : null;
  if (rangeMatch?.[1]) return Number(rangeMatch[1]);
  if (response.status === 206) return null;
  const contentLength = response.headers.get('content-length');
  if (!contentLength) return null;
  const totalBytes = Number(contentLength);
  return Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;
}

async function orderApkSourcesByAvailability(apkUrls: string[], signal?: AbortSignal): Promise<{ apkUrls: string[]; availableCount: number }> {
  const probes = await Promise.all(apkUrls.map(async (apkUrl) => ({
    apkUrl,
    available: await probeApkSource(apkUrl, signal),
  })));
  if (signal?.aborted) throw cancelledError();
  const available = probes.filter((probe) => probe.available).map((probe) => probe.apkUrl);
  const unavailable = probes.filter((probe) => !probe.available).map((probe) => probe.apkUrl);
  writePersistentLog('INFO', 'update.source.probe-finished', { available, unavailable });
  return { apkUrls: [...available, ...unavailable], availableCount: available.length };
}

async function beginUpdateDownloadKeepAlive(): Promise<boolean> {
  if (!apkInstaller?.beginUpdateDownloadAsync) return false;
  try {
    await apkInstaller.beginUpdateDownloadAsync();
    writePersistentLog('INFO', 'update.keepalive.started', {});
    return true;
  } catch (cause) {
    writePersistentLog('WARN', 'update.keepalive.start-failed', { reason: cause instanceof Error ? cause.message : String(cause) });
    return false;
  }
}

async function endUpdateDownloadKeepAlive() {
  try {
    await apkInstaller?.endUpdateDownloadAsync?.();
    writePersistentLog('INFO', 'update.keepalive.finished', {});
  } catch (cause) {
    writePersistentLog('WARN', 'update.keepalive.stop-failed', { reason: cause instanceof Error ? cause.message : String(cause) });
  }
}

async function downloadAndroidUpdateApk(
  apkUrl: string,
  destination: string,
  marker: string,
  partialMarker: string,
  manifest: AndroidUpdateManifest,
  options: AndroidUpdateDownloadOptions,
) {
  let resumeData = await getPartialUpdateResumeData(destination, partialMarker, manifest, apkUrl);
  while (true) {
    if (resumeData) {
      await FileSystem.deleteAsync(marker, { idempotent: true });
      const bytesWritten = Number(resumeData);
      options.onProgress?.({ bytesWritten, totalBytes: null });
      writePersistentLog('INFO', 'update.download.resumed', { apkUrl, bytesWritten, versionCode: manifest.versionCode });
    } else {
      await deleteUpdateFiles(destination, marker, partialMarker);
      await writePartialUpdateMarker(partialMarker, manifest, apkUrl);
    }
    if (options.signal?.aborted) throw cancelledError();

    const resumed = Boolean(resumeData);
    const download = FileSystem.createDownloadResumable(apkUrl, destination, {}, (progress) => {
      options.onProgress?.({
        bytesWritten: progress.totalBytesWritten,
        totalBytes: progress.totalBytesExpectedToWrite > 0 ? progress.totalBytesExpectedToWrite : null,
      });
    }, resumeData);
    let pausePromise: Promise<void> | null = null;
    const pauseDownload = () => {
      pausePromise ??= download.pauseAsync()
        .then(() => undefined)
        .catch(() => download.cancelAsync().catch(() => undefined));
    };
    options.signal?.addEventListener('abort', pauseDownload, { once: true });
    let result;
    try {
      result = await download.downloadAsync();
    } finally {
      options.signal?.removeEventListener('abort', pauseDownload);
    }
    if (!result) {
      await pausePromise;
      throw cancelledError();
    }
    if (resumed && (result.status === 200 || result.status === 416)) {
      if (options.signal?.aborted) throw cancelledError();
      resumeData = undefined;
      continue;
    }
    if (result.status < 200 || result.status >= 300) throw new ApkDownloadSourceError(result.status);
    return result.uri;
  }
}

async function getPartialUpdateResumeData(destination: string, marker: string, manifest: AndroidUpdateManifest, apkUrl: string) {
  try {
    const [fileInfo, markerInfo] = await Promise.all([
      FileSystem.getInfoAsync(destination),
      FileSystem.getInfoAsync(marker),
    ]);
    if (!fileInfo.exists || fileInfo.isDirectory || fileInfo.size <= 0 || !markerInfo.exists || markerInfo.isDirectory) return undefined;
    const metadata: unknown = JSON.parse(await FileSystem.readAsStringAsync(marker));
    if (!isRecord(metadata)
      || metadata.versionCode !== manifest.versionCode
      || metadata.apkUrl !== apkUrl) return undefined;
    return String(fileInfo.size);
  } catch {
    return undefined;
  }
}

async function writePartialUpdateMarker(marker: string, manifest: AndroidUpdateManifest, apkUrl: string) {
  await FileSystem.writeAsStringAsync(marker, JSON.stringify({
    apkUrl,
    versionCode: manifest.versionCode,
  }));
}

export async function installDownloadedAndroidUpdate(contentUri: string) {
  if (Platform.OS !== 'android' || !apkInstaller) throw new Error('当前环境不支持 APK 更新');
  return apkInstaller.installApkAsync(contentUri);
}

function parseManifest(value: unknown): AndroidUpdateManifest {
  if (!isRecord(value)) throw new Error('更新清单格式无效');
  const { versionCode, versionName, apkUrl, apkUrls, releaseNotes } = value;
  if (!Number.isInteger(versionCode) || (versionCode as number) <= 0) throw new Error('更新清单的 versionCode 无效');
  if (typeof versionName !== 'string' || !versionName.trim()) throw new Error('更新清单的 versionName 无效');
  if (typeof apkUrl !== 'string') throw new Error('更新清单的 apkUrl 无效');
  if (apkUrls !== undefined && (!Array.isArray(apkUrls) || apkUrls.some((url) => typeof url !== 'string'))) throw new Error('更新清单的 apkUrls 无效');
  const urls = [...new Set([apkUrl, ...(Array.isArray(apkUrls) ? apkUrls as string[] : [])].map((url) => url.trim()).filter(Boolean))];
  if (!urls.length) throw new Error('更新清单没有可用的 APK 下载地址');
  urls.forEach((url) => assertHttpsUrl(url, 'APK 下载地址'));
  if (releaseNotes !== undefined && typeof releaseNotes !== 'string') throw new Error('更新清单的 releaseNotes 无效');
  return {
    versionCode: versionCode as number,
    versionName: versionName.trim(),
    apkUrl: urls[0] ?? apkUrl.trim(),
    ...(urls.length > 1 ? { apkUrls: urls.slice(1) } : {}),
    releaseNotes: releaseNotes?.trim() || undefined,
  };
}

function assertHttpsUrl(value: string, label: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label}无效`);
  }
  if (url.protocol !== 'https:') throw new Error(`${label}必须使用 HTTPS`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function getCachedUpdateContentUri(destination: string, marker: string, manifest: AndroidUpdateManifest) {
  try {
    const [fileInfo, markerInfo] = await Promise.all([
      FileSystem.getInfoAsync(destination),
      FileSystem.getInfoAsync(marker),
    ]);
    if (!fileInfo.exists || fileInfo.isDirectory || fileInfo.size <= 0 || !markerInfo.exists || markerInfo.isDirectory) return null;
    const metadata: unknown = JSON.parse(await FileSystem.readAsStringAsync(marker));
    if (!isRecord(metadata)
      || metadata.versionCode !== manifest.versionCode
      || typeof metadata.apkUrl !== 'string'
      || !getManifestApkUrls(manifest).includes(metadata.apkUrl)
      || metadata.size !== fileInfo.size) return null;
    return FileSystem.getContentUriAsync(destination);
  } catch {
    return null;
  }
}

async function deleteUpdateFiles(...uris: string[]) {
  await Promise.all(uris.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true })));
}

function cancelledError() {
  const error = new Error('下载已取消');
  error.name = 'AbortError';
  return error;
}
