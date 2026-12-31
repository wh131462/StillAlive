import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { DesktopUpdateCheckResult, DesktopUpdateDownloadProgress } from '@still-alive/types';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { FeedbackDialog } from '../../shared/components/feedback-dialog';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';

interface DesktopUpdateContextValue {
  checking: boolean;
  check(): void;
}

const DesktopUpdateContext = createContext<DesktopUpdateContextValue | null>(null);

export function useDesktopUpdateCheck(): DesktopUpdateContextValue | null {
  return useContext(DesktopUpdateContext);
}

/** 桌面端更新入口的唯一状态源：关于页手动检查、菜单检查与启动自动检查共用同一个更新信息弹窗。 */
export function DesktopUpdateProvider({ children }: PropsWithChildren) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<DesktopUpdateCheckResult | null>(null);
  const [visible, setVisible] = useState(false);
  const busyRef = useRef(false);

  const check = useCallback(() => {
    if (busyRef.current) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    busyRef.current = true;
    setResult(null);
    setChecking(true);
    setVisible(true);
    void bridge.updater.check().then(
      (next) => {
        setResult(next);
        setVisible(true);
      },
      (cause: unknown) => {
        setResult({
          status: 'error',
          currentVersion: bridge.app.version,
          latestVersion: null,
          releaseNotes: '',
          releaseUrl: null,
          downloadUrl: null,
          message: cause instanceof Error ? cause.message : '检查更新失败',
        });
        setVisible(true);
      },
    ).finally(() => {
      busyRef.current = false;
      setChecking(false);
    });
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const unsubscribeAvailable = bridge.updater.onUpdateAvailable((next) => {
      if (!busyRef.current) {
        setResult(next);
        setVisible(true);
      }
    });
    const unsubscribeMenu = bridge.onMenuAction((action) => {
      if (action === 'check-update') check();
    });
    return () => {
      unsubscribeAvailable();
      unsubscribeMenu();
    };
  }, [check]);

  const dismiss = useCallback(() => {
    if (!busyRef.current) setVisible(false);
  }, []);
  const show = useCallback(() => setVisible(true), []);

  return (
    <DesktopUpdateContext.Provider value={{ checking, check }}>
      {children}
      <DesktopUpdateDialog checking={checking} onDismiss={dismiss} onRetry={check} onShow={show} result={result} visible={visible} />
    </DesktopUpdateContext.Provider>
  );
}

function DesktopUpdateDialog({ checking, onDismiss, onRetry, onShow, result, visible }: {
  checking: boolean;
  onDismiss(): void;
  onRetry(): void;
  onShow(): void;
  result: DesktopUpdateCheckResult | null;
  visible: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const [download, setDownload] = useState<DownloadState>({ status: 'idle' });
  const downloadRunRef = useRef(0);
  const downloadVersionRef = useRef<string | null>(null);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    return bridge.updater.onDownloadProgress((progress) => {
      setDownload((current) => current.status === 'downloading' ? { ...current, ...progress } : current);
    });
  }, []);

  useEffect(() => {
    if (result?.status !== 'available' || !result.latestVersion || downloadVersionRef.current === result.latestVersion) return;
    downloadVersionRef.current = result.latestVersion;
    downloadRunRef.current += 1;
    setDownload({ status: 'idle' });
  }, [result?.latestVersion, result?.status]);

  const startDownload = () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const run = ++downloadRunRef.current;
    setDownload({ status: 'downloading', bytesDownloaded: 0, totalBytes: null });
    void bridge.updater.download().then(
      () => {
        if (downloadRunRef.current !== run) return;
        setDownload({ status: 'downloaded' });
        onShow();
      },
      (cause: unknown) => {
        if (downloadRunRef.current !== run) return;
        setDownload({ status: 'error', message: downloadErrorMessage(cause) });
        onShow();
      },
    );
  };

  const cancelDownload = () => {
    downloadRunRef.current += 1;
    void getDesktopBridge()?.updater.cancelDownload();
    setDownload({ status: 'idle' });
  };

  const dismiss = () => {
    onDismiss();
  };

  const openInstaller = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || opening) return;
    setOpening(true);
    try {
      const opened = await bridge.updater.openDownloaded();
      if (opened) {
        downloadRunRef.current += 1;
        setDownload({ status: 'idle' });
        onDismiss();
      } else feedback.alert('无法打开安装包', '请重新下载更新后再试。');
    } catch (cause) {
      feedback.alert('无法打开安装包', downloadErrorMessage(cause));
    } finally {
      setOpening(false);
    }
  };

  if (!visible) return null;
  if (checking) {
    return (
      <FeedbackDialog onRequestClose={() => undefined}>
        <View style={styles.checkingRow}>
          <ActivityIndicator color={colors.life} size="small" />
          <Text style={styles.checkingText}>正在检查更新…</Text>
        </View>
      </FeedbackDialog>
    );
  }
  if (!result) return null;

  if (result.status === 'available') {
    if (download.status === 'downloading') {
      const fraction = download.totalBytes
        ? Math.min(1, download.bytesDownloaded / download.totalBytes)
        : download.bytesDownloaded === 0 ? 0 : null;
      return (
        <FeedbackDialog onBackdropPress={dismiss} onRequestClose={dismiss}>
          <View style={styles.downloadHeader}>
            <Text style={styles.title}>正在下载更新</Text>
            <Text style={styles.progressPercent}>{fraction === null ? '下载中' : `${Math.round(fraction * 100)}%`}</Text>
          </View>
          <Text style={styles.currentVersion}>版本 {result.latestVersion}</Text>
          <View
            accessibilityLabel="更新下载进度"
            accessibilityRole="progressbar"
            accessibilityValue={fraction === null ? { text: '正在下载' } : { min: 0, max: 100, now: Math.round(fraction * 100) }}
            style={styles.progressTrack}
          >
            <View style={[styles.progressFill, fraction === null ? styles.progressUnknown : { width: `${fraction * 100}%` }]} />
          </View>
          <Text style={styles.progressStats}>{formatDownloadProgress(download)}</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={cancelDownload} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
              <Text style={styles.secondaryButtonText}>取消下载</Text>
            </Pressable>
          </View>
        </FeedbackDialog>
      );
    }
    if (download.status === 'downloaded') {
      return (
        <FeedbackDialog onBackdropPress={dismiss} onRequestClose={dismiss}>
          <View style={styles.badge}>
            <SymbolView name={{ android: 'download_done', ios: 'checkmark.circle', web: 'download_done' }} size={20} tintColor={colors.life} type="hierarchical" />
          </View>
          <Text style={styles.title}>更新已下载</Text>
          <Text style={styles.currentVersion}>版本 {result.latestVersion}</Text>
          <Text style={styles.message}>打开安装包并按系统提示完成更新。</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={opening} onPress={() => void openInstaller()} style={({ pressed }) => [styles.primaryButton, opening && styles.disabled, pressed && styles.pressed]}>
              {opening ? <ActivityIndicator color={colors.onLife} size="small" /> : <Text style={styles.primaryButtonText}>打开安装包</Text>}
            </Pressable>
            <Pressable accessibilityRole="button" disabled={opening} onPress={dismiss} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
              <Text style={styles.secondaryButtonText}>稍后</Text>
            </Pressable>
          </View>
        </FeedbackDialog>
      );
    }
    if (download.status === 'error') {
      return (
        <FeedbackDialog onBackdropPress={dismiss} onRequestClose={dismiss}>
          <View style={[styles.badge, styles.badgeDanger]}>
            <SymbolView name={{ android: 'warning', ios: 'exclamationmark.triangle', web: 'warning' }} size={20} tintColor={colors.danger} type="hierarchical" />
          </View>
          <Text style={styles.title}>下载更新失败</Text>
          <Text style={styles.message}>{download.message}</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={startDownload} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>重试</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={dismiss} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
              <Text style={styles.secondaryButtonText}>关闭</Text>
            </Pressable>
          </View>
        </FeedbackDialog>
      );
    }
    return (
      <FeedbackDialog onBackdropPress={dismiss} onRequestClose={dismiss}>
        <View style={styles.badge}>
          <SymbolView name={{ android: 'system_update', ios: 'arrow.down.circle', web: 'system_update' }} size={20} tintColor={colors.life} type="hierarchical" />
        </View>
        <Text style={styles.title}>发现新版本 {result.latestVersion}</Text>
        <Text style={styles.currentVersion}>当前版本 {result.currentVersion}</Text>
        <ScrollView bounces={false} nestedScrollEnabled persistentScrollbar showsVerticalScrollIndicator style={styles.notesScroll}>
          <Text style={styles.notesText}>{result.releaseNotes || '包含体验优化与稳定性改进。'}</Text>
        </ScrollView>
        <Text style={styles.installHint}>下载完成后打开安装包，按系统提示完成更新。</Text>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={startDownload} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
            <Text style={styles.primaryButtonText}>下载更新</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={dismiss} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
            <Text style={styles.secondaryButtonText}>稍后</Text>
          </Pressable>
        </View>
      </FeedbackDialog>
    );
  }

  const failed = result.status === 'error';
  return (
    <FeedbackDialog onBackdropPress={onDismiss} onRequestClose={onDismiss}>
      <View style={[styles.badge, failed && styles.badgeDanger]}>
        <SymbolView name={failed ? { android: 'warning', ios: 'exclamationmark.triangle', web: 'warning' } : { android: 'check', ios: 'checkmark', web: 'check' }} size={20} tintColor={failed ? colors.danger : colors.life} type="hierarchical" />
      </View>
      <Text style={styles.title}>{failed ? '检查更新失败' : result.message}</Text>
      <Text style={styles.message}>{failed ? result.message : `当前版本 ${result.currentVersion}`}</Text>
      <View style={styles.actions}>
        {failed ? <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>重试</Text></Pressable> : null}
        <Pressable accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [failed ? styles.secondaryButton : styles.primaryButton, pressed && styles.pressed]}>
          <Text style={failed ? styles.secondaryButtonText : styles.primaryButtonText}>{failed ? '关闭' : '知道了'}</Text>
        </Pressable>
      </View>
    </FeedbackDialog>
  );
}

type DownloadState =
  | { status: 'idle' }
  | { status: 'downloading'; bytesDownloaded: number; totalBytes: number | null }
  | { status: 'downloaded' }
  | { status: 'error'; message: string };

function downloadErrorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : '请检查网络后重试。';
}

function formatDownloadProgress(progress: DesktopUpdateDownloadProgress): string {
  const downloaded = formatBytes(progress.bytesDownloaded);
  return progress.totalBytes ? `${downloaded} / ${formatBytes(progress.totalBytes)}` : `已下载 ${downloaded}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${Math.round(bytes)} B`;
  if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

const styles = createThemedStyles(() => ({
  checkingRow: { minHeight: 84, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  checkingText: { color: colors.inkSoft, fontSize: typography.size.caption },
  badge: { width: 32, height: 32, marginBottom: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  badgeDanger: { backgroundColor: colors.dangerLight },
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 17, lineHeight: 23, fontWeight: '600' },
  currentVersion: { marginTop: 4, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  message: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 21 },
  notesScroll: { maxHeight: 240, marginTop: spacing.md },
  notesText: { paddingRight: spacing.xs, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 21 },
  installHint: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.meta, lineHeight: 18 },
  downloadHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  progressPercent: { color: colors.life, fontFamily: typography.mono, fontSize: typography.size.caption, fontWeight: '700', ...TABULAR_NUMS },
  progressTrack: { height: 6, marginTop: spacing.lg, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.sheetSubtle },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: colors.life },
  progressUnknown: { width: '35%', opacity: 0.55 },
  progressStats: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  actions: { marginTop: 18, flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  primaryButton: { minHeight: 34, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '600' },
  secondaryButton: { minHeight: 34, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: colors.sheetSubtle },
  secondaryButtonText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '600' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.68 },
}));
