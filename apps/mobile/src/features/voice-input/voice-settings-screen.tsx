import { useCallback, useEffect } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useVoiceModel } from '../../application/voice-input/voice-model-provider';
import { formatDownloadSpeed } from '../../application/voice-input/voice-model-format';
import { VOICE_MODEL } from '../../infrastructure/voice-input/voice-model-meta';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { feedback } from '../../shared/feedback';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';

function formatMegabytes(bytes: number | null): string {
  if (!bytes) return '约 169 MB';
  return `${Math.round(bytes / 1_000_000)} MB`;
}

function formatInstalledAt(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function VoiceSettingsScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const voiceModel = useVoiceModel();
  const { phase, progress, bytesPerSecond, bytes, installedAt, version, error, refresh, download, cancelDownload, deleteModel } = voiceModel;

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const confirmDelete = useCallback(() => {
    feedback.alert('删除语音模型', '删除后再次使用「语音转文字」需要重新下载。已经插入的文字不受影响。', [
      { text: '取消', style: 'cancel' },
      { text: '删除模型', style: 'destructive', onPress: () => void deleteModel() },
    ]);
  }, [deleteModel]);

  const confirmRedownload = useCallback(() => {
    feedback.alert('重新下载语音模型', '将重新下载并替换本地模型；下载期间暂不能开始新的听写，已落字的正文不受影响。', [
      { text: '取消', style: 'cancel' },
      { text: '重新下载', onPress: () => void download() },
    ]);
  }, [download]);

  const isDownloading = phase === 'downloading';
  const isReady = phase === 'ready';
  const isError = phase === 'error';
  const percent = progress === null ? null : Math.round(progress * 100);
  const speedText = formatDownloadSpeed(bytesPerSecond);
  const progressText = percent === null ? (speedText ?? '准备中…') : `${percent}%${speedText ? ` · ${speedText}` : ''}`;
  const installedLabel = formatInstalledAt(installedAt);
  const modelVersion = version ?? VOICE_MODEL.version;
  const statusMeta = isReady
    ? `版本 ${modelVersion} · ${formatMegabytes(bytes)}`
    : phase === 'missing' ? formatMegabytes(bytes) : '';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader onBack={() => router.back()} title="语音转文字" />
      <ScrollView contentContainerStyle={[styles.content, desktop && desktopFormStyle]} showsVerticalScrollIndicator={false}>
        <Text style={styles.modelName}>{VOICE_MODEL.title}</Text>
        <Text style={styles.modelMeta}>480ms chunk · int8</Text>

        <View style={styles.statusBlock}>
          <Text style={styles.statusTitle}>{statusTitle(phase)}</Text>
          {isDownloading ? (
            <>
              <Text style={styles.statusMeta}>{progressText}</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, percent !== null ? { width: `${percent}%` } : null]} />
              </View>
              <View style={styles.progressRow}>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={cancelDownload}>
                  <Text style={styles.textLink}>取消下载</Text>
                </Pressable>
              </View>
            </>
          ) : statusMeta ? <Text style={styles.statusMeta}>{statusMeta}</Text> : null}
        </View>

        {error && !isDownloading ? <Text style={styles.errorText}>{error}</Text> : null}

        {!isDownloading && !isReady ? (
          <Pressable accessibilityRole="button" onPress={() => void download()} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
            <Text style={styles.primaryButtonText}>{isError ? '重试下载' : '下载模型'}</Text>
          </Pressable>
        ) : null}

        {isReady ? (
          <>
            {installedLabel ? <Text style={styles.installedNote}>安装于 {installedLabel}</Text> : null}
            <View style={styles.actionRow}>
              <Pressable accessibilityRole="button" onPress={confirmRedownload} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                <Text style={styles.secondaryButtonText}>重新下载</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={confirmDelete} style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}>
                <Text style={styles.deleteButtonText}>删除模型</Text>
              </Pressable>
            </View>
          </>
        ) : null}

        <Text style={styles.privacyNote}>仅在本机识别，录音不上传、不保存。</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function statusTitle(phase: string): string {
  if (phase === 'ready') return '模型已就绪';
  if (phase === 'missing') return '模型未下载';
  if (phase === 'downloading') return '正在下载语音模型';
  if (phase === 'error') return '下载失败';
  if (phase === 'loading') return '正在检查本地模型';
  return '当前平台不支持语音转文字';
}

const styles = createThemedStyles(() => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  modelName: { marginTop: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 26 },
  modelMeta: { marginTop: 6, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 0.4 },
  statusBlock: { marginTop: spacing.xl, paddingTop: spacing.lg, borderTopWidth: 1, borderTopColor: colors.line },
  statusTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  statusMeta: { marginTop: spacing.xs, color: colors.inkSoft, fontSize: typography.size.body, lineHeight: 22, ...TABULAR_NUMS },
  progressTrack: { height: 5, marginTop: spacing.md, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.line },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: colors.life },
  progressRow: { marginTop: spacing.sm, flexDirection: 'row', justifyContent: 'flex-end' },
  textLink: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  errorText: { marginTop: spacing.sm, color: colors.danger, fontSize: typography.size.caption, lineHeight: 18 },
  primaryButton: { minHeight: 48, marginTop: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: typography.size.label, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  secondaryButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: radius.md, backgroundColor: colors.lifeLight },
  secondaryButtonText: { color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '700' },
  deleteButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.sheet },
  deleteButtonText: { color: colors.danger, fontSize: typography.size.caption, fontWeight: '700' },
  installedNote: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.caption, ...TABULAR_NUMS },
  privacyNote: { marginTop: spacing.xxl, color: colors.inkFaint, fontSize: typography.size.caption, lineHeight: 19 },
  pressed: { opacity: 0.7 },
}));
