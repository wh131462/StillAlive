import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS } from '../theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

// 桌面端左侧栏直达的一级页面，页面头部不再重复显示返回箭头。
const DESKTOP_PRIMARY_ROUTES = ['/', '/time', '/people', '/data', '/ai', '/person/albums', '/music-box', '/bookshelf', '/ledger', '/vault', '/lan-sync', '/settings'];

interface ToolPageHeaderProps {
  backAccessibilityLabel?: string;
  backLabel?: string;
  backDisabled?: boolean;
  leading?: ReactNode;
  onBack(): void;
  right?: ReactNode;
  showBackOnDesktop?: boolean;
  subtitle?: string;
  title: string;
}

interface ToolPageHeaderActionProps {
  accessibilityLabel: string;
  active?: boolean;
  children: ReactNode;
  disabled?: boolean;
  onPress(): void;
}

interface ToolPageHeaderTextActionProps {
  accessibilityLabel?: string;
  disabled?: boolean;
  emphasized?: boolean;
  label: string;
  onPress(): void;
}

interface ToolPageOverviewProps {
  eyebrow: string;
  icon: ReactNode;
  subtitle?: string;
  title: string;
  trailing?: ReactNode;
}

export function ToolPageHeader({ backAccessibilityLabel = '返回', backDisabled = false, backLabel, leading, onBack, right, showBackOnDesktop = false, subtitle, title }: ToolPageHeaderProps) {
  const desktop = isDesktopShell();
  const pathname = usePathname();
  // 桌面端只有侧栏一级页面隐藏返回箭头；二级页面（书单、歌单、设置子页等）必须可返回。
  const showBack = !desktop || Boolean(backLabel) || showBackOnDesktop || !DESKTOP_PRIMARY_ROUTES.includes(pathname);
  const desktopPrimary = desktop && !showBack;
  return (
    <View testID="desktop-page-header" style={[styles.header, desktop && styles.desktopHeader]}>
      {showBack ? <View style={[styles.headerSide, desktop && styles.desktopHeaderSide]}>
        <Pressable accessibilityLabel={backAccessibilityLabel} accessibilityRole="button" disabled={backDisabled} onPress={onBack} style={({ pressed }) => [backLabel ? styles.headerTextButton : styles.headerButton, desktop && (backLabel ? styles.desktopHeaderTextButton : styles.desktopHeaderButton), backDisabled && styles.disabled, pressed && styles.pressed]}>
          {backLabel ? <Text numberOfLines={1} style={styles.headerText}>{backLabel}</Text> : <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={desktop ? 18 : 22} tintColor={colors.inkSoft} type="hierarchical" />}
        </Pressable>
      </View> : null}
      {leading ? <View style={styles.headerLeading} testID="desktop-page-header-leading">{leading}</View> : null}
      <View style={[styles.headerCopy, desktop && styles.desktopHeaderCopy]}>{desktopPrimary ? <View style={[styles.desktopHeaderAccent, { pointerEvents: 'none' }]} /> : null}<Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, desktop && styles.desktopHeaderTitle, desktopPrimary && styles.desktopHeaderTitlePrimary]}>{title}</Text>{subtitle ? <Text numberOfLines={1} style={[styles.headerSubtitle, desktop && styles.desktopHeaderSubtitle]}>{subtitle}</Text> : null}</View>
      <View style={[styles.headerRight, desktop && styles.desktopHeaderRight]}>{right}</View>
    </View>
  );
}

export function ToolPageHeaderAction({ accessibilityLabel, active = false, children, disabled = false, onPress }: ToolPageHeaderActionProps) {
  const desktop = isDesktopShell();
  return (
    <Pressable accessibilityLabel={accessibilityLabel} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.headerButton, active && styles.headerButtonActive, desktop && styles.desktopHeaderButton, disabled && styles.disabled, pressed && styles.pressed]}>
      {children}
    </Pressable>
  );
}

export function ToolPageHeaderTextAction({ accessibilityLabel, disabled = false, emphasized = false, label, onPress }: ToolPageHeaderTextActionProps) {
  const desktop = isDesktopShell();
  return (
    <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.headerTextButton, emphasized && styles.headerTextButtonEmphasized, desktop && styles.desktopHeaderTextButton, emphasized && desktop && styles.desktopHeaderTextButtonEmphasized, disabled && styles.disabled, pressed && styles.pressed]}>
      <Text numberOfLines={1} style={[styles.headerText, emphasized && styles.headerTextEmphasized]}>{label}</Text>
    </Pressable>
  );
}

export function ToolPageOverview({ eyebrow, icon, subtitle, title, trailing }: ToolPageOverviewProps) {
  return (
    <View style={styles.overview}>
      <View style={[styles.overviewIcon, { pointerEvents: 'none' }]}>{icon}</View>
      <View style={styles.overviewCopy}>
        <Text style={styles.overviewEyebrow}>{eyebrow}</Text>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.overviewTitle}>{title}</Text>
        {subtitle ? <Text numberOfLines={2} style={styles.overviewSubtitle}>{subtitle}</Text> : null}
      </View>
      {trailing ? <View style={styles.overviewTrailing}>{trailing}</View> : null}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  header: { minHeight: 56, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.line },
  headerSide: { width: 88, alignItems: 'flex-start' },
  headerLeading: { marginRight: 4 },
  headerRight: { width: 88, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  headerButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  headerButtonActive: { backgroundColor: colors.lifeLight },
  headerCopy: { minWidth: 0, flex: 1, alignItems: 'center' },
  headerTitle: { maxWidth: '100%', color: colors.ink, fontFamily: typography.display, fontSize: 18, textAlign: 'center' },
  headerSubtitle: { maxWidth: '100%', marginTop: 2, color: colors.inkFaint, fontSize: 11, textAlign: 'center', ...TABULAR_NUMS },
  headerTextButton: { minWidth: 44, maxWidth: 88, height: 44, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  headerTextButtonEmphasized: { minWidth: 68, height: 44, backgroundColor: colors.life },
  headerText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '800' },
  headerTextEmphasized: { color: colors.onLife },
  desktopHeader: { minHeight: 50, paddingHorizontal: 24 },
  desktopHeaderSide: { width: 'auto', marginRight: 4 },
  desktopHeaderCopy: { minWidth: 0, flex: 1, alignItems: 'flex-start' },
  desktopHeaderAccent: { width: 18, height: 2, marginBottom: 4, borderRadius: 1, backgroundColor: colors.sun },
  desktopHeaderTitle: { maxWidth: '100%', fontSize: 19, lineHeight: 25, textAlign: 'left' },
  desktopHeaderTitlePrimary: { fontSize: 24, lineHeight: 30, letterSpacing: 0.5 },
  desktopHeaderSubtitle: { maxWidth: '100%', textAlign: 'left' },
  desktopHeaderRight: { width: 'auto', marginLeft: 'auto' },
  desktopHeaderButton: { width: 30, height: 30, borderRadius: 10 },
  desktopHeaderTextButton: { minWidth: 32, maxWidth: 160, height: 30, paddingHorizontal: 12, borderRadius: 999 },
  desktopHeaderTextButtonEmphasized: { minWidth: 56 },
  overview: { minHeight: 108, padding: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, backgroundColor: colors.sheet },
  overviewIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 10, backgroundColor: colors.lifeLight },
  overviewCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md },
  overviewEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.1 },
  overviewTitle: { marginTop: 4, color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  overviewSubtitle: { marginTop: 5, color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS },
  overviewTrailing: { marginLeft: spacing.sm },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.62 },
}));
