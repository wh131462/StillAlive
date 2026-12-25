import { requireDesktopBridge } from '../platform/desktop/desktop-bridge';
import type { VoiceRecognizer } from './voice-recognizer';

const VOICE_SAMPLE_RATE = 16000;

export type { VoiceRecognizer } from './voice-recognizer';

export async function createVoiceRecognizer(): Promise<VoiceRecognizer> {
  const bridge = requireDesktopBridge();
  const { sessionId } = await bridge.voiceInput.start();
  let disposed = false;
  let finished = false;

  return {
    async feed(samples: Float32Array, sampleRate: number): Promise<string> {
      if (disposed) return '';
      const result = await bridge.voiceInput.accept(sessionId, sampleRate || VOICE_SAMPLE_RATE, samples);
      return result.text;
    },
    async finish(): Promise<string> {
      if (disposed) throw new Error('语音识别会话已结束');
      const result = await bridge.voiceInput.finish(sessionId);
      finished = true;
      return result.text;
    },
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      if (!finished) await bridge.voiceInput.cancel(sessionId).catch(() => undefined);
    },
  };
}
