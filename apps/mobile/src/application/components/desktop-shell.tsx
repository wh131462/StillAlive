import { useFonts } from 'expo-font';
import { MaterialSymbols_400Regular } from '@expo-google-fonts/material-symbols/400Regular';
import { usePathname, useRouter, type RelativePathString } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { useAi } from '../ai/ai-provider';
import { useAppState } from '../state/app-state';
import { feedback } from '../../shared/feedback';
import { DesktopCommandMenu } from './desktop-command-menu';
import { DesktopContextMenu } from './desktop-context-menu';
import { DesktopSplitPane } from './desktop-split-pane';
import { DesktopPeoplePane } from '../../features/people/desktop-people-pane';
import { personDisplayName } from '../../features/people/person-profile';

interface DesktopNavItem {
  key: 'space' | 'time' | 'people' | 'data' | 'ai';
  label: string;
  href: string;
  glyph: string;
  glyphSize?: number;
}

const NAV_ITEMS: DesktopNavItem[] = [
  { key: 'space', label: '空间', href: '/', glyph: '\uf426' },
  { key: 'time', label: '日历', href: '/time', glyph: '\uebcc' },
  { key: 'people', label: '人物', href: '/people', glyph: '\ue7ef' },
  { key: 'data', label: '我的', href: '/data', glyph: '\ue853' },
  { key: 'ai', label: 'AI', href: '/ai', glyph: 'AI', glyphSize: 11 }
];

const SECTION_TITLES: Array<{ prefix: string; title: string }> = [
  { prefix: '/time', title: '日历' },
  { prefix: '/people', title: '人物' },
  { prefix: '/data', title: '我的' },
  { prefix: '/ai', title: 'AI' },
  { prefix: '/settings', title: '设置' },
  { prefix: '/backup', title: '备份' },
  { prefix: '/editor', title: '新建记录' },
  { prefix: '/post', title: '记录' },
  { prefix: '/ledger', title: '账本' },
  { prefix: '/bookshelf', title: '书架' },
  { prefix: '/book-list', title: '书单' },
  { prefix: '/music-box', title: '音乐盒' },
  { prefix: '/music-player', title: '音乐播放' },
  { prefix: '/music-playlist', title: '歌单' },
  { prefix: '/reader', title: '阅读' },
  { prefix: '/excerpts', title: '摘抄' },
  { prefix: '/vault', title: '密码本' },
  { prefix: '/relationship-tree', title: '关系图' },
  { prefix: '/tag-management', title: '标签' }
];

function sectionTitleFor(pathname: string): string {
  if (pathname === '/') return '空间';
  const matched = SECTION_TITLES.find((entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`));
  return matched?.title ?? '仍在';
}

function isSectionActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * 桌面端信息架构的外壳。它只替换导航与页面组合，不改变页面内部共享的业务状态。
 * 目前承载固定侧栏与顶部上下文栏；各页面的桌面布局在后续任务里逐页替换。
 */
export function DesktopShell({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const { configLoaded, enabled: aiEnabled } = useAi();
  const { people, todayCheckIn } = useAppState();
  const [fontsLoaded] = useFonts({ MaterialSymbols_400Regular });
  const [collapsed, setCollapsed] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ personId: string; x: number; y: number } | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const openCommand = useCallback(() => {
    if (typeof document !== 'undefined') previousFocusRef.current = document.activeElement as HTMLElement | null;
    setCommandOpen(true);
  }, []);
  const closeCommand = useCallback(() => {
    setCommandOpen(false);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (!previous) return;
    requestAnimationFrame(() => {
      if (previous.isConnected) previous.focus?.();
    });
  }, []);
  const openNewRecord = () => {
    if (!todayCheckIn) {
      feedback.notice('先打卡留下今日坐标，再开始记录');
      router.navigate('/' as RelativePathString);
      return;
    }
    router.push('/editor' as RelativePathString);
  };

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    return bridge.onMenuAction((action) => {
      if (action === 'new-post') openNewRecord();
      else if (action === 'open-search') openCommand();
      else if (action === 'toggle-sidebar') setCollapsed((current) => !current);
      else if (action === 'open-settings') router.push('/settings' as RelativePathString);
      else if (action === 'backup-import' || action === 'backup-export') router.push('/backup' as RelativePathString);
    });
  }, [openCommand, router, todayCheckIn]);

  const title = sectionTitleFor(pathname);
  const activePersonId = useMemo(() => {
    const match = /^\/person\/([^/]+)\/?$/.exec(pathname);
    if (!match?.[1]) return null;
    const candidate = decodeURIComponent(match[1]);
    return people.some((person) => person.id === candidate) ? candidate : null;
  }, [pathname, people]);
  const items = NAV_ITEMS.filter((item) => item.key !== 'ai' || (configLoaded && aiEnabled));

  useEffect(() => {
    const onContextMenu = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target.closest('[data-testid^="desktop-person-row:"]') : null;
      const testId = target?.getAttribute('data-testid');
      const personId = testId?.startsWith('desktop-person-row:') ? testId.slice('desktop-person-row:'.length) : null;
      const person = personId ? people.find((candidate) => candidate.id === personId) : null;
      if (!person) return;
      event.preventDefault();
      setContextMenu({ personId: person.id, x: event.clientX, y: event.clientY });
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, [people]);

  return (
    <View style={styles.root}>
      <View style={[styles.sidebar, collapsed && styles.sidebarCollapsed]}>
        <View style={[styles.brand, collapsed && styles.brandCollapsed]}>
          {collapsed
            ? <Text style={styles.brandMark}>仍</Text>
            : <View>
              <Text style={styles.brandEyebrow}>STILL ALIVE</Text>
              <Text style={styles.brandName}>仍在</Text>
            </View>}
        </View>

        <Pressable
          accessibilityLabel="新建记录"
          accessibilityRole="button"
          onPress={openNewRecord}
          style={({ pressed }) => [styles.newButton, collapsed && styles.newButtonCollapsed, pressed && styles.pressed]}
        >
          <Text style={[styles.newButtonGlyph, fontsLoaded && styles.iconFont]}>+</Text>
          {collapsed ? null : <Text style={styles.newButtonLabel}>新建记录</Text>}
        </Pressable>

        <View style={styles.nav}>
          {items.map((item) => {
            const active = isSectionActive(pathname, item.href);
            return (
              <Pressable
                accessibilityLabel={item.label}
                accessibilityRole="link"
                accessibilityState={{ selected: active }}
                key={item.key}
                onPress={() => router.navigate(item.href as RelativePathString)}
                style={({ pressed }) => [styles.navItem, active && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
              >
                <Text style={[styles.navGlyph, item.glyphSize ? { fontSize: item.glyphSize, lineHeight: 20 } : null, fontsLoaded && item.key !== 'ai' && styles.iconFont, active && styles.navGlyphActive]}>
                  {item.glyph}
                </Text>
                {collapsed ? null : <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>}
              </Pressable>
            );
          })}
        </View>

        <View style={styles.sidebarFooter}>
          <Pressable
            accessibilityLabel="设置"
            accessibilityRole="link"
            onPress={() => router.push('/settings' as RelativePathString)}
            style={({ pressed }) => [styles.navItem, pathname.startsWith('/settings') && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
          >
            <Text style={[styles.navGlyph, fontsLoaded && styles.iconFont, pathname.startsWith('/settings') && styles.navGlyphActive]}>⚙</Text>
            {collapsed ? null : <Text style={[styles.navLabel, pathname.startsWith('/settings') && styles.navLabelActive]}>设置</Text>}
          </Pressable>
        </View>
      </View>

      <View style={styles.main}>
        <View style={styles.topbar}>
          <Text style={styles.breadcrumb}>STILL ALIVE / {title}</Text>
          <View style={styles.topbarActions}>
            <Pressable
              accessibilityLabel="搜索"
              accessibilityRole="button"
              onPress={openCommand}
              style={({ pressed }) => [styles.ghostButton, pressed && styles.pressed]}
            >
              <Text style={styles.ghostButtonText}>搜索…</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="切换侧栏"
              accessibilityRole="button"
              onPress={() => setCollapsed((current) => !current)}
              style={({ pressed }) => [styles.ghostButton, pressed && styles.pressed]}
            >
              <Text style={styles.ghostButtonText}>{collapsed ? '显示侧栏' : '收起侧栏'}</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="新建记录"
              accessibilityRole="button"
              onPress={openNewRecord}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.primaryButtonText}>新建记录</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.content}>
          {activePersonId ? (
            <DesktopSplitPane sidebar={<DesktopPeoplePane activePersonId={activePersonId} />}>{children}</DesktopSplitPane>
          ) : children}
        </View>
      </View>
      {commandOpen ? (
        <DesktopCommandMenu
          onClose={closeCommand}
          onNewPost={openNewRecord}
          onToggleSidebar={() => setCollapsed((current) => !current)}
        />
      ) : null}
      {contextMenu ? (
        <DesktopContextMenu
          items={[
            { id: 'open', label: '打开人物详情', onPress: () => router.push(`/person/${contextMenu.personId}` as RelativePathString) },
            {
              id: 'copy-name',
              label: '复制姓名',
              onPress: () => {
                const person = people.find((candidate) => candidate.id === contextMenu.personId);
                if (!person) return;
                void navigator.clipboard.writeText(personDisplayName(person)).then(
                  () => feedback.notice('已复制姓名'),
                  () => feedback.notice('复制姓名失败')
                );
              }
            }
          ]}
          onClose={() => setContextMenu(null)}
          x={contextMenu.x}
          y={contextMenu.y}
        />
      ) : null}
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: colors.paper },
  sidebar: {
    width: 224,
    flexShrink: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.lg,
    backgroundColor: colors.sheet,
    borderRightWidth: 1,
    borderRightColor: colors.line
  },
  sidebarCollapsed: { width: 68, paddingHorizontal: spacing.sm, alignItems: 'center' },
  brand: { minHeight: 52, paddingHorizontal: spacing.xs, justifyContent: 'center' },
  brandCollapsed: { alignItems: 'center' },
  brandEyebrow: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.2, fontWeight: '600' },
  brandName: { color: colors.ink, fontSize: typography.size.title, fontWeight: '700', marginTop: 2 },
  brandMark: { color: colors.life, fontSize: 24, fontWeight: '800' },
  newButton: {
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.life,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.lg,
    marginBottom: spacing.lg
  },
  newButtonCollapsed: { width: 38, paddingHorizontal: 0 },
  newButtonGlyph: { color: colors.onLife, fontSize: 19, lineHeight: 20, fontWeight: '600' },
  newButtonLabel: { color: colors.onLife, fontSize: typography.size.label, fontWeight: '700' },
  iconFont: { fontFamily: 'MaterialSymbols_400Regular' },
  nav: { gap: 4 },
  navItem: {
    height: 38,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm
  },
  navItemCollapsed: { width: 40, paddingHorizontal: 0, justifyContent: 'center' },
  navItemActive: { backgroundColor: colors.lifeLight },
  navGlyph: { color: colors.inkFaint, width: 22, textAlign: 'center', fontSize: 18, lineHeight: 22 },
  navGlyphActive: { color: colors.life },
  navLabel: { color: colors.inkSoft, fontSize: typography.size.body, fontWeight: '600' },
  navLabelActive: { color: colors.lifeDeep },
  sidebarFooter: { marginTop: 'auto', paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  main: { flex: 1, minWidth: 0 },
  topbar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
    backgroundColor: colors.sheet
  },
  breadcrumb: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.1, fontWeight: '600' },
  topbarActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  ghostButton: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.sm },
  ghostButtonText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '600' },
  primaryButton: { paddingHorizontal: spacing.md, paddingVertical: 7, borderRadius: radius.sm, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  content: { flex: 1, minHeight: 0 },
  pressed: { opacity: 0.72 }
}));
