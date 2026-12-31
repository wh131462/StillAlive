import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Book, BookExcerpt } from '@still-alive/types';
import { colors, getActiveColorTheme, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { useAi } from '../../application/ai/ai-provider';
import { buildExcerptExplainMessages } from '../../application/ai/ai-tasks';
import { aiErrorMessage } from '../ai/ai-copy';
import { AiResultSheet } from '../ai/ai-result-sheet';
import { feedback } from '../../shared/feedback';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { desktopContentStyle } from '../../shared/theme/desktop-layout';
import { BookMiniCover, hasRealBookAuthor } from './book-visuals';

interface ExcerptGroup {
  key: string;
  title: string;
  book: Book | null;
  items: BookExcerpt[];
}

export function ExcerptsContent({ showIntro = true }: { showIntro?: boolean }) {
  const router = useRouter();
  const desktop = isDesktopShell();
  const { bookExcerpts, books, deleteBookExcerpt, media, ready, updateBookExcerpt } = useAppState();
  const [query, setQuery] = useState('');
  const [wallWidth, setWallWidth] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ excerpt: BookExcerpt; x: number; y: number } | null>(null);
  const ai = useAi();
  const [aiSheet, setAiSheet] = useState<{ open: boolean; loading: boolean; text: string; error: string | null; excerpt: BookExcerpt | null }>({ open: false, loading: false, text: '', error: null, excerpt: null });
  const bookById = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);
  const groups = useMemo<ExcerptGroup[]>(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const values = new Map<string, ExcerptGroup>();
    for (const excerpt of bookExcerpts) {
      const book = excerpt.bookId ? bookById.get(excerpt.bookId) ?? null : null;
      const title = book?.title || excerpt.bookTitle || '原书已删除';
      const haystack = `${excerpt.text} ${excerpt.note ?? ''} ${title} ${excerpt.chapterTitle ?? ''}`.toLocaleLowerCase();
      if (normalized && !haystack.includes(normalized)) continue;
      const key = excerpt.bookId ?? `deleted:${title}`;
      const existing = values.get(key);
      if (existing) existing.items.push(excerpt);
      else values.set(key, { key, title, book, items: [excerpt] });
    }
    return [...values.values()].sort((left, right) => (right.items[0]?.createdAt ?? '').localeCompare(left.items[0]?.createdAt ?? ''));
  }, [bookById, bookExcerpts, query]);
  const total = bookExcerpts.length;
  const twoColumn = desktop && wallWidth >= 700;

  const editNote = (excerpt: BookExcerpt) => {
    feedback.prompt('编辑书摘备注', '这句书摘让你想到什么？', (value) => {
      void updateBookExcerpt({ ...excerpt, note: value.trim() || null })
        .then(() => feedback.notice('备注已保存'))
        .catch((cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'));
    }, excerpt.note ?? '');
  };

  const writeReflection = (excerpt: BookExcerpt) => {
    if (!excerpt.bookId) { feedback.notice('原书已删除，无法打开观后感编辑器'); return; }
    router.push({ pathname: '/editor', params: { sourceBookId: excerpt.bookId, sourceExcerptId: excerpt.id } });
  };

  const remove = (excerpt: BookExcerpt) => {
    feedback.alert('删除这条书摘？', '删除后无法恢复；引用它的读书笔记仍会保留快照。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void deleteBookExcerpt(excerpt.id).catch((cause: unknown) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')) },
    ]);
  };

  const explainWithAi = async (excerpt: BookExcerpt) => {
    if (!ai.enabled) {
      feedback.alert('AI 功能未启用', '启用后可以让 AI 解释这段摘抄。');
      return;
    }
    const bookTitle = excerpt.bookId ? bookById.get(excerpt.bookId)?.title ?? excerpt.bookTitle ?? '未知书籍' : excerpt.bookTitle ?? '未知书籍';
    setAiSheet({ open: true, loading: true, text: '', error: null, excerpt });
    try {
      const result = await ai.chat(buildExcerptExplainMessages({ text: excerpt.text, bookTitle, chapterTitle: excerpt.chapterTitle ?? null }), { taskId: 'excerpt.explain', maxOutputTokens: 300, temperature: 0.5, reasoningEffort: 'off' });
      setAiSheet({ open: true, loading: false, text: result.text.trim(), error: null, excerpt });
    } catch (cause) {
      setAiSheet({ open: true, loading: false, text: '', error: aiErrorMessage(cause), excerpt });
    }
  };

  const saveAiExplanation = () => {
    const excerpt = aiSheet.excerpt;
    if (!excerpt || !aiSheet.text) return;
    const writeNote = (note: string) => {
      void updateBookExcerpt({ ...excerpt, note })
        .then(() => { feedback.notice('已写入备注'); setAiSheet((current) => ({ ...current, open: false })); })
        .catch((cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'));
    };
    const existing = excerpt.note?.trim();
    if (existing) {
      feedback.alert('这条摘抄已有备注', '要替换原来的备注，还是把 AI 解读追加到末尾？', [
        { text: '取消', style: 'cancel' },
        { text: '替换', style: 'destructive', onPress: () => writeNote(aiSheet.text) },
        { text: '追加', onPress: () => writeNote(`${existing}\n\n${aiSheet.text}`) },
      ]);
      return;
    }
    writeNote(aiSheet.text);
  };

  const openActions = (excerpt: BookExcerpt) => feedback.alert('书摘操作', undefined, [
    { text: '编辑备注', onPress: () => editNote(excerpt) },
    ...(ai.enabled ? [{ text: 'AI 解读', onPress: () => void explainWithAi(excerpt) }] : []),
    ...(excerpt.bookId ? [{ text: '写观后感', onPress: () => writeReflection(excerpt) }] : []),
    { text: '删除', style: 'destructive' as const, onPress: () => remove(excerpt) },
    { text: '取消', style: 'cancel' as const },
  ]);

  const copyExcerpt = (excerpt: BookExcerpt) => {
    void Clipboard.setStringAsync(excerpt.text)
      .then(() => feedback.notice('已复制书摘'))
      .catch(() => feedback.alert('复制失败', '请稍后重试。'));
  };

  const openExcerpt = (excerpt: BookExcerpt) => {
    if (!excerpt.bookId) { feedback.notice('原书已删除，这条书摘仍保留在本地'); return; }
    router.push({ pathname: '/reader', params: { id: excerpt.bookId, excerptId: excerpt.id } });
  };

  return <View onLayout={(event) => setWallWidth(event.nativeEvent.layout.width)}>
    {showIntro && !desktop ? <View style={styles.intro}>
      <Text style={styles.subtitle}>原书删除后，书摘与快照仍会保留。</Text>
    </View> : null}
      <View accessibilityRole="search" style={[styles.searchField, desktop && styles.desktopSearchField]}>
        <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={desktop ? 15 : 17} tintColor={colors.inkFaint} type="hierarchical" />
        <TextInput accessibilityLabel="搜索书摘" autoCorrect={false} onChangeText={setQuery} placeholder="搜索书摘、书名或备注" placeholderTextColor={colors.inkFaint} returnKeyType="search" style={[styles.searchInput, desktop && styles.desktopSearchInput]} value={query} />
        {query ? <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" hitSlop={8} onPress={() => setQuery('')} style={[styles.clearButton, desktop && styles.desktopClearButton]}><SymbolView name={{ android: 'close', ios: 'xmark.circle.fill', web: 'close' }} size={desktop ? 14 : 16} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
      </View>
      {!ready ? <Text style={styles.stateText}>正在打开本地书摘…</Text> : null}
      {ready && groups.length === 0 ? <View style={styles.empty}><SymbolView name={{ android: 'format_quote', ios: 'quote.bubble', web: 'format_quote' }} size={28} tintColor={colors.inkFaint} type="hierarchical" /><Text style={styles.emptyTitle}>{total ? '没有找到匹配的书摘' : '还没有书摘'}</Text><Text style={styles.emptyText}>{total ? '换一个关键词试试。' : desktop ? '在阅读器中选中正文即可保存摘抄。' : '在阅读器里长按选中正文，选择“摘抄”。'}</Text></View> : null}
      {groups.map((group) => <View key={group.key} style={styles.group}>
        <View style={styles.groupHeader}>
          {group.book ? (
            <BookMiniCover book={group.book} height={40} media={media} width={29} />
          ) : (
            <View style={styles.archivedBadge}>
              <SymbolView name={{ android: 'inventory_2', ios: 'archivebox', web: 'inventory_2' }} size={14} tintColor={colors.inkFaint} type="hierarchical" />
            </View>
          )}
          <View style={styles.groupCopy}>
            <Text numberOfLines={1} style={styles.groupTitle}>{group.title}</Text>
            {group.book && hasRealBookAuthor(group.book.author) ? (
              <Text numberOfLines={1} style={styles.groupMeta}>{group.book.author?.trim()}</Text>
            ) : !group.book ? (
              <Text style={styles.groupMeta}>已归档快照</Text>
            ) : null}
          </View>
          <View style={styles.groupCountPill}><Text style={styles.groupCount}>{group.items.length}</Text></View>
        </View>
        <View style={[styles.slipWall, twoColumn && styles.slipWallTwoCol]}>
          {group.items.map((excerpt) => (
            <ExcerptCard
              key={excerpt.id}
              aiEnabled={ai.enabled}
              desktop={desktop}
              excerpt={excerpt}
              halfWidth={twoColumn}
              onActions={() => openActions(excerpt)}
              onContextMenu={(x, y) => setContextMenu({ excerpt, x, y })}
              onCopy={() => copyExcerpt(excerpt)}
              onEditNote={() => editNote(excerpt)}
              onExplain={() => void explainWithAi(excerpt)}
              onOpen={() => openExcerpt(excerpt)}
              onReflect={() => writeReflection(excerpt)}
              onRemove={() => remove(excerpt)}
            />
          ))}
        </View>
      </View>)}
    {contextMenu ? (
      <DesktopContextMenu
        items={[
          { id: 'copy', label: '复制书摘', onPress: () => copyExcerpt(contextMenu.excerpt) },
          { id: 'note', label: '编辑备注', onPress: () => editNote(contextMenu.excerpt) },
          ...(ai.enabled ? [{ id: 'ai', label: 'AI 解读', onPress: () => void explainWithAi(contextMenu.excerpt) }] : []),
          ...(contextMenu.excerpt.bookId ? [{ id: 'reflect', label: '写观后感', onPress: () => writeReflection(contextMenu.excerpt) }] : []),
          { id: 'delete', label: '删除', destructive: true, separatorBefore: true, onPress: () => remove(contextMenu.excerpt) },
        ]}
        onClose={() => setContextMenu(null)}
        x={contextMenu.x}
        y={contextMenu.y}
      />
    ) : null}
    <AiResultSheet actionLabel="写入备注" error={aiSheet.error} hint="基于这条摘抄生成。" loading={aiSheet.loading} onAction={saveAiExplanation} onClose={() => setAiSheet((current) => ({ ...current, open: false }))} open={aiSheet.open} text={aiSheet.text} title="AI 解读" />
  </View>;
}

function ExcerptCard({
  aiEnabled,
  desktop,
  excerpt,
  halfWidth,
  onActions,
  onContextMenu,
  onCopy,
  onEditNote,
  onExplain,
  onOpen,
  onReflect,
  onRemove,
}: {
  aiEnabled: boolean;
  desktop: boolean;
  excerpt: BookExcerpt;
  halfWidth: boolean;
  onActions(): void;
  onContextMenu(x: number, y: number): void;
  onCopy(): void;
  onEditNote(): void;
  onExplain(): void;
  onOpen(): void;
  onReflect(): void;
  onRemove(): void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      onPointerEnter={desktop ? () => setHovered(true) : undefined}
      onPointerLeave={desktop ? () => setHovered(false) : undefined}
      style={[
        styles.excerpt,
        halfWidth && styles.excerptHalf,
        desktop && hovered && styles.excerptHover,
      ]}
      testID="excerpt-slip-card"
      {...(desktop ? {
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object : {})}
    >
      <Text accessible={false} importantForAccessibility="no" style={styles.quoteWatermark}>“</Text>
      <Pressable accessibilityLabel="打开书摘" accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.excerptBody, pressed && styles.pressed]}>
        <Text numberOfLines={6} style={styles.quote}>{excerpt.text}</Text>
        {excerpt.note ? (
          <View style={styles.noteBlock}>
            <Text numberOfLines={3} style={styles.note}>{excerpt.note}</Text>
          </View>
        ) : null}
      </Pressable>
      <View style={styles.excerptFooter}>
        <Text numberOfLines={1} style={styles.location}>{excerpt.chapterTitle || formatDate(excerpt.createdAt)}</Text>
        {desktop ? (
          <View style={[styles.desktopIconBar, !hovered && styles.desktopIconBarHidden]}>
            <SlipIconBtn icon={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} label="复制" onPress={onCopy} />
            <SlipIconBtn icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="备注" onPress={onEditNote} />
            {aiEnabled ? <SlipIconBtn icon={{ android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' }} label="AI 解读" onPress={onExplain} /> : null}
            {excerpt.bookId ? <SlipIconBtn icon={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} label="观后感" onPress={onReflect} /> : null}
            <SlipIconBtn danger icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除" onPress={onRemove} />
          </View>
        ) : (
          <Pressable accessibilityLabel="书摘操作" accessibilityRole="button" hitSlop={8} onPress={(event) => { event.stopPropagation(); onActions(); }} style={styles.moreButton}><SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
        )}
      </View>
    </View>
  );
}

function SlipIconBtn({
  danger = false,
  icon,
  label,
  onPress,
}: {
  danger?: boolean;
  icon: Parameters<typeof SymbolView>[0]['name'];
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.slipIconBtn, pressed && styles.pressed]}
      {...({ title: label } as object)}
    >
      <SymbolView name={icon} size={14} tintColor={danger ? colors.danger : colors.inkSoft} type="hierarchical" />
    </Pressable>
  );
}

export default function ExcerptsScreen() {
  const router = useRouter();
  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="全部书摘" />
    <AppKeyboardAvoidingView style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.content, isDesktopShell() && desktopContentStyle]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <ExcerptsContent />
      </ScrollView>
    </AppKeyboardAvoidingView>
  </SafeAreaView>;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  intro: { paddingBottom: spacing.md },
  subtitle: { color: colors.inkSoft, fontSize: 12, lineHeight: 18 },
  searchField: { minHeight: 46, paddingLeft: spacing.md, paddingRight: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  desktopSearchField: { minHeight: 34, height: 34, maxWidth: 320, paddingLeft: spacing.sm, paddingRight: 4, borderRadius: 8 },
  searchInput: { flex: 1, height: '100%', paddingVertical: 0, color: colors.ink, fontSize: 13 },
  desktopSearchInput: { fontSize: typography.size.caption },
  clearButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  desktopClearButton: { width: 24, height: 24 },
  stateText: { marginTop: spacing.lg, color: colors.inkFaint, fontSize: 11 },
  group: { marginTop: spacing.xl },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  archivedBadge: { width: 29, height: 40, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.sheetSubtle, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  groupCopy: { flex: 1, minWidth: 0 },
  groupTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18, fontWeight: '600' },
  groupMeta: { marginTop: 1, color: colors.inkFaint, fontSize: 11 },
  groupCountPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.sheetSubtle, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  groupCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  slipWall: { marginTop: spacing.sm, gap: spacing.sm },
  slipWallTwoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  excerpt: {
    position: 'relative',
    overflow: 'hidden',
    width: '100%',
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    borderLeftWidth: 3,
    borderLeftColor: colors.sunInk,
    borderRadius: 12,
    backgroundColor: colors.sheet,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 6px 16px rgba(0, 0, 0, 0.36)'
      : '0 4px 12px rgba(18, 26, 22, 0.05)',
  },
  excerptHalf: { width: '48.8%' },
  excerptHover: {
    borderColor: colors.lifeLine,
    borderLeftColor: colors.life,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 10px 24px rgba(0, 0, 0, 0.48)'
      : '0 10px 22px rgba(18, 26, 22, 0.09)',
  },
  quoteWatermark: { position: 'absolute', top: 4, right: 14, color: colors.sun, opacity: 0.16, fontFamily: typography.display, fontSize: 54, lineHeight: 54 },
  excerptBody: { position: 'relative', zIndex: 1 },
  quote: { color: colors.ink, fontFamily: typography.display, fontSize: 14.5, lineHeight: 24 },
  noteBlock: { marginTop: 10, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.lifeLine },
  note: { color: colors.inkSoft, fontSize: 12, lineHeight: 19 },
  excerptFooter: { marginTop: 12, minHeight: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  location: { flex: 1, minWidth: 0, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10.5, ...TABULAR_NUMS },
  desktopIconBar: { flexDirection: 'row', alignItems: 'center', gap: 2, padding: 2, borderRadius: 8, backgroundColor: colors.sheetSubtle, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  desktopIconBarHidden: { opacity: 0 },
  slipIconBtn: { width: 24, height: 22, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  moreButton: { width: 44, height: 32, alignItems: 'flex-end', justifyContent: 'center' },
  empty: { marginTop: spacing.xl, padding: spacing.xxl, alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  emptyText: { color: colors.inkFaint, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  pressed: { opacity: 0.7 },
}));
