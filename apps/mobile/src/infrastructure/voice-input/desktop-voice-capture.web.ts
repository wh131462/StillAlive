const TARGET_SAMPLE_RATE = 16000;

function resample(samples: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate === TARGET_SAMPLE_RATE) return samples;
  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const length = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(length);
  const step = samples.length > 1 ? (samples.length - 1) / Math.max(1, length - 1) : 0;
  for (let index = 0; index < length; index += 1) {
    const position = index * step;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const weight = position - left;
    output[index] = (samples[left] ?? 0) * (1 - weight) + (samples[right] ?? 0) * weight;
  }
  return output;
}

export interface DesktopAudioCapture {
  stop(): void;
}

/**
 * 桌面渲染层的 PCM 采集：getUserMedia + AudioContext(ScriptProcessor 4096)。
 * 以 16 kHz AudioContext 运行；若设备拒绝该采样率，则把输入降采样前送给识别器。
 */
export async function startDesktopAudioCapture(onSamples: (samples: Float32Array) => void): Promise<DesktopAudioCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('当前桌面环境无法使用麦克风');
  const mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    context = new AudioContext();
  }
  const source = context.createMediaStreamSource(mediaStream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  processor.onaudioprocess = (event) => {
    const channel = event.inputBuffer.getChannelData(0);
    if (!channel.length) return;
    onSamples(resample(new Float32Array(channel), context.sampleRate));
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  try {
    await context.resume();
  } catch {
    // Chromium 有时把 resume 推迟到下一次用户输入；音频流仍可在同一手势内启动。
  }
  let stopped = false;
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      try { processor.disconnect(); } catch { /* 已断开 */ }
      try { source.disconnect(); } catch { /* 已断开 */ }
      try { mute.disconnect(); } catch { /* 已断开 */ }
      for (const track of mediaStream.getTracks()) track.stop();
      void context.close().catch(() => undefined);
    },
  };
}
