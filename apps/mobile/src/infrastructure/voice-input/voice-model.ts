import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import SherpaOnnx from '@siteed/sherpa-onnx.rn';
import { writePersistentError, writePersistentLog } from '../platform/persistent-log';
import {
  VOICE_MODEL,
  VOICE_MODEL_INSTALL_MARKER,
  VOICE_MODEL_ROOT,
  VoiceModelDownloadCancelledError,
} from './voice-model-meta';
import type { VoiceModelDownloadOptions, VoiceModelStatus } from './voice-model-meta';

export { VOICE_MODEL, VOICE_MODEL_INSTALL_MARKER, VOICE_MODEL_ROOT, VoiceModelDownloadCancelledError } from './voice-model-meta';
export type { VoiceModelDownloadOptions, VoiceModelDownloadProgress, VoiceModelStatus } from './voice-model-meta';

let activeVoiceModelDownload: Promise<void> | null = null;

function getVoiceModelRootDirectory(): Directory {
  return new Directory(Paths.cache, VOICE_MODEL_ROOT);
}

export function getVoiceModelDirectory(): Directory {
  return new Directory(getVoiceModelRootDirectory(), VOICE_MODEL.folder);
}

/** 把路径给 sherpa-onnx 的 initAsr 使用；它会自行去掉 file:// 前缀。 */
export function getVoiceModelDirForEngine(): string {
  return getVoiceModelDirectory().uri;
}

function missingVoiceModelStatus(): VoiceModelStatus {
  return { ready: false, bytes: 0, installedAt: null, version: null };
}

function readInstalledInfo(directory: Directory): { installedAt: string | null; version: string | null } {
  try {
    const marker = new File(directory, VOICE_MODEL_INSTALL_MARKER);
    if (!marker.exists) return { installedAt: null, version: null };
    const parsed = JSON.parse(marker.textSync()) as { installedAt?: unknown; version?: unknown };
    return {
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : null,
      version: typeof parsed.version === 'string' ? parsed.version : null,
    };
  } catch {
    return { installedAt: null, version: null };
  }
}

export async function getVoiceModelStatus(): Promise<VoiceModelStatus> {
  try {
    const directory = getVoiceModelDirectory();
    if (!directory.exists) return missingVoiceModelStatus();
    if (!new File(directory, VOICE_MODEL_INSTALL_MARKER).exists) return missingVoiceModelStatus();
    let bytes = 0;
    for (const expected of VOICE_MODEL.files) {
      const file = new File(directory, expected.name);
      if (!file.exists || file.size <= 0) return missingVoiceModelStatus();
      if (expected.bytes > 0 && file.size !== expected.bytes) return missingVoiceModelStatus();
      bytes += file.size;
    }
    return { ready: true, bytes, ...readInstalledInfo(directory) };
  } catch (cause) {
    writePersistentError('voice.model.status.failed', cause);
    return missingVoiceModelStatus();
  }
}

function collectFiles(directory: Directory, files: File[] = []): File[] {
  for (const entry of directory.list()) {
    if (entry instanceof Directory) {
      collectFiles(entry, files);
    } else {
      files.push(entry);
    }
  }
  return files;
}

async function sha256File(file: File, signal?: AbortSignal): Promise<string> {
  const hasher = sha256.create();
  const handle = file.open(FileMode.ReadOnly);
  try {
    let remaining = file.size;
    let step = 0;
    while (remaining > 0) {
      if (signal?.aborted) throw new VoiceModelDownloadCancelledError();
      const bytes = handle.readBytes(Math.min(1024 * 1024, remaining));
      if (bytes.byteLength === 0) break;
      hasher.update(bytes);
      remaining -= bytes.byteLength;
      step += 1;
      if (step % 4 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (remaining !== 0) throw new Error(`读取模型文件不完整：${file.name}`);
  } finally {
    handle.close();
  }
  return bytesToHex(hasher.digest());
}

interface VoiceModelDownloadSource {
  id: 'hf-mirror' | 'huggingface' | 'gh-proxy' | 'github';
  kind: 'files' | 'archive';
  url: string;
}

function getVoiceModelDownloadSources(): VoiceModelDownloadSource[] {
  return [
    { id: 'hf-mirror', kind: 'files', url: VOICE_MODEL.directFileBaseUrls[0] },
    { id: 'huggingface', kind: 'files', url: VOICE_MODEL.directFileBaseUrls[1] },
    { id: 'gh-proxy', kind: 'archive', url: VOICE_MODEL.archiveUrls[0] },
    { id: 'github', kind: 'archive', url: VOICE_MODEL.archiveUrls[1] },
  ];
}

const RACE_MAX_MS = 2600;
const RACE_EARLY_BYTES = 512 * 1024;
const RACE_EARLY_GRACE_MS = 180;

/**
 * 并发起各下载源的真实传输，观察前 512KB 的持续速度（而不是只测一次 128KB 请求）。
 * 任一源达到阈值后再等 180ms 比较其余源，取已传输字节最多者；最多等 2.6 秒。
 * 测速文件写入临时目录，结束后全部取消并删除，不影响正式下载。
 */
async function orderVoiceModelDownloadSources(signal?: AbortSignal): Promise<VoiceModelDownloadSource[]> {
  const sources = getVoiceModelDownloadSources();
  const root = getVoiceModelRootDirectory();
  const probeDirectory = new Directory(root, `.speed-${Date.now()}`);
  interface RaceState {
    source: VoiceModelDownloadSource;
    index: number;
    bytes: number;
    task: ReturnType<typeof FileSystem.createDownloadResumable> | null;
    promise: Promise<unknown> | null;
  }
  const states: RaceState[] = sources.map((source, index) => ({ source, index, bytes: 0, task: null, promise: null }));
  let resolveDone: (() => void) | null = null;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    resolveDone?.();
  };
  let maxTimer: ReturnType<typeof setTimeout> | null = null;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    root.create({ intermediates: true, idempotent: true });
    probeDirectory.create({ intermediates: true, idempotent: true });
    maxTimer = setTimeout(finish, RACE_MAX_MS);
    for (const state of states) {
      const fileName = state.source.kind === 'files'
        ? `${state.source.id}-${VOICE_MODEL.files[0].name}`
        : `${state.source.id}-${VOICE_MODEL.archiveName}`;
      const file = new File(probeDirectory, fileName);
      const url = state.source.kind === 'files'
        ? `${state.source.url}${VOICE_MODEL.files[0].name}`
        : state.source.url;
      const task = FileSystem.createDownloadResumable(url, file.uri, {}, (progress) => {
        state.bytes = Math.max(state.bytes, progress.totalBytesWritten);
        if (state.bytes >= RACE_EARLY_BYTES && !graceTimer) graceTimer = setTimeout(finish, RACE_EARLY_GRACE_MS);
      });
      state.task = task;
      state.promise = task.downloadAsync().catch(() => undefined);
    }
    const onAbort = () => finish();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await done;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  } finally {
    if (maxTimer) clearTimeout(maxTimer);
    if (graceTimer) clearTimeout(graceTimer);
    for (const state of states) {
      try { await state.task?.cancelAsync(); } catch { /* 已结束 */ }
    }
    await Promise.allSettled(states.map((state) => state.promise).filter((promise): promise is Promise<unknown> => promise !== null));
    try { if (probeDirectory.exists) probeDirectory.delete(); } catch { /* 系统回收 */ }
  }
  if (signal?.aborted) throw new VoiceModelDownloadCancelledError();
  states.sort((left, right) => right.bytes - left.bytes || left.index - right.index);
  writePersistentLog('INFO', 'voice.model.download.source-order', {
    order: states.map(({ source, bytes }) => ({ source: source.id, bytes })),
    chosen: states[0]?.source.id ?? null,
  });
  return states.map(({ source }) => source);
}

/**
 * 首次使用时由用户确认下载。先探测各源速度并优先用最快的源；下载到 staging 目录，
 * 逐文件核对字节数与 SHA-256 后才替换正式模型目录。失败或取消不会留下半成品。
 */
async function runVoiceModelDownload(options: VoiceModelDownloadOptions = {}): Promise<void> {
  // 放 cache：iOS Caches 与 Android cache 均不进入系统云备份；系统极端清理后可重新下载。
  const root = getVoiceModelRootDirectory();
  const archive = new File(root, VOICE_MODEL.archiveName);
  const staging = new Directory(root, `.staging-${Date.now()}`);
  try {
    root.create({ intermediates: true, idempotent: true });
    staging.create({ intermediates: true, idempotent: true });
    if (archive.exists) archive.delete();

    writePersistentLog('INFO', 'voice.model.download.started', { bytes: VOICE_MODEL.totalBytes });
    const rankedSources = await orderVoiceModelDownloadSources(options.signal);
    if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
    // 最快的源偶发 5xx/断流时先重试一次，再降级到其它源。
    const sources = rankedSources[0] ? [rankedSources[0], ...rankedSources] : rankedSources;

    let lastProgressAt = 0;
    const reportProgress = (bytesWritten: number, totalBytes: number | null) => {
      const now = Date.now();
      if (now - lastProgressAt < 80) return;
      lastProgressAt = now;
      options.onProgress?.({ bytesWritten, totalBytes });
    };

    let sourceMode: 'files' | 'archive' | null = null;
    let lastDownloadError: unknown = new Error('语音模型下载失败');

    for (const source of sources) {
      if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
      if (staging.exists) staging.delete();
      staging.create({ intermediates: true, idempotent: true });
      if (archive.exists) archive.delete();
      lastProgressAt = 0;
      try {
        if (source.kind === 'files') {
          let completedBytes = 0;
          options.onProgress?.({ bytesWritten: 0, totalBytes: VOICE_MODEL.totalBytes });
          for (const expected of VOICE_MODEL.files) {
            if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
            const destination = new File(staging, expected.name);
            if (destination.exists) destination.delete();
            const download = FileSystem.createDownloadResumable(
              `${source.url}${expected.name}`,
              destination.uri,
              {},
              (progress) => reportProgress(completedBytes + progress.totalBytesWritten, VOICE_MODEL.totalBytes),
            );
            const cancel = () => { void download.cancelAsync().catch(() => undefined); };
            options.signal?.addEventListener('abort', cancel, { once: true });
            try {
              const result = await download.downloadAsync();
              if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
              if (!result || result.status < 200 || result.status >= 300) {
                throw new Error(`语音模型下载失败（HTTP ${result?.status ?? '未知'}）`);
              }
            } finally {
              options.signal?.removeEventListener('abort', cancel);
            }
            if (!destination.exists || destination.size !== expected.bytes) {
              throw new Error(`语音模型文件大小不匹配：${expected.name}`);
            }
            completedBytes += expected.bytes;
            options.onProgress?.({ bytesWritten: completedBytes, totalBytes: VOICE_MODEL.totalBytes });
          }
          sourceMode = 'files';
          writePersistentLog('INFO', 'voice.model.download.finished', { bytes: completedBytes, mode: 'files', sourceId: source.id });
          break;
        }

        options.onProgress?.({ bytesWritten: 0, totalBytes: VOICE_MODEL.fallbackBytes });
        const download = FileSystem.createDownloadResumable(
          source.url,
          archive.uri,
          {},
          (progress) => reportProgress(
            progress.totalBytesWritten,
            progress.totalBytesExpectedToWrite > 0 ? progress.totalBytesExpectedToWrite : VOICE_MODEL.fallbackBytes,
          ),
        );
        const cancel = () => { void download.cancelAsync().catch(() => undefined); };
        options.signal?.addEventListener('abort', cancel, { once: true });
        try {
          const result = await download.downloadAsync();
          if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
          if (!result || result.status < 200 || result.status >= 300) {
            throw new Error(`语音模型下载失败（HTTP ${result?.status ?? '未知'}）`);
          }
        } finally {
          options.signal?.removeEventListener('abort', cancel);
        }

        options.onProgress?.({ bytesWritten: archive.size, totalBytes: archive.size });
        lastProgressAt = 0;
        const extracted = await SherpaOnnx.Archive.extractTarBz2(archive.uri, staging.uri);
        if (!extracted.success) throw new Error(extracted.message || '语音模型解压失败');
        sourceMode = 'archive';
        writePersistentLog('INFO', 'voice.model.download.finished', { bytes: archive.size, mode: 'archive', sourceId: source.id });
        break;
      } catch (cause) {
        if (options.signal?.aborted || cause instanceof VoiceModelDownloadCancelledError) throw new VoiceModelDownloadCancelledError();
        lastDownloadError = cause;
        writePersistentLog('WARN', 'voice.model.download.source.failed', {
          sourceId: source.id,
          message: cause instanceof Error ? cause.message : String(cause),
        });
      }
    }
    if (sourceMode === null) throw lastDownloadError;

    const filesByName = new Map(collectFiles(staging).map((file) => [file.name, file]));
    for (const expected of VOICE_MODEL.files) {
      const found = filesByName.get(expected.name);
      if (!found) throw new Error(`语音模型缺少文件：${expected.name}`);
      if (found.size <= 0) throw new Error(`语音模型文件为空：${expected.name}`);
      if (expected.bytes > 0 && found.size !== expected.bytes) throw new Error(`语音模型文件大小不匹配：${expected.name}`);
    }
    for (const expected of VOICE_MODEL.files) {
      if (!expected.sha256) continue;
      const digest = await sha256File(filesByName.get(expected.name)!, options.signal);
      if (digest !== expected.sha256) throw new Error(`语音模型校验失败：${expected.name}`);
    }

    const finalDirectory = getVoiceModelDirectory();
    if (finalDirectory.exists) finalDirectory.delete();
    finalDirectory.create({ intermediates: true, idempotent: true });
    for (const expected of VOICE_MODEL.files) {
      const source = filesByName.get(expected.name)!;
      await source.move(new File(finalDirectory, expected.name), { overwrite: true });
    }
    new File(finalDirectory, VOICE_MODEL_INSTALL_MARKER).write(JSON.stringify({
      model: VOICE_MODEL.folder,
      version: VOICE_MODEL.version,
      installedAt: new Date().toISOString(),
      files: VOICE_MODEL.files.map((file) => file.name),
    }));
    writePersistentLog('INFO', 'voice.model.installed', { folder: VOICE_MODEL.folder });
  } catch (cause) {
    if (cause instanceof VoiceModelDownloadCancelledError) {
      writePersistentLog('INFO', 'voice.model.download.cancelled');
    } else {
      writePersistentError('voice.model.download.failed', cause);
    }
    throw cause;
  } finally {
    try { if (archive.exists) archive.delete(); } catch { /* 临时文件清理由系统回收 */ }
    try { if (staging.exists) staging.delete(); } catch { /* 同上 */ }
  }
}

/** 同一时间只跑一个下载；重复调用复用同一个 promise，避免抛“正在下载”。 */
export function downloadVoiceModel(options: VoiceModelDownloadOptions = {}): Promise<void> {
  if (activeVoiceModelDownload) return activeVoiceModelDownload;
  const promise = runVoiceModelDownload(options);
  activeVoiceModelDownload = promise;
  const clear = () => { if (activeVoiceModelDownload === promise) activeVoiceModelDownload = null; };
  promise.then(clear, clear);
  return promise;
}

export async function deleteVoiceModel(): Promise<void> {
  const directory = getVoiceModelDirectory();
  if (directory.exists) directory.delete();
  writePersistentLog('INFO', 'voice.model.deleted');
}
