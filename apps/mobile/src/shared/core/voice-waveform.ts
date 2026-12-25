export const VOICE_WAVEFORM_LIMIT = 64;

const WAVEFORM_WINDOW_MS = 64;

/** 把一段本机 PCM 按约 64ms 窗口换算成 0–1 的真实响度，供声纹柱使用。 */
export function computeVoiceWaveform(samples: Float32Array, sampleRate: number): number[] {
  if (!samples.length || !Number.isFinite(sampleRate) || sampleRate <= 0) return [];
  const windowCount = Math.max(1, Math.round((samples.length / sampleRate) * (1000 / WAVEFORM_WINDOW_MS)));
  const windowSize = Math.max(1, Math.floor(samples.length / windowCount));
  const levels: number[] = [];
  for (let index = 0; index < windowCount; index += 1) {
    const start = index * windowSize;
    const end = index === windowCount - 1 ? samples.length : start + windowSize;
    let sum = 0;
    let count = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      const value = samples[cursor] ?? 0;
      sum += value * value;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sum / count) : 0;
    levels.push(Math.min(1, Math.sqrt(rms) * 2.4));
  }
  return levels;
}

export function appendVoiceWaveform(current: number[], next: number[]): number[] {
  if (!next.length) return current;
  return [...current, ...next].slice(-VOICE_WAVEFORM_LIMIT);
}

/** 左侧补静音柱，让声纹始终占用固定宽度并从右侧逐步生长。 */
export function fillVoiceWaveform(levels: number[], count: number): number[] {
  if (count <= 0) return [];
  if (!levels.length) return new Array<number>(count).fill(0);
  if (levels.length >= count) return levels.slice(-count);
  return [...new Array<number>(count - levels.length).fill(0), ...levels];
}
