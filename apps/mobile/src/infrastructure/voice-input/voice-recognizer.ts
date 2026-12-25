import { ASR } from '@siteed/sherpa-onnx.rn';
import type { AsrModelConfig } from '@siteed/sherpa-onnx.rn';
import { getVoiceModelDirectory } from './voice-model';

/**
 * 一次听写会话的识别器。同一时间只允许一个 ASR 会话；会话使用完必须 dispose。
 * feed 返回截至当前的完整 partial 文本（不是增量）。
 */
export interface VoiceRecognizer {
  feed(samples: Float32Array, sampleRate: number): Promise<string>;
  finish(): Promise<string>;
  dispose(): Promise<void>;
}

export async function createVoiceRecognizer(): Promise<VoiceRecognizer> {
  const config: AsrModelConfig = {
    modelDir: getVoiceModelDirectory().uri,
    modelType: 'zipformer2',
    streaming: true,
    numThreads: 2,
    decodingMethod: 'greedy_search',
    modelFiles: {
      encoder: 'encoder.int8.onnx',
      decoder: 'decoder.onnx',
      joiner: 'joiner.int8.onnx',
      tokens: 'tokens.txt',
    },
  };

  const initialized = await ASR.initialize(config);
  if (!initialized.success) throw new Error(initialized.error || '语音模型加载失败，请重新下载模型');
  const stream = await ASR.createOnlineStream();
  if (!stream.success) {
    await ASR.release().catch(() => undefined);
    throw new Error('无法创建语音识别流');
  }

  let disposed = false;
  return {
    async feed(samples: Float32Array, sampleRate: number): Promise<string> {
      if (disposed) return '';
      // 包装层接收 number[]；块大小约 0.1s 时数组不大。
      await ASR.acceptWaveform(sampleRate, Array.from(samples));
      const result = await ASR.getResult();
      return result.text ?? '';
    },
    async finish(): Promise<string> {
      if (disposed) throw new Error('语音识别会话已结束');
      // 流式模型有 480ms 右上下文；用户说完立刻点结束时，补 0.6s 静音让最后几个字能吐出来。
      await ASR.acceptWaveform(16000, Array.from(new Float32Array(9600)));
      await ASR.finishInput();
      const result = await ASR.getResult();
      return result.text ?? '';
    },
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      await ASR.release().catch(() => undefined);
    },
  };
}
