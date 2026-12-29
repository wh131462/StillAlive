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
import { InitialAvatar } from '../../shared/components/initial-avatar';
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
  target?: string;
  icon: DesktopNavIcon;
  activePrefixes?: string[];
}

const NAV_ITEMS: DesktopNavItem[] = [
  { key: 'space', label: '空间', href: '/', icon: { android: 'orbit', ios: 'circle.hexagongrid', web: 'orbit' }, activePrefixes: ['/post', '/editor'] },
  { key: 'time', label: '日历', href: '/time', target: '/(tabs)/time', icon: { android: 'calendar_month', ios: 'calendar', web: 'calendar_month' } },
  { key: 'people', label: '人物', href: '/people', target: '/(tabs)/people', icon: { android: 'group', ios: 'person.2', web: 'group' }, activePrefixes: ['/person', '/relationship-tree', '/tag-management'] },
  { key: 'ai', label: '对话', href: '/ai', icon: { android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' }, activePrefixes: ['/ai-settings', '/ai-memory', '/ai-usage'] }
];

const ACCOUNT_PREFIXES = ['/data', '/profile', '/backup', '/permissions', '/debug', '/about', '/privacy-policy', '/profile-collection'];

const LIBRARY_ITEMS: DesktopNavItem[] = [
  { key: 'albums', label: '相册', href: '/person/albums', icon: { android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }, activePrefixes: ['/person/album'] },
  { key: 'music', label: '音乐', href: '/music-box', icon: { android: 'music_note', ios: 'music.note', web: 'music_note' }, activePrefixes: ['/music-playlist', '/music-player'] },
  { key: 'bookshelf', label: '书架', href: '/bookshelf', icon: { android: 'menu_book', ios: 'book.closed.fill', web: 'menu_book' }, activePrefixes: ['/book-list', '/reader', '/excerpts'] },
  { key: 'ledger', label: '账本', href: '/ledger', icon: { android: 'account_balance_wallet', ios: 'wallet.pass', web: 'account_balance_wallet' }, activePrefixes: ['/ledger-summary'] },
  { key: 'vault', label: '密码', href: '/vault', icon: { android: 'key', ios: 'key.fill', web: 'key' } },
  { key: 'lan-sync', label: '互联', href: '/lan-sync', icon: { android: 'devices', ios: 'laptopcomputer.and.iphone', web: 'devices' } }
];

const SECTION_TITLES: Array<{ prefix: string; title: string }> = [
  { prefix: '/time', title: '日历' },
  { prefix: '/people', title: '人物' },
  { prefix: '/data', title: '我的' },
  { prefix: '/ai', title: '对话' },
  { prefix: '/settings', title: '设置' },
  { prefix: '/backup', title: '数据管理' },
  { prefix: '/editor', title: '新建记录' },
  { prefix: '/post', title: '记录' },
  { prefix: '/ledger', title: '账本' },
  { prefix: '/bookshelf', title: '书架' },
  { prefix: '/book-list', title: '书单' },
  { prefix: '/music-box', title: '音乐' },
  { prefix: '/music-player', title: '音乐播放' },
  { prefix: '/music-playlist', title: '歌单' },
  { prefix: '/reader', title: '阅读' },
  { prefix: '/excerpts', title: '摘抄' },
  { prefix: '/vault', title: '密码' },
  { prefix: '/lan-sync', title: '互联' },
  { prefix: '/relationship-tree', title: '关系树' },
  { prefix: '/tag-management', title: '标签管理' },
  { prefix: '/person/albums', title: '相册' },
  { prefix: '/person/album', title: '相册' },
  { prefix: '/person', title: '人物' },
  { prefix: '/profile-collection', title: '资料收集' },
  { prefix: '/profile', title: '个人资料' },
  { prefix: '/ai-settings', title: 'AI 设置' },
  { prefix: '/voice-settings', title: '语音转文字' },
  { prefix: '/ai-memory', title: 'AI 记忆' },
  { prefix: '/ai-usage', title: 'AI 用量' },
  { prefix: '/ledger-summary', title: '账本汇总' },
  { prefix: '/file-preview', title: '文件预览' },
  { prefix: '/privacy-policy', title: '隐私政策' },
  { prefix: '/permissions', title: '系统权限' },
  { prefix: '/debug', title: '开发者模式' },
  { prefix: '/about', title: '关于仍在' }
];

const MENU_DESTINATIONS: Record<string, string> = {
  'go-space': '/',
  'go-time': '/(tabs)/time',
  'go-people': '/(tabs)/people',
  'go-data': '/(tabs)/data',
  'go-ai': '/ai',
  'go-albums': '/person/albums',
  'go-music': '/music-box',
  'go-bookshelf': '/bookshelf',
  'go-ledger': '/ledger',
  'go-vault': '/vault',
  'go-lan-sync': '/lan-sync'
};

const DESKTOP_PAGE_COMMAND_SELECTOR = [
  '[data-testid="desktop-page-header"] [role="button"]:not([aria-disabled="true"])',
  '[data-testid="desktop-reader-topbar"] [role="button"]:not([aria-disabled="true"])',
  '[data-testid="file-preview-header"] [role="button"]:not([aria-disabled="true"])'
].join(', ');

function collectDesktopPageCommands(): Array<{ id: string; label: string }> {
  if (typeof document === 'undefined') return [];
  const commands: Array<{ id: string; label: string }> = [];
  for (const element of document.querySelectorAll<HTMLElement>(DESKTOP_PAGE_COMMAND_SELECTOR)) {
    if (!element.getClientRects().length) continue;
    const label = (element.getAttribute('aria-label') ?? element.innerText ?? '')
      .replace(/[\uE000-\uF8FF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!label) continue;
    const id = String(commands.length);
    element.setAttribute('data-desktop-page-command', id);
    commands.push({ id, label: label.slice(0, 48) });
    if (commands.length >= 24) break;
  }
  return commands;
}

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
[role="button"], [role="link"], [role="switch"], [role="menuitem"] {
  transition: filter 160ms cubic-bezier(0.22, 0.61, 0.36, 1), opacity 160ms cubic-bezier(0.22, 0.61, 0.36, 1), transform 120ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
[role="button"]:not([aria-disabled="true"]):active { transform: scale(0.985); }
[data-testid="desktop-book-stage"] { transition: transform 180ms cubic-bezier(0.22, 0.61, 0.36, 1); transform-origin: 50% 90%; }
@media (hover: hover) {
  [role="button"]:hover > [data-testid="desktop-book-stage"] { transform: translateY(-4px) rotate(-0.5deg); }
}
[data-testid="desktop-sidebar"] [role="button"]:focus-visible,
[data-testid="desktop-sidebar"] [role="link"]:focus-visible { outline-color: var(--still-gold, #D4A84F); }
input:focus,
input:focus-visible,
textarea:focus,
textarea:focus-visible {
  outline: none;
}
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
[data-testid="desktop-sidebar-brand"] [role="button"],
[data-testid="desktop-sidebar-brand"] [role="link"],
[data-testid="desktop-sidebar-brand"] [role="link"] * { -webkit-app-region: no-drag; }
[data-testid="desktop-sidebar"] {
  background-image:
    radial-gradient(260px 300px at 0% 0%, rgba(212, 168, 79, 0.14), transparent 70%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.025), transparent 35%, rgba(0, 0, 0, 0.14));
}
[data-testid="home-check-card"] {
  background-image: radial-gradient(420px 240px at 100% 0%, rgba(212, 168, 79, 0.14), transparent 70%);
}
@keyframes still-page-enter {
  from { opacity: 0; transform: translateY(5px); }
  to { opacity: 1; transform: translateY(0); }
}
[data-testid='still-page'] { animation: still-page-enter 280ms cubic-bezier(0.22, 0.61, 0.36, 1); }
@media (prefers-reduced-motion: reduce) {
  [data-testid='still-page'] { animation: none; }
  [role="button"], [role="link"], [role="switch"], [role="menuitem"] { transition: none; }
  [data-testid="desktop-book-stage"] { transition: none; }
  [role="button"]:hover > [data-testid="desktop-book-stage"] { transform: none; }
}
body::after {
  position: fixed;
  inset: 0;
  z-index: 9999;
  pointer-events: none;
  opacity: 0.03;
  content: '';
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.55'/%3E%3C/svg%3E");
  background-size: 160px 160px;
  mix-blend-mode: multiply;
}
@media (prefers-reduced-motion: reduce) {
  body::after { display: none; }
}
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

function navMatchLength(pathname: string, item: DesktopNavItem): number {
  let best = -1;
  for (const href of [item.href, ...(item.activePrefixes ?? [])]) {
    const matches = href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
    if (matches) best = Math.max(best, href.length);
  }
  return best;
}

function activeNavKey(pathname: string): string | null {
  let current: string | null = null;
  let currentLength = -1;
  for (const item of [...NAV_ITEMS, ...LIBRARY_ITEMS]) {
    const length = navMatchLength(pathname, item);
    if (length > currentLength) {
      current = item.key;
      currentLength = length;
    }
  }
  return currentLength >= 0 ? current : null;
}

function isAccountPath(pathname: string): boolean {
  return ACCOUNT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * 桌面端信息架构的外壳。它只替换导航与页面组合，不改变页面内部共享的业务状态。
 * 目前承载固定侧栏与顶部上下文栏；各页面的桌面布局在后续任务里逐页替换。
 */
export function DesktopShell({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const title = sectionTitleFor(pathname);
  const { configLoaded, enabled: aiEnabled } = useAi();
  const { media, people, todayCheckIn, preferences } = useAppState();
  const [collapsed, setCollapsed] = useState(false);
  const [navigationEpoch, setNavigationEpoch] = useState(0);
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
      else if (action.startsWith('page-command:')) {
        const id = action.slice('page-command:'.length);
        document.querySelector<HTMLElement>(`[data-desktop-page-command="${id}"]`)?.click();
      }
      else {
        const destination = MENU_DESTINATIONS[action];
        if (destination) {
          if (destination.startsWith('/(tabs)')) router.replace(destination as RelativePathString, { withAnchor: true });
          else router.replace(destination as RelativePathString);
        }
      }
    });
  }, [openCommand, router, todayCheckIn]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.setProperty('--still-focus', colors.life);
    document.documentElement.style.setProperty('--still-gold', colors.sun);
  }, [preferences.appearanceTheme]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = `${title} · 仍在`;
  }, [title]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('initial')) return;
      url.searchParams.delete('initial');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const menu = getDesktopBridge()?.menu;
    if (!menu) return;
    let timer: number | null = null;
    let lastSent = '';
    const sync = () => {
      const commands = collectDesktopPageCommands();
      const serialized = JSON.stringify(commands);
      if (serialized === lastSent) return;
      lastSent = serialized;
      menu.setPageCommands(commands);
    };
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        sync();
      }, 90);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'aria-disabled'] });
    schedule();
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
      menu.setPageCommands([]);
    };
  }, [pathname]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.setAttribute('data-desktop-interaction', 'true');
    style.textContent = DESKTOP_INTERACTION_CSS;
    document.head.appendChild(style);
    // 桌面端图标按钮很多，悬停时用系统原生提示补足文字说明，避免只靠图形猜测。
    // 只给真正可交互的控件补 title：菜单、弹层等容器也带 aria-label，
    // 一并写入会在菜单展开后浮出与菜单项重叠的系统提示。
    const tooltipSelector = [
      'button[aria-label]:not([title])',
      'a[href][aria-label]:not([title])',
      'input[aria-label]:not([title])',
      'select[aria-label]:not([title])',
      'textarea[aria-label]:not([title])',
      ...['button', 'link', 'switch', 'tab', 'textbox', 'combobox'].map((role) => `[role="${role}"][aria-label]:not([title])`)
    ].join(', ');
    const onPointerOver = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>(tooltipSelector) : null;
      if (target) target.title = target.getAttribute('aria-label') ?? '';
    };
    document.addEventListener('pointerover', onPointerOver);
    // react-native-web 的 Pressable 不替 role=link 处理 Enter；补上桌面链接的标准键盘激活。
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest('[role="link"]') : null;
      if (!(target instanceof HTMLElement) || target.getAttribute('aria-disabled') === 'true') return;
      event.preventDefault();
      target.click();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('keydown', onKeyDown, true);
      style.remove();
    };
  }, []);

  const currentNavKey = activeNavKey(pathname);
  const accountActive = isAccountPath(pathname);
  const accountName = preferences.nickname.trim() || preferences.profileName.trim() || '我';
  const accountAvatar = preferences.profileAvatarMediaId ? media.find((item) => item.id === preferences.profileAvatarMediaId) : null;
  const standaloneRoute = pathname === '/reader' || pathname === '/file-preview';
  // 密码本在子路由之间共享解锁状态，不能在切换记录表单时重置页面容器。
  const pageKey = pathname === '/vault' || pathname.startsWith('/vault/') ? '/vault' : pathname;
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

  // 侧栏是桌面端一级导航入口：直接替换当前一级页面，保持单个导航栈。
  const renderNavItem = (item: DesktopNavItem) => {
    const active = item.key === currentNavKey;
    return (
      <Pressable
        accessibilityLabel={item.label}
        accessibilityRole="link"
        accessibilityState={{ selected: active }}
        {...(active ? { 'aria-current': 'page' as const } : {})}
        key={item.key}
        onPress={() => {
          if (pathname === item.href) {
            setNavigationEpoch((value) => value + 1);
            return;
          }
          const target = (item.target ?? item.href) as RelativePathString;
          if (item.target) router.replace(target, { withAnchor: true });
          else router.replace(target);
        }}
       style={({ pressed }) => [styles.navItem, active && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
      >
        <View style={styles.navIconSlot}>
          <SymbolView name={item.icon} style={{ pointerEvents: 'none' }} size={18} tintColor={active ? colors.chrome.activeInk : colors.chrome.inkFaint} type="hierarchical" />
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
      <View testID="desktop-sidebar" style={[styles.sidebar, isMacWindow && styles.sidebarMac, collapsed && styles.sidebarCollapsed]}>
        <View style={[styles.brandRow, collapsed && styles.brandRowCollapsed]} testID="desktop-sidebar-brand">
          <Pressable
            accessibilityHint={collapsed ? '展开左侧导航' : '打开我的页面'}
            accessibilityLabel={collapsed ? '展开侧栏' : `我的：${accountName}`}
            accessibilityRole={collapsed ? 'button' : 'link'}
            accessibilityState={collapsed ? { expanded: false } : { selected: accountActive }}
            {...(!collapsed && accountActive ? { 'aria-current': 'page' as const } : {})}
            onPress={() => {
              if (collapsed) {
                setCollapsed(false);
                return;
              }
              if (pathname === '/data') setNavigationEpoch((value) => value + 1);
              else router.replace('/(tabs)/data' as RelativePathString, { withAnchor: true });
            }}
            style={({ pressed }) => [styles.accountButton, collapsed && styles.accountButtonCollapsed, pressed && styles.pressed]}
          >
            <InitialAvatar imageLabel={`${accountName}的头像`} label={accountName} seed="self" size={30} style={styles.accountAvatar} uri={accountAvatar?.localPath} />
            {collapsed ? null : <Text numberOfLines={1} style={styles.accountName}>{accountName}</Text>}
          </Pressable>
          {collapsed ? null : <Pressable
            accessibilityLabel="收起侧栏"
            accessibilityRole="button"
            accessibilityState={{ expanded: true }}
            onPress={() => setCollapsed(true)}
           style={({ pressed }) => [styles.collapseButton, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'keyboard_double_arrow_left', ios: 'chevron.left.2', web: 'keyboard_double_arrow_left' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.chrome.inkMuted} type="hierarchical" />
          </Pressable>}
        </View>

        <Pressable
          accessibilityLabel="新建记录"
          accessibilityRole="button"
          onPress={openNewRecord}
         style={({ pressed }) => [styles.newButton, collapsed && styles.newButtonCollapsed, pressed && styles.pressed]}
        >
          <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.chrome.activeInk} type="hierarchical" />
          {collapsed ? null : <Text style={styles.newButtonLabel}>新建记录</Text>}
        </Pressable>

        <ScrollView contentContainerStyle={styles.navScrollContent} showsVerticalScrollIndicator={false} style={styles.navScroll}>
          {collapsed ? null : <Text style={[styles.navGroupLabel, styles.navGroupLabelFirst]}>总览</Text>}
          <View style={styles.nav}>{items.map(renderNavItem)}</View>
          <View style={[styles.navGroup, collapsed && styles.navGroupCollapsed]}>
            {collapsed ? null : <Text style={styles.navGroupLabel}>档案</Text>}
            <View style={styles.nav}>{LIBRARY_ITEMS.map(renderNavItem)}</View>
          </View>
        </ScrollView>

        <View style={styles.sidebarFooter}>
          <Pressable
            accessibilityLabel="设置"
            accessibilityRole="link"
            {...(pathname.startsWith('/settings') ? { 'aria-current': 'page' as const } : {})}
            onPress={() => {
              if (pathname.startsWith('/settings')) setNavigationEpoch((value) => value + 1);
              else router.replace('/settings' as RelativePathString);
            }}
           style={({ pressed }) => [styles.navItem, pathname.startsWith('/settings') && styles.navItemActive, collapsed && styles.navItemCollapsed, pressed && styles.pressed]}
          >
            <View style={styles.navIconSlot}>
              <SymbolView name={{ android: 'settings', ios: 'gearshape', web: 'settings' }} style={{ pointerEvents: 'none' }} size={18} tintColor={pathname.startsWith('/settings') ? colors.chrome.activeInk : colors.chrome.inkFaint} type="hierarchical" />
            </View>
            {collapsed ? null : <Text style={[styles.navLabel, pathname.startsWith('/settings') && styles.navLabelActive]}>设置</Text>}
          </Pressable>
        </View>
      </View>

      <View style={styles.main}>
        <View style={[styles.topbar, usesCustomWindowControls && styles.topbarWithWindowControls]} testID="desktop-topbar">
          <View style={styles.topbarLead}><View style={[styles.breadcrumbMark, { pointerEvents: 'none' }]} /><Text numberOfLines={1} style={styles.breadcrumb}>STILL ALIVE</Text></View>
          <Pressable
            accessibilityHint={`打开命令面板（${searchShortcut}）`}
            accessibilityLabel="搜索"
            accessibilityRole="button"
            onPress={openCommand}
           style={({ pressed }) => [styles.searchTrigger, pressed && styles.searchTriggerPressed]}
          >
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
            <Text numberOfLines={1} style={styles.searchPlaceholder}>搜索记录、人物或功能</Text>
            <View style={styles.searchShortcut}><Text style={styles.searchShortcutText}>{searchShortcut}</Text></View>
          </Pressable>
          {usesCustomWindowControls ? <DesktopWindowControls maximized={windowMaximized} /> : null}
        </View>
        <View style={styles.content}>
          <DesktopUpdateProvider>
            <View key={`${pageKey}:${navigationEpoch}`} testID="still-page" style={styles.page}>
              {activePersonId ? (
                <DesktopSplitPane sidebar={<DesktopPeoplePane activePersonId={activePersonId} />}>{children}</DesktopSplitPane>
              ) : children}
            </View>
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
        <SymbolView name={{ android: 'minimize', ios: 'minus', web: 'minimize' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
      </Pressable>
      <Pressable
        accessibilityLabel={maximized ? '还原窗口' : '最大化窗口'}
        accessibilityRole="button"
        onPress={() => void bridge.window.toggleMaximize()}
        {...hover('maximize')}
       style={({ pressed }) => [styles.windowControl, hovered === 'maximize' && styles.windowControlHover, pressed && styles.pressed]}
      >
        <SymbolView name={maximized ? { android: 'filter_none', ios: 'square.on.square', web: 'filter_none' } : { android: 'maximize', ios: 'square', web: 'maximize' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
      </Pressable>
      <Pressable
        accessibilityLabel="关闭窗口"
        accessibilityRole="button"
        onPress={() => void bridge.window.close()}
        {...hover('close')}
       style={({ pressed }) => [styles.windowControl, hovered === 'close' && styles.windowControlCloseHover, pressed && styles.pressed]}
      >
        <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} style={{ pointerEvents: 'none' }} size={17} tintColor={hovered === 'close' ? colors.onLife : colors.inkSoft} type="hierarchical" />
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
    backgroundColor: colors.chrome.background,
    borderRightWidth: 1,
    borderRightColor: colors.chrome.line
  },
  sidebarCollapsed: { width: 88, paddingHorizontal: spacing.sm, alignItems: 'center' },
  sidebarMac: { paddingTop: 44 },
  brandRow: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, alignSelf: 'stretch' },
  brandRowCollapsed: { justifyContent: 'center' },
  accountButton: { flex: 1, minWidth: 0, minHeight: 36, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 10 },
  accountButtonCollapsed: { flexGrow: 0, flexShrink: 0, flexBasis: 36, width: 36, paddingHorizontal: 0, justifyContent: 'center' },
  accountAvatar: { borderWidth: 1, borderColor: colors.chrome.line, flexShrink: 0 },
  accountName: { flex: 1, minWidth: 0, color: colors.chrome.ink, fontFamily: typography.body, fontSize: 14, lineHeight: 18, fontWeight: '600' },
  collapseButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.chrome.line, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.04)' },
  newButton: {
    height: 40,
    borderRadius: 999,
    backgroundColor: colors.sun,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
    boxShadow: '0 8px 22px rgba(0, 0, 0, 0.18)'
  },
  newButtonCollapsed: { width: 38, paddingHorizontal: 0 },
  newButtonLabel: { color: colors.chrome.activeInk, fontSize: typography.size.label, fontWeight: '700', letterSpacing: 0.6 },
  nav: { gap: 3 },
  navItem: {
    height: 38,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm
  },
  navItemCollapsed: { width: 40, paddingHorizontal: 0, justifyContent: 'center' },
  navItemActive: { backgroundColor: colors.chrome.active, boxShadow: `inset 3px 0 0 ${colors.sun}` },
  navIconSlot: { width: 22, alignItems: 'center', justifyContent: 'center' },
  navLabel: { color: colors.chrome.inkMuted, fontSize: typography.size.body, fontWeight: '600' },
  navLabelActive: { color: colors.chrome.activeInk },
  navScroll: { flex: 1, minHeight: 0 },
  navScrollContent: { paddingBottom: spacing.sm },
  navGroup: { marginTop: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.chrome.line },
  navGroupCollapsed: { marginTop: spacing.sm, paddingTop: spacing.sm },
  navGroupLabel: { paddingHorizontal: spacing.md, color: colors.chrome.inkFaint, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1.2, fontWeight: '600' },
  navGroupLabelFirst: { marginBottom: spacing.xs },
  sidebarFooter: { marginTop: 'auto', paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.chrome.line },
  main: { flex: 1, minWidth: 0 },
  topbar: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.sheet
  },
  topbarLead: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  topbarWithWindowControls: { paddingRight: spacing.lg + 138 },
  breadcrumb: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1.4, fontWeight: '600' },
  breadcrumbMark: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.sun },
  searchTrigger: { width: 360, maxWidth: '46%', height: 34, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.paper },
  searchTriggerPressed: { opacity: 0.72 },
  searchPlaceholder: { flex: 1, color: colors.inkFaint, fontSize: typography.size.caption },
  searchShortcut: { minWidth: 28, height: 20, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 4, backgroundColor: colors.sheet },
  searchShortcutText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10 },
  windowControls: { position: 'absolute', top: 0, right: 0, height: 54, flexDirection: 'row', zIndex: 10000 },
  windowControl: { width: 46, height: 54, alignItems: 'center', justifyContent: 'center' },
  windowControlHover: { backgroundColor: colors.sheetSubtle },
  windowControlCloseHover: { backgroundColor: colors.danger },
  content: { flex: 1, minHeight: 0 },
  page: { flex: 1, minHeight: 0 },
  pressed: { opacity: 0.72 }
}));
