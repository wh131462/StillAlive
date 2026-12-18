import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { colors, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles } from '../theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

interface TabPageHeaderProps {
  action?: ReactNode;
  eyebrow?: string;
  subtitle?: string;
  title: string;
}

export function TabPageHeader({ action, eyebrow, subtitle, title }: TabPageHeaderProps) {
  const desktop = isDesktopShell();
  return (
    <View testID="desktop-page-header" style={[styles.header, desktop && styles.desktopHeader]}>
      <View style={styles.copy}>
        {eyebrow ? <Text style={[styles.eyebrow, desktop && styles.desktopEyebrow]}>{eyebrow}</Text> : null}
        <Text accessibilityRole="header" style={[styles.title, desktop && styles.desktopTitle]}>{title}</Text>
        {desktop ? <View style={[styles.desktopTitleRule, { pointerEvents: 'none' }]} /> : null}
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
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
  desktopHeader: { minHeight: 68, paddingBottom: 14, alignItems: 'flex-end' },
  desktopEyebrow: { fontSize: 10, letterSpacing: 1.7 },
  desktopTitle: { marginTop: 6, fontSize: 30, lineHeight: 36, letterSpacing: 0.8 },
  desktopTitleRule: { width: 26, height: 2, marginTop: 8, borderRadius: 1, backgroundColor: colors.sun },
  desktopAction: { minHeight: 32 },
}));
