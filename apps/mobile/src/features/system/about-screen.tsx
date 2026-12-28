import { useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { useEffect, useRef, useState } from 'react';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, floatingShadow, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { AndroidUpdateDialog, type AndroidUpdateNotice } from './android-update-dialog';
import { checkForAndroidUpdate, type AndroidUpdateManifest } from './android-update';
import { getCurrentAppVersion } from './app-version';
import { useDesktopUpdateCheck } from './desktop-update';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

export default function AboutScreen() {
  const router = useRouter();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateManifest, setUpdateManifest] = useState<AndroidUpdateManifest | null>(null);
  const [updateNotice, setUpdateNotice] = useState<AndroidUpdateNotice | null>(null);
  const logoTapCountRef = useRef(0);
  const logoTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const desktopUpdate = useDesktopUpdateCheck();
  const currentVersion = getCurrentAppVersion();
  const checking = desktopUpdate?.checking ?? checkingUpdate;

  useEffect(() => () => {
    if (logoTapTimerRef.current) clearTimeout(logoTapTimerRef.current);
  }, []);

  const handleLogoPress = () => {
    logoTapCountRef.current += 1;
    if (logoTapTimerRef.current) clearTimeout(logoTapTimerRef.current);
    if (logoTapCountRef.current >= 3) {
      logoTapCountRef.current = 0;
      router.push('/debug' as RelativePathString);
      return;
    }
    logoTapTimerRef.current = setTimeout(() => {
      logoTapCountRef.current = 0;
    }, 900);
  };

  const checkUpdate = async () => {
    setUpdateManifest(null);
    setUpdateNotice(null);
    setCheckingUpdate(true);
    try {
      const result = await checkForAndroidUpdate();
      if (result.status === 'not-configured') {
        setUpdateNotice({ title: '更新服务未配置', message: '请先填写 Android 更新清单地址。' });
      } else if (result.status === 'unsupported') {
        setUpdateNotice({ title: '当前平台不支持', message: '应用内更新仅支持 Android 正式安装包。' });
      } else if (result.status === 'current') {
        setUpdateNotice({ title: '已是最新版本', message: `当前版本 v${currentVersion.versionName}。` });
      } else {
        setUpdateManifest(result.manifest);
      }
    } catch (cause) {
      setUpdateNotice({ title: '检查更新失败', message: errorMessage(cause), error: true });
    } finally {
      setCheckingUpdate(false);
    }
  };

  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="关于" />
    <ScrollView contentContainerStyle={[styles.content, isDesktopShell() && desktopFormStyle]} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        <Pressable accessibilityLabel="仍在 Logo，连续点击三次进入开发者模式" accessibilityRole="button" onPress={handleLogoPress} style={({ pressed }) => [styles.logoButton, pressed && styles.pressed]}>
          <Image accessibilityLabel="仍在 Logo" source={require('../../../assets/icon.png')} style={styles.logo} />
        </Pressable>
        <Text style={styles.name}>仍在 Still Alive</Text>
        <Text style={styles.version}>VERSION {currentVersion.versionName}{currentVersion.versionCode !== null ? ` (${currentVersion.versionCode})` : ''}</Text>
        <Text style={styles.tagline}>把日子留下来，也把自己留在时间里。</Text>
      </View>

      <View style={styles.links}>
        <Pressable accessibilityRole="button" disabled={checking} onPress={() => { if (desktopUpdate) desktopUpdate.check(); else void checkUpdate(); }} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><SymbolView name={{ android: 'system_update', ios: 'arrow.down.circle', web: 'system_update' }} size={20} tintColor={colors.life} type="hierarchical" /></View>
          <View style={styles.linkCopy}>
            <Text style={styles.linkText}>{checking ? '正在检查更新…' : '检查更新'}</Text>
            <Text style={styles.linkHint}>{desktopUpdate || Platform.OS === 'android' ? '启动时也会自动检查' : '仅 Android 支持'}</Text>
          </View>
          {checking ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />}
        </Pressable>
        <View style={styles.separator} />
        <Pressable accessibilityRole="button" onPress={() => router.push('/update-history' as RelativePathString)} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><SymbolView name={{ android: 'history', ios: 'clock.arrow.circlepath', web: 'history' }} size={20} tintColor={colors.life} type="hierarchical" /></View>
          <View style={styles.linkCopy}><Text style={styles.linkText}>更新记录</Text></View>
          <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
        </Pressable>
        <View style={styles.separator} />
        <Pressable accessibilityRole="button" onPress={() => router.push('/privacy-policy' as RelativePathString)} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><SymbolView name={{ android: 'shield', ios: 'checkmark.shield', web: 'shield' }} size={20} tintColor={colors.life} type="hierarchical" /></View>
          <View style={styles.linkCopy}><Text style={styles.linkText}>隐私协议</Text></View>
          <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
        </Pressable>
        <View style={styles.separator} />
        <Pressable accessibilityRole="button" onPress={() => router.push('/open-source-licenses' as RelativePathString)} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><SymbolView name={{ android: 'description', ios: 'doc.text', web: 'description' }} size={20} tintColor={colors.life} type="hierarchical" /></View>
          <View style={styles.linkCopy}><Text style={styles.linkText}>开源组件协议</Text></View>
          <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
        </Pressable>
      </View>
    </ScrollView>
    <AndroidUpdateDialog checking={checkingUpdate} manifest={updateManifest} notice={updateNotice} onDismiss={() => { setUpdateManifest(null); setUpdateNotice(null); }} />
  </SafeAreaView>;
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : '请稍后重试。';
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  hero: { alignItems: 'center', paddingVertical: spacing.xl },
  logoButton: { width: 132, height: 132, overflow: 'hidden', borderRadius: 34, backgroundColor: colors.life, ...floatingShadow() },
  logo: { width: '100%', height: '100%' },
  name: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 26 },
  version: { marginTop: spacing.sm, color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.2, ...TABULAR_NUMS },
  tagline: { marginTop: spacing.md, color: colors.inkSoft, fontSize: typography.size.caption },
  links: { marginTop: spacing.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  link: { minHeight: 64, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' },
  linkIcon: { width: 36, height: 36, marginRight: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: colors.lifeLight },
  linkCopy: { flex: 1 },
  linkText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  linkHint: { marginTop: 4, color: colors.inkFaint, fontSize: typography.size.meta },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 64, backgroundColor: colors.line },
  pressed: { opacity: 0.76, transform: [{ scale: 0.97 }] },
}));
