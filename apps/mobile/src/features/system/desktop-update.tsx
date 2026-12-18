import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { DesktopUpdateCheckResult } from '@still-alive/types';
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
  const busyRef = useRef(false);

  const check = useCallback(() => {
    if (busyRef.current) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    busyRef.current = true;
    setResult(null);
    setChecking(true);
    void bridge.updater.check().then(
      (next) => setResult(next),
      (cause: unknown) => setResult({
        status: 'error',
        currentVersion: bridge.app.version,
        latestVersion: null,
        releaseNotes: '',
        releaseUrl: null,
        downloadUrl: null,
        message: cause instanceof Error ? cause.message : '检查更新失败',
      }),
    ).finally(() => {
      busyRef.current = false;
      setChecking(false);
    });
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const unsubscribeAvailable = bridge.updater.onUpdateAvailable((next) => {
      if (!busyRef.current) setResult(next);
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
    if (!busyRef.current) setResult(null);
  }, []);

  return (
    <DesktopUpdateContext.Provider value={{ checking, check }}>
      {children}
      {checking || result ? <DesktopUpdateDialog checking={checking} onDismiss={dismiss} onRetry={check} result={result} /> : null}
    </DesktopUpdateContext.Provider>
  );
}

function DesktopUpdateDialog({ checking, onDismiss, onRetry, result }: {
  checking: boolean;
  onDismiss(): void;
  onRetry(): void;
  result: DesktopUpdateCheckResult | null;
}) {
  const [opening, setOpening] = useState(false);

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
    const openDownload = async () => {
      const bridge = getDesktopBridge();
      if (!bridge || opening) return;
      setOpening(true);
      try {
        const opened = await bridge.updater.openDownload();
        if (opened) onDismiss();
        else feedback.alert('更新链接不可用', '请前往项目的 GitHub Releases 页面手动下载。');
      } catch (cause) {
        feedback.alert('打开下载链接失败', cause instanceof Error ? cause.message : '请稍后重试。');
      } finally {
        setOpening(false);
      }
    };
    const platform = getDesktopBridge()?.app.platform;
    return (
      <FeedbackDialog onBackdropPress={onDismiss} onRequestClose={onDismiss}>
        <View style={styles.badge}>
          <SymbolView name={{ android: 'system_update', ios: 'arrow.down.circle', web: 'system_update' }} size={20} tintColor={colors.life} type="hierarchical" />
        </View>
        <Text style={styles.title}>发现新版本 {result.latestVersion}</Text>
        <Text style={styles.currentVersion}>当前版本 {result.currentVersion}</Text>
        <ScrollView bounces={false} nestedScrollEnabled persistentScrollbar showsVerticalScrollIndicator style={styles.notesScroll}>
          <Text style={styles.notesText}>{result.releaseNotes || '包含体验优化与稳定性改进。'}</Text>
        </ScrollView>
        {platform === 'darwin' ? <Text style={styles.installHint}>当前 macOS 安装包未签名。下载后请按发布页说明允许任何来源，或对应用解除隔离。</Text> : null}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={opening} onPress={() => void openDownload()} style={({ pressed }) => [styles.primaryButton, opening && styles.disabled, pressed && styles.pressed]}>
            {opening ? <ActivityIndicator color={colors.onLife} size="small" /> : <Text style={styles.primaryButtonText}>下载更新</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" disabled={opening} onPress={onDismiss} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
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

const styles = createThemedStyles(() => ({
  checkingRow: { minHeight: 84, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  checkingText: { color: colors.inkSoft, fontSize: typography.size.caption },
  badge: { width: 40, height: 40, marginBottom: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.lifeLight },
  badgeDanger: { backgroundColor: colors.dangerLight },
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 21, lineHeight: 27 },
  currentVersion: { marginTop: 4, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  message: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 21 },
  notesScroll: { maxHeight: 240, marginTop: spacing.md },
  notesText: { paddingRight: spacing.xs, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 21 },
  installHint: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.meta, lineHeight: 18 },
  actions: { marginTop: spacing.lg, gap: spacing.sm },
  primaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 12, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  secondaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 12, backgroundColor: colors.sheetSubtle },
  secondaryButtonText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.68 },
}));
