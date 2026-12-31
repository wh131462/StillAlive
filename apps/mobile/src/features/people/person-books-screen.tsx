import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Book, Media } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopContentStyle } from '../../shared/theme/desktop-layout';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { BookHardcover, BookMiniCover, ShelfLedge, bookAuthorLabel, chunkIntoRows, hasRealBookAuthor } from '../bookshelf/book-visuals';
import { personDisplayName } from './person-profile';

export default function PersonBooksScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  const { books, media, people, personBooks, setPersonBooks } = useAppState();
  const person = personId ? people.find((item) => item.id === personId) : null;
  const displayName = person ? personDisplayName(person) : '';
  const [pickerVisible, setPickerVisible] = useState(false);
  const [search, setSearch] = useState('');
  const [gridWidth, setGridWidth] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ book: Book; x: number; y: number } | null>(null);
  const savingRef = useRef(false);
  const selectedIds = useMemo(() => new Set(personBooks.filter((entry) => entry.personId === personId).map((entry) => entry.bookId)), [personBooks, personId]);
  const selectionRef = useRef(selectedIds);
  const selectedBooks = useMemo(() => books.filter((book) => selectedIds.has(book.id)), [books, selectedIds]);
  const availableBooks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return books.filter((book) => !selectedIds.has(book.id) && (!query || `${book.title} ${book.author ?? ''}`.toLocaleLowerCase().includes(query)));
  }, [books, search, selectedIds]);
  const gap = spacing.xl;
  const avail = gridWidth || 840;
  const cols = Math.max(2, Math.floor((avail + gap) / (152 + gap)));
  const cardW = (avail - gap * (cols - 1)) / cols;
  const coverH = Math.min(228, Math.max(166, Math.ceil((cardW - 10) / 0.72)));
  const shelfRows = useMemo(() => chunkIntoRows(selectedBooks, cols), [cols, selectedBooks]);

  useEffect(() => { selectionRef.current = selectedIds; }, [selectedIds]);

  const updateSelection = async (bookId: string, selected: boolean) => {
    if (!person || savingRef.current) return;
    savingRef.current = true;
    const previous = selectionRef.current;
    const next = selected ? [...previous, bookId] : [...previous].filter((id) => id !== bookId);
    selectionRef.current = new Set(next);
    try {
      await setPersonBooks(person.id, next);
    } catch (cause) {
      selectionRef.current = previous;
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      savingRef.current = false;
    }
  };

  const openBook = (book: Book) => {
    if (book.parseStatus !== 'ready') {
      feedback.alert('暂时无法阅读', book.parseMessage || '这本书当前仅保存在书架中。');
      return;
    }
    router.push({ pathname: '/reader', params: { id: book.id } } as never);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader
        onBack={() => router.back()}
        right={desktop ? undefined : <ToolPageHeaderAction accessibilityLabel="添加喜欢的书籍" disabled={!person || !books.length} onPress={() => setPickerVisible(true)}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction>}
        title={person ? `${displayName}喜欢的书籍` : '喜欢的书籍'}
      />
      <ScrollView contentContainerStyle={[styles.container, desktop && desktopContentStyle]} showsVerticalScrollIndicator={false}>
        {desktop ? (
          <View style={styles.desktopStrip}>
            <View style={styles.desktopCountPill}><Text style={styles.desktopCountText}>{selectedBooks.length} 本书籍</Text></View>
            <Pressable accessibilityLabel="添加喜欢的书籍" accessibilityRole="button" disabled={!person || !books.length} onPress={() => setPickerVisible(true)} style={({ pressed }) => [styles.desktopAddBtn, (!person || !books.length) && styles.disabled, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={15} tintColor={colors.onLife} type="hierarchical" />
              <Text style={styles.desktopAddBtnText}>添加书籍</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.summary}>{selectedBooks.length} 本书籍</Text>
        )}
        {selectedBooks.length ? (
          desktop ? (
            <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={styles.shelfWall}>
              {shelfRows.map((row, rowIndex) => (
                <View key={`pb-shelf-${rowIndex}`}>
                  <View style={[styles.shelfBooksRow, { gap }]}>
                    {row.map((book) => (
                      <PersonBookShelfCard
                        key={book.id}
                        book={book}
                        coverHeight={coverH}
                        media={media}
                        onContextMenu={(x, y) => setContextMenu({ book, x, y })}
                        onPress={() => openBook(book)}
                        onRemove={() => void updateSelection(book.id, false)}
                        width={cardW}
                      />
                    ))}
                  </View>
                  <ShelfLedge />
                  <View style={[styles.shelfPlatesRow, { gap }]}>
                    {row.map((book) => (
                      <Pressable key={`pbp-${book.id}`} onPress={() => openBook(book)} style={[styles.bookPlate, { width: cardW }]}>
                        <Text numberOfLines={2} style={styles.plateTitle}>{book.title}</Text>
                        {hasRealBookAuthor(book.author) ? <Text numberOfLines={1} style={styles.plateAuthor}>{book.author?.trim()}</Text> : null}
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          ) : selectedBooks.map((book) => (
            <View key={book.id} style={styles.bookRow}>
              <Pressable accessibilityRole="button" onPress={() => openBook(book)} style={({ pressed }) => [styles.bookMain, pressed && styles.pressed]}>
                <BookMiniCover book={book} height={58} media={media} width={42} />
                <View style={styles.bookCopy}><Text numberOfLines={2} style={styles.bookTitle}>{book.title}</Text><Text numberOfLines={1} style={styles.bookMeta}>{bookAuthorLabel(book.author)}　{book.format.toUpperCase()}</Text></View>
              </Pressable>
              <Pressable accessibilityLabel={`从喜欢的书籍中移除 ${book.title}`} onPress={() => void updateSelection(book.id, false)} style={styles.removeButton}><SymbolView name={{ android: 'remove_circle_outline', ios: 'minus.circle', web: 'remove_circle_outline' }} size={19} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
            </View>
          ))
        ) : (
          <Pressable disabled={!person || !books.length} onPress={() => setPickerVisible(true)} style={({ pressed }) => [styles.empty, pressed && styles.pressed]}>
            <View style={styles.emptyIcon}><SymbolView name={{ android: 'auto_stories', ios: 'books.vertical', web: 'auto_stories' }} size={26} tintColor={colors.life} type="hierarchical" /></View>
            <Text style={styles.emptyTitle}>还没有喜欢的书籍</Text>
            {books.length ? <Text style={styles.emptyAction}>选择书籍</Text> : null}
          </Pressable>
        )}
      </ScrollView>

      {contextMenu ? (
        <DesktopContextMenu
          items={[
            ...(contextMenu.book.parseStatus === 'ready'
              ? [{ id: 'read', label: contextMenu.book.progress > 0 ? '继续阅读' : '开始阅读', onPress: () => openBook(contextMenu.book) }]
              : []),
            { id: 'remove', label: '移出喜欢', destructive: true, separatorBefore: true, onPress: () => void updateSelection(contextMenu.book.id, false) },
          ]}
          onClose={() => setContextMenu(null)}
          x={contextMenu.x}
          y={contextMenu.y}
        />
      ) : null}

      <DraggableBottomSheet keyboardAvoiding onClose={() => { setPickerVisible(false); setSearch(''); }} open={pickerVisible} sheetStyle={styles.sheet}>
        <Text style={styles.sheetTitle}>从书架选择</Text>
        <View accessibilityRole="search" style={styles.searchBar}><SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={17} tintColor={colors.inkFaint} type="hierarchical" /><TextInput accessibilityLabel="搜索书名或作者" onChangeText={setSearch} placeholder="搜索书名或作者" placeholderTextColor={colors.inkFaint} style={styles.searchInput} value={search} /></View>
        <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.bookList}>
          {availableBooks.map((book) => <Pressable key={book.id} onPress={() => void updateSelection(book.id, true)} style={({ pressed }) => [styles.choice, pressed && styles.pressed]}><BookMiniCover book={book} height={46} media={media} width={34} /><View style={styles.bookCopy}><Text numberOfLines={1} style={styles.bookTitle}>{book.title}</Text><Text numberOfLines={1} style={styles.bookMeta}>{bookAuthorLabel(book.author)}</Text></View><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={18} tintColor={colors.life} type="hierarchical" /></Pressable>)}
          {availableBooks.length === 0 ? <Text style={styles.noChoices}>{search ? '没有找到匹配书籍' : '书架中没有可添加的其他书籍'}</Text> : null}
        </ScrollView>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function PersonBookShelfCard({ book, coverHeight, media, onContextMenu, onPress, onRemove, width }: { book: Book; coverHeight: number; media: Media[]; onContextMenu(x: number, y: number): void; onPress(): void; onRemove(): void; width: number }) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[styles.shelfCard, { width }]}
      testID="desktop-book-card"
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      <Pressable accessibilityLabel={book.title} accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
        <BookHardcover book={book} height={coverHeight} media={media} />
      </Pressable>
      {hovered ? (
        <Pressable accessibilityLabel={`从喜欢的书籍中移除 ${book.title}`} accessibilityRole="button" onPress={onRemove} style={styles.shelfRemoveBtn}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={13} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  desktopStrip: { paddingTop: spacing.md, paddingBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopCountPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.sheetSubtle, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  desktopCountText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  desktopAddBtn: { minHeight: 32, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 16, backgroundColor: colors.life },
  desktopAddBtnText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  shelfWall: { marginTop: spacing.lg, gap: 28 },
  shelfBooksRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 4 },
  shelfPlatesRow: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 4, marginTop: 4 },
  shelfCard: { position: 'relative' },
  shelfRemoveBtn: { position: 'absolute', top: 10, left: 16, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(16, 20, 18, 0.64)', zIndex: 10 },
  bookPlate: { minWidth: 0, paddingHorizontal: 4 },
  plateTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  plateAuthor: { marginTop: 2, color: colors.inkFaint, fontSize: 11 },
  summary: { paddingVertical: spacing.md, color: colors.inkFaint, fontSize: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, ...TABULAR_NUMS },
  bookRow: { minHeight: 82, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  bookMain: { minWidth: 0, minHeight: 82, flex: 1, flexDirection: 'row', alignItems: 'center' },
  bookCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md },
  bookTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 14, lineHeight: 20 },
  bookMeta: { marginTop: 5, color: colors.inkFaint, fontSize: 11 },
  removeButton: { width: 44, height: 58, alignItems: 'center', justifyContent: 'center' },
  empty: { marginTop: spacing.xl, paddingVertical: spacing.xxl, alignItems: 'center' },
  emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper },
  emptyTitle: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 17 },
  emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' },
  sheet: { maxHeight: '78%', padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  searchBar: { minHeight: 46, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  searchInput: { flex: 1, paddingHorizontal: spacing.sm, color: colors.ink, fontSize: 12 },
  bookList: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: spacing.sm },
  choice: { minHeight: 64, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  noChoices: { paddingVertical: spacing.xl, color: colors.inkFaint, fontSize: 11, textAlign: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.62 },
}));
