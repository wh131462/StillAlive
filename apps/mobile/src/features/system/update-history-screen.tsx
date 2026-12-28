import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { UpdateHistoryEntry, UpdateHistoryPlatform } from '@still-alive/types';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { filterUpdateHistory, getCurrentHistoryPlatform, loadUpdateHistory } from './update-history';

export default function UpdateHistoryScreen() {
  const router = useRouter();
  const [entries, setEntries] = useState<UpdateHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const platform = getCurrentHistoryPlatform();
  const visibleEntries = useMemo(() => filterUpdateHistory(entries, platform), [entries, platform]);

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      setEntries(await loadUpdateHistory(force));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '更新记录加载失败，请稍后重试。');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader
      onBack={() => router.back()}
      right={
        <ToolPageHeaderAction accessibilityLabel="刷新更新记录" disabled={loading || refreshing} onPress={() => void load(true)}>
          {loading || refreshing
            ? <ActivityIndicator color={colors.life} size="small" />
            : <SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={20} tintColor={colors.life} type="hierarchical" />}
        </ToolPageHeaderAction>
      }
      title="更新记录"
    />
    <ScrollView contentContainerStyle={[styles.content, isDesktopShell() && desktopFormStyle]} showsVerticalScrollIndicator={false}>
      <Text style={styles.eyebrow}>RELEASE HISTORY</Text>
      <Text style={styles.title}>更新记录</Text>
      <Text style={styles.lead}>{platform === 'android' ? 'Android 历史版本' : platform === 'desktop' ? '桌面端历史版本' : '全部平台历史版本'}</Text>

      {loading && !entries.length ? <View style={styles.state}><ActivityIndicator color={colors.life} size="small" /></View> : null}
      {error && !entries.length ? (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
            <Text style={styles.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : null}
      {error && entries.length ? <Text style={styles.inlineError}>{error}</Text> : null}
      {!loading && !error && !visibleEntries.length ? <Text style={styles.emptyText}>暂无更新记录</Text> : null}

      {visibleEntries.map((entry) => (
        <View key={entry.tag} style={styles.release}>
          <View style={styles.releaseHeader}>
            <Text style={styles.version}>v{entry.version}</Text>
            <View style={styles.releaseMeta}>
              {platform === null ? <Text style={styles.platform}>{platformLabel(entry.platform)}</Text> : null}
              <Text style={styles.date}>{formatHistoryDate(entry.publishedAt)}</Text>
            </View>
          </View>
          {entry.notes ? <Text style={styles.notes}>{entry.notes}</Text> : null}
        </View>
      ))}
    </ScrollView>
  </SafeAreaView>;
}

function platformLabel(platform: UpdateHistoryPlatform) {
  if (platform === 'android') return 'Android';
  if (platform === 'desktop') return '桌面端';
  return '通用';
}

function formatHistoryDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  eyebrow: { marginTop: spacing.xl, color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.3 },
  title: { marginTop: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 28 },
  lead: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.body, lineHeight: 23 },
  state: { marginTop: spacing.xxl, alignItems: 'center', justifyContent: 'center' },
  errorCard: { marginTop: spacing.xl, padding: spacing.lg, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  errorText: { color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 20, textAlign: 'center' },
  retryButton: { minHeight: 44, marginTop: spacing.md, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  retryText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  inlineError: { marginTop: spacing.lg, color: colors.danger, fontSize: typography.size.caption, lineHeight: 20 },
  emptyText: { marginTop: spacing.xl, color: colors.inkFaint, fontSize: typography.size.caption, textAlign: 'center' },
  release: { marginTop: spacing.lg, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  releaseHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  version: { color: colors.ink, fontFamily: typography.display, fontSize: 19, lineHeight: 25 },
  releaseMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  platform: { paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden', borderRadius: 6, color: colors.life, backgroundColor: colors.lifeLight, fontSize: typography.size.meta, fontWeight: '600' },
  date: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  notes: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 21 },
  pressed: { opacity: 0.76, transform: [{ scale: 0.99 }] },
}));
