import type { PropsWithChildren, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '@still-alive/tokens';
import { createThemedStyles } from '../../shared/theme/app-theme';

interface DesktopSplitPaneProps extends PropsWithChildren {
  sidebar: ReactNode;
}

/** 桌面端的列表 / 详情并排容器。 */
export function DesktopSplitPane({ children, sidebar }: DesktopSplitPaneProps) {
  return (
    <View style={styles.root}>
      <View style={styles.sidebar}>{sidebar}</View>
      <View style={styles.main}>{children}</View>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', minHeight: 0, backgroundColor: colors.paper },
  sidebar: { flexShrink: 0, minHeight: 0 },
  main: { flex: 1, minWidth: 0, minHeight: 0 }
}));
