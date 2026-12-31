import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Book, BookList, BookParseStatus, Media, ReaderTocItem } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { feedback } from '../../shared/feedback';
import { useAppState } from '../../application/state/app-state';
import { File } from 'expo-file-system';
import { bookFormatFromName, isSupportedBookName, persistLocalAssetFromUri, pickLocalBookAssets, pickLocalBooksFromDirectory } from '../../infrastructure/files/local-assets';
import { extractBookCover, readBookFileMetadata } from '../../infrastructure/files/book-cover-thumbnail';
import { persistPickedImage } from '../../infrastructure/files/local-media';
import { pickMediaFromLibrary } from '../../infrastructure/platform/media-picker';
import { pageFromBookLocation } from './book-reader';
import { classifyReflowError, clearReflowBookCache, isReflowBookFormat, probeReflowBook, reflowErrorMessage } from './book-reflow-cache';
import { createThemedStyles, floatingShadow, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { DESKTOP_SECONDARY_RAIL_WIDTH } from '../../shared/theme/desktop-layout';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { BookListCover } from './book-list-cover';
import { BookListDetail } from './book-list-screen';
import { BookHardcover, BookMiniCover, ReadingProgressRing, ShelfLedge, bookAuthorLabel, chunkIntoRows, hasRealBookAuthor } from './book-visuals';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { ExcerptsContent } from './excerpts-screen';

type SortMode = 'reading' | 'imported' | 'title';
type BookStatusFilter = 'all' | 'reading' | 'unread' | 'finished';
type BookshelfViewMode = 'grid' | 'list';

const STATUS_FILTERS: Array<{ id: BookStatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'reading', label: '阅读中' },
  { id: 'unread', label: '未读' },
  { id: 'finished', label: '已读完' },
];

export default function BookshelfScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const desktop = isDesktopShell();
  const { addBooksToList, bookExcerpts, bookListEntries, bookLists, books, createBook, createBookList, deleteBook, deleteBookList, discardMedia, media, removeBookFromList, renameBookList, saveMedia, updateBook } = useAppState();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMode>('reading');
  const [statusFilter, setStatusFilter] = useState<BookStatusFilter>('all');
  const [desktopViewMode, setDesktopViewMode] = useState<BookshelfViewMode>('grid');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ current: number; total: number } | null>(null);
  const [importOptionsVisible, setImportOptionsVisible] = useState(false);
  const [sortVisible, setSortVisible] = useState(false);
  const [createListVisible, setCreateListVisible] = useState(false);
  const [listName, setListName] = useState('');
  const [renamingList, setRenamingList] = useState<BookList | null>(null);
  const [renameListDraft, setRenameListDraft] = useState('');
  const [bookListPickerBook, setBookListPickerBook] = useState<Book | null>(null);
  const [actionBook, setActionBook] = useState<Book | null>(null);
  const [bookContextMenu, setBookContextMenu] = useState<{ book: Book; x: number; y: number } | null>(null);
  const [listContextMenu, setListContextMenu] = useState<{ list: BookList; x: number; y: number } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [infoBook, setInfoBook] = useState<Book | null>(null);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingAuthor, setEditingAuthor] = useState('');
  const [editingCoverId, setEditingCoverId] = useState<string | null>(null);
  const [pendingCover, setPendingCover] = useState<Media | null>(null);
  const [readingEditMetadata, setReadingEditMetadata] = useState(false);
  const [editMetadataStatus, setEditMetadataStatus] = useState<string | null>(null);
  const importingRef = useRef(false);
  const booksRef = useRef(books);
  const coverBackfillRunningRef = useRef(false);
  const coverBackfillAttemptedRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const editMetadataRequestRef = useRef(0);
  const pendingCoverRef = useRef<Media | null>(null);
  const discardMediaRef = useRef(discardMedia);
  const [coverBackfillTick, setCoverBackfillTick] = useState(0);
  const [desktopGridWidth, setDesktopGridWidth] = useState(0);
  const [desktopSection, setDesktopSection] = useState<'books' | 'excerpts'>('books');
  const [desktopListId, setDesktopListId] = useState<string | null>(null);
  useEffect(() => {
    if (!desktopListId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      setDesktopListId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktopListId]);

  booksRef.current = books;
  discardMediaRef.current = discardMedia;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      editMetadataRequestRef.current += 1;
      const cover = pendingCoverRef.current;
      pendingCoverRef.current = null;
      if (cover) void discardMediaRef.current(cover).catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (coverBackfillRunningRef.current) return;
    const book = books.find((item) => !item.coverMediaId
      && supportsAutomaticCover(item.format)
      && media.some((source) => source.id === item.fileMediaId)
      && !coverBackfillAttemptedRef.current.has(item.id));
    if (!book) return;
    const source = media.find((item) => item.id === book.fileMediaId);
    if (!source) return;

    coverBackfillAttemptedRef.current.add(book.id);
    coverBackfillRunningRef.current = true;
    void (async () => {
      let cover: Media | null = null;
      try {
        cover = await extractBookCover(source, book.format);
        if (!cover) return;
        const current = booksRef.current.find((item) => item.id === book.id);
        if (!mountedRef.current || !current || current.coverMediaId) return;
        await saveMedia(cover);
        const latest = booksRef.current.find((item) => item.id === book.id);
        if (!mountedRef.current || !latest || latest.coverMediaId) return;
        await updateBook({ ...latest, coverMediaId: cover.id, updatedAt: new Date().toISOString() });
        cover = null;
      } catch {
        // 单本封面失败不影响书架及其他书籍补录。
      } finally {
        if (cover) await discardMedia(cover).catch(() => undefined);
        coverBackfillRunningRef.current = false;
        if (mountedRef.current) setCoverBackfillTick((value) => value + 1);
      }
    })();
  }, [books, coverBackfillTick, discardMedia, media, saveMedia, updateBook]);

  const continueBook = useMemo(() => books
    .filter((book) => book.parseStatus === 'ready' && book.progress > 0 && book.progress < 1)
    .sort((a, b) => compareDates(readingDate(b) ?? b.updatedAt, readingDate(a) ?? a.updatedAt))[0] ?? null, [books]);
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return books
      .filter((book) => {
        if (desktop && statusFilter === 'reading' && !(book.parseStatus === 'ready' && book.progress > 0 && book.progress < 1)) return false;
        if (desktop && statusFilter === 'unread' && !(book.progress <= 0 && !book.location)) return false;
        if (desktop && statusFilter === 'finished' && book.progress < 1) return false;
        return `${book.title} ${book.author ?? ''}`.toLocaleLowerCase().includes(query);
      })
      .sort((a, b) => {
        if (sort === 'title') return a.title.localeCompare(b.title, 'zh-CN', { sensitivity: 'base' });
        if (sort === 'imported') return compareDates(b.createdAt, a.createdAt);
        const aReadAt = readingDate(a);
        const bReadAt = readingDate(b);
        if (aReadAt && !bReadAt) return -1;
        if (!aReadAt && bReadAt) return 1;
        return compareDates(bReadAt ?? b.createdAt, aReadAt ?? a.createdAt);
      });
  }, [books, desktop, search, sort, statusFilter]);

  const featuredBook = !search.trim() && statusFilter === 'all' ? continueBook : null;

  const createList = async () => {
    if (!listName.trim()) return;
    try {
      const list = await createBookList(listName);
      setListName('');
      setCreateListVisible(false);
      if (desktop) setDesktopListId(list.id);
    } catch (cause) {
      feedback.alert('创建失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const openList = (list: BookList) => {
    if (desktop) {
      setDesktopListId(list.id);
      return;
    }
    router.push({ pathname: '/book-list', params: { id: list.id } } as never);
  };

  const desktopList = desktopListId ? bookLists.find((list) => list.id === desktopListId) ?? null : null;

  const importBookAssets = async (assets: Media[]) => {
    if (!assets.length) return;
    setImportProgress({ current: 0, total: assets.length });

    const currentBooks = booksRef.current;
    const bookMediaIds = new Set(currentBooks.map((book) => book.fileMediaId));
    const knownChecksums = new Set(media.filter((item) => bookMediaIds.has(item.id) && item.checksum).map((item) => item.checksum));
    let imported = 0;
    let skipped = 0;
    const failures: string[] = [];

    for (let index = 0; index < assets.length; index += 1) {
      setImportProgress({ current: index + 1, total: assets.length });
      const asset = assets[index];
      const name = asset.originalName ?? '未命名书籍';
      if (knownChecksums.has(asset.checksum)) {
        skipped += 1;
        await discardMedia(asset).catch(() => undefined);
        continue;
      }

      const format = bookFormatFromName(name);
      if (!format) {
        failures.push(`${name}：无法识别书籍格式`);
        await discardMedia(asset).catch(() => undefined);
        continue;
      }

      const now = new Date().toISOString();
      const readable = format === 'pdf' || format === 'epub' || isReflowBookFormat(format);
      let parseStatus: BookParseStatus = readable ? 'ready' : 'unsupported';
      let parseMessage: string | null = readable ? null : `${format.toUpperCase()} 当前仅归档：该格式不在新导入列表中，原始文件会保留。`;
      let parsedTitle: string | null = null;
      let parsedAuthor: string | null = null;
      let chapterCache: ReaderTocItem[] = [];
      if (isReflowBookFormat(format)) {
        try {
          const probe = await probeReflowBook(asset.localPath, format);
          parsedTitle = probe.title;
          parsedAuthor = probe.author;
          chapterCache = probe.chapterCache;
        } catch (cause) {
          parseStatus = classifyReflowError(cause);
          parseMessage = reflowErrorMessage(cause);
        }
      }
      const cover = await extractBookCover(asset, format).catch(() => null);
      try {
        await saveMedia(asset);
        if (cover) await saveMedia(cover);
        await createBook({
          id: `book_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`,
          fileMediaId: asset.id,
          coverMediaId: cover?.id ?? null,
          title: parsedTitle || name.replace(/\.[^.]+$/, '') || '未命名书籍',
          author: parsedAuthor,
          format,
          parseStatus,
          parseMessage,
          progress: 0,
          lastReadAt: null,
          location: null,
          locationType: format === 'pdf' ? 'pdf-page' : null,
          chapterHref: null,
          chapterTitle: null,
          engineVersion: null,
          pageCount: null,
          chapterCache,
          createdAt: now,
          updatedAt: now,
        });
        knownChecksums.add(asset.checksum);
        imported += 1;
      } catch (cause) {
        failures.push(`${name}：${cause instanceof Error ? cause.message : '请稍后重试'}`);
        if (cover) await discardMedia(cover).catch(() => undefined);
        await discardMedia(asset).catch(() => undefined);
      }
    }

    const summary = [`已导入 ${imported} 本`, `已跳过 ${skipped} 本`];
    if (failures.length) summary.push(`导入失败 ${failures.length} 本`, failures[0]);
    const title = failures.length ? (imported ? '导入完成，部分失败' : '导入失败') : (imported ? '导入完成' : '没有新书');
    feedback.alert(title, summary.join('\n'));
  };

  const importBooks = async (source: 'files' | 'directory') => {
    setImportOptionsVisible(false);
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const assets = source === 'files' ? await pickLocalBookAssets() : await pickLocalBooksFromDirectory();
      await importBookAssets(assets);
    } catch (cause) {
      feedback.alert('导入失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      importingRef.current = false;
      setImporting(false);
      setImportProgress(null);
    }
  };

  useEffect(() => {
    if (!desktop || desktopList || desktopSection !== 'books') {
      dragDepthRef.current = 0;
      setDragActive(false);
      return;
    }
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
    };
    const onDragLeave = () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onDrop = (event: DragEvent) => {
      dragDepthRef.current = 0;
      setDragActive(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (importingRef.current) return;
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => isSupportedBookName(file.name));
      if (!files.length) return;
      void (async () => {
        importingRef.current = true;
        setImporting(true);
        const bridge = requireDesktopBridge();
        const tempUris: string[] = [];
        const assets: Media[] = [];
        try {
          for (const [index, file] of files.entries()) {
            const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '.bin';
            const uri = `${bridge.paths.cache}dropped-book-${Date.now()}-${index}${ext}`;
            tempUris.push(uri);
            await bridge.fs.write(uri, new Uint8Array(await file.arrayBuffer()));
            assets.push(await persistLocalAssetFromUri('book', uri, file.name, null));
          }
          await importBookAssets(assets);
        } catch (cause) {
          for (const asset of assets) await discardMedia(asset).catch(() => undefined);
          feedback.alert('拖入书籍失败', cause instanceof Error ? cause.message : '请稍后重试。');
        } finally {
          for (const uri of tempUris) {
            try { const temp = new File(uri); if (temp.exists) temp.delete(); } catch { /* ignore */ }
          }
          importingRef.current = false;
          setImporting(false);
          setImportProgress(null);
        }
      })();
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [desktop, desktopList, desktopSection, discardMedia, media]);

  const saveRenameList = async () => {
    if (!renamingList || !renameListDraft.trim()) return;
    try {
      await renameBookList(renamingList.id, renameListDraft);
      setRenamingList(null);
      setRenameListDraft('');
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const confirmDeleteList = (list: BookList) => {
    feedback.alert('删除书单？', '只会删除书单，不会删除书架中的书籍。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => void deleteBookList(list.id).then(() => {
          if (desktopListId === list.id) setDesktopListId(null);
        }).catch((cause: unknown) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')),
      },
    ]);
  };

  const toggleBookInList = async (listId: string, bookId: string, alreadyIn: boolean) => {
    try {
      if (alreadyIn) await removeBookFromList(listId, bookId);
      else await addBooksToList(listId, [bookId]);
    } catch (cause) {
      feedback.alert('操作失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const createListWithBook = (book: Book) => {
    setBookListPickerBook(null);
    feedback.prompt('新建书单', '输入书单名称。', (value) => {
      const trimmed = value.trim();
      if (!trimmed) return;
      void createBookList(trimmed).then(async (list) => {
        await addBooksToList(list.id, [book.id]);
        feedback.notice(`已加入书单“${list.name}”`);
      }).catch((cause: unknown) => feedback.alert('创建失败', cause instanceof Error ? cause.message : '请稍后重试。'));
    });
  };

  const openEditor = (book: Book) => {
    editMetadataRequestRef.current += 1;
    const previousCover = pendingCoverRef.current;
    pendingCoverRef.current = null;
    if (previousCover) void discardMedia(previousCover).catch(() => undefined);
    setActionBook(null);
    setEditingBook(book);
    setEditingTitle(book.title);
    setEditingAuthor(book.author ?? '');
    setEditingCoverId(book.coverMediaId);
    setPendingCover(null);
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
  };

  const closeEditor = () => {
    editMetadataRequestRef.current += 1;
    const cover = pendingCoverRef.current;
    pendingCoverRef.current = null;
    if (cover) void discardMedia(cover).catch(() => undefined);
    setPendingCover(null);
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
    setEditingBook(null);
  };

  const chooseCover = async () => {
    editMetadataRequestRef.current += 1;
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
    const result = await pickMediaFromLibrary({ allowsEditing: true, aspect: [3, 4], mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const item = await persistPickedImage(result.assets[0]);
      const previousCover = pendingCoverRef.current;
      if (previousCover) await discardMedia(previousCover).catch(() => undefined);
      pendingCoverRef.current = item;
      setPendingCover(item);
      setEditingCoverId(item.id);
    } catch (cause) {
      feedback.alert('封面保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const removeEditingCover = () => {
    editMetadataRequestRef.current += 1;
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
    const cover = pendingCoverRef.current;
    pendingCoverRef.current = null;
    if (cover) void discardMedia(cover).catch(() => undefined);
    setPendingCover(null);
    setEditingCoverId(null);
  };

  const readEditingBookMetadata = async () => {
    if (!editingBook || readingEditMetadata) return;
    const source = media.find((item) => item.id === editingBook.fileMediaId);
    if (!source) {
      feedback.alert('无法读取元数据', '找不到书籍原始文件，请重新导入后再试。');
      return;
    }
    const requestId = ++editMetadataRequestRef.current;
    const previousCover = pendingCoverRef.current;
    pendingCoverRef.current = null;
    setPendingCover(null);
    setEditingCoverId(editingBook.coverMediaId);
    setReadingEditMetadata(true);
    setEditMetadataStatus(null);
    if (previousCover) await discardMedia(previousCover).catch(() => undefined);
    if (editMetadataRequestRef.current !== requestId) return;
    try {
      const metadata = await readBookFileMetadata(source, editingBook.format);
      if (editMetadataRequestRef.current !== requestId) {
        if (metadata.cover) await discardMedia(metadata.cover).catch(() => undefined);
        return;
      }
      if (metadata.title) setEditingTitle(metadata.title);
      if (metadata.author) setEditingAuthor(metadata.author);
      if (metadata.cover) {
        pendingCoverRef.current = metadata.cover;
        setPendingCover(metadata.cover);
        setEditingCoverId(metadata.cover.id);
      }
      const fields = [metadata.title ? '书名' : null, metadata.author ? '作者' : null, metadata.cover ? '封面' : null]
        .filter((item): item is string => Boolean(item));
      if (!fields.length) {
        feedback.alert('未读取到元数据', '文件中没有可用于校正的书籍信息，当前内容已保留。');
      } else {
        setEditMetadataStatus(`已读取${fields.join('、')}，保存后生效。`);
      }
    } catch (cause) {
      if (editMetadataRequestRef.current === requestId) feedback.alert('元数据读取失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      if (editMetadataRequestRef.current === requestId) setReadingEditMetadata(false);
    }
  };

  const saveEditingBook = async () => {
    if (!editingBook || readingEditMetadata) return;
    const title = editingTitle.trim();
    if (!title) {
      feedback.alert('无法保存', '书名不能为空。');
      return;
    }
    const oldCoverId = editingBook.coverMediaId;
    const newCoverId = editingCoverId;
    let pendingCommitted = false;
    try {
      if (pendingCover) {
        await saveMedia(pendingCover);
        pendingCommitted = true;
      }
      await updateBook({ ...editingBook, title, author: editingAuthor.trim() || null, coverMediaId: newCoverId, updatedAt: new Date().toISOString() });
      if (oldCoverId && oldCoverId !== newCoverId) {
        const oldCover = media.find((item) => item.id === oldCoverId);
        if (oldCover) await discardMedia(oldCover).catch(() => undefined);
      }
      pendingCoverRef.current = null;
      setPendingCover(null);
      setEditingBook(null);
    } catch (cause) {
      if (pendingCommitted && pendingCover) {
        await discardMedia(pendingCover).catch(() => undefined);
        pendingCoverRef.current = null;
        setPendingCover(null);
        setEditingCoverId(editingBook.coverMediaId);
      }
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const remove = (book: Book) => {
    setActionBook(null);
    feedback.alert('删除书籍？', '原始文件会删除，摘抄与引用快照会保留。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => { clearReflowBookCache(book.id); void deleteBook(book.id); } },
    ]);
  };

  const openBook = (book: Book) => {
    if (book.parseStatus === 'ready') {
      setActionBook(null);
      router.push({ pathname: '/reader', params: { id: book.id } } as never);
      return;
    }
    setActionBook(book);
  };

  const openInfo = (book: Book) => {
    setActionBook(null);
    setInfoBook(book);
  };

  const listHeader = <>
    <Pressable accessibilityLabel="查看全部书摘" accessibilityRole="button" onPress={() => router.push('/excerpts' as never)} style={({ pressed }) => [styles.excerptEntry, pressed && styles.pressed]}>
      <View style={styles.excerptEntryIcon}><SymbolView name={{ android: 'format_quote', ios: 'quote.bubble', web: 'format_quote' }} size={19} tintColor={colors.life} type="hierarchical" /></View>
      <View style={styles.excerptEntryCopy}><Text style={styles.excerptEntryTitle}>全部书摘</Text></View>
      <Text style={styles.excerptEntryCount}>{bookExcerpts.length} 条</Text>
      <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
    </Pressable>
    {importProgress ? <View style={styles.importProgress}><ActivityIndicator color={colors.life} size="small" /><View style={styles.importProgressCopy}><Text style={styles.importProgressTitle}>正在导入 {importProgress.current} / {importProgress.total}</Text><View style={styles.importProgressTrack}><View style={[styles.importProgressFill, { width: `${Math.round(importProgress.current / importProgress.total * 100)}%` }]} /></View></View></View> : null}
    {continueBook ? <ContinueReading book={continueBook} media={media} onPress={() => openBook(continueBook)} /> : null}

    <View style={styles.bookListSection}>
      <View style={styles.bookListHeader}><View style={styles.listTitleRow}><Text style={styles.listTitle}>书单</Text><Text style={styles.listCount}>{bookLists.length}</Text></View><Pressable accessibilityLabel="创建书单" onPress={() => setCreateListVisible(true)} style={styles.bookListAdd}><SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={21} tintColor={colors.life} type="hierarchical" /></Pressable></View>
      {bookLists.length ? <ScrollView horizontal contentContainerStyle={styles.bookListContent} showsHorizontalScrollIndicator={false}>{bookLists.map((list) => {
        const listBooks = bookListEntries.filter((entry) => entry.listId === list.id).map((entry) => books.find((book) => book.id === entry.bookId)).filter((book): book is Book => Boolean(book));
        return <Pressable key={list.id} accessibilityRole="button" onPress={() => openList(list)} style={({ pressed }) => [styles.bookListCard, pressed && styles.pressed]}><BookListCover books={listBooks} media={media} size={86} /><Text numberOfLines={1} style={styles.bookListName}>{list.name}</Text><Text style={styles.bookListMeta}>{listBooks.length} 本书</Text></Pressable>;
      })}</ScrollView> : <Pressable onPress={() => setCreateListVisible(true)} style={({ pressed }) => [styles.bookListEmpty, pressed && styles.pressed]}><View><Text style={styles.bookListEmptyTitle}>创建第一张书单</Text></View><Text style={styles.bookListEmptyAction}>创建</Text></Pressable>}
    </View>

    <View style={styles.controls}>
      <View accessibilityRole="search" style={styles.searchBar}>
        <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
        <TextInput accessibilityLabel="搜索书名或作者" onChangeText={setSearch} placeholder="搜索书名或作者" placeholderTextColor={colors.inkFaint} style={styles.searchInput} value={search} />
        {search ? <Pressable accessibilityLabel="清除书架搜索" onPress={() => setSearch('')} style={styles.clearSearch}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={17} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
      </View>
      <Pressable accessibilityLabel="选择书架排序" accessibilityRole="button" onPress={() => setSortVisible(true)} style={({ pressed }) => [styles.sortButton, pressed && styles.pressed]}>
        <SymbolView name={{ android: 'sort', ios: 'arrow.up.arrow.down', web: 'sort' }} size={17} tintColor={colors.life} type="hierarchical" />
        <Text style={styles.sortButtonText}>{sortLabel(sort)}</Text>
      </Pressable>
    </View>

    <View style={styles.listHeader}><View style={styles.listTitleRow}><Text style={styles.listTitle}>{search ? '搜索结果' : '全部书籍'}</Text><Text style={styles.listCount}>{visible.length} 本</Text></View><Text style={styles.listHint}>{sortLabel(sort)}</Text></View>
  </>;

  const desktopBookGap = spacing.xl;
  const desktopGridAvailable = desktopGridWidth || 900;
  const desktopBookColumns = Math.max(2, Math.floor((desktopGridAvailable + desktopBookGap) / (156 + desktopBookGap)));
  const desktopBookWidth = (desktopGridAvailable - desktopBookGap * (desktopBookColumns - 1)) / desktopBookColumns;
  const desktopBookCoverHeight = Math.min(238, Math.max(172, Math.ceil((desktopBookWidth - 10) / 0.72)));
  const desktopBookRows = useMemo(() => chunkIntoRows(visible, desktopBookColumns), [desktopBookColumns, visible]);

  return <SafeAreaView style={styles.safe}>
    <ToolPageHeader
      onBack={() => router.back()}
      right={desktop ? (
        <View style={styles.headerActions}>
          <ToolPageHeaderTextAction accessibilityLabel={importing ? '正在导入书籍' : '导入书籍'} disabled={importing} label={importing ? '正在导入…' : '导入书籍'} onPress={() => setImportOptionsVisible(true)} />
        </View>
      ) : <ToolPageHeaderAction accessibilityLabel={importing ? '正在导入书籍' : '导入书籍'} disabled={importing} onPress={() => setImportOptionsVisible(true)}>{importing ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.life} type="hierarchical" />}</ToolPageHeaderAction>}
      title="书架"
    />
    {desktop ? (
      <DesktopSplitPane
        defaultWidth={DESKTOP_SECONDARY_RAIL_WIDTH}
        maxWidth={400}
        minWidth={188}
        sidebar={(
        <ScrollView contentContainerStyle={styles.desktopRailContent} showsVerticalScrollIndicator={false} style={styles.desktopRail}>
          <Text style={styles.desktopRailCap}>书库</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: desktopSection === 'books' && !desktopList }} onPress={() => { setDesktopSection('books'); setDesktopListId(null); }} style={({ pressed }) => [styles.desktopRailItem, desktopSection === 'books' && !desktopList && styles.desktopRailItemActive, pressed && styles.pressed]}>
            <View style={styles.desktopRailIcon}><SymbolView name={{ android: 'menu_book', ios: 'books.vertical', web: 'menu_book' }} size={17} tintColor={desktopSection === 'books' ? colors.life : colors.inkFaint} type="hierarchical" /></View>
            <Text style={desktopSection === 'books' ? styles.desktopRailLabel : styles.desktopRailLabelMuted}>全部书籍</Text>
            <Text style={styles.desktopRailCount}>{books.length}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="查看全部书摘" accessibilityState={{ selected: desktopSection === 'excerpts' && !desktopList }} onPress={() => { setDesktopSection('excerpts'); setDesktopListId(null); }} style={({ pressed }) => [styles.desktopRailItem, desktopSection === 'excerpts' && !desktopList && styles.desktopRailItemActive, pressed && styles.pressed]}>
            <View style={styles.desktopRailIcon}><SymbolView name={{ android: 'format_quote', ios: 'quote.bubble', web: 'format_quote' }} size={17} tintColor={desktopSection === 'excerpts' ? colors.life : colors.inkFaint} type="hierarchical" /></View>
            <Text style={desktopSection === 'excerpts' ? styles.desktopRailLabel : styles.desktopRailLabelMuted}>全部书摘</Text>
            <Text style={styles.desktopRailCount}>{bookExcerpts.length}</Text>
          </Pressable>
          <View style={styles.desktopRailHead}>
            <Text style={styles.desktopRailCap}>书单</Text>
            <Pressable accessibilityLabel="创建书单" accessibilityRole="button" onPress={() => setCreateListVisible(true)} style={({ pressed }) => [styles.desktopRailAdd, pressed && styles.pressed]}><SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={17} tintColor={colors.life} type="hierarchical" /></Pressable>
          </View>
          {bookLists.map((list) => {
            const count = bookListEntries.filter((entry) => entry.listId === list.id).length;
            return (
              <View
                key={list.id}
                {...({
                  onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
                    event.preventDefault();
                    setListContextMenu({ list, x: event.clientX, y: event.clientY });
                  },
                } as object)}
              >
                <Pressable accessibilityRole="button" accessibilityState={{ selected: desktopListId === list.id }} onPress={() => openList(list)} style={({ pressed }) => [styles.desktopRailItem, desktopListId === list.id && styles.desktopRailItemActive, pressed && styles.pressed]}>
                  <View style={styles.desktopRailIcon}><SymbolView name={{ android: 'bookmark_border', ios: 'bookmark', web: 'bookmark_border' }} size={16} tintColor={desktopListId === list.id ? colors.life : colors.inkFaint} type="hierarchical" /></View>
                  <Text numberOfLines={1} style={desktopListId === list.id ? styles.desktopRailLabel : styles.desktopRailLabelMuted}>{list.name}</Text>
                  <Text style={styles.desktopRailCount}>{count}</Text>
                </Pressable>
              </View>
            );
          })}
          {!bookLists.length ? <Text style={styles.desktopRailEmpty}>还没有书单</Text> : null}
        </ScrollView>
        )}
        storageKey="bookshelf"
      >
        {desktopList ? (
          <BookListDetail embedded listId={desktopList.id} onClose={() => setDesktopListId(null)} />
        ) : desktopSection === 'excerpts' ? (
          <ScrollView contentContainerStyle={styles.desktopMainContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.desktopMainScroll}>
            <View style={styles.desktopMainHead}>
              <View style={styles.desktopMainTitleCopy}>
                <Text style={styles.desktopMainTitle}>全部书摘</Text>
                <Text style={styles.desktopMainMeta}>{bookExcerpts.length} 条</Text>
              </View>
            </View>
            <View style={styles.desktopExcerptsBody}><ExcerptsContent showIntro={false} /></View>
          </ScrollView>
        ) : (
        <ScrollView contentContainerStyle={styles.desktopMainContent} showsVerticalScrollIndicator={false} style={styles.desktopMainScroll}>
          <View style={styles.desktopUnifiedBar}>
            <View style={styles.desktopMainTitleRow}>
              <Text style={styles.desktopMainTitle}>{search ? '搜索结果' : '全部书籍'}</Text>
              <View style={styles.desktopCountPill}><Text style={styles.desktopCountPillText}>{visible.length}</Text></View>
            </View>
            <View style={styles.desktopToolbar}>
              {books.length > 0 ? (
                <View style={styles.desktopSort}>
                  {STATUS_FILTERS.map((item) => (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: statusFilter === item.id }} key={item.id} onPress={() => setStatusFilter(item.id)} style={[styles.desktopSortItem, statusFilter === item.id && styles.desktopSortItemActive]}>
                      <Text style={[styles.desktopSortText, statusFilter === item.id && styles.desktopSortTextActive]}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={styles.desktopSort}>
                {(['reading', 'imported', 'title'] as SortMode[]).map((mode) => <Pressable accessibilityRole="button" accessibilityState={{ selected: sort === mode }} key={mode} onPress={() => setSort(mode)} style={[styles.desktopSortItem, sort === mode && styles.desktopSortItemActive]}><Text style={[styles.desktopSortText, sort === mode && styles.desktopSortTextActive]}>{sortLabel(mode)}</Text></Pressable>)}
              </View>
              <View accessibilityRole="search" style={styles.desktopSearch}>
                <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
                <TextInput accessibilityLabel="搜索书名或作者" onChangeText={setSearch} placeholder="搜索书名或作者" placeholderTextColor={colors.inkFaint} style={styles.desktopSearchInput} value={search} />
                {search ? <Pressable accessibilityLabel="清除书架搜索" onPress={() => setSearch('')} style={styles.desktopSearchClear}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={15} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
              </View>
              <View style={styles.desktopViewToggle}>
                <Pressable accessibilityLabel="网格视图" accessibilityRole="button" accessibilityState={{ selected: desktopViewMode === 'grid' }} onPress={() => setDesktopViewMode('grid')} style={[styles.desktopViewBtn, desktopViewMode === 'grid' && styles.desktopSortItemActive]}>
                  <SymbolView name={{ android: 'grid_view', ios: 'square.grid.2x2', web: 'grid_view' }} size={15} tintColor={desktopViewMode === 'grid' ? colors.life : colors.inkFaint} type="hierarchical" />
                </Pressable>
                <Pressable accessibilityLabel="列表视图" accessibilityRole="button" accessibilityState={{ selected: desktopViewMode === 'list' }} onPress={() => setDesktopViewMode('list')} style={[styles.desktopViewBtn, desktopViewMode === 'list' && styles.desktopSortItemActive]}>
                  <SymbolView name={{ android: 'view_list', ios: 'list.bullet', web: 'view_list' }} size={15} tintColor={desktopViewMode === 'list' ? colors.life : colors.inkFaint} type="hierarchical" />
                </Pressable>
              </View>
            </View>
          </View>
          {importProgress ? <View style={styles.importProgress}><ActivityIndicator color={colors.life} size="small" /><View style={styles.importProgressCopy}><Text style={styles.importProgressTitle}>正在导入 {importProgress.current} / {importProgress.total}</Text><View style={styles.importProgressTrack}><View style={[styles.importProgressFill, { width: `${Math.round(importProgress.current / importProgress.total * 100)}%` }]} /></View></View></View> : null}
          {featuredBook ? (
            <Pressable accessibilityLabel={`继续阅读《${featuredBook.title}》`} accessibilityRole="button" onPress={() => openBook(featuredBook)} style={({ pressed }) => [styles.desktopContinue, pressed && styles.pressed]}>
              <View style={styles.desktopContinueAccent} />
              <BookHardcover book={featuredBook} compact height={98} media={media} showProgressLine={false} width={72} />
              <View style={styles.desktopContinueCopy}>
                <Text numberOfLines={1} style={styles.desktopContinueTitle}>{featuredBook.title}</Text>
                {(hasRealBookAuthor(featuredBook.author) || featuredBook.chapterTitle) ? (
                  <Text numberOfLines={1} style={styles.desktopContinueMeta}>
                    {[hasRealBookAuthor(featuredBook.author) ? featuredBook.author?.trim() : null, featuredBook.chapterTitle || null].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
              <View style={styles.desktopContinueAside}>
                <ReadingProgressRing progress={featuredBook.progress} size={44} />
                <View style={styles.desktopContinueBtn}>
                  <Text style={styles.desktopContinueBtnText}>继续阅读</Text>
                  <SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} size={13} tintColor={colors.onLife} type="hierarchical" />
                </View>
              </View>
            </Pressable>
          ) : null}
          {visible.length ? (
            desktopViewMode === 'grid' ? (
              <View onLayout={(event) => setDesktopGridWidth(event.nativeEvent.layout.width)} style={styles.desktopShelfWall}>
                {desktopBookRows.map((row, rowIndex) => (
                  <View key={`shelf-${rowIndex}`} style={styles.desktopShelfRowWrap}>
                    <View style={[styles.desktopShelfBooksRow, { gap: desktopBookGap }]}>
                      {row.map((book) => (
                        <View key={book.id} style={[styles.desktopBookCell, { width: desktopBookWidth }]}>
                          <DesktopBookCard
                            book={book}
                            coverHeight={desktopBookCoverHeight}
                            media={media}
                            onAddToList={() => setBookListPickerBook(book)}
                            onContextMenu={(x, y) => setBookContextMenu({ book, x, y })}
                            onMore={() => setActionBook(book)}
                            onPress={() => openBook(book)}
                          />
                        </View>
                      ))}
                    </View>
                    <ShelfLedge />
                    <View style={[styles.desktopShelfPlatesRow, { gap: desktopBookGap }]}>
                      {row.map((book) => (
                        <Pressable
                          key={`plate-${book.id}`}
                          onPress={() => openBook(book)}
                          style={[styles.desktopBookPlate, { width: desktopBookWidth }]}
                        >
                          <Text numberOfLines={2} style={styles.desktopBookTitle}>{book.title}</Text>
                          {hasRealBookAuthor(book.author) ? (
                            <Text numberOfLines={1} style={styles.desktopBookAuthor}>{book.author?.trim()}</Text>
                          ) : null}
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.desktopListTable}>
                <View style={styles.desktopListHead}>
                  <Text style={[styles.desktopColHead, styles.desktopListTitleCol]}>书名与作者</Text>
                  <Text style={[styles.desktopColHead, styles.desktopListFormatCol]}>格式</Text>
                  <Text style={[styles.desktopColHead, styles.desktopListStatusCol]}>状态</Text>
                  <Text style={[styles.desktopColHead, styles.desktopListProgressCol]}>进度</Text>
                  <Text style={[styles.desktopColHead, styles.desktopListDateCol]}>导入日期</Text>
                  <View style={styles.desktopListMoreCol} />
                </View>
                {visible.map((book) => (
                  <DesktopBookListRow
                    key={book.id}
                    book={book}
                    media={media}
                    onAddToList={() => setBookListPickerBook(book)}
                    onContextMenu={(x, y) => setBookContextMenu({ book, x, y })}
                    onMore={() => setActionBook(book)}
                    onPress={() => openBook(book)}
                  />
                ))}
              </View>
            )
          ) : <EmptyState hasBooks={books.length > 0} onImport={() => setImportOptionsVisible(true)} />}
        </ScrollView>
        )}
      </DesktopSplitPane>
    ) : (
    <AppKeyboardAvoidingView style={styles.flex}>
      <FlatList
        contentContainerStyle={styles.content}
        data={visible}
        initialNumToRender={12}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(book) => book.id}
        ListEmptyComponent={<EmptyState hasBooks={books.length > 0} onImport={() => setImportOptionsVisible(true)} />}
        ListHeaderComponent={listHeader}
        renderItem={({ item }) => <BookRow book={item} media={media} onMore={() => setActionBook(item)} onPress={() => openBook(item)} />}
        showsVerticalScrollIndicator={false}
        windowSize={7}
      />
    </AppKeyboardAvoidingView>
    )}

    <DraggableBottomSheet accessibilityLabel="选择导入方式，向下拖动关闭" accessibilityRole="menu" onClose={() => setImportOptionsVisible(false)} open={importOptionsVisible} sheetStyle={[styles.actionSheet, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
      <SheetTitle title="导入书籍" subtitle="原始文件会复制到应用沙盒，不会被重编码。" />
      <SheetOption icon={{ android: 'library_add', ios: 'doc.on.doc', web: 'library_add' }} label="选择多本书籍" onPress={() => void importBooks('files')} />
      <SheetOption icon={{ android: 'folder_open', ios: 'folder', web: 'folder_open' }} label="从文件夹导入" onPress={() => void importBooks('directory')} />
      <SheetCancel onPress={() => setImportOptionsVisible(false)} />
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityLabel="选择书架排序，向下拖动关闭" accessibilityRole="menu" onClose={() => setSortVisible(false)} open={sortVisible} sheetStyle={[styles.actionSheet, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
      <SheetTitle title="排序方式" subtitle="最近阅读只根据实际阅读进度更新。" />
      {(['reading', 'imported', 'title'] as SortMode[]).map((mode) => <Pressable key={mode} accessibilityRole="menuitem" onPress={() => { setSort(mode); setSortVisible(false); }} style={({ pressed }) => [styles.sortOption, pressed && styles.pressed]}><Text style={[styles.sortOptionText, sort === mode && styles.sortOptionTextActive]}>{sortLabel(mode)}</Text>{sort === mode ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={18} tintColor={colors.life} type="hierarchical" /> : null}</Pressable>)}
      <SheetCancel onPress={() => setSortVisible(false)} />
    </DraggableBottomSheet>

    <DraggableBottomSheet keyboardAvoiding onClose={() => setCreateListVisible(false)} open={createListVisible} sheetStyle={[styles.editSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <Text style={styles.sheetTitle}>创建书单</Text><Text style={styles.editSectionLabel}>书单名称</Text><TextInput autoFocus maxLength={40} onChangeText={setListName} onSubmitEditing={() => void createList()} placeholder="例如：这个秋天想读" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.editInput} value={listName} /><Pressable accessibilityRole="button" disabled={!listName.trim()} onPress={() => void createList()} style={({ pressed }) => [styles.saveButton, !listName.trim() && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveButtonText}>创建</Text></Pressable>
    </DraggableBottomSheet>

    <DraggableBottomSheet keyboardAvoiding onClose={() => setRenamingList(null)} open={Boolean(renamingList)} sheetStyle={[styles.editSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <Text style={styles.sheetTitle}>重命名书单</Text><Text style={styles.editSectionLabel}>书单名称</Text><TextInput autoFocus maxLength={40} onChangeText={setRenameListDraft} onSubmitEditing={() => void saveRenameList()} placeholder="输入书单名称" placeholderTextColor={colors.inkFaint} returnKeyType="done" selectTextOnFocus style={styles.editInput} value={renameListDraft} /><Pressable accessibilityRole="button" disabled={!renameListDraft.trim()} onPress={() => void saveRenameList()} style={({ pressed }) => [styles.saveButton, !renameListDraft.trim() && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveButtonText}>保存</Text></Pressable>
    </DraggableBottomSheet>

    <DraggableBottomSheet onClose={() => setBookListPickerBook(null)} open={Boolean(bookListPickerBook)} sheetStyle={[styles.actionSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      {bookListPickerBook ? (
        <>
          <Text style={styles.sheetTitle}>加入书单</Text>
          <Text numberOfLines={1} style={styles.sheetSubtitle}>{bookListPickerBook.title}</Text>
          <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.listPickerScroll}>
            {bookLists.map((list) => {
              const joined = bookListEntries.some((entry) => entry.listId === list.id && entry.bookId === bookListPickerBook.id);
              const count = bookListEntries.filter((entry) => entry.listId === list.id).length;
              return (
                <Pressable key={list.id} accessibilityRole="checkbox" accessibilityState={{ checked: joined }} onPress={() => void toggleBookInList(list.id, bookListPickerBook.id, joined)} style={({ pressed }) => [styles.sheetOption, pressed && styles.pressed]}>
                  <View style={[styles.pickerCheckbox, joined && styles.pickerCheckboxActive]}>
                    {joined ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={13} tintColor={colors.onLife} type="hierarchical" /> : null}
                  </View>
                  <Text numberOfLines={1} style={styles.listPickerName}>{list.name}</Text>
                  <Text style={styles.listPickerCount}>{count} 本</Text>
                </Pressable>
              );
            })}
            <Pressable accessibilityRole="button" onPress={() => createListWithBook(bookListPickerBook)} style={({ pressed }) => [styles.sheetOption, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={18} tintColor={colors.life} type="hierarchical" />
              <Text style={styles.listPickerNew}>新建书单并加入</Text>
            </Pressable>
          </ScrollView>
          <SheetCancel onPress={() => setBookListPickerBook(null)} />
        </>
      ) : null}
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityLabel={actionBook ? `管理 ${actionBook.title}，向下拖动关闭` : undefined} accessibilityRole="menu" onClose={() => setActionBook(null)} open={Boolean(actionBook)} sheetStyle={[styles.actionSheet, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
      {actionBook ? <>
        <View style={styles.actionPreview}><BookCover book={actionBook} media={media} size="small" /><View style={styles.actionCopy}><Text numberOfLines={2} style={styles.actionTitle}>{actionBook.title}</Text><Text style={styles.actionMeta}>{formatLabel(actionBook.format)}，{statusLabel(actionBook)}</Text></View></View>
        {actionBook.parseStatus === 'ready' ? <SheetOption icon={{ android: 'menu_book', ios: 'book.closed', web: 'menu_book' }} label={actionBook.progress > 0 ? '继续阅读' : '开始阅读'} onPress={() => openBook(actionBook)} /> : <View style={styles.statusExplanation}><Text style={[styles.statusExplanationLabel, isBookFailure(actionBook) && styles.statusExplanationDanger]}>{statusLabel(actionBook)}</Text><Text style={styles.statusExplanationText}>{statusMessage(actionBook)}</Text></View>}
        <SheetOption icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="编辑书籍信息" onPress={() => openEditor(actionBook)} />
        <SheetOption icon={{ android: 'description', ios: 'doc.text', web: 'description' }} label="查看文件信息" onPress={() => openInfo(actionBook)} />
        <SheetOption destructive icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除书籍" onPress={() => remove(actionBook)} />
        <SheetCancel onPress={() => setActionBook(null)} />
      </> : null}
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityLabel={infoBook ? `${infoBook.title} 的文件信息，向下拖动关闭` : undefined} onClose={() => setInfoBook(null)} open={Boolean(infoBook)} sheetStyle={[styles.actionSheet, styles.infoSheet, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
      {infoBook ? <>
        <View style={styles.actionPreview}><BookCover book={infoBook} media={media} size="small" /><View style={styles.actionCopy}><Text numberOfLines={2} style={styles.actionTitle}>{infoBook.title}</Text><Text style={styles.actionMeta}>{infoBook.author || '作者未知'}</Text></View></View>
        <ScrollView bounces={false} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.infoScroll}>
          <Text style={styles.editSectionLabel}>书籍状态</Text>
          <InfoRow label="格式" value={formatLabel(infoBook.format)} />
          <InfoRow label="状态" value={statusLabel(infoBook)} />
          <InfoRow label="阅读位置" value={infoBook.parseStatus === 'ready' ? progressLabel(infoBook) : statusMessage(infoBook)} last />
          <Text style={styles.editSectionLabel}>本地文件</Text>
          <InfoRow label="原始文件" value={media.find((item) => item.id === infoBook.fileMediaId)?.originalName || '未知'} />
          <InfoRow label="文件大小" value={formatFileSize(media.find((item) => item.id === infoBook.fileMediaId)?.sizeBytes ?? null)} />
          <InfoRow label="导入时间" value={formatDate(infoBook.createdAt)} />
          <InfoRow label="保存位置" value={formatLocalPath(media.find((item) => item.id === infoBook.fileMediaId)?.localPath)} last />
        </ScrollView>
        <SheetCancel onPress={() => setInfoBook(null)} />
      </> : null}
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityLabel={editingBook ? `编辑 ${editingBook.title}，向下拖动关闭` : undefined} keyboardAvoiding onClose={closeEditor} open={Boolean(editingBook)} sheetStyle={[styles.editSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      {editingBook ? <ScrollView contentContainerStyle={styles.editContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.editScroll}>
        <View style={styles.editHeader}><Text style={styles.sheetTitle}>编辑书籍</Text></View>
        <Pressable accessibilityLabel={editingCoverId ? '更换书籍封面' : '添加书籍封面'} onPress={() => void chooseCover()} style={({ pressed }) => [styles.editCoverButton, pressed && styles.pressed]}><BookCover book={{ ...editingBook, coverMediaId: editingCoverId }} media={[...media, ...(pendingCover ? [pendingCover] : [])]} size="large" /><View style={styles.coverBadge}><SymbolView name={{ android: 'edit', ios: 'pencil', web: 'edit' }} size={14} tintColor={colors.onLife} type="hierarchical" /></View></Pressable>
        {editingCoverId ? <Pressable onPress={removeEditingCover} style={styles.removeCoverButton}><Text style={styles.removeCoverText}>移除封面</Text></Pressable> : null}
        <Pressable accessibilityRole="button" disabled={readingEditMetadata} onPress={() => void readEditingBookMetadata()} style={({ pressed }) => [styles.metadataButton, readingEditMetadata && styles.disabled, pressed && styles.pressed]}>{readingEditMetadata ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={17} tintColor={colors.life} type="hierarchical" />}<Text style={styles.metadataButtonText}>{readingEditMetadata ? '正在读取文件元数据' : '从文件读取元数据'}</Text></Pressable>
        {editMetadataStatus ? <Text style={styles.metadataStatus}>{editMetadataStatus}</Text> : null}
        <EditField label="书名" value={editingTitle} onChangeText={setEditingTitle} placeholder="输入书名" />
        <EditField label="作者" value={editingAuthor} onChangeText={setEditingAuthor} placeholder="未知作者" />
        <Pressable accessibilityRole="button" disabled={!editingTitle.trim() || readingEditMetadata} onPress={() => void saveEditingBook()} style={({ pressed }) => [styles.saveButton, (!editingTitle.trim() || readingEditMetadata) && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveButtonText}>保存修改</Text></Pressable>
      </ScrollView> : null}
    </DraggableBottomSheet>
    {desktop && dragActive && !desktopList && desktopSection === 'books' ? (
      <View style={[styles.dropOverlay, { pointerEvents: 'none' }]}>
        <View style={styles.dropBox}>
          <SymbolView name={{ android: 'menu_book', ios: 'book.closed', web: 'menu_book' }} size={30} tintColor={colors.life} type="hierarchical" />
          <Text style={styles.dropText}>松开以导入书籍到书架</Text>
        </View>
      </View>
    ) : null}
    {listContextMenu ? (
      <DesktopContextMenu
        items={[
          { id: 'open', label: '打开书单', onPress: () => openList(listContextMenu.list) },
          { id: 'rename', label: '重命名书单', onPress: () => { setRenamingList(listContextMenu.list); setRenameListDraft(listContextMenu.list.name); } },
          { id: 'delete', label: '删除书单', destructive: true, separatorBefore: true, onPress: () => confirmDeleteList(listContextMenu.list) },
        ]}
        onClose={() => setListContextMenu(null)}
        x={listContextMenu.x}
        y={listContextMenu.y}
      />
    ) : null}
    {bookContextMenu ? (
      <DesktopContextMenu
        items={[
          ...(bookContextMenu.book.parseStatus === 'ready'
            ? [{ id: 'read', label: bookContextMenu.book.progress > 0 ? '继续阅读' : '开始阅读', onPress: () => openBook(bookContextMenu.book) }]
            : []),
          { id: 'list', label: '加入书单', onPress: () => setBookListPickerBook(bookContextMenu.book) },
          { id: 'edit', label: '编辑书籍信息', separatorBefore: true, onPress: () => openEditor(bookContextMenu.book) },
          { id: 'info', label: '查看文件信息', onPress: () => openInfo(bookContextMenu.book) },
          { id: 'delete', label: '删除书籍', destructive: true, separatorBefore: true, onPress: () => remove(bookContextMenu.book) },
        ]}
        onClose={() => setBookContextMenu(null)}
        x={bookContextMenu.x}
        y={bookContextMenu.y}
      />
    ) : null}
  </SafeAreaView>;
}

function ContinueReading({ book, media, onPress }: { book: Book; media: Media[]; onPress(): void }) {
  return <View style={styles.continueSection}>
    <Pressable accessibilityLabel={`继续阅读《${book.title}》`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.continueCard, pressed && styles.pressed]}>
      <BookHardcover book={book} compact height={84} media={media} showProgressLine={false} width={60} />
      <View style={styles.continueCopy}>
        <Text numberOfLines={2} style={styles.continueTitle}>{book.title}</Text>
        {(hasRealBookAuthor(book.author) || book.chapterTitle) ? (
          <Text numberOfLines={1} style={styles.continueMeta}>{[hasRealBookAuthor(book.author) ? book.author?.trim() : null, book.chapterTitle || null].filter(Boolean).join(' · ')}</Text>
        ) : null}
        <ProgressBar book={book} />
        <Text style={styles.continueProgress}>{progressLabel(book)}</Text>
      </View>
      <View style={styles.continueAction}><SymbolView name={{ android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' }} size={17} tintColor={colors.onLife} type="hierarchical" /></View>
    </Pressable>
  </View>;
}

function BookRow({ book, media, onMore, onPress }: { book: Book; media: Media[]; onMore(): void; onPress(): void }) {
  const readable = book.parseStatus === 'ready';
  const failed = book.parseStatus === 'failed' || book.parseStatus === 'protected';
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
      <BookMiniCover book={book} height={62} media={media} width={44} />
      <View style={styles.rowCopy}><Text numberOfLines={2} style={styles.rowTitle}>{book.title}</Text><Text numberOfLines={1} style={styles.rowAuthor}>{bookAuthorLabel(book.author)}</Text><View style={styles.rowMeta}><Text style={[styles.formatTag, !readable && styles.formatTagWarm, failed && styles.formatTagDanger]}>{formatLabel(book.format)}</Text><Text style={[styles.rowPosition, !readable && styles.rowPositionWarm, failed && styles.rowPositionDanger]}>{readable ? readingStatusLabel(book) : statusLabel(book)}</Text>{readable ? <Text style={styles.rowProgress}>{progressPercentage(book)}</Text> : null}</View></View>
    </Pressable>
    <Pressable accessibilityLabel={`管理 ${book.title}`} accessibilityRole="button" onPress={onMore} style={({ pressed }) => [styles.moreButton, pressed && styles.pressed]}><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={20} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
  </View>;
}

function DesktopBookCard({ book, coverHeight, media, onAddToList, onContextMenu, onMore, onPress }: { book: Book; coverHeight: number; media: Media[]; onAddToList(): void; onContextMenu(x: number, y: number): void; onMore(): void; onPress(): void }) {
  const [hovered, setHovered] = useState(false);
  const readable = book.parseStatus === 'ready';
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={styles.desktopBookCard}
      testID="desktop-book-card"
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      <Pressable accessibilityLabel={book.title} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.desktopBookMain, pressed && styles.pressed]}>
        <BookHardcover book={book} height={coverHeight} media={media} />
      </Pressable>
      {hovered ? (
        <>
          <View style={[styles.desktopBookHoverActions, { pointerEvents: 'box-none' }]}>
            <Pressable accessibilityLabel={`将 ${book.title} 加入书单`} accessibilityRole="button" onPress={onAddToList} style={({ pressed }) => [styles.desktopBookActionBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={13} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel={`管理 ${book.title}`} accessibilityRole="button" onPress={onMore} style={({ pressed }) => [styles.desktopBookActionBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={13} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
            </Pressable>
          </View>
          <View style={[styles.desktopBookHoverBadge, { pointerEvents: 'none' }]}>
            <Text style={styles.desktopBookHoverBadgeText}>
              {readable ? (book.progress > 0 ? `${formatLabel(book.format)} · ${progressPercentage(book)}` : formatLabel(book.format)) : statusLabel(book)}
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

function DesktopBookListRow({ book, media, onAddToList, onContextMenu, onMore, onPress }: { book: Book; media: Media[]; onAddToList(): void; onContextMenu(x: number, y: number): void; onMore(): void; onPress(): void }) {
  const [hovered, setHovered] = useState(false);
  const readable = book.parseStatus === 'ready';
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[styles.desktopListRow, hovered && styles.desktopListRowHover]}
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.desktopListMain, pressed && styles.pressed]}>
        <View style={[styles.desktopListTitleCol, styles.desktopListTitleCell]}>
          <BookMiniCover book={book} height={44} media={media} width={32} />
          <View style={styles.desktopListTitleCopy}>
            <Text numberOfLines={1} style={styles.desktopListBookTitle}>{book.title}</Text>
            {hasRealBookAuthor(book.author) ? <Text numberOfLines={1} style={styles.desktopListBookAuthor}>{book.author?.trim()}</Text> : null}
          </View>
        </View>
        <View style={styles.desktopListFormatCol}><Text style={styles.formatTag}>{formatLabel(book.format)}</Text></View>
        <Text numberOfLines={1} style={[styles.desktopListStatusCol, styles.desktopListCellText]}>{readable ? readingStatusLabel(book) : statusLabel(book)}</Text>
        <View style={[styles.desktopListProgressCol, styles.desktopListProgressCell]}>
          {readable ? (
            <>
              <View style={styles.desktopListProgressTrack}><View style={[styles.progressFill, { width: `${Math.round(Math.max(0, Math.min(1, book.progress)) * 100)}%` }]} /></View>
              <Text style={styles.desktopListProgressText}>{progressPercentage(book)}</Text>
            </>
          ) : <Text style={styles.desktopListCellMuted}>—</Text>}
        </View>
        <Text style={[styles.desktopListDateCol, styles.desktopListCellMuted]}>{book.createdAt.slice(0, 10)}</Text>
      </Pressable>
      <View style={[styles.desktopListMoreCol, !hovered && styles.desktopRowActionsHidden]}>
        <Pressable accessibilityLabel={`将 ${book.title} 加入书单`} accessibilityRole="button" onPress={onAddToList} style={styles.desktopListIconBtn}>
          <SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
        </Pressable>
        <Pressable accessibilityLabel={`管理 ${book.title}`} accessibilityRole="button" onPress={onMore} style={styles.desktopListIconBtn}>
          <SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
        </Pressable>
      </View>
    </View>
  );
}

function BookCover({ book, media, size }: { book: Book; media: Media[]; size: 'small' | 'medium' | 'large' | 'grid' }) {
  const cover = book.coverMediaId ? media.find((item) => item.id === book.coverMediaId) : undefined;
  const style = size === 'grid' ? styles.coverGrid : size === 'large' ? styles.coverLarge : size === 'small' ? styles.coverSmall : styles.coverMedium;
  return <View style={[styles.cover, style, { backgroundColor: coverColor(book) }]}>{cover ? <Image accessibilityLabel={`${book.title} 封面`} resizeMode="cover" source={{ uri: cover.localPath }} style={styles.coverImage} /> : <><Text style={styles.coverFormat}>{formatLabel(book.format)}</Text><Text numberOfLines={3} style={styles.coverInitial}>{book.title.trim().slice(0, 1) || '书'}</Text></>}</View>;
}

function ProgressBar({ book }: { book: Book }) {
  return <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.round(Math.max(0, Math.min(1, book.progress)) * 100)}%` }]} /></View>;
}

function EmptyState({ hasBooks, onImport }: { hasBooks: boolean; onImport(): void }) {
  return <View style={styles.empty}><View style={styles.emptyIcon}><SymbolView name={{ android: hasBooks ? 'search_off' : 'menu_book', ios: hasBooks ? 'magnifyingglass' : 'book.closed', web: hasBooks ? 'search_off' : 'menu_book' }} size={25} tintColor={colors.life} type="hierarchical" /></View><Text style={styles.emptyTitle}>{hasBooks ? '没有找到匹配书籍' : '书架还是空的'}</Text>{!hasBooks ? <Pressable accessibilityRole="button" onPress={onImport} style={styles.emptyButton}><Text style={styles.emptyButtonText}>导入书籍</Text></Pressable> : null}</View>;
}

function SheetTitle({ subtitle, title }: { subtitle: string; title: string }) { return <View style={styles.sheetTitleBlock}><Text style={styles.sheetTitle}>{title}</Text><Text style={styles.sheetSubtitle}>{subtitle}</Text></View>; }
function SheetOption({ destructive = false, icon, label, onPress }: { destructive?: boolean; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) { return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.sheetOption, pressed && styles.pressed]}><SymbolView name={icon} size={20} tintColor={destructive ? colors.danger : colors.ink} type="hierarchical" /><Text style={[styles.sheetOptionText, destructive && styles.sheetOptionDanger]}>{label}</Text></Pressable>; }
function SheetCancel({ onPress }: { onPress(): void }) { return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.sheetCancel, pressed && styles.pressed]}><Text style={styles.sheetCancelText}>取消</Text></Pressable>; }
function EditField({ label, onChangeText, placeholder, value }: { label: string; onChangeText(value: string): void; placeholder: string; value: string }) { return <View style={styles.editField}><Text style={styles.editLabel}>{label}</Text><TextInput maxLength={120} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.inkFaint} style={styles.editInput} value={value} /></View>; }
function InfoRow({ label, last = false, value }: { label: string; last?: boolean; value: string }) { return <View style={[styles.infoRow, last && styles.infoRowLast]}><Text style={styles.infoLabel}>{label}</Text><Text numberOfLines={2} style={styles.infoValue}>{value}</Text></View>; }

function sortLabel(sort: SortMode): string { return sort === 'reading' ? '最近阅读' : sort === 'imported' ? '最近导入' : '书名'; }
function formatLabel(format: Book['format']): string { return format.toUpperCase(); }
function statusLabel(book: Book): string { return book.parseStatus === 'ready' ? '可阅读' : book.parseStatus === 'protected' ? '受保护' : book.parseStatus === 'failed' ? '解析失败' : '仅归档'; }
function statusMessage(book: Book): string {
  if (book.parseMessage) return book.parseMessage;
  if (book.parseStatus === 'unsupported') return `${formatLabel(book.format)} 当前仅归档：暂无稳定的离线章节解析器，不会隐式转码；原始文件会保留。`;
  if (book.parseStatus === 'protected') return '文件受到 DRM 或密码保护，应用不会尝试绕过保护。原始文件仍保留在书架。';
  if (book.parseStatus === 'failed') return '文件解析失败，原始文件仍保留在书架，可以重新导入其他版本。';
  return '当前版本无法打开这本书，原始文件仍保留在书架。';
}

function progressLabel(book: Book): string {
  if (book.progress <= 0 && !book.location) return '尚未阅读';
  if (book.format === 'pdf') return book.pageCount ? `第 ${pageFromBookLocation(book.location)} / ${book.pageCount} 页` : `第 ${pageFromBookLocation(book.location)} 页`;
  if (book.progress >= 1) return '已读完';
  if (book.progress <= 0) return '尚未阅读';
  return `阅读至 ${Math.round(book.progress * 100)}%`;
}
function readingStatusLabel(book: Book): string {
  if (book.progress <= 0 && !book.location) return '尚未阅读';
  if (book.format === 'pdf') return book.pageCount ? `第 ${pageFromBookLocation(book.location)} / ${book.pageCount} 页` : `第 ${pageFromBookLocation(book.location)} 页`;
  if (book.progress >= 1) return '已读完';
  return '阅读中';
}
function progressPercentage(book: Book): string { return `${Math.round(Math.max(0, Math.min(1, book.progress)) * 100)}%`; }
function compareDates(a: string, b: string): number { return new Date(a).getTime() - new Date(b).getTime(); }
function readingDate(book: Book): string | null { return book.lastReadAt ?? (book.progress > 0 ? book.updatedAt : null); }
function isBookFailure(book: Book): boolean { return book.parseStatus === 'failed' || book.parseStatus === 'protected'; }
function supportsAutomaticCover(format: Book['format']): boolean { return format === 'pdf' || format === 'epub' || format === 'mobi' || format === 'fb2'; }
function coverColor(book: Book): string { if (book.parseStatus === 'failed' || book.parseStatus === 'protected') return colors.dangerLight; return book.format === 'pdf' ? colors.sunLight : book.format === 'epub' ? colors.lifeLight : colors.sunLight; }
function formatFileSize(bytes: number | null): string { if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '未知'; if (bytes < 1_024) return `${Math.round(bytes)} B`; if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`; if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`; return `${(bytes / 1_073_741_824).toFixed(1)} GB`; }
function formatDate(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`; }
function formatLocalPath(value: string | undefined): string { if (!value) return '未知'; const path = value.startsWith('file://') ? value.slice('file://'.length) : value; try { return decodeURI(path); } catch { return path; } }

const styles = createThemedStyles(() => ({
  excerptEntry: { minHeight: 64, marginBottom: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  excerptEntryIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: colors.lifeLight },
  excerptEntryCopy: { flex: 1, minWidth: 0 },
  excerptEntryTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  excerptEntryCount: { color: colors.life, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl + 96 },
  bookGridRow: { gap: spacing.xl },
  bookGridCell: { flex: 1, minWidth: 0 },
  importProgress: { minHeight: 64, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  importProgressCopy: { flex: 1, marginLeft: spacing.md },
  importProgressTitle: { color: colors.inkSoft, fontSize: 12, fontWeight: '600', ...TABULAR_NUMS },
  importProgressTrack: { height: 4, marginTop: 7, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.lineSoft },
  importProgressFill: { height: '100%', borderRadius: 2, backgroundColor: colors.life },
  continueSection: { marginTop: spacing.xl },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: spacing.sm },
  sectionEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.2 },
  sectionHint: { color: colors.inkFaint, fontSize: 11 },
  continueCard: { minHeight: 146, padding: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 14, backgroundColor: colors.lifeLight },
  continueCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md, paddingRight: spacing.sm },
  continueTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18, lineHeight: 24 },
  continueMeta: { marginTop: 5, color: colors.inkSoft, fontSize: 11 },
  continueProgress: { marginTop: 6, color: colors.lifeDeep, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  continueAction: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.life },
  bookListSection: { marginTop: spacing.xl },
  bookListHeader: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bookListAdd: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  bookListContent: { paddingTop: spacing.xs, paddingBottom: spacing.sm, gap: spacing.sm },
  bookListCard: { width: 92 },
  bookListName: { marginTop: spacing.sm, color: colors.ink, fontSize: 12, fontWeight: '600' },
  bookListMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  bookListEmpty: { minHeight: 62, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  bookListEmptyTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  bookListEmptyAction: { color: colors.life, fontSize: 12, fontWeight: '700' },
  controls: { marginTop: spacing.xl, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchBar: { flex: 1, minHeight: 46, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  searchInput: { flex: 1, minHeight: 46, paddingHorizontal: spacing.sm, color: colors.ink, fontSize: 13 },
  clearSearch: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' },
  sortButton: { minHeight: 46, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  sortButtonText: { color: colors.life, fontSize: 11, fontWeight: '700' },
  listHeader: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  listTitleRow: { flexDirection: 'row', alignItems: 'baseline' },
  listTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 19 },
  listCount: { marginLeft: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  listHint: { color: colors.inkFaint, fontSize: 11 },
  row: { minHeight: 104, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  rowMain: { flex: 1, minWidth: 0, minHeight: 76, flexDirection: 'row', alignItems: 'center' },
  rowCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  rowTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16, lineHeight: 21 },
  rowAuthor: { marginTop: 4, color: colors.inkFaint, fontSize: 11 },
  rowMeta: { marginTop: 7, flexDirection: 'row', alignItems: 'center' },
  formatTag: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5, color: colors.life, backgroundColor: colors.lifeLight, fontFamily: typography.mono, fontSize: 10 },
  formatTagWarm: { color: colors.sunInk, backgroundColor: colors.sunLight },
  formatTagDanger: { color: colors.danger, backgroundColor: colors.dangerLight },
  rowPosition: { marginLeft: spacing.sm, color: colors.inkSoft, fontSize: 11, ...TABULAR_NUMS },
  rowPositionWarm: { color: colors.sunInk },
  rowPositionDanger: { color: colors.danger },
  rowProgress: { marginLeft: 'auto', color: colors.life, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  moreButton: { width: 44, height: 52, alignItems: 'center', justifyContent: 'center' },
  cover: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  coverSmall: { width: 50, height: 68 },
  coverMedium: { width: 56, height: 76 },
  coverLarge: { width: 72, height: 96 },
  coverImage: { width: '100%', height: '100%' },
  coverFormat: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 8, letterSpacing: 0.6 },
  coverInitial: { marginTop: 4, paddingHorizontal: 6, color: colors.ink, fontFamily: typography.display, fontSize: 22, textAlign: 'center' },
  progressTrack: { height: 4, marginTop: 7, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.lineSoft },
  progressFill: { height: '100%', borderRadius: 2, backgroundColor: colors.life },
  empty: { marginTop: spacing.xl, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper },
  emptyTitle: { marginTop: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 19 },
  emptyText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, textAlign: 'center' },
  emptyButton: { minHeight: 44, marginTop: spacing.lg, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  emptyButtonText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  actionSheet: { paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  sheetTitleBlock: { paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  sheetSubtitle: { marginTop: 5, color: colors.inkFaint, fontSize: 11, lineHeight: 16 },
  sheetOption: { minHeight: 56, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  sheetOptionText: { color: colors.ink, fontSize: 13 },
  sheetOptionDanger: { color: colors.danger },
  sheetCancel: { minHeight: 48, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle },
  sheetCancelText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  sortOption: { minHeight: 54, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  sortOptionText: { color: colors.inkSoft, fontSize: 13 },
  sortOptionTextActive: { color: colors.life, fontWeight: '700' },
  actionPreview: { minHeight: 82, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  actionCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  actionTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17, lineHeight: 22 },
  actionMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11 },
  statusExplanation: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  statusExplanationLabel: { color: colors.sunInk, fontSize: 12, fontWeight: '700' },
  statusExplanationDanger: { color: colors.danger },
  statusExplanationText: { marginTop: 5, color: colors.inkSoft, fontSize: 11, lineHeight: 17 },
  infoSheet: { maxHeight: '86%' },
  infoScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  editSheet: { maxHeight: '92%', paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  editScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  editContent: { paddingBottom: spacing.sm },
  editHeader: { minHeight: 48, justifyContent: 'center' },
  editCoverButton: { alignSelf: 'center', marginTop: spacing.sm },
  coverBadge: { position: 'absolute', right: -3, bottom: -3, width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.sheet, borderRadius: 14, backgroundColor: colors.life },
  removeCoverButton: { alignSelf: 'center', marginTop: spacing.sm, padding: spacing.xs },
  removeCoverText: { color: colors.danger, fontSize: 11 },
  metadataButton: { minHeight: 44, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  metadataButtonText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  metadataStatus: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 11, lineHeight: 16, textAlign: 'center' },
  editField: { marginTop: spacing.lg },
  editLabel: { marginBottom: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  editInput: { minHeight: 50, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper, color: colors.ink, fontSize: 14 },
  editSectionLabel: { marginTop: spacing.xl, marginBottom: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  infoRow: { minHeight: 42, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  infoRowLast: { borderBottomWidth: 0 },
  infoLabel: { width: 82, color: colors.inkFaint, fontSize: 11 },
  infoValue: { flex: 1, color: colors.inkSoft, fontSize: 11, textAlign: 'right', ...TABULAR_NUMS },
  saveButton: { minHeight: 50, marginTop: spacing.xl, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  saveButtonText: { color: colors.onLife, fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.66 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopRail: { width: '100%', flex: 1, minHeight: 0, borderRightWidth: 1, borderRightColor: colors.line, backgroundColor: colors.sheet },
  desktopRailContent: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.md },
  desktopRailCap: { paddingHorizontal: spacing.sm, marginBottom: spacing.xs, color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '700', letterSpacing: 1 },
  desktopRailItem: { minHeight: 36, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 8 },
  desktopRailItemActive: { backgroundColor: colors.lifeLight },
  desktopRailIcon: { width: 20, alignItems: 'center' },
  desktopRailLabel: { flex: 1, minWidth: 0, color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '700' },
  desktopRailLabelMuted: { flex: 1, minWidth: 0, color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '600' },
  desktopRailCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopRailHead: { marginTop: spacing.lg, marginBottom: spacing.xs, minHeight: 28, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopRailAdd: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopRailEmpty: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopRailCreate: { minHeight: 34, marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopRailCreateText: { color: colors.life, fontSize: typography.size.meta, fontWeight: '700' },
  desktopMainScroll: { flex: 1, minWidth: 0, minHeight: 0 },
  desktopMainContent: { paddingHorizontal: 28, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  desktopMainHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md },
  desktopUnifiedBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm },
  desktopMainTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopCountPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.sheetSubtle, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  desktopCountPillText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  desktopExcerptsBody: { marginTop: spacing.lg, maxWidth: 960, width: '100%' },
  desktopMainTitleCopy: { minWidth: 0 },
  desktopMainTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 24 },
  desktopMainMeta: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopToolbar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  desktopSearch: { width: 204, height: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSearchInput: { flex: 1, minWidth: 0, height: 30, padding: 0, color: colors.ink, fontSize: typography.size.caption },
  desktopSearchClear: { padding: 2 },
  desktopSort: { padding: 2, flexDirection: 'row', gap: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSortItem: { minHeight: 26, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopSortItemActive: { backgroundColor: colors.lifeLight },
  desktopSortText: { color: colors.inkFaint, fontSize: typography.size.meta },
  desktopSortTextActive: { color: colors.life, fontWeight: '700' },
  desktopViewToggle: { padding: 2, flexDirection: 'row', gap: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopViewBtn: { width: 28, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopContinue: { position: 'relative', marginTop: spacing.md, paddingHorizontal: 22, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 22, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.sheet, ...floatingShadow() },
  desktopContinueAccent: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 3, backgroundColor: colors.life },
  desktopContinueCopy: { flex: 1, minWidth: 0 },
  desktopContinueTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20, lineHeight: 26 },
  desktopContinueMeta: { marginTop: 4, color: colors.inkSoft, fontSize: typography.size.meta },
  desktopContinueAside: { flexDirection: 'row', flexShrink: 0, alignItems: 'center', gap: 16 },
  desktopContinueBtn: { minHeight: 34, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 17, backgroundColor: colors.life, boxShadow: `0 6px 14px ${withAlpha(colors.life, 0.24)}` },
  desktopContinueBtnText: { color: colors.onLife, fontSize: typography.size.meta, fontWeight: '700' },
  desktopShelfWall: { marginTop: spacing.xl, gap: 28 },
  desktopShelfRowWrap: { width: '100%' },
  desktopShelfBooksRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 4 },
  desktopShelfPlatesRow: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 4, marginTop: 4 },
  desktopBookCell: { minWidth: 0 },
  desktopBookCard: { position: 'relative', width: '100%', overflow: 'visible' },
  desktopBookMain: { width: '100%' },
  desktopBookHoverActions: { position: 'absolute', top: 10, left: 16, flexDirection: 'row', gap: 4, zIndex: 10 },
  desktopBookActionBtn: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(16, 20, 18, 0.62)' },
  desktopBookHoverBadge: { position: 'absolute', left: 16, bottom: 12, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: 'rgba(16, 20, 18, 0.62)', zIndex: 10 },
  desktopBookHoverBadgeText: { color: 'rgba(255,255,255,0.95)', fontFamily: typography.mono, fontSize: 10, fontWeight: '600', ...TABULAR_NUMS },
  desktopBookPlate: { minWidth: 0, paddingHorizontal: 4 },
  desktopBookTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  desktopBookAuthor: { marginTop: 2, color: colors.inkFaint, fontSize: 11, lineHeight: 15 },
  desktopListTable: { marginTop: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  desktopListHead: { minHeight: 34, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.sheetSubtle, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  desktopColHead: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1 },
  desktopListRow: { minHeight: 62, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopListRowHover: { backgroundColor: colors.sheetSubtle },
  desktopListMain: { flex: 1, minWidth: 0, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  desktopListTitleCol: { flex: 2.2, minWidth: 0 },
  desktopListTitleCell: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopListCover: { width: 32, height: 44, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  desktopListCoverInitial: { fontFamily: typography.display, fontSize: 13 },
  desktopListTitleCopy: { flex: 1, minWidth: 0 },
  desktopListBookTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 14.5 },
  desktopListBookAuthor: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopListFormatCol: { width: 64, alignItems: 'flex-start' },
  desktopListStatusCol: { width: 108 },
  desktopListProgressCol: { width: 120 },
  desktopListProgressCell: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopListProgressTrack: { flex: 1, height: 4, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.lineSoft },
  desktopListProgressText: { width: 34, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, textAlign: 'right', ...TABULAR_NUMS },
  desktopListDateCol: { width: 88, textAlign: 'right' },
  desktopListCellText: { color: colors.inkSoft, fontSize: typography.size.meta },
  desktopListCellMuted: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopListMoreCol: { width: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 },
  desktopRowActionsHidden: { opacity: 0 },
  desktopListIconBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  listPickerScroll: { maxHeight: 280, marginTop: spacing.sm },
  pickerCheckbox: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.line, borderRadius: 6, backgroundColor: colors.paper },
  pickerCheckboxActive: { borderColor: colors.life, backgroundColor: colors.life },
  listPickerName: { flex: 1, minWidth: 0, color: colors.ink, fontSize: 13 },
  listPickerCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  listPickerNew: { color: colors.life, fontSize: 13, fontWeight: '600' },
  dropOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 40, padding: spacing.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: withAlpha(colors.paper, 0.84) },
  dropBox: { width: '100%', maxWidth: 420, paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.sm, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.life, borderRadius: 14, backgroundColor: colors.sheet },
  dropText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  coverGrid: { width: '100%', aspectRatio: 0.72 },
}));
