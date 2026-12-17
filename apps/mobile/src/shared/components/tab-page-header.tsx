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
    <View style={[styles.header, desktop && styles.desktopHeader]}>
      <View style={styles.copy}>
        {eyebrow && !desktop ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <Text style={[styles.title, desktop && styles.desktopTitle]}>{title}</Text>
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
  desktopHeader: { minHeight: 48, paddingBottom: 8 },
  desktopTitle: { fontSize: 22, lineHeight: 28 },
  desktopAction: { minHeight: 32 },
}));
