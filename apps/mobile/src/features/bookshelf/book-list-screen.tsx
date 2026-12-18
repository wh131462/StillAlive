import { useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Book, Media } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { pageFromBookLocation } from './book-reader';
import { BookListCover } from './book-list-cover';

export default function BookListScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <BookListDetail listId={typeof id === 'string' ? id : null} />;
}

export function BookListDetail({ embedded = false, listId, onClose }: { embedded?: boolean; listId: string | null; onClose?(): void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { addBooksToList, bookListEntries, bookLists, books, deleteBookList, media, removeBookFromList, renameBookList } = useAppState();
  const [manageVisible, setManageVisible] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [renameVisible, setRenameVisible] = useState(false);
  const [listName, setListName] = useState('');
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(new Set());
  const list = bookLists.find((item) => item.id === listId);
  const listBooks = useMemo(() => {
    const byId = new Map(books.map((book) => [book.id, book]));
    return bookListEntries.filter((entry) => entry.listId === listId).map((entry) => byId.get(entry.bookId)).filter((book): book is Book => Boolean(book));
  }, [bookListEntries, books, listId]);
  const listBookIds = useMemo(() => new Set(listBooks.map((book) => book.id)), [listBooks]);
  const availableBooks = useMemo(() => books.filter((book) => !listBookIds.has(book.id)), [books, listBookIds]);

  const openPicker = () => {
    setSelectedBookIds(new Set());
    setPickerVisible(true);
  };

  const toggleBook = (bookId: string) => {
    setSelectedBookIds((current) => {
      const next = new Set(current);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const addSelectedBooks = async () => {
    if (!list || !selectedBookIds.size) return;
    try {
      await addBooksToList(list.id, [...selectedBookIds]);
      setSelectedBookIds(new Set());
      setPickerVisible(false);
    } catch (cause) {
      feedback.alert('添加失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const openBook = (book: Book) => {
    if (book.parseStatus !== 'ready') {
      feedback.alert('暂时无法阅读', book.parseMessage || '这本书当前只能保存在书架中。');
      return;
    }
    router.push({ pathname: '/reader', params: { id: book.id } } as never);
  };

  const openRename = () => {
    if (!list) return;
    setManageVisible(false);
    setListName(list.name);
    setRenameVisible(true);
  };

  const saveName = async () => {
    if (!list || !listName.trim()) return;
    try {
      await renameBookList(list.id, listName);
      setRenameVisible(false);
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const leave = () => {
    if (embedded) onClose?.();
    else router.back();
  };

  const confirmDelete = () => {
    if (!list) return;
    setManageVisible(false);
    feedback.alert('删除书单？', '只会删除书单，不会删除书架中的书籍。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void deleteBookList(list.id).then(leave).catch((cause: unknown) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')) },
    ]);
  };

  const confirmRemove = (book: Book) => {
    if (!list) return;
    feedback.alert('移出书单？', `《${book.title}》仍会保留在书架中。`, [
      { text: '取消', style: 'cancel' },
      { text: '移出', style: 'destructive', onPress: () => void removeBookFromList(list.id, book.id) },
    ]);
  };

  if (!list) return embedded
    ? <View style={styles.embeddedRoot}><ToolPageHeader onBack={leave} showBackOnDesktop title="书单" /><View style={styles.missing}><Text style={styles.emptyTitle}>书单不存在</Text><Text style={styles.emptyText}>它可能已经被删除。</Text></View></View>
    : <SafeAreaView style={styles.safe}><ToolPageHeader onBack={() => router.back()} title="书单" /><View style={styles.missing}><Text style={styles.emptyTitle}>书单不存在</Text><Text style={styles.emptyText}>它可能已经被删除。</Text></View></SafeAreaView>;

  const body = <>
    {embedded ? null : <ToolPageHeader onBack={leave} right={<ToolPageHeaderAction accessibilityLabel="管理书单" onPress={() => setManageVisible(true)}><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction>} title={list.name} />}

    <ScrollView contentContainerStyle={[styles.content, embedded && styles.desktopContent]} showsVerticalScrollIndicator={false}>
      {embedded ? (
        <View style={[styles.desktopListHead, { borderBottomColor: colors.line }]}>
          <BookListCover books={listBooks} media={media} size={54} />
          <View style={styles.desktopListHeadCopy}>
            <Text style={styles.desktopListKicker}>书单</Text>
            <Text numberOfLines={1} style={styles.desktopListTitle}>{list.name}</Text>
            <Text style={styles.summaryMeta}>{listBooks.length} 本书</Text>
          </View>
          <Pressable accessibilityLabel="添加书籍" onPress={openPicker} style={({ pressed }) => [styles.desktopListAdd, { borderColor: colors.line }, pressed && styles.pressed]}><SymbolView name={{ android: 'library_add', ios: 'books.vertical.fill', web: 'library_add' }} size={16} tintColor={colors.life} type="hierarchical" /><Text style={styles.desktopListAddText}>添加书籍</Text></Pressable>
          <Pressable accessibilityLabel="管理书单" accessibilityRole="button" onPress={() => setManageVisible(true)} style={({ pressed }) => [styles.desktopListManage, { borderColor: colors.line }, pressed && styles.pressed]}><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={18} tintColor={colors.inkSoft} type="hierarchical" /></Pressable>
        </View>
      ) : <>
        <View style={styles.summary}><BookListCover books={listBooks} media={media} size={86} /><View style={styles.summaryCopy}><Text numberOfLines={2} style={styles.summaryTitle}>{list.name}</Text><Text style={styles.summaryMeta}>{listBooks.length} 本书</Text></View></View>
        <View style={styles.listHeader}><View style={styles.listTitleRow}><Text style={styles.listTitle}>书籍</Text><Text style={styles.listCount}>{listBooks.length}</Text></View><Pressable accessibilityLabel="添加书籍" onPress={openPicker} style={styles.addButton}><SymbolView name={{ android: 'library_add', ios: 'books.vertical.fill', web: 'library_add' }} size={20} tintColor={colors.life} type="hierarchical" /></Pressable></View>
      </>}
      {listBooks.length ? listBooks.map((book) => <BookRow embedded={embedded} key={book.id} book={book} media={media} onPress={() => openBook(book)} onRemove={() => confirmRemove(book)} />) : <View style={[styles.empty, embedded && styles.desktopEmpty]}><Text style={styles.emptyTitle}>书单还是空的</Text><Pressable accessibilityRole="button" onPress={openPicker} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}><SymbolView name={{ android: 'library_add', ios: 'books.vertical.fill', web: 'library_add' }} size={18} tintColor={colors.life} type="hierarchical" /><Text style={styles.emptyActionText}>添加书籍</Text></Pressable></View>}
    </ScrollView>

    <DraggableBottomSheet onClose={() => setPickerVisible(false)} open={pickerVisible} sheetStyle={[styles.pickerSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <View style={styles.sheetHeading}><Text style={styles.sheetTitle}>添加书籍</Text><Text style={styles.sheetMeta}>已选择 {selectedBookIds.size} 本</Text></View>
      <ScrollView contentContainerStyle={styles.pickerContent} nestedScrollEnabled style={styles.pickerList}>{availableBooks.map((book) => { const checked = selectedBookIds.has(book.id); return <Pressable key={book.id} accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => toggleBook(book.id)} style={({ pressed }) => [styles.pickerRow, pressed && styles.pressed]}><View style={[styles.checkbox, checked && styles.checkboxActive]}>{checked ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={15} tintColor={colors.onLife} type="hierarchical" /> : null}</View><BookThumb book={book} media={media} /><View style={styles.pickerCopy}><Text numberOfLines={1} style={styles.bookTitle}>{book.title}</Text><View style={styles.bookMetaRow}><Text numberOfLines={1} style={styles.bookMetaText}>{book.author || '作者未知'}</Text><View style={styles.formatBadge}><Text style={styles.formatBadgeText}>{book.format.toUpperCase()}</Text></View></View></View></Pressable>; })}{!availableBooks.length ? <View style={styles.pickerEmpty}><Text style={styles.emptyText}>书架中的书都已加入这个书单</Text></View> : null}</ScrollView>
      <Pressable disabled={!selectedBookIds.size} onPress={() => void addSelectedBooks()} style={[styles.confirmButton, !selectedBookIds.size && styles.disabled]}><Text style={styles.confirmButtonText}>添加 {selectedBookIds.size ? `${selectedBookIds.size} 本` : '书籍'}</Text></Pressable>
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityRole="menu" onClose={() => setManageVisible(false)} open={manageVisible} sheetStyle={[styles.actionSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <View style={styles.actionHeader}><BookListCover books={listBooks} media={media} size={64} /><View style={styles.actionCopy}><Text style={styles.actionLabel}>书单</Text><Text numberOfLines={2} style={styles.actionTitle}>{list.name}</Text><Text style={styles.actionMeta}>{listBooks.length} 本书</Text></View></View>
      <ActionOption icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="重命名书单" onPress={openRename} />
      <ActionOption destructive icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除书单" onPress={confirmDelete} />
      <Pressable onPress={() => setManageVisible(false)} style={styles.cancelAction}><Text style={styles.cancelText}>取消</Text></Pressable>
    </DraggableBottomSheet>

    <DraggableBottomSheet keyboardAvoiding onClose={() => setRenameVisible(false)} open={renameVisible} sheetStyle={[styles.editSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <Text style={styles.sheetTitle}>重命名书单</Text><TextInput autoFocus maxLength={40} onChangeText={setListName} onSubmitEditing={() => void saveName()} placeholder="输入书单名称" placeholderTextColor={colors.inkFaint} returnKeyType="done" selectTextOnFocus style={styles.editInput} value={listName} /><Pressable disabled={!listName.trim()} onPress={() => void saveName()} style={[styles.confirmButton, !listName.trim() && styles.disabled]}><Text style={styles.confirmButtonText}>保存</Text></Pressable>
    </DraggableBottomSheet>
  </>;

  if (embedded) return <View style={styles.embeddedRoot}>{body}</View>;
  return <SafeAreaView style={styles.safe}>{body}</SafeAreaView>;
}

function BookRow({ embedded, book, media, onPress, onRemove }: { embedded: boolean; book: Book; media: Media[]; onPress(): void; onRemove(): void }) {
  return <View style={[styles.bookRow, embedded && styles.desktopBookRow]}><Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.bookMain, pressed && styles.pressed]}><BookThumb book={book} media={media} /><View style={styles.bookCopy}><Text numberOfLines={2} style={styles.bookTitle}>{book.title}</Text><View style={styles.bookMetaRow}><Text numberOfLines={1} style={styles.bookMetaText}>{bookAuthorLabel(book.author)}</Text><View style={styles.formatBadge}><Text style={styles.formatBadgeText}>{book.format.toUpperCase()}</Text></View><Text numberOfLines={1} style={styles.bookProgress}>{progressLabel(book)}</Text></View></View></Pressable><Pressable accessibilityLabel={`将 ${book.title} 移出书单`} onPress={onRemove} style={styles.removeButton}><SymbolView name={{ android: 'remove_circle_outline', ios: 'minus.circle', web: 'remove_circle_outline' }} size={20} tintColor={colors.inkFaint} type="hierarchical" /></Pressable></View>;
}

function BookThumb({ book, media }: { book: Book; media: Media[] }) {
  const cover = book.coverMediaId ? media.find((item) => item.id === book.coverMediaId) : null;
  return <View style={[styles.bookCover, { backgroundColor: book.format === 'epub' ? colors.lifeLight : colors.sunLight }]}>{cover ? <Image accessibilityLabel={`${book.title} 封面`} resizeMode="cover" source={{ uri: cover.localPath }} style={styles.coverImage} /> : <Text style={styles.coverInitial}>{book.title.trim().slice(0, 1) || '书'}</Text>}</View>;
}

function ActionOption({ destructive = false, icon, label, onPress }: { destructive?: boolean; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.actionOption, pressed && styles.pressed]}><SymbolView name={icon} size={20} tintColor={destructive ? colors.danger : colors.ink} type="hierarchical" /><Text style={[styles.actionOptionText, destructive && styles.actionOptionDanger]}>{label}</Text></Pressable>;
}

function progressLabel(book: Book): string {
  if (book.parseStatus !== 'ready') return '暂不可阅读';
  if (book.progress <= 0 && !book.location) return '尚未阅读';
  if (book.format === 'pdf') return book.pageCount ? `第 ${pageFromBookLocation(book.location)} / ${book.pageCount} 页` : `第 ${pageFromBookLocation(book.location)} 页`;
  if (book.progress >= 1) return '已读完';
  return `阅读至 ${Math.round(book.progress * 100)}%`;
}

function bookAuthorLabel(author: string | null | undefined): string {
  const value = author?.trim() ?? '';
  return !value || /[\u0000-\u001f\u007f]|þÿ|¢/.test(value) ? '作者未知' : value;
}

const styles = createThemedStyles(() => ({
  safe: { flex: 1, backgroundColor: colors.paper },
  embeddedRoot: { flex: 1, minHeight: 0, backgroundColor: colors.paper },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  desktopContent: { paddingTop: 0 },
  desktopListHead: { paddingTop: spacing.lg, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  desktopListHeadCopy: { flex: 1, minWidth: 0 },
  desktopListKicker: { color: colors.life, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1.1 },
  desktopListTitle: { marginTop: 3, color: colors.ink, fontFamily: typography.display, fontSize: 26, lineHeight: 32 },
  desktopListAdd: { minHeight: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 8, backgroundColor: colors.sheet },
  desktopListAddText: { color: colors.life, fontSize: 11, fontWeight: '600' },
  desktopListManage: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 8, backgroundColor: colors.sheet },
  desktopEmpty: { marginTop: spacing.lg, padding: spacing.xl, alignItems: 'flex-start', borderColor: colors.line, backgroundColor: colors.sheetSubtle },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  summary: { paddingTop: spacing.md, paddingBottom: spacing.lg, flexDirection: 'row', alignItems: 'center' },
  summaryCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  summaryTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 23, lineHeight: 30 },
  summaryMeta: { marginTop: 5, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  listHeader: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  listTitleRow: { flexDirection: 'row', alignItems: 'baseline' },
  listTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  listCount: { marginLeft: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  addButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  bookRow: { minHeight: 82, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopBookRow: { height: 82, marginTop: spacing.sm, paddingHorizontal: spacing.sm, borderWidth: 1, borderBottomWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet, boxShadow: '0 8px 20px rgba(23, 61, 48, 0.04)' },
  bookMain: { flex: 1, minWidth: 0, minHeight: 82, flexDirection: 'row', alignItems: 'center' },
  bookCover: { width: 38, height: 52, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  coverImage: { width: '100%', height: '100%' },
  coverInitial: { color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  bookCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  bookTitle: { minHeight: 40, color: colors.ink, fontFamily: typography.display, fontSize: 14, lineHeight: 20 },
  bookMetaRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 8 },
  bookMetaText: { flex: 1, minWidth: 0, color: colors.inkFaint, fontSize: 11, lineHeight: 15 },
  bookProgress: { flexShrink: 0, color: colors.inkSoft, fontSize: 11, lineHeight: 15, ...TABULAR_NUMS },
  formatBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: colors.lifeLight },
  formatBadgeText: { color: colors.life, fontFamily: typography.mono, fontSize: 10 },
  removeButton: { width: 44, height: 54, alignItems: 'center', justifyContent: 'center' },
  empty: { marginTop: spacing.xl, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet, borderRadius: 14 },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  emptyText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, textAlign: 'center' },
  emptyAction: { minHeight: 42, marginTop: spacing.lg, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12 },
  emptyActionText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  pickerSheet: { height: '82%', paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  sheetHeading: { minHeight: 58, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20 },
  sheetMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  pickerList: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  pickerContent: { paddingBottom: spacing.md },
  pickerRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  checkbox: { width: 22, height: 22, marginRight: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 6 },
  checkboxActive: { borderColor: colors.life, backgroundColor: colors.life },
  pickerCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  pickerEmpty: { paddingVertical: spacing.xxl },
  confirmButton: { minHeight: 50, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  confirmButtonText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  actionSheet: { paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  actionHeader: { minHeight: 84, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  actionCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  actionLabel: { color: colors.life, fontFamily: typography.mono, fontSize: 11 },
  actionTitle: { marginTop: 3, color: colors.ink, fontFamily: typography.display, fontSize: 17, lineHeight: 22 },
  actionMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  actionOption: { minHeight: 56, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  actionOptionText: { color: colors.ink, fontSize: 13 },
  actionOptionDanger: { color: colors.danger },
  cancelAction: { minHeight: 48, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle },
  cancelText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  editSheet: { paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  editInput: { minHeight: 50, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper, color: colors.ink, fontSize: 14 },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.64 },
}));
