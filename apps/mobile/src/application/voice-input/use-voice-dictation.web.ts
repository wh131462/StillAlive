import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { feedback } from '../../shared/feedback';
import { startDesktopAudioCapture } from '../../infrastructure/voice-input/desktop-voice-capture.web';
import type { DesktopAudioCapture } from '../../infrastructure/voice-input/desktop-voice-capture.web';
import { createVoiceRecognizer } from '../../infrastructure/voice-input/voice-recognizer';
import type { VoiceRecognizer } from '../../infrastructure/voice-input/voice-recognizer';
import { useVoiceModel } from './voice-model-provider';
import type { VoiceDictationController, VoiceDictationPhase, UseVoiceDictationOptions } from './voice-dictation.types';
import { appendVoiceWaveform, computeVoiceWaveform } from '../../shared/core/voice-waveform';

function errorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  if (cause && typeof cause === 'object' && 'name' in cause && (cause as { name?: unknown }).name === 'NotAllowedError') return '请在系统设置中允许「仍在」使用麦克风。';
  return '请稍后重试。';
}

/**
 * 桌面端听写控制器。与移动端 hook 共用 phase/text/elapsedMs 语义；
 * 音频采集走渲染层 getUserMedia + AudioContext，识别走 Electron 主进程桥。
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
  const captureRef = useRef<DesktopAudioCapture | null>(null);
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

  const handleSamples = useCallback((samples: Float32Array) => {
    if (!acceptingRef.current || phaseRef.current !== 'listening') return;
    const levels = computeVoiceWaveform(samples, 16000);
    if (levels.length) setWaveformState((current) => appendVoiceWaveform(current, levels));
    const sessionId = sessionIdRef.current;
    chainRef.current = chainRef.current.then(async () => {
      if (sessionId !== sessionIdRef.current) return;
      const recognizer = recognizerRef.current;
      if (!recognizer) return;
      const nextText = await recognizer.feed(samples, 16000);
      if (sessionId === sessionIdRef.current) setText(nextText);
    }).catch((cause: unknown) => {
      if (sessionId !== sessionIdRef.current) return;
      sessionIdRef.current += 1;
      acceptingRef.current = false;
      captureRef.current?.stop();
      captureRef.current = null;
      const recognizer = recognizerRef.current;
      recognizerRef.current = null;
      setText('');
      setWaveformState([]);
      setElapsedMs(0);
      setPhase('idle');
      void recognizer?.dispose().catch(() => undefined);
      feedback.alert('语音听写中断', errorMessage(cause));
    });
  }, [setPhase, setText]);

  const cleanupAfterSession = useCallback(async (): Promise<void> => {
    acceptingRef.current = false;
    captureRef.current?.stop();
    captureRef.current = null;
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    if (recognizer) await recognizer.dispose().catch(() => undefined);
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
    captureRef.current?.stop();
    captureRef.current = null;
    setText('');
    setWaveformState([]);
    setElapsedMs(0);
    setPhase('idle');
    cleanupRef.current = (async () => {
      // 等已经在途的 feed 完成，避免 release 与 acceptWaveform 并发。
      await chainRef.current.catch(() => undefined);
      if (recognizer) await recognizer.dispose().catch(() => undefined);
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
      const capture = await startDesktopAudioCapture(handleSamples);
      if (attempt !== attemptRef.current) {
        capture.stop();
        return false;
      }
      captureRef.current = capture;
      const recognizer = await createVoiceRecognizer();
      if (attempt !== attemptRef.current) {
        capture.stop();
        captureRef.current = null;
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
      return true;
    } catch (cause) {
      if (attempt === attemptRef.current) {
        await cleanupAfterSession();
        feedback.alert('无法开始听写', errorMessage(cause));
      }
      return false;
    }
  }, [cleanupAfterSession, ensureReady, handleSamples, setPhase, setText]);

  const stop = useCallback(async (): Promise<void> => {
    if (phaseRef.current !== 'listening') return;
    const sessionId = sessionIdRef.current;
    setPhase('finishing');
    acceptingRef.current = false;
    captureRef.current?.stop();
    captureRef.current = null;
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
    const id = setInterval(() => setElapsedMs(Math.max(0, Date.now() - startedAtRef.current)), 200);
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
