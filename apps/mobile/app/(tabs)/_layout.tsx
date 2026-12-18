import { useRef } from 'react';
import { Slot, Tabs, usePathname, useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { MaterialSymbols_400Regular } from '@expo-google-fonts/material-symbols/400Regular';
import { FontDisplay, useFonts } from 'expo-font';
import { Animated, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { colors, typography } from '@still-alive/tokens';
import { useAppState } from '../../src/application/state/app-state';
import { useAi } from '../../src/application/ai/ai-provider';
import { applyColorTheme, createThemedStyles, withAlpha } from '../../src/shared/theme/app-theme';
import { haptic } from '../../src/shared/haptics';
import { isDesktopShell } from '../../src/infrastructure/platform/desktop/desktop-bridge';

const BAR_HEIGHT = 62;
const TAB_ROW_TOP = 6;
const AI_SIZE = 48;
const AI_RADIUS = AI_SIZE / 2;
/** 球心低于栏顶的距离，确保上沿凸出不超过 9px。 */
const AI_SEAT = 15;
/** 凹槽比球大的那圈缝隙，保证球与弧线始终不相接。 */
const AI_GAP = 5;
const AI_SOCKET_RADIUS = AI_RADIUS + AI_GAP;
/** 两端反向圆角在栏顶方向多出来的宽度。 */
const AI_FILLET_WIDTH = 10;
const AI_TOP_HALF = AI_SOCKET_RADIUS + AI_FILLET_WIDTH;
const AI_DOCK_HEIGHT = 48;

/** 标签栏顶部为 AI 球留出的凹槽：中段是与球同心的半圆，两端用反向圆角接回栏顶。 */
function dockedBarPath(width: number, bottom: number): string {
  const cx = width / 2;
  return [
    `M0 0`,
    `H${cx - AI_TOP_HALF}`,
    `Q${cx - AI_SOCKET_RADIUS} 0 ${cx - AI_SOCKET_RADIUS} ${AI_SEAT}`,
    `A${AI_SOCKET_RADIUS} ${AI_SOCKET_RADIUS} 0 0 0 ${cx + AI_SOCKET_RADIUS} ${AI_SEAT}`,
    `Q${cx + AI_SOCKET_RADIUS} 0 ${cx + AI_TOP_HALF} 0`,
    `H${width}`,
    `V${bottom}`,
    'H0',
    'Z',
  ].join(' ');
}

function dockedTopPath(width: number): string {
  const cx = width / 2;
  return [
    `M0 0`,
    `H${cx - AI_TOP_HALF}`,
    `Q${cx - AI_SOCKET_RADIUS} 0 ${cx - AI_SOCKET_RADIUS} ${AI_SEAT}`,
    `A${AI_SOCKET_RADIUS} ${AI_SOCKET_RADIUS} 0 0 0 ${cx + AI_SOCKET_RADIUS} ${AI_SEAT}`,
    `Q${cx + AI_SOCKET_RADIUS} 0 ${cx + AI_TOP_HALF} 0`,
    `H${width}`,
  ].join(' ');
}

function flatBarPath(width: number, bottom: number): string {
  return `M0 0 H${width} V${bottom} H0 Z`;
}

const TAB_ITEMS = [
  { key: 'space', href: '/', label: '空间', glyph: '\uf426' },
  { key: 'calendar', href: '/time', label: '日历', glyph: '\uebcc' },
  { key: 'people', href: '/people', label: '人物', glyph: '\ue7ef' },
  { key: 'profile', href: '/data', label: '我的', glyph: '\ue853' },
] as const;

export default function TabsLayout() {
  return isDesktopShell() ? <Slot /> : <MobileTabsLayout />;
}

function MobileTabsLayout() {
  const [fontsLoaded] = useFonts({
    MaterialSymbols_400Regular: { uri: MaterialSymbols_400Regular, display: FontDisplay.BLOCK }
  });
  const { preferences } = useAppState();
  applyColorTheme(preferences.appearanceTheme);
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.paper } }}
      tabBar={() => <AppTabBar fontsLoaded={fontsLoaded} />}
    >
      <Tabs.Screen name="index" options={{ title: '空间' }} />
      <Tabs.Screen name="time" options={{ title: '日历' }} />
      <Tabs.Screen name="people" options={{ title: '人物' }} />
      <Tabs.Screen name="data" options={{ title: '我的' }} />
    </Tabs>
  );
}

function AppTabBar({ fontsLoaded }: { fontsLoaded: boolean }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { configLoaded, enabled: aiEnabled } = useAi();
  const showAi = configLoaded && aiEnabled;
  const pathname = usePathname();
  const aiActive = pathname.startsWith('/ai');
  const isActive = (href: string) => href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  const totalHeight = BAR_HEIGHT + Math.max(insets.bottom, 8);

  return <View style={[styles.barWrap, { height: totalHeight }]}>
    <Svg height={totalHeight} style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]} width={width}>
      <Path d={showAi ? dockedBarPath(width, totalHeight) : flatBarPath(width, totalHeight)} fill={colors.sheet} />
      <Path d={showAi ? dockedTopPath(width) : `M0 0 H${width}`} fill="none" stroke={colors.line} strokeWidth={1} />
    </Svg>
    <View style={styles.barRow}>
      {showAi ? <>
        {TAB_ITEMS.slice(0, 2).map((item) => <TabItem active={isActive(item.href)} fontsLoaded={fontsLoaded} item={item} key={item.key} onPress={() => router.navigate(item.href as RelativePathString)} />)}
        <View style={styles.centerGap} />
        {TAB_ITEMS.slice(2).map((item) => <TabItem active={isActive(item.href)} fontsLoaded={fontsLoaded} item={item} key={item.key} onPress={() => router.navigate(item.href as RelativePathString)} />)}
      </> : TAB_ITEMS.map((item) => <TabItem active={isActive(item.href)} fontsLoaded={fontsLoaded} item={item} key={item.key} onPress={() => router.navigate(item.href as RelativePathString)} />)}
    </View>
    {showAi ? <AiDockButton active={aiActive} onPress={() => { haptic('selection'); router.push('/ai' as RelativePathString); }} /> : null}
  </View>;
}

function AiDockButton({ active, onPress }: { active: boolean; onPress(): void }) {
  const scale = useRef(new Animated.Value(1)).current;
  const sheen = useRef(new Animated.Value(0)).current;
  const animateIn = () => {
    Animated.spring(scale, { toValue: 0.94, useNativeDriver: Platform.OS !== 'web', speed: 26, bounciness: 0 }).start();
    sheen.setValue(0);
    Animated.timing(sheen, { toValue: 1, duration: 360, useNativeDriver: Platform.OS !== 'web' }).start();
  };
  const animateOut = () => {
    Animated.spring(scale, { toValue: 1, useNativeDriver: Platform.OS !== 'web', speed: 18, bounciness: 9 }).start();
  };
  const sheenTranslate = sheen.interpolate({ inputRange: [0, 1], outputRange: [-46, 46] });
  const sheenOpacity = sheen.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0.34, 0] });

  return <View style={[styles.aiDock, { pointerEvents: 'box-none' }]}>
    <Animated.View style={[styles.aiScale, { transform: [{ scale }] }]}>
      <Pressable accessibilityLabel="AI 问答" accessibilityHint="在设置里关闭 AI 后会隐藏这个按钮" accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} onPressIn={animateIn} onPressOut={animateOut} style={[styles.aiButton, active && styles.aiButtonActive]}>
        <Svg height={AI_SIZE} style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]} viewBox={`0 0 ${AI_SIZE} ${AI_SIZE}`}>
          <Defs>
            <LinearGradient id="ai-ball" x1="0" x2="0.15" y1="0" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.22} />
              <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0} />
              <Stop offset="1" stopColor="#000000" stopOpacity={0.12} />
            </LinearGradient>
          </Defs>
          <Circle cx={AI_RADIUS} cy={AI_RADIUS} fill="url(#ai-ball)" r={AI_RADIUS} />
        </Svg>
        <Animated.View style={[[styles.aiSheen, { opacity: sheenOpacity, transform: [{ translateX: sheenTranslate }, { rotate: '24deg' }] }], { pointerEvents: 'none' }]} />
        <Text style={styles.aiText}>AI</Text>
      </Pressable>
    </Animated.View>
  </View>;
}

function TabItem({ active, fontsLoaded, item, onPress }: { active: boolean; fontsLoaded: boolean; item: (typeof TAB_ITEMS)[number]; onPress(): void }) {
  return <Pressable accessibilityLabel={item.label} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.tabItem, pressed && styles.pressed]}>
    {fontsLoaded ? <Text style={[styles.tabGlyph, active && styles.tabGlyphActive]}>{item.glyph}</Text> : <View style={styles.tabGlyphPlaceholder} />}
    <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{item.label}</Text>
  </Pressable>;
}

const styles = createThemedStyles(() => ({
  barWrap: { backgroundColor: 'transparent', overflow: 'visible' },
  barRow: { position: 'absolute', top: TAB_ROW_TOP, left: 0, right: 0, height: BAR_HEIGHT - TAB_ROW_TOP, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  tabItem: { flex: 1, height: 48, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabGlyph: { width: 22, height: 22, color: colors.inkFaint, fontFamily: 'MaterialSymbols_400Regular', fontSize: 22, lineHeight: 22, textAlign: 'center' },
  tabGlyphActive: { color: colors.life },
  tabGlyphPlaceholder: { width: 22, height: 22 },
  tabLabel: { color: colors.inkFaint, fontFamily: typography.body, fontSize: 10 },
  tabLabelActive: { color: colors.life, fontWeight: '700' },
  centerGap: { width: 84 },
  aiDock: { position: 'absolute', top: -9, left: 0, right: 0, height: AI_DOCK_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  aiScale: { width: AI_SIZE, height: AI_SIZE },
  aiButton: { width: AI_SIZE, height: AI_SIZE, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: AI_RADIUS, backgroundColor: colors.life, boxShadow: `0px 4px 12px ${withAlpha(colors.life, 0.22)}`, elevation: 4 },
  aiButtonActive: { backgroundColor: colors.lifeDeep },
  aiSheen: { position: 'absolute', top: -18, width: 26, height: AI_SIZE + 36, backgroundColor: 'rgba(255, 255, 255, 0.4)' },
  aiText: { color: colors.onLife, fontFamily: typography.display, fontSize: 14, fontWeight: '700', letterSpacing: 1.4 },
  pressed: { opacity: 0.65 },
}));
