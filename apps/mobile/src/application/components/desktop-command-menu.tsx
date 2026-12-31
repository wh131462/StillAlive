import { useRouter, type RelativePathString } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../state/app-state';
import { personDisplayName } from '../../features/people/person-profile';
import { withoutEmbeddedAttachments } from '../../features/journal/embedded-media';
import { createThemedStyles, floatingShadow, TABULAR_NUMS } from '../../shared/theme/app-theme';

interface DesktopCommandMenuProps {
  onClose(): void;
  onNewPost(): void;
  onToggleSidebar(): void;
}

interface CommandItem {
  id: string;
  kind: '页面' | '操作' | '记录' | '人物';
  title: string;
  subtitle: string;
  run(): void;
}

const PAGE_ITEMS: Array<{ title: string; subtitle: string; href: string }> = [
  { title: '空间', subtitle: '回到今天的首页时间线', href: '/' },
  { title: '日历', subtitle: '按月份回看每一天', href: '/time' },
  { title: '人物', subtitle: '查看人物列表与关系', href: '/people' },
  { title: '我的', subtitle: '个人资料、偏好与功能入口', href: '/data' },
  { title: '设置', subtitle: '外观、提醒与数据设置', href: '/settings' },
  { title: '数据与备份', subtitle: '导入备份、导出完整备份', href: '/backup' },
  { title: '相册', subtitle: '个人相册与媒体', href: '/person/albums' },
  { title: '密码', subtitle: '本机加密的密码', href: '/vault' },
  { title: '书架', subtitle: '电子书与阅读进度', href: '/bookshelf' },
  { title: '音乐', subtitle: '本地音乐与播放队列', href: '/music-box' },
  { title: '账本', subtitle: '收入与支出记录', href: '/ledger' },
  { title: '互联', subtitle: '局域网文件互传与同步', href: '/lan-sync' },
  { title: '对话', subtitle: 'AI 对话与设置', href: '/ai' }
];

function markdownSummary(markdown: string): string {
  const text = withoutEmbeddedAttachments(markdown)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^[>\s-]+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 64 ? `${text.slice(0, 64)}…` : text || '无正文记录';
}

/**
 * 桌面端命令面板（Cmd/Ctrl+K）。点击或键盘选择会立即导航，
 * 关闭后由父级恢复打开前的焦点。
 */
export function DesktopCommandMenu({ onClose, onNewPost, onToggleSidebar }: DesktopCommandMenuProps) {
  const router = useRouter();
  const { posts, people } = useAppState();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;
  const itemRefs = useRef<Map<number, View | null>>(new Map());

  const items = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = PAGE_ITEMS.map((page) => ({
      id: `page:${page.href}`,
      kind: '页面',
      title: page.title,
      subtitle: page.subtitle,
      run: () => router.navigate(page.href as RelativePathString)
    }));
    const actions: CommandItem[] = [
      { id: 'action:new-post', kind: '操作', title: '新建记录', subtitle: '写一条今天的记录', run: onNewPost },
      { id: 'action:toggle-sidebar', kind: '操作', title: '切换侧栏', subtitle: '展开或收起左侧导航', run: onToggleSidebar }
    ];
    const postItems: CommandItem[] = posts
      .slice()
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 80)
      .map((post) => ({
        id: `post:${post.id}`,
        kind: '记录',
        title: markdownSummary(post.bodyMarkdown),
        subtitle: `${post.dayKey}${post.locationName ? ` · ${post.locationName}` : ''}`,
        run: () => router.push(`/post/${post.id}`)
      }));
    const personItems: CommandItem[] = people.map((person) => ({
      id: `person:${person.id}`,
      kind: '人物',
      title: personDisplayName(person),
      subtitle: person.birthday
        ? `生日 ${person.birthday.calendar === 'lunar' ? '农历 ' : ''}${person.birthday.isLeapMonth ? '闰' : ''}${person.birthday.month}月${person.birthday.day}日`
        : '人物档案',
      run: () => router.push(`/person/${person.id}`)
    }));
    const all = [...pages, ...actions, ...postItems, ...personItems];
    const normalized = query.trim().toLowerCase();
    if (!normalized) return all.slice(0, 18);
    return all.filter((item) => `${item.title} ${item.subtitle} ${item.kind}`.toLowerCase().includes(normalized)).slice(0, 18);
  }, [onNewPost, onToggleSidebar, people, posts, query, router]);

  useEffect(() => setActiveIndex(0), [query]);

  useEffect(() => {
    const node = itemRefs.current.get(activeIndex) as unknown as { scrollIntoView?: (options?: ScrollIntoViewOptions) => void } | null;
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (items.length === 0) return;
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((current) => (current + direction + items.length) % items.length);
        return;
      }
      if (event.key === 'Enter') {
        const item = items[activeIndexRef.current];
        if (!item) return;
        event.preventDefault();
        onClose();
        item.run();
      }
    };
    // capture 阶段监听：react-native-web 的 TextInput 可能在冒泡阶段处理/
    // 阻止按键事件，全局快捷键必须在它之前接管。
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [items, onClose]);

  const activate = (item: CommandItem): void => {
    onClose();
    item.run();
  };

  return (
    <View style={styles.overlay}>
      <Pressable accessibilityLabel="关闭搜索" accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityLabel="搜索面板" style={styles.panel}>
        <View style={styles.inputRow} testID="desktop-command-input-row">
          <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
          <TextInput
            accessibilityLabel="搜索记录、人物或功能"
            autoFocus
            onChangeText={setQuery}
            placeholder="搜索记录、人物或功能"
            placeholderTextColor={colors.inkFaint}
           style={styles.input}
            testID="desktop-command-input"
            value={query}
          />
          <Text style={styles.escHint}>Esc</Text>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.results}>
          {items.length === 0 ? <Text style={styles.empty}>没有找到结果</Text> : null}
          {items.map((item, index) => (
            <Pressable
              accessibilityLabel={`${item.kind}：${item.title}`}
              accessibilityRole="button"
              key={item.id}
              onHoverIn={() => setActiveIndex(index)}
              onPress={() => activate(item)}
              ref={(node) => { itemRefs.current.set(index, node); }}
              style={[styles.resultRow, index === activeIndex && styles.resultRowActive]}
            >
              <View style={[styles.resultKindPill, index === activeIndex && styles.resultKindPillActive]}>
                <Text style={[styles.resultKind, index === activeIndex && styles.resultKindActive]}>{item.kind}</Text>
              </View>
              <View style={styles.resultCopy}>
                <Text numberOfLines={1} style={styles.resultTitle}>{item.title}</Text>
                <Text numberOfLines={1} style={styles.resultSubtitle}>{item.subtitle}</Text>
              </View>
              {index === activeIndex ? <Text style={styles.resultEnter}>↵</Text> : null}
            </Pressable>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <Text style={styles.footerText}>↑↓ 选择 · Enter 打开 · Esc 关闭</Text>
        </View>
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    alignItems: 'center',
    paddingTop: 96,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.backdrop
  },
  panel: {
    width: '100%',
    maxWidth: 620,
    maxHeight: 520,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.sheet,
    ...floatingShadow(),
  },
  inputRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft
  },
  input: {
    flex: 1,
    height: 48,
    color: colors.ink,
    fontSize: typography.size.bodyLarge
  },
  escHint: {
    color: colors.inkFaint,
    fontSize: typography.size.meta,
    fontFamily: typography.mono,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: 5,
    paddingVertical: 2
  },
  results: { maxHeight: 420 },
  empty: { padding: spacing.lg, color: colors.inkFaint, fontSize: typography.size.body },
  resultRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.lineSoft
  },
  resultRowActive: { backgroundColor: colors.lifeLight },
  resultKindPill: {
    minWidth: 38,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: colors.sheetSubtle,
    alignItems: 'center',
  },
  resultKindPillActive: { backgroundColor: colors.paper },
  resultKind: {
    color: colors.inkFaint,
    fontSize: 10.5,
    fontWeight: '600',
    textAlign: 'center'
  },
  resultKindActive: { color: colors.life },
  resultCopy: { flex: 1, minWidth: 0 },
  resultTitle: { color: colors.ink, fontSize: 13.5, fontWeight: '600' },
  resultSubtitle: { marginTop: 1, color: colors.inkFaint, fontSize: 11.5, ...TABULAR_NUMS },
  resultEnter: { color: colors.inkFaint, fontSize: 14 },
  footer: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  footerText: { color: colors.inkFaint, fontSize: typography.size.meta }
}));
