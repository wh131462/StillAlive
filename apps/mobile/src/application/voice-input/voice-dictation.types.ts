export type VoiceDictationPhase = 'idle' | 'preparing' | 'listening' | 'finishing';

export interface VoiceDictationController {
  phase: VoiceDictationPhase;
  /** 当前会话的流式文本；结束时由 onFinal 交给输入区，然后清空。 */
  text: string;
  elapsedMs: number;
  /** 最近 64 个约 64ms 窗口的真实响度（0–1），用于声纹柱。 */
  waveform: number[];
  busy: boolean;
  start(): Promise<boolean>;
  stop(): Promise<void>;
  cancel(): void;
}

export interface UseVoiceDictationOptions {
  onFinal(text: string): void;
}
