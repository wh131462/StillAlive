import { ActivityIndicator, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { colors, spacing, typography } from '@still-alive/tokens';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { feedback } from '../../shared/feedback';

interface AiResultSheetProps {
  open: boolean;
  loading: boolean;
  title: string;
  hint?: string;
  text: string;
  error: string | null;
  actionLabel?: string;
  onAction?(): void;
  onClose(): void;
}

/** 统一的 AI 结果预览：加载、错误、结果与采纳动作都在同一个底部面板里。 */
export function AiResultSheet({ actionLabel, error, hint, loading, onAction, onClose, open, text, title }: AiResultSheetProps) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sheetPaddingBottom = Math.max(spacing.xl, insets.bottom + spacing.md);
  const sheetMaxHeight = Math.max(340, Math.round(windowHeight * 0.86));
  const textScrollMaxHeight = Math.max(160, sheetMaxHeight - sheetPaddingBottom - 200);
  const copyDisabled = loading || Boolean(error) || !text.trim();
  return <DraggableBottomSheet accessibilityLabel={title} onClose={onClose} open={open} sheetStyle={[styles.sheet, { maxHeight: sheetMaxHeight, paddingBottom: sheetPaddingBottom }]}>
    <View style={styles.header}><Text style={styles.title}>{title}</Text>{hint ? <Text style={styles.hint}>{hint}</Text> : null}</View>
    <View style={styles.body}>
      {loading ? <View style={styles.loadingRow}><ActivityIndicator color={colors.life} size="small" /><Text style={styles.loadingText}>正在生成…</Text></View>
        : error ? <Text style={styles.error}>{error}</Text>
          : <ScrollView alwaysBounceVertical contentContainerStyle={styles.textContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled persistentScrollbar showsVerticalScrollIndicator style={[styles.textScroll, { maxHeight: textScrollMaxHeight }]}><Text style={styles.text}>{text}</Text></ScrollView>}
    </View>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}><Text style={styles.secondaryText}>关闭</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={copyDisabled} onPress={() => { void Clipboard.setStringAsync(text); feedback.notice('已复制'); }} style={({ pressed }) => [styles.secondary, copyDisabled && styles.disabled, pressed && styles.pressed]}><Text style={styles.secondaryText}>复制</Text></Pressable>
      {actionLabel && onAction && !loading && !error ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}><Text style={styles.primaryText}>{actionLabel}</Text></Pressable> : null}
    </View>
  </DraggableBottomSheet>;
}

const styles = createThemedStyles(() => ({
  sheet: { maxHeight: '86%', paddingBottom: spacing.xl },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 22 },
  hint: { marginTop: 5, color: colors.inkFaint, fontSize: typography.size.meta, lineHeight: 17 },
  body: { minHeight: 0, marginTop: spacing.md, marginHorizontal: spacing.lg, flexShrink: 1 },
  loadingRow: { minHeight: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  loadingText: { color: colors.inkFaint, fontSize: typography.size.meta },
  error: { padding: spacing.md, color: colors.danger, fontSize: typography.size.body, lineHeight: 22, borderRadius: 12, backgroundColor: colors.dangerLight },
  textScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  textContent: { padding: spacing.md },
  text: { color: colors.ink, fontFamily: typography.body, fontSize: 15, lineHeight: 24 },
  actions: { marginTop: spacing.md, paddingHorizontal: spacing.lg, flexDirection: 'row', gap: spacing.sm },
  primary: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  primaryText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '800' },
  secondary: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle },
  secondaryText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
}));
