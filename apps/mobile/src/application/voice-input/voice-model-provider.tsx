import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { writePersistentError } from '../../infrastructure/platform/persistent-log';
import { deleteVoiceModel, downloadVoiceModel, getVoiceModelStatus } from '../../infrastructure/voice-input/voice-model';
import { VOICE_MODEL, VoiceModelDownloadCancelledError } from '../../infrastructure/voice-input/voice-model-meta';
import { formatDownloadSpeed } from './voice-model-format';

export type VoiceModelPhase = 'loading' | 'unsupported' | 'missing' | 'downloading' | 'ready' | 'error';

export interface VoiceModelContextValue {
  phase: VoiceModelPhase;
  progress: number | null;
  bytesPerSecond: number | null;
  bytes: number | null;
  installedAt: string | null;
  version: string | null;
  error: string | null;
  refresh(): Promise<VoiceModelPhase>;
  /** 在需要听写时调用：模型就绪返回 true；否则弹出下载说明，用户完成下载后返回 true。 */
  ensureReady(): Promise<boolean>;
  download(): Promise<boolean>;
  cancelDownload(): void;
  deleteModel(): Promise<void>;
}

const VoiceModelContext = createContext<VoiceModelContextValue | null>(null);


export function VoiceModelProvider({ children }: PropsWithChildren) {
  const supported = Platform.OS !== 'web' || isDesktopShell();
  const [phase, setPhase] = useState<VoiceModelPhase>(supported ? 'loading' : 'unsupported');
  const [progress, setProgress] = useState<number | null>(null);
  const [bytesPerSecond, setBytesPerSecond] = useState<number | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [installedAt, setInstalledAt] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const downloadingRef = useRef(false);
  const speedSampleRef = useRef<{ at: number; bytes: number; value: number | null }>({ at: 0, bytes: 0, value: null });
  const sheetResolveRef = useRef<((ready: boolean) => void) | null>(null);
  const phaseRef = useRef<VoiceModelPhase>(phase);
  phaseRef.current = phase;

  const applyStatus = useCallback((status: Awaited<ReturnType<typeof getVoiceModelStatus>>): VoiceModelPhase => {
    setBytesPerSecond(null);
    setBytes(status.bytes);
    setInstalledAt(status.installedAt);
    setVersion(status.version);
    const next: VoiceModelPhase = status.ready ? 'ready' : 'missing';
    setPhase((current) => (current === 'downloading' ? current : next));
    return next;
  }, []);

  const refresh = useCallback(async (): Promise<VoiceModelPhase> => {
    if (!supported) return 'unsupported';
    if (phaseRef.current === 'downloading') return 'downloading';
    try {
      const status = await getVoiceModelStatus();
      setError(null);
      return applyStatus(status);
    } catch (cause) {
      writePersistentError('voice.model.refresh.failed', cause);
      setPhase('error');
      setError(cause instanceof Error ? cause.message : '无法读取本地语音模型状态');
      return 'error';
    }
  }, [applyStatus, supported]);

  useEffect(() => {
    if (supported) void refresh();
  }, [refresh, supported]);

  const finishWaiting = useCallback((ready: boolean) => {
    const resolve = sheetResolveRef.current;
    sheetResolveRef.current = null;
    resolve?.(ready);
  }, []);

  const closeSheet = useCallback(() => {
    // 收起说明层不取消下载：下载由 provider 持有，进度会继续回显在语音按钮与设置页。
    setSheetOpen(false);
    finishWaiting(false);
  }, [finishWaiting]);

  const ensureReady = useCallback(async (): Promise<boolean> => {
    if (!supported) return false;
    const current = await refresh();
    if (current === 'ready') return true;
    if (current === 'unsupported') return false;
    return new Promise<boolean>((resolve) => {
      sheetResolveRef.current?.(false);
      sheetResolveRef.current = resolve;
      setSheetOpen(true);
    });
  }, [refresh, supported]);

  const download = useCallback(async (): Promise<boolean> => {
    if (!supported || downloadingRef.current || phaseRef.current === 'downloading') return false;
    downloadingRef.current = true;
    setError(null);
    setPhase('downloading');
    // 选源/测速完成前不显示 0%，避免像卡住；首个真实进度回调后开始显示百分比。
    setProgress(null);
    setBytesPerSecond(null);
    speedSampleRef.current = { at: 0, bytes: 0, value: null };
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await downloadVoiceModel({
        signal: controller.signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          setProgress(totalBytes && totalBytes > 0 ? Math.min(1, bytesWritten / totalBytes) : null);
          const now = Date.now();
          const sample = speedSampleRef.current;
          if (sample.at === 0 || bytesWritten < sample.bytes) {
            speedSampleRef.current = { at: now, bytes: bytesWritten, value: sample.value };
            return;
          }
          const elapsed = now - sample.at;
          if (elapsed >= 400) {
            const instant = ((bytesWritten - sample.bytes) * 1000) / elapsed;
            const smoothed = sample.value === null ? instant : sample.value * 0.55 + instant * 0.45;
            speedSampleRef.current = { at: now, bytes: bytesWritten, value: smoothed };
            setBytesPerSecond(smoothed);
          }
        },
      });
      const status = await getVoiceModelStatus();
      setBytes(status.bytes);
      setInstalledAt(status.installedAt);
      setVersion(status.version);
      setProgress(null);
      if (status.ready) {
        setPhase('ready');
        setSheetOpen(false);
        finishWaiting(true);
        return true;
      }
      setPhase('missing');
      setError('模型文件不完整，请重试');
      return false;
    } catch (cause) {
      setProgress(null);
      // 重新下载/更新失败或取消时，旧模型在最终替换前不会被删掉；恢复它的就绪状态。
      let previous: Awaited<ReturnType<typeof getVoiceModelStatus>> | null = null;
      try { previous = await getVoiceModelStatus(); } catch { /* 保持下面的错误态 */ }
      if (previous?.ready) {
        setBytes(previous.bytes);
        setInstalledAt(previous.installedAt);
        setVersion(previous.version);
      }
      if (cause instanceof VoiceModelDownloadCancelledError || controller.signal.aborted) {
        setPhase(previous?.ready ? 'ready' : 'missing');
        finishWaiting(false);
        return false;
      }
      writePersistentError('voice.model.download.ui.failed', cause);
      const message = cause instanceof Error ? cause.message : '下载失败，请重试';
      if (previous?.ready) {
        setPhase('ready');
        setError(`更新失败，已保留原模型：${message}`);
        finishWaiting(false);
        return false;
      }
      setPhase('error');
      setError(message);
      return false;
    } finally {
      downloadingRef.current = false;
      setBytesPerSecond(null);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [finishWaiting, supported]);

  const cancelDownload = useCallback(() => {
    if (phaseRef.current === 'downloading') abortRef.current?.abort();
    setBytesPerSecond(null);
    setSheetOpen(false);
    finishWaiting(false);
  }, [finishWaiting]);

  const deleteModel = useCallback(async (): Promise<void> => {
    try {
      await deleteVoiceModel();
      setBytesPerSecond(null);
      setBytes(0);
      setInstalledAt(null);
      setVersion(null);
      setError(null);
      setPhase('missing');
      setProgress(null);
    } catch (cause) {
      writePersistentError('voice.model.delete.failed', cause);
      setError(cause instanceof Error ? cause.message : '删除语音模型失败');
      setPhase('error');
    }
  }, []);

  const value = useMemo<VoiceModelContextValue>(() => ({
    phase,
    progress,
    bytesPerSecond,
    bytes,
    installedAt,
    version,
    error,
    refresh,
    ensureReady,
    download,
    cancelDownload,
    deleteModel,
  }), [bytes, bytesPerSecond, cancelDownload, deleteModel, download, ensureReady, error, installedAt, phase, progress, refresh, version]);

  return (
    <VoiceModelContext.Provider value={value}>
      {children}
      <VoiceModelSheet
        open={sheetOpen}
        phase={phase}
        progress={progress}
        bytesPerSecond={bytesPerSecond}
        bytes={bytes}
        error={error}
        onClose={closeSheet}
        onCancelDownload={cancelDownload}
        onDownload={() => void download()}
      />
    </VoiceModelContext.Provider>
  );
}

export function useVoiceModel(): VoiceModelContextValue {
  const context = useContext(VoiceModelContext);
  if (!context) throw new Error('useVoiceModel must be used inside VoiceModelProvider');
  return context;
}

function formatMegabytes(bytes: number | null): string | null {
  if (!bytes) return null;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

interface VoiceModelSheetProps {
  open: boolean;
  phase: VoiceModelPhase;
  progress: number | null;
  bytesPerSecond: number | null;
  bytes: number | null;
  error: string | null;
  onClose(): void;
  onCancelDownload(): void;
  onDownload(): void;
}

function VoiceModelSheet({ open, phase, progress, bytesPerSecond, bytes, error, onClose, onCancelDownload, onDownload }: VoiceModelSheetProps) {
  const downloading = phase === 'downloading';
  const percent = progress === null ? null : Math.round(progress * 100);
  const speedText = formatDownloadSpeed(bytesPerSecond);
  const sizeText = formatMegabytes(bytes) ?? formatMegabytes(VOICE_MODEL.totalBytes) ?? '约 169 MB';

  return (
    <DraggableBottomSheet accessibilityLabel="下载语音模型" keyboardAvoiding onClose={onClose} open={open} sheetStyle={styles.sheet}>
      <View style={styles.sheetBody}>
        <Text style={styles.sheetTitle}>下载语音模型</Text>
        <Text style={styles.sheetCopy}>{VOICE_MODEL.title} · 480ms · {sizeText}。仅在本机识别，录音不上传、不保存。</Text>
        {downloading ? (
          <View style={styles.progressBlock}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, percent === null ? styles.progressIndeterminate : { width: `${percent}%` }]} />
            </View>
            <View style={styles.progressRow}>
              <Text style={styles.progressText}>{percent === null ? '正在下载…' : `正在下载 ${percent}%`}{speedText ? ` · ${speedText}` : ''}</Text>
              <Pressable accessibilityRole="button" onPress={onCancelDownload} hitSlop={8}><Text style={styles.cancelDownloadText}>取消下载</Text></Pressable>
            </View>
            <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.backgroundButton, pressed && styles.pressed]}>
              <Text style={styles.backgroundButtonText}>收起，后台下载</Text>
            </Pressable>
          </View>
        ) : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {!downloading ? (
          <Pressable accessibilityRole="button" onPress={onDownload} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
            <Text style={styles.primaryButtonText}>{phase === 'error' ? '重试下载' : '下载并开始听写'}</Text>
          </Pressable>
        ) : null}
        {!downloading ? (
          <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
            <Text style={styles.secondaryButtonText}>暂不</Text>
          </Pressable>
        ) : null}
      </View>
    </DraggableBottomSheet>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  sheet: { paddingBottom: spacing.xl },
  sheetBody: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, gap: spacing.md },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 24 },
  sheetCopy: { color: colors.inkSoft, fontSize: typography.size.body, lineHeight: 22 },
  progressBlock: { gap: spacing.xs },
  progressTrack: { height: 4, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.line },
  progressFill: { height: '100%', borderRadius: 2, backgroundColor: colors.life },
  progressIndeterminate: { width: '35%' },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressText: { color: colors.inkSoft, fontSize: typography.size.caption },
  cancelDownloadText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  backgroundButton: { alignSelf: 'flex-start', minHeight: 30, justifyContent: 'center', paddingHorizontal: 2 },
  backgroundButtonText: { color: colors.inkFaint, fontSize: typography.size.caption },
  errorText: { color: colors.danger, fontSize: typography.size.caption, lineHeight: 18 },
  primaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: typography.size.label, fontWeight: '700' },
  secondaryButton: { minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  secondaryButtonText: { color: colors.inkFaint, fontSize: typography.size.caption },
  pressed: { opacity: 0.72 },
}));

