import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import type { UpdateHistoryEntry, UpdateHistoryPlatform } from '@still-alive/types';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { writePersistentError, writePersistentLog } from '../../infrastructure/platform/persistent-log';

const GITHUB_RELEASES_API = 'https://api.github.com/repos/wh131462/StillAlive/releases';
const GITHUB_RELEASES_PROXY_API = `https://gh-proxy.com/${GITHUB_RELEASES_API}`;
const HISTORY_PAGE_SIZE = 30;
const HISTORY_MAX_PAGES = 4;
const HISTORY_TIMEOUT_MS = 8_000;
const HISTORY_CACHE_TTL_MS = 5 * 60 * 1000;
const HISTORY_CACHE_FILE = 'still-alive-update-history-v1.json';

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

let cachedHistory: { entries: UpdateHistoryEntry[]; loadedAt: number } | null = null;
let pendingHistory: Promise<UpdateHistoryEntry[]> | null = null;

export function normalizeUpdateHistory(payload: unknown): UpdateHistoryEntry[] {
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
  return sortHistoryEntries(entries.values());
}

export function filterUpdateHistory(entries: UpdateHistoryEntry[], platform: UpdateHistoryPlatform | null): UpdateHistoryEntry[] {
  if (!platform) return entries;
  return entries.filter((entry) => entry.platform === platform || entry.platform === 'shared');
}

export function getCurrentHistoryPlatform(): UpdateHistoryPlatform | null {
  if (getDesktopBridge()) return 'desktop';
  return Platform.OS === 'android' ? 'android' : null;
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

function historyCacheUri(): string | null {
  return FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}${HISTORY_CACHE_FILE}` : null;
}

async function readHistoryCache(): Promise<UpdateHistoryCache | null> {
  const uri = historyCacheUri();
  if (!uri) return null;
  try {
    const parsed: unknown = JSON.parse(await FileSystem.readAsStringAsync(uri));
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
  const uri = historyCacheUri();
  if (!uri) return;
  try {
    await FileSystem.writeAsStringAsync(uri, JSON.stringify(cache));
  } catch (cause) {
    writePersistentLog('WARN', 'update.history.cache-write-failed', { reason: cause instanceof Error ? cause.message : String(cause) });
  }
}

function historyPageUrl(baseUrl: string, page: number): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}per_page=${HISTORY_PAGE_SIZE}${page > 1 ? `&page=${page}` : ''}`;
}

async function fetchHistoryPageFromUrl(url: string, etag: string | null): Promise<HistoryPage> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, HISTORY_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (etag) headers['If-None-Match'] = etag;
    const response = await fetch(url, { headers, signal: controller.signal });
    if (response.status === 304) return { notModified: true, entries: [], rawCount: 0, etag };
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) throw new Error('更新记录请求过于频繁，请稍后重试');
      throw new Error(`获取更新记录失败（HTTP ${response.status}）`);
    }
    const payload: unknown = await response.json();
    return {
      notModified: false,
      entries: normalizeUpdateHistory(payload),
      rawCount: Array.isArray(payload) ? payload.length : 0,
      etag: response.headers.get('etag'),
    };
  } catch (cause) {
    if (timedOut) throw new Error('获取更新记录超时，请稍后重试');
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchHistoryPage(page: number, etag: string | null): Promise<HistoryPage> {
  let lastError: unknown = new Error('获取更新记录失败');
  for (const baseUrl of [GITHUB_RELEASES_API, GITHUB_RELEASES_PROXY_API]) {
    const url = historyPageUrl(baseUrl, page);
    try {
      return await fetchHistoryPageFromUrl(url, etag);
    } catch (cause) {
      lastError = cause;
      writePersistentLog('WARN', 'update.history.source-failed', {
        source: url,
        reason: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }
  throw lastError;
}

async function loadMobileUpdateHistory(): Promise<UpdateHistoryEntry[]> {
  const cached = await readHistoryCache();
  const merged = new Map((cached?.entries ?? []).map((entry) => [entry.tag, entry]));
  const knownTags = new Set(merged.keys());
  let etag = cached?.etag ?? null;
  let changed = false;
  try {
    for (let page = 1; page <= HISTORY_MAX_PAGES; page += 1) {
      const result = await fetchHistoryPage(page, page === 1 ? etag : null);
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
      writePersistentLog('WARN', 'update.history.refresh-failed', { reason: cause instanceof Error ? cause.message : String(cause) });
      return entries;
    }
    throw cause;
  }
}

async function fetchUpdateHistoryFromNetwork(): Promise<UpdateHistoryEntry[]> {
  const bridge = getDesktopBridge();
  if (bridge) return bridge.updater.history();
  return loadMobileUpdateHistory();
}

export function loadUpdateHistory(force = false): Promise<UpdateHistoryEntry[]> {
  if (!force && cachedHistory && Date.now() - cachedHistory.loadedAt < HISTORY_CACHE_TTL_MS) {
    return Promise.resolve(cachedHistory.entries);
  }
  if (pendingHistory) return pendingHistory;
  const request = fetchUpdateHistoryFromNetwork()
    .then((entries) => {
      cachedHistory = { entries, loadedAt: Date.now() };
      writePersistentLog('INFO', 'update.history.loaded', { count: entries.length });
      return entries;
    })
    .catch((cause: unknown) => {
      writePersistentError('update.history.load-failed', cause);
      throw cause;
    })
    .finally(() => {
      if (pendingHistory === request) pendingHistory = null;
    });
  pendingHistory = request;
  return request;
}
