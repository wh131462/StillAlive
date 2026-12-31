import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { colors, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles } from '../theme/app-theme';
import { DESKTOP_HEADER_HEIGHT, DESKTOP_WINDOW_CONTROLS_WIDTH } from '../theme/desktop-layout';
import { getDesktopBridge, isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

interface TabPageHeaderProps {
  action?: ReactNode;
  eyebrow?: string;
  subtitle?: string;
  title: string;
}

export function TabPageHeader({ action, eyebrow, subtitle, title }: TabPageHeaderProps) {
  const desktop = isDesktopShell();
  const platform = desktop ? (getDesktopBridge()?.app.platform ?? '') : '';
  const reserveWindowControls = platform === 'win32' || platform === 'linux';
  return (
    <View
      testID="desktop-page-header"
      style={[
        styles.header,
        desktop && styles.desktopHeader,
        desktop && reserveWindowControls && styles.desktopHeaderWindowControls,
      ]}
    >
      <View style={[styles.copy, desktop && styles.desktopCopy]}>
        {!desktop && eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <Text accessibilityRole="header" numberOfLines={desktop ? 1 : undefined} style={[styles.title, desktop && styles.desktopTitle]}>{title}</Text>
        {subtitle ? <Text numberOfLines={desktop ? 1 : undefined} style={[styles.subtitle, desktop && styles.desktopSubtitle]}>{subtitle}</Text> : null}
      </View>
      {action ? <View style={[styles.action, desktop && styles.desktopAction]}>{action}</View> : null}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  header: { minHeight: 82, paddingBottom: 16, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  copy: { flex: 1, paddingRight: spacing.md },
  eyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.5 },
  title: { marginTop: 4, color: colors.ink, fontFamily: typography.display, fontSize: 30, lineHeight: 38 },
  subtitle: { marginTop: 4, color: colors.inkSoft, fontSize: 12, lineHeight: 18 },
  action: { minHeight: 44, marginLeft: spacing.sm, alignItems: 'flex-end', justifyContent: 'flex-start' },
  desktopHeader: {
    height: DESKTOP_HEADER_HEIGHT,
    minHeight: DESKTOP_HEADER_HEIGHT,
    paddingHorizontal: 24,
    paddingBottom: 0,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.paper,
    flexShrink: 0,
  },
  desktopHeaderWindowControls: { paddingRight: 24 + DESKTOP_WINDOW_CONTROLS_WIDTH },
  desktopCopy: { minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  desktopTitle: { marginTop: 0, fontSize: 18, lineHeight: 24, fontWeight: '600', flexShrink: 0 },
  desktopSubtitle: { marginTop: 0, color: colors.inkFaint, fontSize: 12, lineHeight: 18, flexShrink: 1 },
  desktopAction: { minHeight: 30, marginLeft: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 6 },
}));
