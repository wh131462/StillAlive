import { app, BrowserWindow, Notification, shell } from 'electron';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type {
  DesktopUpdateCheckResult,
  DesktopUpdateDownloadProgress,
  DesktopUpdateDownloadResult,
  UpdateHistoryEntry,
  UpdateHistoryPlatform,
} from '@still-alive/types';
import { CHANNELS } from '../shared/channels';

export type { DesktopUpdateCheckResult } from '@still-alive/types';

interface ParsedDesktopUpdate {
  versionName: string;
  releaseNotes: string;
  releaseUrl: string | null;
  downloads: Record<string, string>;
}

const GITHUB_RELEASE_LATEST = 'https://github.com/wh131462/StillAlive/releases/latest/download/latest-desktop.json';
const GITHUB_PROXY_RELEASE_LATEST = `https://gh-proxy.com/${GITHUB_RELEASE_LATEST}`;
const GITHUB_RELEASES_API = 'https://api.github.com/repos/wh131462/StillAlive/releases';
const GITHUB_RELEASES_PROXY_API = `https://gh-proxy.com/${GITHUB_RELEASES_API}`;
const HISTORY_PAGE_SIZE = 30;
const HISTORY_MAX_PAGES = 4;
const HISTORY_CACHE_FILE = 'update-history-cache.json';

let latestAvailableUpdate: DesktopUpdateCheckResult | null = null;
let downloadedUpdate: DesktopUpdateDownloadResult | null = null;
let activeDownload: { version: string; controller: AbortController; promise: Promise<DesktopUpdateDownloadResult> } | null = null;
let updateWindow: BrowserWindow | null = null;
let pendingHistory: Promise<UpdateHistoryEntry[]> | null = null;

interface UpdateHistoryCache {
  version: 1;
  etag: string | null;
  entries: UpdateHistoryEntry[];
}

interface HistoryPage {
  notModified: boolean;
  entries: UpdateHistoryEntry[];
  rawCount: number;
  etag: string | null;
}

export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] => value.replace(/^v/u, '').split(/[.+-]/u).map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference > 0 ? 1 : -1;
  }
  return 0;
}

export function desktopUpdateKey(platform: string = process.platform, arch: string = process.arch): string {
  return `${platform}-${arch}`;
}

export function parseDesktopUpdatePayload(payload: unknown): ParsedDesktopUpdate | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  // latest-desktop.json 是桌面端专用清单；兼容旧版 latest.json 的 desktop 嵌套结构。
  const desktop = record.desktop && typeof record.desktop === 'object' ? record.desktop as Record<string, unknown> : record;
  const versionName = typeof desktop.versionName === 'string' ? desktop.versionName : typeof record.versionName === 'string' ? record.versionName : '';
  if (!versionName.trim()) return null;
  const downloads: Record<string, string> = {};
  if (desktop.downloads && typeof desktop.downloads === 'object' && !Array.isArray(desktop.downloads)) {
    for (const [key, value] of Object.entries(desktop.downloads as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) downloads[key] = value;
    }
  }
  return {
    versionName: versionName.replace(/^v/u, '').trim(),
    releaseNotes: typeof record.releaseNotes === 'string' ? record.releaseNotes : '',
    releaseUrl: typeof desktop.releaseUrl === 'string' ? desktop.releaseUrl : null,
    downloads
  };
}

export function evaluateDesktopUpdate(payload: unknown, currentVersion: string, platform: string = process.platform, arch: string = process.arch): DesktopUpdateCheckResult {
  const parsed = parseDesktopUpdatePayload(payload);
  if (!parsed) {
    return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '更新清单缺少桌面端信息' };
  }
  const downloadUrl = parsed.downloads[desktopUpdateKey(platform, arch)] ?? null;
  const baseline = { currentVersion, latestVersion: parsed.versionName, releaseNotes: parsed.releaseNotes, releaseUrl: parsed.releaseUrl, downloadUrl };
  if (compareVersions(parsed.versionName, currentVersion) <= 0) {
    return { ...baseline, status: 'current', message: '当前已是最新版本' };
  }
  return { ...baseline, status: 'available', message: `发现新版本 ${parsed.versionName}` };
}

export function getDesktopUpdateManifestUrls(): string[] {
  const override = process.env.STILL_ALIVE_DESKTOP_UPDATE_URL?.trim();
  if (override) return [override.endsWith('.json') ? override : `${override.replace(/\/+$/u, '')}/latest-desktop.json`];
  return [GITHUB_RELEASE_LATEST, GITHUB_PROXY_RELEASE_LATEST];
}

export async function fetchDesktopUpdateCheck(manifestUrl: string, currentVersion: string, platform: string = process.platform, arch: string = process.arch, fetchImpl: typeof fetch = fetch): Promise<DesktopUpdateCheckResult> {
  try {
    const response = await fetchImpl(manifestUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: `更新源返回 HTTP ${response.status}` };
    }
    return evaluateDesktopUpdate(await response.json(), currentVersion, platform, arch);
  } catch (cause) {
    return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: cause instanceof Error ? cause.message : '检查更新失败' };
  }
}

export async function checkForDesktopUpdate(currentVersion: string = app.getVersion(), platform: string = process.platform, arch: string = process.arch, fetchImpl: typeof fetch = fetch): Promise<DesktopUpdateCheckResult> {
  const outcomes = await Promise.all(getDesktopUpdateManifestUrls().map((url) => fetchDesktopUpdateCheck(url, currentVersion, platform, arch, fetchImpl)));
  const successful = outcomes.filter((outcome) => outcome.status !== 'error' && outcome.latestVersion);
  if (!successful.length) return outcomes[outcomes.length - 1] ?? { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '没有可用的更新源' };
  return successful.reduce((selected, candidate) => compareVersions(candidate.latestVersion ?? '0', selected.latestVersion ?? '0') > 0 ? candidate : selected);
}

export function normalizeReleaseHistory(payload: unknown): UpdateHistoryEntry[] {
  if (!Array.isArray(payload)) throw new Error('更新记录格式无效');
  const entries = new Map<string, UpdateHistoryEntry>();
  for (const value of payload) {
    if (!value || typeof value !== 'object') continue;
    const record = value as Record<string, unknown>;
    if (record.draft === true || record.prerelease === true) continue;
    const tag = typeof record.tag_name === 'string' ? record.tag_name.trim() : '';
    const publishedAt = typeof record.published_at === 'string'
      ? record.published_at
      : typeof record.created_at === 'string' ? record.created_at : '';
    if (!tag || !publishedAt || Number.isNaN(Date.parse(publishedAt))) continue;
    const { version, platform } = parseHistoryTag(tag);
    entries.set(tag, {
      tag,
      version,
      platform,
      publishedAt,
      notes: typeof record.body === 'string' ? releaseNotesFromBody(record.body) : '',
    });
  }
  return [...entries.values()].sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}

function parseHistoryTag(tag: string): { version: string; platform: UpdateHistoryPlatform } {
  const match = /^(?:(android|desktop)-)?v(.+)$/iu.exec(tag);
  if (!match) return { version: tag, platform: 'shared' };
  const prefix = match[1]?.toLowerCase();
  return {
    version: match[2] ?? tag,
    platform: prefix === 'android' ? 'android' : prefix === 'desktop' ? 'desktop' : 'shared',
  };
}

function releaseNotesFromBody(body: string): string {
  const normalized = body.replace(/\r\n?/gu, '\n').trim();
  const downloadIndex = normalized.search(/\n\s*---\s*\n\s*##\s*下载/u);
  return downloadIndex >= 0 ? normalized.slice(0, downloadIndex).trim() : normalized;
}

function isHistoryEntry(value: unknown): value is UpdateHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.tag === 'string'
    && typeof record.version === 'string'
    && (record.platform === 'android' || record.platform === 'desktop' || record.platform === 'shared')
    && typeof record.publishedAt === 'string'
    && !Number.isNaN(Date.parse(record.publishedAt))
    && typeof record.notes === 'string';
}

function sortHistoryEntries(entries: Iterable<UpdateHistoryEntry>): UpdateHistoryEntry[] {
  return [...entries].sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}

function historyCachePath(): string {
  return path.join(app.getPath('userData'), HISTORY_CACHE_FILE);
}

async function readHistoryCache(): Promise<UpdateHistoryCache | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(historyCachePath(), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1 || !Array.isArray(record.entries)) return null;
    return {
      version: 1,
      etag: typeof record.etag === 'string' ? record.etag : null,
      entries: record.entries.filter(isHistoryEntry),
    };
  } catch {
    return null;
  }
}

async function writeHistoryCache(cache: UpdateHistoryCache): Promise<void> {
  try {
    const file = historyCachePath();
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(cache), 'utf8');
  } catch (cause) {
    console.warn('[desktop:history] 缓存写入失败', cause instanceof Error ? cause.message : cause);
  }
}

function historyPageUrl(baseUrl: string, page: number): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}per_page=${HISTORY_PAGE_SIZE}${page > 1 ? `&page=${page}` : ''}`;
}

async function fetchHistoryPageFromUrl(url: string, etag: string | null, fetchImpl: typeof fetch): Promise<HistoryPage> {
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (etag) headers['If-None-Match'] = etag;
    const response = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 304) return { notModified: true, entries: [], rawCount: 0, etag };
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) throw new Error('更新记录请求过于频繁，请稍后重试');
      throw new Error(`获取更新记录失败（HTTP ${response.status}）`);
    }
    const payload: unknown = await response.json();
    return {
      notModified: false,
      entries: normalizeReleaseHistory(payload),
      rawCount: Array.isArray(payload) ? payload.length : 0,
      etag: response.headers.get('etag'),
    };
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
      throw new Error('获取更新记录超时，请稍后重试');
    }
    throw cause;
  }
}

async function fetchHistoryPageWithFallback(page: number, etag: string | null, urls: string[], fetchImpl: typeof fetch): Promise<HistoryPage> {
  let lastError: unknown = new Error('获取更新记录失败');
  for (const baseUrl of urls) {
    const url = historyPageUrl(baseUrl, page);
    try {
      return await fetchHistoryPageFromUrl(url, etag, fetchImpl);
    } catch (cause) {
      lastError = cause;
      console.warn('[desktop:history] 更新记录源失败', url, cause instanceof Error ? cause.message : cause);
    }
  }
  throw lastError;
}

async function loadDesktopUpdateHistory(fetchImpl: typeof fetch): Promise<UpdateHistoryEntry[]> {
  const override = process.env.STILL_ALIVE_DESKTOP_RELEASES_URL?.trim();
  const urls = override ? [override] : [GITHUB_RELEASES_API, GITHUB_RELEASES_PROXY_API];
  const cached = await readHistoryCache();
  const merged = new Map((cached?.entries ?? []).map((entry) => [entry.tag, entry]));
  const knownTags = new Set(merged.keys());
  let etag = cached?.etag ?? null;
  let changed = false;
  try {
    for (let page = 1; page <= HISTORY_MAX_PAGES; page += 1) {
      const result = await fetchHistoryPageWithFallback(page, page === 1 ? etag : null, urls, fetchImpl);
      if (result.notModified) break;
      changed = true;
      if (page === 1) etag = result.etag;
      let reachedKnown = false;
      for (const entry of result.entries) {
        if (knownTags.has(entry.tag)) reachedKnown = true;
        merged.set(entry.tag, entry);
      }
      if (reachedKnown || result.rawCount < HISTORY_PAGE_SIZE) break;
    }
    const entries = sortHistoryEntries(merged.values());
    if (changed) await writeHistoryCache({ version: 1, etag, entries });
    return entries;
  } catch (cause) {
    if (merged.size) {
      const entries = sortHistoryEntries(merged.values());
      if (changed) await writeHistoryCache({ version: 1, etag, entries });
      console.warn('[desktop:history] 增量刷新失败，使用缓存', cause instanceof Error ? cause.message : cause);
      return entries;
    }
    throw cause;
  }
}

export function fetchDesktopUpdateHistory(fetchImpl: typeof fetch = fetch): Promise<UpdateHistoryEntry[]> {
  if (pendingHistory) return pendingHistory;
  const request = loadDesktopUpdateHistory(fetchImpl).finally(() => {
    if (pendingHistory === request) pendingHistory = null;
  });
  pendingHistory = request;
  return request;
}

/** 测试清单覆盖了更新地址时，开发环境也允许走同一套检查流程。 */
export function desktopUpdateChecksEnabled(): boolean {
  return app.isPackaged || Boolean(process.env.STILL_ALIVE_DESKTOP_UPDATE_URL?.trim());
}

/** 渲染层发起的手动检查，以及后台自动检查，都走这里并保留最近一次可下载的版本。 */
export async function requestDesktopUpdateCheck(): Promise<DesktopUpdateCheckResult> {
  if (!desktopUpdateChecksEnabled()) {
    return { status: 'current', currentVersion: app.getVersion(), latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '开发模式不检查更新' };
  }
  const result = await checkForDesktopUpdate();
  if (result.status === 'available') {
    latestAvailableUpdate = result;
    if (downloadedUpdate?.version !== result.latestVersion) downloadedUpdate = null;
  } else if (result.status === 'current') latestAvailableUpdate = null;
  return result;
}

export function desktopUpdateFileName(downloadUrl: string, platform: string = process.platform, arch: string = process.arch): string {
  try {
    const rawName = decodeURIComponent(new URL(downloadUrl).pathname.split('/').pop() ?? '');
    const name = path.basename(rawName).replace(/[<>:"/\\|?*\u0000-\u001F]/gu, '_').trim();
    if (name && !name.startsWith('.')) return name;
  } catch {
    // Fall back to a predictable platform-specific name for malformed URLs.
  }
  const extension = platform === 'darwin' ? '.dmg' : platform === 'win32' ? '.exe' : '.AppImage';
  return `StillAlive-update-${platform}-${arch}${extension}`;
}

export async function downloadDesktopUpdateFile(options: {
  url: string;
  destinationDirectory: string;
  version: string;
  fileName?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: DesktopUpdateDownloadProgress) => void) | undefined;
}): Promise<DesktopUpdateDownloadResult> {
  const { url, destinationDirectory, version, fetchImpl = fetch, signal, onProgress } = options;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error('更新下载地址无效');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') throw new Error('更新下载地址无效');

  const response = await fetchImpl(url, { headers: { Accept: 'application/octet-stream' }, ...(signal ? { signal } : {}) });
  if (!response.ok) throw new Error(`更新下载失败（HTTP ${response.status}）`);
  if (!response.body) throw new Error('更新下载失败：响应内容为空');
  const contentLength = Number(response.headers.get('content-length'));
  const totalBytes = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null;
  const fileName = options.fileName ?? desktopUpdateFileName(url);

  await mkdir(destinationDirectory, { recursive: true });
  const destinationPath = path.join(destinationDirectory, fileName);
  const partialPath = `${destinationPath}.download`;
  await rm(partialPath, { force: true });
  let downloadedBytes = 0;
  onProgress?.({ bytesDownloaded: 0, totalBytes });

  const progress = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      downloadedBytes += chunk.length;
      onProgress?.({ bytesDownloaded: downloadedBytes, totalBytes });
      callback(null, chunk);
    }
  });
  try {
    const body = Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>);
    await pipeline(body, progress, createWriteStream(partialPath));
    const fileInfo = await stat(partialPath);
    if (!fileInfo.isFile() || fileInfo.size === 0) throw new Error('下载的更新安装包为空');
    await rm(destinationPath, { force: true });
    await rename(partialPath, destinationPath);
    return { version, filePath: destinationPath };
  } catch (cause) {
    progress.destroy();
    await rm(partialPath, { force: true }).catch(() => undefined);
    throw cause;
  }
}

export async function downloadDesktopUpdate(onProgress?: (progress: DesktopUpdateDownloadProgress) => void): Promise<DesktopUpdateDownloadResult> {
  const update = latestAvailableUpdate;
  if (!update || update.status !== 'available' || !update.latestVersion) throw new Error('当前没有可用的更新');
  if (downloadedUpdate?.version === update.latestVersion && existsSync(downloadedUpdate.filePath)) return downloadedUpdate;
  if (activeDownload) {
    if (!activeDownload.controller.signal.aborted) return activeDownload.promise;
    await activeDownload.promise.catch(() => undefined);
    return downloadDesktopUpdate(onProgress);
  }
  if (!update.downloadUrl) throw new Error('当前平台没有可用的更新安装包');

  const controller = new AbortController();
  const promise = downloadDesktopUpdateFile({
    url: update.downloadUrl,
    destinationDirectory: path.join(app.getPath('userData'), 'updates'),
    version: update.latestVersion,
    signal: controller.signal,
    onProgress,
  }).then((result) => {
    downloadedUpdate = result;
    notifyDesktopUpdateReady();
    return result;
  }).finally(() => {
    if (activeDownload?.controller === controller) activeDownload = null;
  });
  activeDownload = { version: update.latestVersion, controller, promise };
  return promise;
}

export function cancelDesktopUpdateDownload(): void {
  activeDownload?.controller.abort();
}

export function isDesktopUpdateDownloadActive(): boolean {
  return activeDownload !== null;
}

export async function openDownloadedDesktopUpdate(): Promise<boolean> {
  const target = downloadedUpdate;
  if (!target || !existsSync(target.filePath)) return false;
  try {
    return (await shell.openPath(target.filePath)) === '';
  } catch {
    return false;
  }
}

function notifyDesktopUpdateReady(): void {
  if (!Notification.isSupported()) return;
  const window = updateWindow && !updateWindow.isDestroyed() ? updateWindow : BrowserWindow.getAllWindows()[0];
  if (!window || window.isDestroyed()) return;
  if (window.isVisible() && window.isFocused()) return;
  const notification = new Notification({ title: '更新已下载', body: '点击打开应用并安装更新' });
  notification.on('click', () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    if (process.platform === 'darwin') app.focus({ steal: true });
  });
  notification.show();
}

/** 启动后静默检查一次更新清单；发现新版本时通知渲染层展示更新信息。 */
export function installDesktopUpdater(window: BrowserWindow): void {
  updateWindow = window;
  if (!desktopUpdateChecksEnabled()) return;
  const start = (): void => {
    const timer = setTimeout(() => {
      if (window.isDestroyed()) return;
      void requestDesktopUpdateCheck()
        .then((result) => {
          if (result.status === 'available' && !window.isDestroyed()) window.webContents.send(CHANNELS.updateAvailable, result);
        })
        .catch((error: unknown) => console.error('[desktop:update] 自动检查失败', error));
    }, 2500);
    window.once('closed', () => clearTimeout(timer));
  };
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', start);
  else start();
}
