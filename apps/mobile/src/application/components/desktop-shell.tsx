import { usePathname, useRouter, type RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { DESKTOP_HEADER_HEIGHT, DESKTOP_SECONDARY_RAIL_WIDTH, DESKTOP_SIDEBAR_COLLAPSED_WIDTH, DESKTOP_SIDEBAR_WIDTH } from '../../shared/theme/desktop-layout';
import { useAi } from '../ai/ai-provider';
import { useAppState } from '../state/app-state';
import { feedback } from '../../shared/feedback';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { DesktopCommandMenu } from './desktop-command-menu';
import { DesktopResizeHandle, DesktopSplitPane, useResizablePaneWidth } from './desktop-split-pane';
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
html, body { background-color: var(--still-paper, #F3F2EC); color: var(--still-ink, #1D2420); }
[role="button"], [role="link"], [role="switch"], [role="menuitem"], [role="tab"] { cursor: pointer; }
[aria-disabled="true"] { cursor: default; }
@media (hover: hover) {
  [data-testid="desktop-sidebar"] [role="link"]:not([aria-current="page"]):hover,
  [data-testid="desktop-sidebar"] [role="button"]:not([data-testid="desktop-new-post"]):not([aria-disabled="true"]):hover,
  [data-testid="desktop-page-header"] [role="button"]:not([aria-disabled="true"]):hover {
    background-color: var(--still-hover, rgba(29, 36, 32, 0.055));
  }
  [data-testid="desktop-sidebar"] [role="button"][data-testid="desktop-new-post"]:not([aria-disabled="true"]):hover {
    opacity: 0.9;
  }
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
  transition: background-color 140ms ease, opacity 140ms ease, color 140ms ease;
}
[data-testid="desktop-book-stage"] {
  transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1), filter 280ms ease;
  transform-origin: 42% 92%;
  transform-style: preserve-3d;
}
[data-testid="book-silk-ribbon"] {
  transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: top center;
}
[data-testid="book-shelf-shadow"] {
  transition: transform 280ms ease, opacity 280ms ease;
}
[data-testid="vinyl-sleeve-card"] {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="vinyl-peek-slide"] {
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="vinyl-peek-disc"] {
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="vinyl-peek-disc-playing"] {
  animation: still-vinyl-spin 14s linear infinite;
}
[data-testid="music-mini-spin-playing"] {
  animation: still-vinyl-spin 11s linear infinite;
}
[data-testid="music-ambient-aura"] {
  animation: still-aura-breathe 12s ease-in-out infinite;
}
[data-testid="music-eq-playing"] [data-testid="music-eq-bar-0"] {
  transform-origin: bottom center;
  animation: still-eq-a 680ms ease-in-out infinite;
}
[data-testid="music-eq-playing"] [data-testid="music-eq-bar-1"] {
  transform-origin: bottom center;
  animation: still-eq-b 540ms ease-in-out infinite;
}
[data-testid="music-eq-playing"] [data-testid="music-eq-bar-2"] {
  transform-origin: bottom center;
  animation: still-eq-c 760ms ease-in-out infinite;
}
[data-testid="music-eq-playing"] [data-testid="music-eq-bar-3"] {
  transform-origin: bottom center;
  animation: still-eq-d 610ms ease-in-out infinite;
}
[data-testid="book-list-fan-0"],
[data-testid="book-list-fan-1"],
[data-testid="book-list-fan-2"] {
  transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="excerpt-slip-card"] {
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms ease, box-shadow 220ms ease;
}
[data-testid="desktop-reader-edge-prev"],
[data-testid="desktop-reader-edge-next"] {
  opacity: 0.24;
  transition: opacity 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 140ms ease;
}
[data-testid="reader-selection-popover"],
[data-testid="reader-highlight-popover"] {
  animation: still-popover-in 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="reader-scrubber-rail"] {
  transition: height 140ms ease;
}
[data-testid="reader-curl-corner-prev"],
[data-testid="reader-curl-corner-next"] {
  cursor: grab;
  opacity: 0.34;
  transition: opacity 180ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid="reader-curl-corner-prev"]:active,
[data-testid="reader-curl-corner-next"]:active {
  cursor: grabbing;
}
[data-testid="desktop-music-bubble"] {
  cursor: grab;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}
[data-testid="desktop-music-bubble"]:active {
  cursor: grabbing;
}
[data-testid="desktop-music-bubble-expanded"] {
  animation: still-popover-in 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-testid^="desktop-resize-handle"] {
  -webkit-app-region: no-drag;
  cursor: col-resize;
  user-select: none;
  -webkit-user-select: none;
}
[data-testid^="desktop-resize-handle"] > [data-testid="desktop-resize-line"] {
  opacity: 0;
  transition: opacity 140ms ease, transform 140ms ease;
}
[data-testid^="desktop-resize-handle"] > [data-testid="desktop-resize-line-active"] {
  opacity: 1;
  transform: scaleX(1.5);
  transition: opacity 80ms ease, transform 80ms ease;
}
@media (hover: hover) {
  [data-testid^="desktop-resize-handle"]:hover > [data-testid="desktop-resize-line"] {
    opacity: 0.72;
  }
  [role="button"]:hover > [data-testid="desktop-book-stage"],
  [data-testid="desktop-book-card"]:hover [data-testid="desktop-book-stage"] {
    transform: perspective(900px) translateY(-8px) rotateY(-8deg) rotateX(2deg) scale(1.02);
  }
  [data-testid="desktop-book-card"]:hover [data-testid="book-silk-ribbon"] {
    transform: translateY(4px) rotate(-2.5deg);
  }
  [data-testid="desktop-book-card"]:hover [data-testid="book-shelf-shadow"] {
    transform: scaleX(0.9);
    opacity: 0.48;
  }
  [data-testid="vinyl-sleeve-card"]:hover {
    transform: translateY(-4px);
  }
  [data-testid="vinyl-sleeve-card"]:hover [data-testid="vinyl-peek-slide"] {
    transform: translateX(20%);
  }
  [data-testid="vinyl-sleeve-card"]:hover [data-testid="vinyl-peek-disc"] {
    transform: rotate(26deg);
  }
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-0"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-0"] {
    transform: translateX(-4px) rotate(-13deg);
  }
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-1"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-1"] {
    transform: translateX(4px) rotate(13deg);
  }
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-2"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-2"] {
    transform: translateY(-4px) scale(1.05);
  }
  [data-testid="excerpt-slip-card"]:hover {
    transform: translateY(-2px);
  }
  [data-testid="desktop-reader-edge-prev"]:hover,
  [data-testid="desktop-reader-edge-next"]:hover {
    opacity: 0.96;
    transform: scale(1.06);
  }
  [data-testid="reader-progress-scrubber"]:hover [data-testid="reader-scrubber-rail"] {
    height: 6px;
  }
  [data-testid="reader-curl-corner-prev"]:hover {
    opacity: 0.96;
    transform: translate(2px, -2px) scale(1.12);
  }
  [data-testid="reader-curl-corner-next"]:hover {
    opacity: 0.96;
    transform: translate(-2px, -2px) scale(1.12);
  }
  [data-testid="desktop-music-bubble"]:hover {
    transform: scale(1.06);
  }
}
input:focus,
input:focus-visible,
textarea:focus,
textarea:focus-visible {
  outline: none;
}
[data-testid="desktop-page-header"],
[data-testid="desktop-sidebar-brand"],
[data-testid="desktop-reader-topbar"],
[data-testid="file-preview-header"],
[data-testid="desktop-reader-drag"] {
  -webkit-app-region: drag;
  -webkit-user-select: none;
}
[data-testid="desktop-page-header"] [role="button"],
[data-testid="desktop-page-header"] [role="link"],
[data-testid="desktop-page-header"] [role="switch"],
[data-testid="desktop-page-header"] [role="tab"],
[data-testid="desktop-page-header"] input,
[data-testid="desktop-page-header"] textarea,
[data-testid="desktop-page-header"] select,
[data-testid="desktop-sidebar-brand"] [role="button"],
[data-testid="desktop-sidebar-brand"] [role="link"],
[data-testid="desktop-sidebar-brand"] [role="link"] *,
[data-testid="desktop-reader-topbar"] [role="button"],
[data-testid="desktop-reader-topbar"] [role="link"],
[data-testid="desktop-reader-topbar"] input,
[data-testid="file-preview-header"] [role="button"],
[data-testid="file-preview-header"] [role="link"] {
  -webkit-app-region: no-drag;
}
html[data-desktop-fullscreen="true"] [data-testid="desktop-sidebar"] { padding-top: 14px !important; }
html[data-desktop-fullscreen="true"] [data-testid="desktop-reader-topbar"],
html[data-desktop-fullscreen="true"] [data-testid="file-preview-header"] { padding-left: 16px !important; }
@keyframes still-page-enter {
  from { opacity: 0; transform: translateY(3px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes still-eq-a {
  0%, 100% { transform: scaleY(0.28); }
  45% { transform: scaleY(0.95); }
  72% { transform: scaleY(0.45); }
}
@keyframes still-eq-b {
  0%, 100% { transform: scaleY(0.88); }
  38% { transform: scaleY(0.3); }
  68% { transform: scaleY(1); }
}
@keyframes still-eq-c {
  0%, 100% { transform: scaleY(0.42); }
  32% { transform: scaleY(1); }
  64% { transform: scaleY(0.34); }
}
@keyframes still-eq-d {
  0%, 100% { transform: scaleY(0.68); }
  50% { transform: scaleY(0.26); }
  80% { transform: scaleY(0.9); }
}
@keyframes still-vinyl-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes still-aura-breathe {
  0%, 100% { transform: scale(1.04); opacity: 0.78; }
  50% { transform: scale(1.1); opacity: 0.96; }
}
@keyframes still-popover-in {
  from { opacity: 0; transform: translateY(4px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes still-curl-double-next {
  0% { transform: rotateY(0deg); opacity: 0.98; }
  75% { opacity: 0.96; }
  100% { transform: rotateY(-180deg); opacity: 0; }
}
@keyframes still-curl-double-prev {
  0% { transform: rotateY(0deg); opacity: 0.98; }
  75% { opacity: 0.96; }
  100% { transform: rotateY(180deg); opacity: 0; }
}
@keyframes still-curl-single-next {
  0% { transform: rotateY(0deg); opacity: 0.96; }
  72% { opacity: 0.88; }
  100% { transform: rotateY(-108deg); opacity: 0; }
}
@keyframes still-curl-single-prev {
  0% { transform: rotateY(-108deg); opacity: 0.88; }
  72% { opacity: 0.92; }
  100% { transform: rotateY(0deg); opacity: 0; }
}
@keyframes still-curl-shadow-next {
  0% { opacity: 0; transform: translateX(48%); }
  45% { opacity: 0.72; }
  100% { opacity: 0; transform: translateX(-56%); }
}
@keyframes still-curl-shadow-prev {
  0% { opacity: 0; transform: translateX(-48%); }
  45% { opacity: 0.72; }
  100% { opacity: 0; transform: translateX(56%); }
}
@keyframes still-slide-veil-next {
  0% { opacity: 0; transform: translateX(52%); }
  42% { opacity: 1; }
  100% { opacity: 0; transform: translateX(-52%); }
}
@keyframes still-slide-veil-prev {
  0% { opacity: 0; transform: translateX(-52%); }
  42% { opacity: 1; }
  100% { opacity: 0; transform: translateX(52%); }
}
[data-testid='still-page'] { animation: still-page-enter 200ms cubic-bezier(0.22, 0.61, 0.36, 1); }
@media (prefers-reduced-motion: reduce) {
  [data-testid='still-page'] { animation: none; }
  [role="button"], [role="link"], [role="switch"], [role="menuitem"] { transition: none; }
  [data-testid="desktop-book-stage"],
  [data-testid="book-silk-ribbon"],
  [data-testid="book-shelf-shadow"],
  [data-testid="vinyl-sleeve-card"],
  [data-testid="vinyl-peek-slide"],
  [data-testid="vinyl-peek-disc"],
  [data-testid="vinyl-peek-disc-playing"],
  [data-testid="book-list-fan-0"],
  [data-testid="book-list-fan-1"],
  [data-testid="book-list-fan-2"],
  [data-testid="excerpt-slip-card"] { transition: none; }
  [data-testid="desktop-reader-edge-prev"],
  [data-testid="desktop-reader-edge-next"],
  [data-testid="reader-scrubber-rail"] { transition: none; }
  [data-testid="reader-selection-popover"],
  [data-testid="reader-highlight-popover"] { animation: none; }
  [data-testid="reader-curl-corner-prev"],
  [data-testid="reader-curl-corner-next"] { transition: none; }
  [data-testid="desktop-music-bubble"] { transition: none; }
  [data-testid="desktop-music-bubble-expanded"] { animation: none; }
  [data-testid^="desktop-resize-handle"] > [data-testid="desktop-resize-line"],
  [data-testid^="desktop-resize-handle"] > [data-testid="desktop-resize-line-active"] { transition: none; }
  [data-testid="music-mini-spin-playing"],
  [data-testid="vinyl-peek-disc-playing"],
  [data-testid="music-ambient-aura"],
  [data-testid="music-eq-playing"] [data-testid="music-eq-bar-0"],
  [data-testid="music-eq-playing"] [data-testid="music-eq-bar-1"],
  [data-testid="music-eq-playing"] [data-testid="music-eq-bar-2"],
  [data-testid="music-eq-playing"] [data-testid="music-eq-bar-3"] { animation: none; }
  [role="button"]:hover > [data-testid="desktop-book-stage"],
  [data-testid="desktop-book-card"]:hover [data-testid="desktop-book-stage"],
  [data-testid="desktop-book-card"]:hover [data-testid="book-silk-ribbon"],
  [data-testid="desktop-book-card"]:hover [data-testid="book-shelf-shadow"],
  [data-testid="vinyl-sleeve-card"]:hover,
  [data-testid="vinyl-sleeve-card"]:hover [data-testid="vinyl-peek-slide"],
  [data-testid="vinyl-sleeve-card"]:hover [data-testid="vinyl-peek-disc"],
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-0"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-0"],
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-1"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-1"],
  [data-testid="book-list-cover"]:hover [data-testid="book-list-fan-2"],
  [role="button"]:hover [data-testid="book-list-cover"] [data-testid="book-list-fan-2"],
  [data-testid="excerpt-slip-card"]:hover { transform: none; }
}
body::after {
  position: fixed;
  inset: 0;
  z-index: 9999;
  pointer-events: none;
  opacity: 0.022;
  content: '';
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.55'/%3E%3C/svg%3E");
  background-size: 160px 160px;
  mix-blend-mode: multiply;
}
html[data-desktop-theme="midnight"] body::after { display: none; }
@media (prefers-reduced-motion: reduce) {
  body::after { display: none; }
}
body { overflow: hidden !important; }
* { scrollbar-width: thin; scrollbar-color: var(--still-scrollbar, rgba(29, 36, 32, 0.2)) transparent; }
::-webkit-scrollbar { width: 9px; height: 9px; }
::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 6px;
  background: var(--still-scrollbar, rgba(29, 36, 32, 0.2));
  background-clip: content-box;
}
::-webkit-scrollbar-thumb:hover { background: var(--still-scrollbar-hover, rgba(29, 36, 32, 0.36)); background-clip: content-box; }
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
 * 桌面端信息架构的外壳。采用与纸面同色系的克制侧栏，
 * 取消静态全局顶栏，搜索与新建合入侧栏，所有页面共享单层页头。
 */
export function DesktopShell({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const title = sectionTitleFor(pathname);
  const { configLoaded, enabled: aiEnabled } = useAi();
  const { media, people, todayCheckIn, preferences } = useAppState();
  const { width: windowWidth } = useWindowDimensions();
  const [collapsed, setCollapsed] = useState(false);
  const sidebarPane = useResizablePaneWidth({
    storageKey: 'shell-sidebar',
    defaultWidth: DESKTOP_SIDEBAR_WIDTH,
    minWidth: 176,
    maxWidth: 340,
    containerWidth: windowWidth,
    minMainWidth: 520,
  });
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
    const isDark = preferences.appearanceTheme === 'midnight';
    const root = document.documentElement;
    root.dataset.desktopTheme = preferences.appearanceTheme;
    root.style.setProperty('--still-paper', colors.paper);
    root.style.setProperty('--still-ink', colors.ink);
    root.style.setProperty('--still-focus', colors.life);
    root.style.setProperty('--still-hover', colors.chrome.hover);
    root.style.setProperty('--still-scrollbar', isDark ? 'rgba(240, 242, 235, 0.18)' : 'rgba(29, 36, 32, 0.18)');
    root.style.setProperty('--still-scrollbar-hover', isDark ? 'rgba(240, 242, 235, 0.34)' : 'rgba(29, 36, 32, 0.34)');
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
  const accountSignature = preferences.profileSignature.trim();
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
  const searchShortcut = getDesktopBridge()?.app.platform === 'darwin' ? '⌘K' : 'Ctrl K';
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
          <SymbolView name={item.icon} style={{ pointerEvents: 'none' }} size={17} tintColor={active ? colors.chrome.activeInk : colors.chrome.inkFaint} type="hierarchical" />
        </View>
        {collapsed ? null : <Text numberOfLines={1} style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>}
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
      <View testID="desktop-sidebar" style={[styles.sidebar, isMacWindow && styles.sidebarMac, !collapsed && { width: sidebarPane.width }, collapsed && styles.sidebarCollapsed]}>
        <View style={[styles.brandRow, collapsed && styles.brandRowCollapsed]} testID="desktop-sidebar-brand">
          {collapsed ? (
            <>
              <Pressable
                accessibilityHint="展开左侧导航"
                accessibilityLabel="展开侧栏"
                accessibilityRole="button"
                accessibilityState={{ expanded: false }}
                onPress={() => setCollapsed(false)}
                style={({ pressed }) => [styles.collapseButton, styles.collapseButtonCentered, pressed && styles.pressed]}
              >
                <SymbolView name={{ android: 'keyboard_double_arrow_right', ios: 'chevron.right.2', web: 'keyboard_double_arrow_right' }} style={{ pointerEvents: 'none' }} size={15} tintColor={colors.chrome.inkMuted} type="hierarchical" />
              </Pressable>
              <Pressable
                accessibilityHint="打开我的页面"
                accessibilityLabel={`我的：${accountName}`}
                accessibilityRole="link"
                accessibilityState={{ selected: accountActive }}
                {...(accountActive ? { 'aria-current': 'page' as const } : {})}
                onPress={() => {
                  if (pathname === '/data') setNavigationEpoch((value) => value + 1);
                  else router.replace('/(tabs)/data' as RelativePathString, { withAnchor: true });
                }}
                style={({ pressed }) => [styles.accountButtonCollapsed, accountActive && styles.accountButtonActive, pressed && styles.pressed]}
              >
                <InitialAvatar imageLabel={`${accountName}的头像`} label={accountName} seed="self" size={26} style={[styles.accountAvatar, accountActive && styles.accountAvatarActive]} uri={accountAvatar?.localPath} />
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                accessibilityHint="打开我的页面"
                accessibilityLabel={`我的：${accountName}`}
                accessibilityRole="link"
                accessibilityState={{ selected: accountActive }}
                {...(accountActive ? { 'aria-current': 'page' as const } : {})}
                onPress={() => {
                  if (pathname === '/data') setNavigationEpoch((value) => value + 1);
                  else router.replace('/(tabs)/data' as RelativePathString, { withAnchor: true });
                }}
                style={({ pressed }) => [styles.accountButton, accountActive && styles.accountButtonActive, pressed && styles.pressed]}
              >
                <InitialAvatar imageLabel={`${accountName}的头像`} label={accountName} seed="self" size={accountSignature ? 30 : 26} style={[styles.accountAvatar, accountActive && styles.accountAvatarActive]} uri={accountAvatar?.localPath} />
                <View style={styles.accountCopy}>
                  <Text numberOfLines={1} style={[styles.accountName, accountActive && styles.accountNameActive]}>{accountName}</Text>
                  {accountSignature ? <Text numberOfLines={1} style={styles.accountSignature} testID="desktop-sidebar-signature">{accountSignature}</Text> : null}
                </View>
              </Pressable>
              <Pressable
                accessibilityLabel="收起侧栏"
                accessibilityRole="button"
                accessibilityState={{ expanded: true }}
                onPress={() => setCollapsed(true)}
                style={({ pressed }) => [styles.collapseButton, pressed && styles.pressed]}
              >
                <SymbolView name={{ android: 'keyboard_double_arrow_left', ios: 'chevron.left.2', web: 'keyboard_double_arrow_left' }} style={{ pointerEvents: 'none' }} size={15} tintColor={colors.chrome.inkMuted} type="hierarchical" />
              </Pressable>
            </>
          )}
        </View>

        <View style={[styles.sidebarActions, collapsed && styles.sidebarActionsCollapsed]}>
          <Pressable
            accessibilityHint={`打开命令面板（${searchShortcut}）`}
            accessibilityLabel="搜索"
            accessibilityRole="button"
            onPress={openCommand}
            style={({ pressed }) => [styles.searchTrigger, collapsed && styles.searchTriggerCollapsed, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={15} tintColor={colors.chrome.inkFaint} type="hierarchical" />
            {collapsed ? null : (
              <>
                <Text numberOfLines={1} style={styles.searchPlaceholder}>搜索</Text>
                <View style={styles.searchShortcut}><Text style={styles.searchShortcutText}>{searchShortcut}</Text></View>
              </>
            )}
          </Pressable>

          <Pressable
            accessibilityLabel="新建记录"
            accessibilityRole="button"
            testID="desktop-new-post"
            onPress={openNewRecord}
            style={({ pressed }) => [styles.newButton, collapsed && styles.newButtonCollapsed, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.onLife} type="hierarchical" />
            {collapsed ? null : <Text style={styles.newButtonLabel}>新建记录</Text>}
          </Pressable>
        </View>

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
              <SymbolView name={{ android: 'settings', ios: 'gearshape', web: 'settings' }} style={{ pointerEvents: 'none' }} size={17} tintColor={pathname.startsWith('/settings') ? colors.chrome.activeInk : colors.chrome.inkFaint} type="hierarchical" />
            </View>
            {collapsed ? null : <Text style={[styles.navLabel, pathname.startsWith('/settings') && styles.navLabelActive]}>设置</Text>}
          </Pressable>
        </View>
      </View>

      {!collapsed ? (
        <DesktopResizeHandle
          accessibilityLabel="调整侧栏宽度（双击重置）"
          edge="right"
          maxWidth={sidebarPane.maxWidth}
          minWidth={176}
          onReset={sidebarPane.reset}
          onResize={sidebarPane.setWidth}
          testID="desktop-resize-handle:shell-sidebar"
          width={sidebarPane.width}
        />
      ) : null}

      <View style={styles.main}>
        {usesCustomWindowControls ? <DesktopWindowControls maximized={windowMaximized} /> : null}
        <View style={styles.content}>
          <DesktopUpdateProvider>
            <View key={`${pageKey}:${navigationEpoch}`} testID="still-page" style={styles.page}>
              {activePersonId ? (
                <DesktopSplitPane defaultWidth={DESKTOP_SECONDARY_RAIL_WIDTH} maxWidth={420} minWidth={188} sidebar={<DesktopPeoplePane activePersonId={activePersonId} />} storageKey="people">{children}</DesktopSplitPane>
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
            { id: 'edit', label: '编辑人物', onPress: () => router.push(`/person/edit/${contextMenu.personId}` as RelativePathString) },
            {
              id: 'copy-name',
              label: '复制姓名',
              separatorBefore: true,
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
    width: DESKTOP_SIDEBAR_WIDTH,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 12,
    backgroundColor: colors.chrome.background,
    borderRightWidth: 1,
    borderRightColor: colors.chrome.line
  },
  sidebarCollapsed: { width: DESKTOP_SIDEBAR_COLLAPSED_WIDTH, paddingHorizontal: 8, alignItems: 'center' },
  sidebarMac: { paddingTop: 42 },
  brandRow: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, alignSelf: 'stretch' },
  brandRowCollapsed: { flexDirection: 'column', alignItems: 'center', gap: 6 },
  accountButton: { flex: 1, minWidth: 0, minHeight: 36, paddingHorizontal: 6, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8 },
  accountButtonCollapsed: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  accountButtonActive: { backgroundColor: colors.chrome.active },
  accountAvatar: { borderWidth: 1, borderColor: colors.chrome.line, flexShrink: 0 },
  accountAvatarActive: { borderColor: colors.life },
  accountCopy: { flex: 1, minWidth: 0, justifyContent: 'center' },
  accountName: { color: colors.chrome.ink, fontFamily: typography.body, fontSize: 13.5, lineHeight: 17, fontWeight: '600' },
  accountNameActive: { color: colors.chrome.activeInk },
  accountSignature: { marginTop: 1, color: colors.chrome.inkFaint, fontFamily: typography.body, fontSize: 11, lineHeight: 14 },
  collapseButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  collapseButtonCentered: { width: 34, height: 34, borderRadius: 8 },
  sidebarActions: { marginTop: 10, marginBottom: 12, gap: 6, alignSelf: 'stretch' },
  sidebarActionsCollapsed: { alignItems: 'center' },
  searchTrigger: {
    height: 32,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: colors.chrome.line,
    borderRadius: 8,
    backgroundColor: colors.paper
  },
  searchTriggerCollapsed: { width: 34, height: 34, paddingHorizontal: 0, justifyContent: 'center', borderWidth: 0, backgroundColor: 'transparent' },
  searchPlaceholder: { flex: 1, color: colors.chrome.inkFaint, fontSize: 12.5 },
  searchShortcut: { minWidth: 22, height: 18, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.chrome.line, borderRadius: 4, backgroundColor: colors.chrome.background },
  searchShortcutText: { color: colors.chrome.inkFaint, fontFamily: typography.mono, fontSize: 10 },
  newButton: {
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.life,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6
  },
  newButtonCollapsed: { width: 34, height: 34, paddingHorizontal: 0 },
  newButtonLabel: { color: colors.onLife, fontSize: 13, fontWeight: '600' },
  nav: { gap: 2 },
  navItem: {
    height: 34,
    borderRadius: 8,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9
  },
  navItemCollapsed: { width: 36, height: 34, paddingHorizontal: 0, justifyContent: 'center' },
  navItemActive: { backgroundColor: colors.chrome.active },
  navIconSlot: { width: 18, alignItems: 'center', justifyContent: 'center' },
  navLabel: { flexShrink: 1, color: colors.chrome.inkMuted, fontSize: 13.5, fontWeight: '500' },
  navLabelActive: { color: colors.chrome.activeInk, fontWeight: '600' },
  navScroll: { flex: 1, minHeight: 0, alignSelf: 'stretch' },
  navScrollContent: { paddingBottom: spacing.sm },
  navGroup: { marginTop: 14, paddingTop: 10, gap: 3, borderTopWidth: 1, borderTopColor: colors.chrome.line },
  navGroupCollapsed: { marginTop: 8, paddingTop: 8, alignItems: 'center' },
  navGroupLabel: { paddingHorizontal: 10, marginBottom: 3, color: colors.chrome.inkFaint, fontSize: 11, fontWeight: '500' },
  navGroupLabelFirst: { marginBottom: 4 },
  sidebarFooter: { marginTop: 'auto', paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.chrome.line, alignSelf: 'stretch', alignItems: 'stretch' },
  main: { flex: 1, minWidth: 0, position: 'relative' },
  windowControls: { position: 'absolute', top: 0, right: 0, height: DESKTOP_HEADER_HEIGHT, flexDirection: 'row', zIndex: 10000 },
  windowControl: { width: 46, height: DESKTOP_HEADER_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  windowControlHover: { backgroundColor: colors.chrome.hover },
  windowControlCloseHover: { backgroundColor: colors.danger },
  content: { flex: 1, minHeight: 0 },
  page: { flex: 1, minHeight: 0 },
  pressed: { opacity: 0.72 }
}));
