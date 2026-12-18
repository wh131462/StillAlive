import { usePathname, useRouter, type RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { useAi } from '../ai/ai-provider';
import { useAppState } from '../state/app-state';
import { feedback } from '../../shared/feedback';
import { DesktopCommandMenu } from './desktop-command-menu';
import { DesktopContextMenu } from './desktop-context-menu';
import { DesktopSplitPane } from './desktop-split-pane';
import { DesktopMusicBar } from './desktop-music-bar';
import { DesktopPeoplePane } from '../../features/people/desktop-people-pane';
import { personDisplayName } from '../../features/people/person-profile';
import { DesktopUpdateProvider } from '../../features/system/desktop-update';

type DesktopNavIcon = ComponentProps<typeof SymbolView>['name'];

interface DesktopNavItem {
  key: string;
  label: string;
  href: string;
  icon: DesktopNavIcon;
  activePrefixes?: string[];
}

const NAV_ITEMS: DesktopNavItem[] = [
  { key: 'space', label: '空间', href: '/', icon: { android: 'orbit', ios: 'circle.hexagongrid', web: 'orbit' } },
  { key: 'time', label: '日历', href: '/time', icon: { android: 'calendar_month', ios: 'calendar', web: 'calendar_month' } },
  { key: 'people', label: '人物', href: '/people', icon: { android: 'group', ios: 'person.2', web: 'group' } },
  { key: 'data', label: '我的', href: '/data', icon: { android: 'account_circle', ios: 'person.crop.circle', web: 'account_circle' } },
  { key: 'ai', label: 'AI', href: '/ai', icon: { android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' } }
];

const LIBRARY_ITEMS: DesktopNavItem[] = [
  { key: 'albums', label: '相册', href: '/person/albums', icon: { android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }, activePrefixes: ['/person/album'] },
  { key: 'music', label: '音乐盒', href: '/music-box', icon: { android: 'music_note', ios: 'music.note', web: 'music_note' }, activePrefixes: ['/music-playlist', '/music-player'] },
  { key: 'bookshelf', label: '书架', href: '/bookshelf', icon: { android: 'menu_book', ios: 'book.closed.fill', web: 'menu_book' }, activePrefixes: ['/book-list', '/reader', '/excerpts'] },
  { key: 'ledger', label: '账本', href: '/ledger', icon: { android: 'account_balance_wallet', ios: 'wallet.pass', web: 'account_balance_wallet' }, activePrefixes: ['/ledger-summary'] },
  { key: 'vault', label: '密码本', href: '/vault', icon: { android: 'key', ios: 'key.fill', web: 'key' } }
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
  { prefix: '/tag-management', title: '标签' },
  { prefix: '/person', title: '人物' },
  { prefix: '/profile-collection', title: '资料收集' },
  { prefix: '/profile', title: '个人资料' },
  { prefix: '/ai-settings', title: 'AI 设置' },
  { prefix: '/ai-memory', title: 'AI 记忆' },
  { prefix: '/ai-usage', title: 'AI 用量' },
  { prefix: '/ledger-summary', title: '账本汇总' },
  { prefix: '/file-preview', title: '文件预览' },
  { prefix: '/privacy-policy', title: '隐私政策' },
  { prefix: '/about', title: '关于仍在' }
];

// Web 导出并没有使用 app/+html.tsx，桌面交互样式在壳挂载时注入，
// 这样鼠标指针、悬停/键盘焦点和输入框聚焦才能覆盖整个桌面窗口。
const DESKTOP_INTERACTION_CSS = `
[role="button"], [role="link"], [role="switch"], [role="menuitem"], [role="tab"] { cursor: pointer; }
[aria-disabled="true"] { cursor: default; }
@media (hover: hover) {
  [role="button"]:not([aria-disabled="true"]):hover,
  [role="link"]:hover,
  [role="switch"]:hover,
  [role="menuitem"]:hover { filter: brightness(0.97); }
}
[role="button"]:focus-visible,
[role="link"]:focus-visible,
[role="switch"]:focus-visible,
[role="menuitem"]:focus-visible,
[tabindex="0"]:focus-visible {
  outline: 2px solid var(--still-focus, #1E5C45);
  outline-offset: 2px;
}
input:focus-visible,
textarea:focus-visible {
  outline: 2px solid var(--still-focus, #1E5C45);
  outline-offset: 1px;
}
[role="search"]:focus-within { border-color: var(--still-focus, #1E5C45); }
[role="search"] input:focus-visible { outline: none; }
[data-testid="desktop-command-input"]:focus-visible { outline: none; }
[data-testid="desktop-command-input-row"]:focus-within { border-bottom-color: var(--still-focus, #1E5C45); }
[data-testid="desktop-topbar"], [data-testid="desktop-sidebar-brand"] {
  -webkit-app-region: drag;
  -webkit-user-select: none;
}
[data-testid="desktop-topbar"] [role="button"],
[data-testid="desktop-topbar"] [role="link"],
[data-testid="desktop-topbar"] input {
  -webkit-app-region: no-drag;
}
[data-testid="desktop-reader-topbar"], [data-testid="file-preview-header"], [data-testid="desktop-reader-drag"] { -webkit-app-region: drag; }
[data-testid="desktop-reader-topbar"] [role="button"], [data-testid="file-preview-header"] [role="button"] { -webkit-app-region: no-drag; }
[data-testid="desktop-sidebar-brand"] [role="button"] { -webkit-app-region: no-drag; }
body { overflow: hidden !important; }
* { scrollbar-width: thin; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.28);
  background-clip: content-box;
}
::-webkit-scrollbar-thumb:hover { background: rgba(128, 128, 128, 0.48); background-clip: content-box; }
`;

function sectionTitleFor(pathname: string): string {
  if (pathname === '/') return '空间';
  const matched = SECTION_TITLES.find((entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`));
  return matched?.title ?? '仍在';
}

function isNavItemActive(pathname: string, item: DesktopNavItem): boolean {
  return [item.href, ...(item.activePrefixes ?? [])].some((href) => (
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`)
  ));
}

/**
 * 桌面端信息架构的外壳。它只替换导航与页面组合，不改变页面内部共享的业务状态。
 * 目前承载固定侧栏与顶部上下文栏；各页面的桌面布局在后续任务里逐页替换。
 */
export function DesktopShell({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const { configLoaded, enabled: aiEnabled } = useAi();
  const { people, todayCheckIn, preferences } = useAppState();
  const [collapsed, setCollapsed] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ personId: string; x: number; y: number } | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const openCommand = useCallback(() => {
    if (typeof document !== 'undefined') previousFocusRef.current = document.activeElement as HTMLElement | null;
    setCommandOpen(true);
  }, []);
  const closeCommand = useCallback(() => {
    setCommandOpen(false);
  }, []);
  useEffect(() => {
    if (commandOpen) return;
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previous?.isConnected) previous.focus?.();
  }, [commandOpen]);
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

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.setProperty('--still-focus', colors.life);
  }, [preferences.appearanceTheme]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.setAttribute('data-desktop-interaction', 'true');
    style.textContent = DESKTOP_INTERACTION_CSS;
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  const title = sectionTitleFor(pathname);
  const standaloneRoute = pathname === '/reader' || pathname === '/file-preview';
  const activePersonId = useMemo(() => {
    const match = /^\/person\/([^/]+)\/?$/.exec(pathname);
    if (!match?.[1]) return null;
    const candidate = decodeURIComponent(match[1]);
    return people.some((person) => person.id === candidate) ? candidate : null;
  }, [pathname, people]);
  const items = NAV_ITEMS.filter((item) => item.key !== 'ai' || (configLoaded && aiEnabled));
  const searchShortcut = getDesktopBridge()?.app.platform === 'darwin' ? '⌘ K' : 'Ctrl K';
  const desktopPlatform = getDesktopBridge()?.app.platform ?? '';
  const isMacWindow = desktopPlatform === 'darwin';
  const usesCustomWindowControls = desktopPlatform === 'win32' || desktopPlatform === 'linux';

  useEffect(() => {
    if (!usesCustomWindowControls) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let active = true;
    void bridge.window.isMaximized().then((value) => {
      if (active) setWindowMaximized(value);
    }).catch(() => undefined);
    const dispose = bridge.window.onMaximizedChange(setWindowMaximized);
    return () => {
      active = false;
      dispose();
    };
  }, [usesCustomWindowControls]);

  // 侧栏是桌面端一级导航入口：回到栈中已有页面（否则替换当前页），避免继续叠栈后旧页面仍挂在后台。
  const renderNavItem = (item: DesktopNavItem) => {
    const active = isNavItemActive(pathname, item);
    return (
      <Pressable
        accessibilityLabel={item.label}
        accessibilityRole="link"
        accessibilityState={{ selected: active }}
        key={item.key}
        onPress={() => router.dismissTo(item.href as RelativePathString)}
        style={({ pressed }) => [styles.navItem, active && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
      >
        <View style={styles.navIconSlot}>
          <SymbolView name={item.icon} pointerEvents="none" size={18} tintColor={active ? colors.life : colors.inkFaint} type="hierarchical" />
        </View>
        {collapsed ? null : <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>}
      </Pressable>
    );
  };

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

  if (standaloneRoute) {
    return (
      <View style={styles.standaloneRoot}>
        {children}
        {usesCustomWindowControls ? <DesktopWindowControls maximized={windowMaximized} /> : null}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={[styles.sidebar, isMacWindow && styles.sidebarMac, collapsed && styles.sidebarCollapsed]}>
        <View style={[styles.brandRow, collapsed && styles.brandRowCollapsed]} testID="desktop-sidebar-brand">
          {collapsed ? null : <View style={styles.brand}>
            <Text style={styles.brandEyebrow}>STILL ALIVE</Text>
            <Text style={styles.brandName}>仍在</Text>
          </View>}
          <Pressable
            accessibilityLabel={collapsed ? '显示侧栏' : '收起侧栏'}
            accessibilityRole="button"
            accessibilityState={{ expanded: !collapsed }}
            onPress={() => setCollapsed((current) => !current)}
            style={({ pressed }) => [styles.collapseButton, pressed && styles.pressed]}
          >
            <SymbolView name={collapsed ? { android: 'keyboard_double_arrow_right', ios: 'chevron.right.2', web: 'keyboard_double_arrow_right' } : { android: 'keyboard_double_arrow_left', ios: 'chevron.left.2', web: 'keyboard_double_arrow_left' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" />
          </Pressable>
        </View>

        <Pressable
          accessibilityLabel="新建记录"
          accessibilityRole="button"
          onPress={openNewRecord}
          style={({ pressed }) => [styles.newButton, collapsed && styles.newButtonCollapsed, pressed && styles.pressed]}
        >
          <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} pointerEvents="none" size={16} tintColor={colors.onLife} type="hierarchical" />
          {collapsed ? null : <Text style={styles.newButtonLabel}>新建记录</Text>}
        </Pressable>

        <ScrollView contentContainerStyle={styles.navScrollContent} showsVerticalScrollIndicator={false} style={styles.navScroll}>
          <View style={styles.nav}>{items.map(renderNavItem)}</View>
          <View style={[styles.navGroup, collapsed && styles.navGroupCollapsed]}>
            {collapsed ? null : <Text style={styles.navGroupLabel}>我的空间</Text>}
            <View style={styles.nav}>{LIBRARY_ITEMS.map(renderNavItem)}</View>
          </View>
        </ScrollView>

        <View style={styles.sidebarFooter}>
          <Pressable
            accessibilityLabel="设置"
            accessibilityRole="link"
            onPress={() => router.dismissTo('/settings' as RelativePathString)}
            style={({ pressed }) => [styles.navItem, pathname.startsWith('/settings') && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
          >
            <View style={styles.navIconSlot}>
              <SymbolView name={{ android: 'settings', ios: 'gearshape', web: 'settings' }} pointerEvents="none" size={18} tintColor={pathname.startsWith('/settings') ? colors.life : colors.inkFaint} type="hierarchical" />
            </View>
            {collapsed ? null : <Text style={[styles.navLabel, pathname.startsWith('/settings') && styles.navLabelActive]}>设置</Text>}
          </Pressable>
        </View>
      </View>

      <View style={styles.main}>
        <View style={[styles.topbar, usesCustomWindowControls && styles.topbarWithWindowControls]} testID="desktop-topbar">
          <View style={styles.topbarLead}><Text numberOfLines={1} style={styles.breadcrumb}>STILL ALIVE / {title}</Text></View>
          <Pressable
            accessibilityHint={`打开命令面板（${searchShortcut}）`}
            accessibilityLabel="搜索"
            accessibilityRole="button"
            onPress={openCommand}
            style={({ pressed }) => [styles.searchTrigger, pressed && styles.searchTriggerPressed]}
          >
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" />
            <Text numberOfLines={1} style={styles.searchPlaceholder}>搜索记录、人物或功能</Text>
            <View style={styles.searchShortcut}><Text style={styles.searchShortcutText}>{searchShortcut}</Text></View>
          </Pressable>
          {usesCustomWindowControls ? <DesktopWindowControls maximized={windowMaximized} /> : null}
        </View>
        <View style={styles.content}>
          <DesktopUpdateProvider>
            {activePersonId ? (
              <DesktopSplitPane sidebar={<DesktopPeoplePane activePersonId={activePersonId} />}>{children}</DesktopSplitPane>
            ) : children}
          </DesktopUpdateProvider>
        </View>
        <DesktopMusicBar />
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

function DesktopWindowControls({ maximized }: { maximized: boolean }) {
  const bridge = getDesktopBridge();
  const [hovered, setHovered] = useState<'minimize' | 'maximize' | 'close' | null>(null);
  if (!bridge) return null;
  const hover = (part: 'minimize' | 'maximize' | 'close') => ({
    onHoverIn: () => setHovered(part),
    onHoverOut: () => setHovered((current) => current === part ? null : current)
  });
  return (
    <View style={styles.windowControls}>
      <Pressable
        accessibilityLabel="最小化窗口"
        accessibilityRole="button"
        onPress={() => void bridge.window.minimize()}
        {...hover('minimize')}
        style={({ pressed }) => [styles.windowControl, hovered === 'minimize' && styles.windowControlHover, pressed && styles.pressed]}
      >
        <SymbolView name={{ android: 'minimize', ios: 'minus', web: 'minimize' }} pointerEvents="none" size={16} tintColor={colors.inkSoft} type="hierarchical" />
      </Pressable>
      <Pressable
        accessibilityLabel={maximized ? '还原窗口' : '最大化窗口'}
        accessibilityRole="button"
        onPress={() => void bridge.window.toggleMaximize()}
        {...hover('maximize')}
        style={({ pressed }) => [styles.windowControl, hovered === 'maximize' && styles.windowControlHover, pressed && styles.pressed]}
      >
        <SymbolView name={maximized ? { android: 'filter_none', ios: 'square.on.square', web: 'filter_none' } : { android: 'maximize', ios: 'square', web: 'maximize' }} pointerEvents="none" size={16} tintColor={colors.inkSoft} type="hierarchical" />
      </Pressable>
      <Pressable
        accessibilityLabel="关闭窗口"
        accessibilityRole="button"
        onPress={() => void bridge.window.close()}
        {...hover('close')}
        style={({ pressed }) => [styles.windowControl, hovered === 'close' && styles.windowControlCloseHover, pressed && styles.pressed]}
      >
        <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} pointerEvents="none" size={17} tintColor={hovered === 'close' ? colors.onLife : colors.inkSoft} type="hierarchical" />
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: colors.paper },
  standaloneRoot: { flex: 1, backgroundColor: colors.paper },
  sidebar: {
    width: 224,
    flexShrink: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.lg,
    backgroundColor: colors.sheet,
    borderRightWidth: 1,
    borderRightColor: colors.line
  },
  sidebarCollapsed: { width: 88, paddingHorizontal: spacing.sm, alignItems: 'center' },
  sidebarMac: { paddingTop: 38 },
  brandRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'stretch' },
  brandRowCollapsed: { justifyContent: 'center' },
  brand: { flex: 1, paddingHorizontal: spacing.xs, justifyContent: 'center' },
  collapseButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 6, backgroundColor: colors.paper },
  brandEyebrow: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.2, fontWeight: '600' },
  brandName: { color: colors.ink, fontSize: typography.size.title, fontWeight: '700', marginTop: 2 },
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
  newButtonLabel: { color: colors.onLife, fontSize: typography.size.label, fontWeight: '700' },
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
  navIconSlot: { width: 22, alignItems: 'center', justifyContent: 'center' },
  navLabel: { color: colors.inkSoft, fontSize: typography.size.body, fontWeight: '600' },
  navLabelActive: { color: colors.lifeDeep },
  navScroll: { flex: 1, minHeight: 0 },
  navScrollContent: { paddingBottom: spacing.sm },
  navGroup: { marginTop: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  navGroupCollapsed: { marginTop: spacing.sm, paddingTop: spacing.sm },
  navGroupLabel: { paddingHorizontal: spacing.md, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1.2, fontWeight: '600' },
  sidebarFooter: { marginTop: 'auto', paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  main: { flex: 1, minWidth: 0 },
  topbar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
    backgroundColor: colors.sheet
  },
  topbarLead: { flex: 1, minWidth: 0 },
  topbarWithWindowControls: { paddingRight: spacing.lg + 138 },
  breadcrumb: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.1, fontWeight: '600' },
  searchTrigger: { width: 360, maxWidth: '46%', height: 32, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.paper },
  searchTriggerPressed: { opacity: 0.72 },
  searchPlaceholder: { flex: 1, color: colors.inkFaint, fontSize: typography.size.caption },
  searchShortcut: { minWidth: 28, height: 20, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 4, backgroundColor: colors.sheet },
  searchShortcutText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10 },
  windowControls: { position: 'absolute', top: 0, right: 0, height: 52, flexDirection: 'row', zIndex: 50 },
  windowControl: { width: 46, height: 52, alignItems: 'center', justifyContent: 'center' },
  windowControlHover: { backgroundColor: colors.sheetSubtle },
  windowControlCloseHover: { backgroundColor: colors.danger },
  content: { flex: 1, minHeight: 0 },
  pressed: { opacity: 0.72 }
}));
