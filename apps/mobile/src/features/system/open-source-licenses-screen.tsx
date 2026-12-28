import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScrollView, Text, View } from 'react-native';
import { colors, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { OPEN_SOURCE_LICENSES } from './open-source-licenses';

export default function OpenSourceLicensesScreen() {
  const router = useRouter();
  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="开源组件协议" />
    <ScrollView contentContainerStyle={[styles.content, isDesktopShell() && desktopFormStyle]} showsVerticalScrollIndicator={false}>
      <Text style={styles.eyebrow}>OPEN SOURCE LICENSES</Text>
      <Text style={styles.title}>开源组件协议</Text>
      <Text style={styles.lead}>仍在使用的开源组件及其许可证。</Text>

      {OPEN_SOURCE_LICENSES.map((group) => (
        <View key={group.license} style={styles.group}>
          <Text style={styles.license}>{group.license}</Text>
          <View style={styles.components}>
            {group.components.map((component) => (
              <View key={component} style={styles.component}>
                <Text style={styles.componentText}>{component}</Text>
              </View>
            ))}
          </View>
          {group.sources?.map((source) => <Text key={source} style={styles.source}>{source}</Text>)}
        </View>
      ))}
    </ScrollView>
  </SafeAreaView>;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  eyebrow: { marginTop: spacing.xl, color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.3 },
  title: { marginTop: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 28 },
  lead: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.body, lineHeight: 23 },
  group: { marginTop: spacing.lg, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  license: { color: colors.ink, fontFamily: typography.display, fontSize: 18, lineHeight: 24 },
  components: { marginTop: spacing.md, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  component: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.sheetSubtle },
  componentText: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: typography.size.meta, lineHeight: 16 },
  source: { marginTop: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, lineHeight: 17 },
}));
