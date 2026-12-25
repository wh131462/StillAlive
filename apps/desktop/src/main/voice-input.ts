import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { DesktopVoiceInputDownloadProgress, DesktopVoiceInputModelStatus } from '@still-alive/types';

/**
 * 与移动端 voice-model-meta.ts 保持同一份模型清单；desktop 主进程不依赖 mobile 的 tsconfig rootDir。
 * 修改模型版本、字节数或 SHA-256 时，两处一起修改。
 */
const VOICE_MODEL = {
  version: '2026-06-05',
  archiveBytes: 133895136,
  folder: 'x-asr-zh-en-480ms-streaming-int8-2026-06-05',
  archiveName: 'sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  archiveUrl:
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  archiveUrls: [
    'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  ],
  directFileBaseUrls: [
    'https://hf-mirror.com/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/main/',
    'https://huggingface.co/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/main/',
  ],
  files: [
    { name: 'encoder.int8.onnx', bytes: 155278641, sha256: '908596dcc137a73b95be908ca55e88caa1b3dbbe8027c171615f4b0609c5eb1e' },
    { name: 'decoder.onnx', bytes: 11309084, sha256: 'a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257' },
    { name: 'joiner.int8.onnx', bytes: 2581422, sha256: 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3' },
    { name: 'tokens.txt', bytes: 58806, sha256: 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c' },
  ],
} as const;

const VOICE_MODEL_TOTAL_BYTES = VOICE_MODEL.files.reduce((total, file) => total + file.bytes, 0);

const VOICE_MODEL_ROOT = 'voice-input-models';
const VOICE_MODEL_INSTALL_MARKER = 'installed.json';

let modelRoot: string | null = null;
let activeDownload: { controller: AbortController; promise: Promise<void> } | null = null;

interface VoiceRecognizerLike {
  createStream(): VoiceStreamLike;
  isReady(stream: VoiceStreamLike): boolean;
  decode(stream: VoiceStreamLike): void;
  getResult(stream: VoiceStreamLike): { text?: string };
}

interface VoiceStreamLike {
  acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void;
  inputFinished(): void;
}

let sherpaModule: typeof import('sherpa-onnx-node') | null = null;

export function configureVoiceInput(dataDirectory: string): void {
  modelRoot = path.join(dataDirectory, VOICE_MODEL_ROOT);
}

function requireModelRoot(): string {
  if (!modelRoot) throw new Error('语音输入服务未初始化');
  return modelRoot;
}

function modelDirectory(): string {
  return path.join(requireModelRoot(), VOICE_MODEL.folder);
}

function markerPath(): string {
  return path.join(modelDirectory(), VOICE_MODEL_INSTALL_MARKER);
}

function missingVoiceModelStatus(): DesktopVoiceInputModelStatus {
  return { ready: false, bytes: 0, installedAt: null, version: null };
}

async function readInstalledInfo(): Promise<{ installedAt: string | null; version: string | null }> {
  try {
    const parsed = JSON.parse(await readFile(markerPath(), 'utf8')) as { installedAt?: unknown; version?: unknown };
    return {
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : null,
      version: typeof parsed.version === 'string' ? parsed.version : null,
    };
  } catch {
    return { installedAt: null, version: null };
  }
}

export async function getVoiceModelStatus(): Promise<DesktopVoiceInputModelStatus> {
  try {
    if (!existsSync(markerPath())) return missingVoiceModelStatus();
    let bytes = 0;
    for (const expected of VOICE_MODEL.files) {
      const filePath = path.join(modelDirectory(), expected.name);
      if (!existsSync(filePath)) return missingVoiceModelStatus();
      const size = statSync(filePath).size;
      if (size <= 0) return missingVoiceModelStatus();
      if (expected.bytes > 0 && size !== expected.bytes) return missingVoiceModelStatus();
      bytes += size;
    }
    return { ready: true, bytes, ...(await readInstalledInfo()) };
  } catch (cause) {
    console.error('[desktop:voice] 读取模型状态失败', cause);
    return missingVoiceModelStatus();
  }
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function collectFiles(directory: string, output: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectFiles(fullPath, output);
    else output.push(fullPath);
  }
  return output;
}

function extractTarBz2(archivePath: string, destination: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('tar', ['-xjf', archivePath, '-C', destination], { windowsHide: true }, (error, _stdout, stderr) => {
      if (error) reject(new Error(stderr || error.message || '语音模型解压失败'));
      else resolve();
    });
  });
}

/**
 * 主进程下载模型：下载期间通过 onProgress 汇报字节进度；取消由 cancelModelDownload 触发。
 * 下载 → 解压 → 校验 → 原子替换。失败或取消会清理临时目录，不破坏已有模型。
 */
type DesktopVoiceDownloadSource = {
  id: 'hf-mirror' | 'huggingface' | 'gh-proxy' | 'github';
  kind: 'files' | 'archive';
  url: string;
};

function getVoiceModelDownloadSources(): DesktopVoiceDownloadSource[] {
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
 * 并发读取各源的真实响应流，按前 512KB 的持续速度选择源；不把测速数据写盘。
 * 任一源达到阈值后再等 180ms，取已读字节最多者；最多等 2.6 秒。
 */
async function orderVoiceModelDownloadSources(signal: AbortSignal): Promise<DesktopVoiceDownloadSource[]> {
  const sources = getVoiceModelDownloadSources();
  const controllers: AbortController[] = [];
  const states = sources.map((source, index) => {
    const controller = new AbortController();
    controllers.push(controller);
    return { source, index, bytes: 0, controller };
  });
  let finished = false;
  let resolveDone: (() => void) | null = null;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  const finish = () => {
    if (finished) return;
    finished = true;
    resolveDone?.();
  };
  let maxTimer: NodeJS.Timeout | null = setTimeout(finish, RACE_MAX_MS);
  let graceTimer: NodeJS.Timeout | null = null;
  const onAbort = () => { for (const controller of controllers) controller.abort(); finish(); };
  signal.addEventListener('abort', onAbort, { once: true });
  const tasks = states.map(async ({ source, controller }) => {
    const url = source.kind === 'files' ? `${source.url}${VOICE_MODEL.files[0].name}` : source.url;
    try {
      const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      for (;;) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        const state = states.find((item) => item.controller === controller);
        if (!state) break;
        state.bytes += value.byteLength;
        if (state.bytes >= RACE_EARLY_BYTES && !graceTimer) graceTimer = setTimeout(finish, RACE_EARLY_GRACE_MS);
      }
    } catch {
      // 测速请求被取消或网络失败；该源记 0 字节，不阻塞其它源。
    }
  });
  try {
    await done;
    if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
    for (const controller of controllers) controller.abort();
    await Promise.allSettled(tasks);
  } finally {
    if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
    if (graceTimer) clearTimeout(graceTimer);
    signal.removeEventListener('abort', onAbort);
    for (const controller of controllers) controller.abort();
  }
  if (signal.aborted) throw new Error('已取消下载语音模型');
  states.sort((left, right) => right.bytes - left.bytes || left.index - right.index);
  console.log('[desktop:voice] 下载源并发测速', states.map(({ source, bytes }) => ({ source: source.id, bytes })));
  return states.map(({ source }) => source);
}

export async function downloadVoiceModel(onProgress?: (progress: DesktopVoiceInputDownloadProgress) => void): Promise<void> {
  // 重复点击/重复 IPC 调用复用同一个下载任务，不把“正在下载”当成错误抛给渲染层。
  if (activeDownload) return activeDownload.promise;
  const root = requireModelRoot();
  mkdirSync(root, { recursive: true });
  const archivePath = path.join(root, VOICE_MODEL.archiveName);
  const stagingPath = path.join(root, `.staging-${Date.now()}`);
  const controller = new AbortController();
  const promise = (async () => {
    try {
      await rm(stagingPath, { recursive: true, force: true });
      mkdirSync(stagingPath, { recursive: true });
      const rankedSources = await orderVoiceModelDownloadSources(controller.signal);
      if (controller.signal.aborted) throw new Error('已取消下载语音模型');
      // 最快的源偶发 5xx/断流时先重试一次，再降级到其它源。
      const sources = rankedSources[0] ? [rankedSources[0], ...rankedSources] : rankedSources;

      let bytesWritten = 0;
      let totalBytes: number | null = VOICE_MODEL_TOTAL_BYTES;
      let sourceMode: 'files' | 'archive' | null = null;
      let lastDownloadError: unknown = new Error('语音模型下载失败');
      let lastProgressAt = 0;
      const reportProgress = (written: number, total: number | null) => {
        const now = Date.now();
        if (now - lastProgressAt < 80) return;
        lastProgressAt = now;
        onProgress?.({ bytesWritten: written, totalBytes: total });
      };

      for (const source of sources) {
        if (controller.signal.aborted) throw new Error('已取消下载语音模型');
        await rm(stagingPath, { recursive: true, force: true });
        mkdirSync(stagingPath, { recursive: true });
        await rm(archivePath, { force: true });
        bytesWritten = 0;
        lastProgressAt = 0;
        try {
          if (source.kind === 'files') {
            totalBytes = VOICE_MODEL_TOTAL_BYTES;
            onProgress?.({ bytesWritten: 0, totalBytes });
            for (const expected of VOICE_MODEL.files) {
              if (controller.signal.aborted) throw new Error('已取消下载语音模型');
              const destination = path.join(stagingPath, expected.name);
              await rm(destination, { force: true });
              const response = await fetch(`${source.url}${expected.name}`, { signal: controller.signal, redirect: 'follow' });
              if (!response.ok) throw new Error(`语音模型下载失败（HTTP ${response.status}）`);
              if (!response.body) throw new Error('语音模型下载失败：没有响应内容');
              const handle = await open(destination, 'w');
              try {
                for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
                  await handle.write(chunk);
                  bytesWritten += chunk.byteLength;
                  reportProgress(bytesWritten, totalBytes);
                }
              } finally {
                await handle.close();
              }
              if (statSync(destination).size !== expected.bytes) {
                throw new Error(`语音模型文件大小不匹配：${expected.name}`);
              }
              onProgress?.({ bytesWritten, totalBytes });
              lastProgressAt = Date.now();
            }
            sourceMode = 'files';
            break;
          }

          totalBytes = VOICE_MODEL.archiveBytes;
          onProgress?.({ bytesWritten: 0, totalBytes });
          const response = await fetch(source.url, { signal: controller.signal, redirect: 'follow' });
          if (!response.ok) throw new Error(`语音模型下载失败（HTTP ${response.status}）`);
          if (!response.body) throw new Error('语音模型下载失败：没有响应内容');
          const totalHeader = Number(response.headers.get('content-length') ?? 0);
          totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : VOICE_MODEL.archiveBytes;
          const handle = await open(archivePath, 'w');
          try {
            for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
              await handle.write(chunk);
              bytesWritten += chunk.byteLength;
              reportProgress(bytesWritten, totalBytes);
            }
          } finally {
            await handle.close();
          }
          if (controller.signal.aborted) throw new Error('已取消下载语音模型');
          onProgress?.({ bytesWritten, totalBytes });
          await rm(stagingPath, { recursive: true, force: true });
          mkdirSync(stagingPath, { recursive: true });
          await extractTarBz2(archivePath, stagingPath);
          sourceMode = 'archive';
          break;
        } catch (cause) {
          if (controller.signal.aborted) throw new Error('已取消下载语音模型');
          lastDownloadError = cause;
          console.log('[desktop:voice] 下载源失败，尝试下一个', { source: source.id, message: cause instanceof Error ? cause.message : String(cause) });
        }
      }
      if (sourceMode === null) throw lastDownloadError;
      console.log('[desktop:voice] 下载完成', { bytesWritten, totalBytes, mode: sourceMode });

      const files = collectFiles(stagingPath);
      for (const expected of VOICE_MODEL.files) {
        const found = files.find((filePath) => path.basename(filePath) === expected.name);
        if (!found) throw new Error(`语音模型缺少文件：${expected.name}`);
        const size = statSync(found).size;
        if (size <= 0) throw new Error(`语音模型文件为空：${expected.name}`);
        if (expected.bytes > 0 && size !== expected.bytes) throw new Error(`语音模型文件大小不匹配：${expected.name}`);
        if (expected.sha256) {
          const digest = await hashFile(found);
          if (digest !== expected.sha256) throw new Error(`语音模型校验失败：${expected.name}`);
        }
      }

      const finalDirectory = modelDirectory();
      await rm(finalDirectory, { recursive: true, force: true });
      mkdirSync(finalDirectory, { recursive: true });
      for (const expected of VOICE_MODEL.files) {
        const found = files.find((filePath) => path.basename(filePath) === expected.name);
        if (!found) throw new Error(`语音模型缺少文件：${expected.name}`);
        await rename(found, path.join(finalDirectory, expected.name));
      }
      await writeFile(markerPath(), JSON.stringify({ model: VOICE_MODEL.folder, version: VOICE_MODEL.version, installedAt: new Date().toISOString() }));
      console.log('[desktop:voice] 模型已安装', { folder: VOICE_MODEL.folder });
    } catch (cause) {
      if (cause instanceof Error && cause.message === '已取消下载语音模型') {
        console.log('[desktop:voice] 已取消模型下载');
      } else {
        console.error('[desktop:voice] 模型下载失败', cause);
      }
      throw cause;
    } finally {
      await rm(archivePath, { force: true }).catch(() => undefined);
      await rm(stagingPath, { recursive: true, force: true }).catch(() => undefined);
    }
  })();
  activeDownload = { controller, promise };
  try {
    await promise;
  } finally {
    activeDownload = null;
  }
}

export function cancelVoiceModelDownload(): void {
  activeDownload?.controller.abort();
}

export async function deleteVoiceModel(): Promise<void> {
  await rm(modelDirectory(), { recursive: true, force: true });
  console.log('[desktop:voice] 模型已删除');
}

async function loadSherpa(): Promise<typeof import('sherpa-onnx-node')> {
  if (sherpaModule) return sherpaModule;
  const module = await import('sherpa-onnx-node');
  sherpaModule = module as typeof import('sherpa-onnx-node');
  return sherpaModule;
}

interface VoiceSession {
  id: string;
  recognizer: VoiceRecognizerLike;
  stream: VoiceStreamLike;
}

let activeSession: VoiceSession | null = null;

function assertSession(sessionId: string): VoiceSession {
  if (!activeSession || activeSession.id !== sessionId) throw new Error('语音识别会话不存在或已结束');
  return activeSession;
}

export async function startVoiceSession(): Promise<{ sessionId: string }> {
  if (activeSession) throw new Error('语音听写正在进行');
  const status = await getVoiceModelStatus();
  if (!status.ready) throw new Error('语音模型尚未下载');
  const sherpa = await loadSherpa();
  const recognizer = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: path.join(modelDirectory(), 'encoder.int8.onnx'),
        decoder: path.join(modelDirectory(), 'decoder.onnx'),
        joiner: path.join(modelDirectory(), 'joiner.int8.onnx'),
      },
      tokens: path.join(modelDirectory(), 'tokens.txt'),
      modelType: 'zipformer2',
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
    decodingMethod: 'greedy_search',
    enableEndpoint: false,
  }) as unknown as VoiceRecognizerLike;
  const stream = recognizer.createStream();
  const id = randomUUID();
  activeSession = { id, recognizer, stream };
  return { sessionId: id };
}

export function acceptVoiceSamples(sessionId: string, sampleRate: number, samples: Float32Array): { text: string } {
  const session = assertSession(sessionId);
  session.stream.acceptWaveform({ sampleRate, samples });
  while (session.recognizer.isReady(session.stream)) session.recognizer.decode(session.stream);
  return { text: session.recognizer.getResult(session.stream).text ?? '' };
}

export function finishVoiceSession(sessionId: string): { text: string } {
  const session = assertSession(sessionId);
  // 480ms 右上下文的流式模型在立刻结束时可能还没吐出最后几个字；补 0.6s 静音再结束。
  session.stream.acceptWaveform({ sampleRate: 16000, samples: new Float32Array(9600) });
  while (session.recognizer.isReady(session.stream)) session.recognizer.decode(session.stream);
  session.stream.inputFinished();
  while (session.recognizer.isReady(session.stream)) session.recognizer.decode(session.stream);
  const text = session.recognizer.getResult(session.stream).text ?? '';
  activeSession = null;
  return { text };
}

export function cancelVoiceSession(sessionId: string): void {
  if (activeSession?.id === sessionId) activeSession = null;
}

export function disposeVoiceInput(): void {
  activeDownload?.controller.abort();
  activeSession = null;
}
