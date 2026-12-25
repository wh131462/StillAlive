import { requireDesktopBridge } from '../platform/desktop/desktop-bridge';
import { VoiceModelDownloadCancelledError } from './voice-model-meta';
import type { VoiceModelDownloadOptions, VoiceModelStatus } from './voice-model-meta';

export { VOICE_MODEL, VOICE_MODEL_INSTALL_MARKER, VOICE_MODEL_ROOT, VoiceModelDownloadCancelledError } from './voice-model-meta';
export type { VoiceModelDownloadOptions, VoiceModelDownloadProgress, VoiceModelStatus } from './voice-model-meta';

function normalizeDesktopError(cause: unknown): unknown {
  if (cause instanceof Error) {
    const message = cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    if (message && message !== cause.message) return new Error(message);
  }
  return cause;
}

export async function getVoiceModelStatus(): Promise<VoiceModelStatus> {
  const result = await requireDesktopBridge().voiceInput.modelStatus();
  return {
    ready: result.ready,
    bytes: result.bytes,
    installedAt: result.installedAt ?? null,
    version: result.version ?? null,
  };
}

export async function downloadVoiceModel(options: VoiceModelDownloadOptions = {}): Promise<void> {
  const bridge = requireDesktopBridge();
  const removeProgress = bridge.voiceInput.onModelDownloadProgress((progress) => {
    options.onProgress?.({
      bytesWritten: progress.bytesWritten,
      totalBytes: progress.totalBytes ?? null,
    });
  });
  const onAbort = () => { void bridge.voiceInput.cancelModelDownload().catch(() => undefined); };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await bridge.voiceInput.downloadModel();
    if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
  } catch (cause) {
    if (options.signal?.aborted) throw new VoiceModelDownloadCancelledError();
    throw normalizeDesktopError(cause);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    removeProgress();
  }
}

export async function deleteVoiceModel(): Promise<void> {
  await requireDesktopBridge().voiceInput.deleteModel();
}
