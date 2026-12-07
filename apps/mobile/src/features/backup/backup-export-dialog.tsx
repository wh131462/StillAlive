import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { colors, spacing, typography } from '@still-alive/tokens';
import { FeedbackDialog } from '../../shared/components/feedback-dialog';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import type { BackupExportProgress } from './local-backup';

export function BackupExportDialog({ onCancel, progress }: { onCancel: () => void; progress: BackupExportProgress | null }) {
  const sampleRef = useRef<{ at: number; bytes: number } | null>(null);
  const [bytesPerSecond, setBytesPerSecond] = useState<number | null>(null);
  const writing = progress?.phase === 'writing';
  useEffect(() => {
    if (!writing || !progress) {
      sampleRef.current = null;
      setBytesPerSecond(null);
      return;
    }
    const now = Date.now();
    const previous = sampleRef.current;
    if (!previous) {
      sampleRef.current = { at: now, bytes: progress.bytesDone };
      return;
    }
    const elapsed = (now - previous.at) / 1000;
    if (elapsed < 0.6) return;
    const delta = progress.bytesDone - previous.bytes;
    if (delta > 0) setBytesPerSecond(delta / elapsed);
    sampleRef.current = { at: now, bytes: progress.bytesDone };
  }, [progress, writing]);
  if (!progress) return null;

  const fraction = progress.phase === 'writing' && progress.bytesTotal > 0
    ? Math.min(1, progress.bytesDone / progress.bytesTotal)
    : progress.phase === 'finalizing' ? 1 : null;
  const percent = fraction === null ? null : Math.round(fraction * 100);
  const remainingSeconds = fraction !== null && fraction < 1 && bytesPerSecond ? (progress.bytesTotal - progress.bytesDone) / bytesPerSecond : null;
  const phaseLabel = progress.phase === 'collecting' ? '正在整理记录' : progress.phase === 'writing' ? '正在打包媒体' : '正在写入清单';
  const bytesLabel = progress.phase === 'collecting'
    ? null
    : progress.phase === 'finalizing'
      ? formatBytes(progress.bytesTotal)
      : `${formatBytes(progress.bytesDone)} / ${formatBytes(progress.bytesTotal)}`;
  const mediaLabel = progress.phase === 'writing' && progress.mediaTotal > 0 ? `${progress.mediaDone}/${progress.mediaTotal} 个媒体` : null;
  const rateText = writing ? (bytesPerSecond ? `${formatBytes(bytesPerSecond)}/秒` : '正在估算剩余时间') : null;
  const remainingText = writing && bytesPerSecond && remainingSeconds !== null ? `剩余约 ${formatDuration(remainingSeconds)}` : null;

  return <FeedbackDialog onRequestClose={() => undefined}>
    <Text style={styles.title}>正在导出备份</Text>
    <View style={styles.heading}>
      <Text style={styles.phase}>{phaseLabel}</Text>
      {percent === null ? null : <Text style={styles.percent}>{percent}%</Text>}
    </View>
    <View accessibilityLabel="导出进度" accessibilityRole="progressbar" accessibilityValue={percent === null ? { text: phaseLabel } : { min: 0, max: 100, now: percent }} style={styles.track}>
      {percent === null ? <View style={[styles.fill, styles.fillUnknown]} /> : <View style={[styles.fill, { width: `${percent}%` }]} />}
    </View>
    {bytesLabel ? (
      <View style={styles.stats}>
        <Text numberOfLines={1} style={styles.meta}>{bytesLabel}</Text>
        {mediaLabel ? <Text numberOfLines={1} style={[styles.meta, styles.metaEnd]}>{mediaLabel}</Text> : null}
      </View>
    ) : null}
    {rateText ? (
      <View style={styles.statsSecondary}>
        <Text numberOfLines={1} style={styles.meta}>{rateText}</Text>
        {remainingText ? <Text numberOfLines={1} style={[styles.meta, styles.metaEnd]}>{remainingText}</Text> : null}
      </View>
    ) : null}
    <Text style={styles.hint}>导出期间请不要锁屏。</Text>
    <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}><Text style={styles.cancelText}>取消导出</Text></Pressable>
  </FeedbackDialog>;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '不到 1 秒';
  if (seconds < 60) return `${Math.ceil(seconds)} 秒`;
  return `${Math.ceil(seconds / 60)} 分钟`;
}

const styles = createThemedStyles(() => ({
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  heading: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  phase: { color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 19 },
  percent: { color: colors.life, fontFamily: typography.mono, fontSize: 16, fontWeight: '700', ...TABULAR_NUMS },
  track: { height: 8, marginTop: spacing.sm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 4, backgroundColor: colors.lifeLight },
  fill: { height: '100%', alignSelf: 'flex-start', borderRadius: 4, backgroundColor: colors.life },
  fillUnknown: { width: '34%', opacity: 0.72 },
  stats: { marginTop: spacing.sm, flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between' },
  statsSecondary: { marginTop: 4, flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between' },
  meta: { flexShrink: 1, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  metaEnd: { textAlign: 'right' },
  hint: { marginTop: spacing.lg, color: colors.inkFaint, fontSize: typography.size.meta },
  cancelButton: { minHeight: 44, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  cancelText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  pressed: { opacity: 0.72 },
}));
