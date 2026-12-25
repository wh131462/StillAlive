import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { setAudioModeAsync, useAudioStream } from 'expo-audio';
import type { AudioStreamBuffer } from 'expo-audio';
import { ensureAppPermission } from '../../infrastructure/platform/app-permissions';
import { feedback } from '../../shared/feedback';
import { createVoiceRecognizer } from '../../infrastructure/voice-input/voice-recognizer';
import type { VoiceRecognizer } from '../../infrastructure/voice-input/voice-recognizer';
import { useVoiceModel } from './voice-model-provider';
import type { VoiceDictationController, VoiceDictationPhase, UseVoiceDictationOptions } from './voice-dictation.types';
import { appendVoiceWaveform, computeVoiceWaveform } from '../../shared/core/voice-waveform';

const TARGET_SAMPLE_RATE = 16000;

function resampleTo16k(samples: Float32Array, sourceRate: number): Float32Array {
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

function errorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : '请稍后重试。';
}

function setAudioModeLater(allowsRecording: boolean): void {
  void setAudioModeAsync({ playsInSilentMode: true, allowsRecording }).catch(() => undefined);
}

/**
 * 一次听写会话的纯 JavaScript 控制器。移动端的音频来自 expo-audio 的 PCM 流，
 * 识别来自本地 sherpa-onnx 会话；文本只在本 hook 中更新，不直接写 store。
 *
 * 所有发送给 recognizer 的块串成一条 promise 链，保证顺序；结束前先等这条链。
 */
export function useVoiceDictation({ onFinal }: UseVoiceDictationOptions): VoiceDictationController {
  const { ensureReady } = useVoiceModel();
  const [phase, setPhaseState] = useState<VoiceDictationPhase>('idle');
  const [text, setTextState] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [waveform, setWaveformState] = useState<number[]>([]);

  const phaseRef = useRef<VoiceDictationPhase>('idle');
  const sessionIdRef = useRef(0);
  const attemptRef = useRef(0);
  const acceptingRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const recognizerRef = useRef<VoiceRecognizer | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const cleanupRef = useRef<Promise<void>>(Promise.resolve());
  const startedAtRef = useRef(0);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const setPhase = useCallback((next: VoiceDictationPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const setText = useCallback((next: string) => {
    setTextState(next);
  }, []);

  const onBuffer = useCallback((buffer: AudioStreamBuffer) => {
    if (!acceptingRef.current || phaseRef.current !== 'listening') return;
    const samples = resampleTo16k(new Float32Array(buffer.data), buffer.sampleRate);
    const levels = computeVoiceWaveform(samples, TARGET_SAMPLE_RATE);
    if (levels.length) setWaveformState((current) => appendVoiceWaveform(current, levels));
    const sessionId = sessionIdRef.current;
    chainRef.current = chainRef.current.then(async () => {
      if (sessionId !== sessionIdRef.current) return;
      const recognizer = recognizerRef.current;
      if (!recognizer) return;
      const nextText = await recognizer.feed(samples, TARGET_SAMPLE_RATE);
      if (sessionId === sessionIdRef.current) setText(nextText);
    }).catch((cause: unknown) => {
      if (sessionId !== sessionIdRef.current) return;
      sessionIdRef.current += 1;
      acceptingRef.current = false;
      try { audioStreamRef.current.stop(); } catch { /* 音频流可能已停止 */ }
      const recognizer = recognizerRef.current;
      recognizerRef.current = null;
      setText('');
      setWaveformState([]);
      setElapsedMs(0);
      setPhase('idle');
      setAudioModeLater(false);
      void recognizer?.dispose().catch(() => undefined);
      feedback.alert('语音听写中断', errorMessage(cause));
    });
  }, [setPhase, setText]);

  const { stream: audioStream } = useAudioStream({
    sampleRate: TARGET_SAMPLE_RATE,
    channels: 1,
    encoding: 'float32',
    onBuffer,
  });
  const audioStreamRef = useRef(audioStream);
  audioStreamRef.current = audioStream;

  const cleanupAfterSession = useCallback(async (): Promise<void> => {
    acceptingRef.current = false;
    try { audioStreamRef.current.stop(); } catch { /* 已停止 */ }
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    if (recognizer) await recognizer.dispose().catch(() => undefined);
    setAudioModeLater(false);
    setText('');
    setWaveformState([]);
    setElapsedMs(0);
    setPhase('idle');
  }, [setPhase, setText]);

  const cancel = useCallback(() => {
    if (phaseRef.current === 'idle') return;
    if (phaseRef.current === 'finishing') {
      cancelRequestedRef.current = true;
      return;
    }
    attemptRef.current += 1;
    sessionIdRef.current += 1;
    acceptingRef.current = false;
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    try { audioStreamRef.current.stop(); } catch { /* 已停止 */ }
    setText('');
    setWaveformState([]);
    setElapsedMs(0);
    setPhase('idle');
    cleanupRef.current = (async () => {
      // 等已经在途的 feed 完成，避免 release 与 acceptWaveform 并发。
      await chainRef.current.catch(() => undefined);
      if (recognizer) await recognizer.dispose().catch(() => undefined);
      setAudioModeLater(false);
    })();
  }, [setPhase, setText]);

  const start = useCallback(async (): Promise<boolean> => {
    if (phaseRef.current !== 'idle') return false;
    await cleanupRef.current;
    if (phaseRef.current !== 'idle') return false;
    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;
    cancelRequestedRef.current = false;
    setPhase('preparing');
    setText('');
    setWaveformState([]);
    setElapsedMs(0);
    startedAtRef.current = Date.now();

    try {
      if (!await ensureReady()) {
        if (attempt === attemptRef.current) setPhase('idle');
        return false;
      }
      if (attempt !== attemptRef.current) return false;
      if (!await ensureAppPermission('microphone')) {
        if (attempt === attemptRef.current) setPhase('idle');
        return false;
      }
      if (attempt !== attemptRef.current) return false;
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      const recognizer = await createVoiceRecognizer();
      if (attempt !== attemptRef.current) {
        await recognizer.dispose().catch(() => undefined);
        return false;
      }
      recognizerRef.current = recognizer;
      sessionIdRef.current += 1;
      chainRef.current = Promise.resolve();
      acceptingRef.current = true;
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      setPhase('listening');
      await audioStreamRef.current.start();
      if (attempt !== attemptRef.current) return false;
      return true;
    } catch (cause) {
      if (attempt === attemptRef.current) {
        await cleanupAfterSession();
        feedback.alert('无法开始听写', errorMessage(cause));
      }
      return false;
    }
  }, [cleanupAfterSession, ensureReady, setPhase, setText]);

  const stop = useCallback(async (): Promise<void> => {
    if (phaseRef.current !== 'listening') return;
    const sessionId = sessionIdRef.current;
    setPhase('finishing');
    acceptingRef.current = false;
    try { audioStreamRef.current.stop(); } catch { /* 已停止 */ }
    try {
      await chainRef.current;
      if (sessionId !== sessionIdRef.current) return;
      const recognizer = recognizerRef.current;
      const finalText = recognizer ? (await recognizer.finish()).trim() : '';
      if (sessionId !== sessionIdRef.current) return;
      if (cancelRequestedRef.current) return;
      if (finalText) onFinalRef.current(finalText);
      else feedback.notice('没有听到声音');
    } catch (cause) {
      if (sessionId === sessionIdRef.current) feedback.alert('语音听写失败', errorMessage(cause));
    } finally {
      if (sessionId === sessionIdRef.current) {
        sessionIdRef.current += 1;
        await cleanupAfterSession();
      }
    }
  }, [cleanupAfterSession, setPhase]);

  useEffect(() => {
    if (phase === 'idle') return;
    const id = setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAtRef.current));
    }, 200);
    return () => clearInterval(id);
  }, [phase]);

  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') cancelRef.current();
    });
    return () => {
      subscription.remove();
      cancelRef.current();
    };
  }, []);

  return useMemo<VoiceDictationController>(() => ({
    phase,
    text,
    elapsedMs,
    waveform,
    busy: phase !== 'idle',
    start,
    stop,
    cancel,
  }), [cancel, elapsedMs, phase, start, stop, text, waveform]);
}
