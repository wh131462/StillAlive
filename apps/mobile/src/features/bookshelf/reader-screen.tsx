import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { Animated, AppState, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Battery from 'expo-battery';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Book, BookExcerpt, Media, Post, ReaderTheme, ReaderTocItem, ReadingNoteSource, ReadingPreferences } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { getSystemFontFamilies } from '../../infrastructure/platform/system-fonts';
import { BookReader } from './book-reader-view';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import type { BookLocator, ReaderLocationEvent, ReaderSelection, ReaderSurfaceHandle } from './book-reader';
import { createEpubLocator, createPdfLocator, createReflowLocator, detectReaderCapability, locatorFromBook, locatorFromExcerpt, pageFromBookLocation, ReaderSessionController, readingPreferencesForBook, serializeBookLocator, updateDefaultReadingPreferencesJson, updateReadingPreferencesJson } from './book-reader';
import { getDesktopBridge, isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

type ReaderSheet = 'library' | 'display' | 'font' | 'jump' | 'info' | null;
type LibraryTab = 'toc' | 'excerpts' | 'notes';

const READER_THEMES: Array<{ id: ReaderTheme; label: string; swatch: string }> = [
  { id: 'paper', label: '纸白', swatch: '#F8F7F2' },
  { id: 'warm', label: '暖黄', swatch: '#EFE4CB' },
  { id: 'green', label: '护眼', swatch: '#E8F0DE' },
  { id: 'night', label: '夜间', swatch: '#141815' },
];

const READER_LOCATION_WRITE_DELAY_MS = 800;

export default function ReaderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const desktop = isDesktopShell();
  const desktopPlatform = getDesktopBridge()?.app.platform ?? '';
  const desktopTopInset = desktop && desktopPlatform === 'darwin' ? 44 : 0;
  const desktopWindowControlsInset = desktop && (desktopPlatform === 'win32' || desktopPlatform === 'linux') ? 138 : 0;
  const { id, excerptId } = useLocalSearchParams<{ id: string; excerptId?: string }>();
  const { books, bookExcerpts, createBookExcerpt, deleteBookExcerpt, media, posts, preferences, readingNoteSources, updateBook, updatePreferences } = useAppState();
  const book = books.find((item) => item.id === id);
  const file = book ? media.find((item) => item.id === book.fileMediaId) : null;
  const excerpts = useMemo(() => bookExcerpts.filter((item) => item.bookId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [bookExcerpts, id]);
  const bookNotes = useMemo(() => {
    if (!book) return [];
    const sources = new Map(readingNoteSources.filter((source) => source.bookId === book.id).map((source) => [source.postId, source]));
    return posts.filter((post) => sources.has(post.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((post) => ({ post, source: sources.get(post.id)! }));
  }, [book, posts, readingNoteSources]);
  const readerRef = useRef<ReaderSurfaceHandle>(null);
  const openedExcerptRef = useRef<string | null>(null);
  const jumpedExcerptRef = useRef<string | null>(null);
  const pendingLocationRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestLocationEventRef = useRef<ReaderLocationEvent | null>(null);
  const latestLocationKeyRef = useRef<string | null>(null);
  const bookRef = useRef(book);
  const lastLightThemeRef = useRef<ReaderTheme>('paper');
  const controlsProgress = useRef(new Animated.Value(0)).current;
  const [controlsVisible, setControlsVisible] = useState(desktop);
  const [readyBookId, setReadyBookId] = useState<string | null>(null);
  const [desktopPanel, setDesktopPanel] = useState<LibraryTab | null>(desktop ? 'excerpts' : null);
  const [desktopTocOpen, setDesktopTocOpen] = useState(desktop);
  const [fullscreen, setFullscreen] = useState(false);
  const [sheet, setSheet] = useState<ReaderSheet>(null);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('toc');
  const [toc, setToc] = useState<ReaderTocItem[]>(book?.chapterCache ?? []);
  const [location, setLocation] = useState<BookLocator | null>(() => book ? locatorFromBook(book) : null);
  const [excerptDraft, setExcerptDraft] = useState('');
  const [pendingSelection, setPendingSelection] = useState<ReaderSelection | null>(null);
  const [jumpDraft, setJumpDraft] = useState(() => String(book ? pageFromBookLocation(book.location) : 1));
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [fontSearch, setFontSearch] = useState('');
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const readingPreferences = useMemo(() => book ? readingPreferencesForBook(preferences.readerPreferencesJson, book.id) : null, [book?.id, preferences.readerPreferencesJson]);
  const palette = useMemo(() => readerPalette(readingPreferences?.theme ?? 'paper'), [readingPreferences?.theme]);

  useEffect(() => {
    bookRef.current = book;
  }, [book]);

  const jumpToExcerpt = useCallback((excerpt: BookExcerpt) => {
    const locator = locatorFromExcerpt(excerpt);
    if (!locator) {
      feedback.notice('这条书摘没有可跳转的位置');
      return;
    }
    readerRef.current?.goTo(locator);
    setSheet(null);
  }, []);

  useEffect(() => {
    if (!excerptId || openedExcerptRef.current === excerptId) return;
    if (!excerpts.some((excerpt) => excerpt.id === excerptId)) return;
    openedExcerptRef.current = excerptId;
    setLibraryTab('excerpts');
    if (desktop) setDesktopPanel('excerpts');
    else setSheet('library');
  }, [desktop, excerptId, excerpts]);

  useEffect(() => {
    if (!excerptId || !book || readyBookId !== book.id || jumpedExcerptRef.current === excerptId) return;
    const excerpt = excerpts.find((item) => item.id === excerptId);
    if (!excerpt) return;
    jumpedExcerptRef.current = excerptId;
    jumpToExcerpt(excerpt);
  }, [book, excerptId, excerpts, jumpToExcerpt, readyBookId]);

  useEffect(() => {
    if (sheet !== 'font' || fontsLoaded) return;
    let active = true;
    void getSystemFontFamilies().then((families) => {
      if (active) setSystemFonts(families);
    }).finally(() => {
      if (active) setFontsLoaded(true);
    });
    return () => { active = false; };
  }, [fontsLoaded, sheet]);

  // 记住上一次的浅色主题，底部「夜间」按钮才能在日间与夜间之间来回切换。
  useEffect(() => {
    const theme = readingPreferences?.theme;
    if (theme && theme !== 'night') lastLightThemeRef.current = theme;
  }, [readingPreferences?.theme]);

  const persistBookPatch = useCallback((changes: Partial<Book>) => {
    const currentBook = bookRef.current;
    if (!currentBook) return;
    const nextBook = { ...currentBook, ...changes, updatedAt: new Date().toISOString() };
    bookRef.current = nextBook;
    void updateBook(nextBook);
  }, [updateBook]);

  const handleMetadata = useCallback(({ title, author }: { title: string | null; author: string | null }) => {
    const currentBook = bookRef.current;
    if (!currentBook) return;
    const fallbackTitle = file?.originalName?.replace(/\.[^.]+$/, '').trim() || '';
    const canUseMetadataTitle = Boolean(title && (!currentBook.title.trim() || currentBook.title === '未命名书籍' || currentBook.title === fallbackTitle));
    const nextTitle = canUseMetadataTitle && title ? title : currentBook.title;
    const nextAuthor = currentBook.author ?? author;
    if (nextTitle === currentBook.title && nextAuthor === currentBook.author) return;
    persistBookPatch({ title: nextTitle, author: nextAuthor });
  }, [file?.originalName, persistBookPatch]);

  const flushLocation = useCallback(() => {
    const event = latestLocationEventRef.current;
    const currentBook = bookRef.current;
    if (!event || !currentBook) return;
    latestLocationEventRef.current = null;
    if (pendingLocationRef.current) clearTimeout(pendingLocationRef.current);
    pendingLocationRef.current = null;
    const nextBook = new ReaderSessionController(currentBook).applyLocation(event);
    bookRef.current = nextBook;
    void updateBook(nextBook);
  }, [updateBook]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flushLocation();
    });
    return () => {
      subscription.remove();
      flushLocation();
    };
  }, [flushLocation]);

  useEffect(() => {
    const animation = Animated.timing(controlsProgress, {
      toValue: controlsVisible ? 1 : 0,
      duration: controlsVisible ? 210 : 180,
      easing: controlsVisible ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [controlsProgress, controlsVisible]);

  useEffect(() => {
    if (!desktop) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') {
        if (sheet !== null) return;
        event.preventDefault();
        setControlsVisible((visible) => !visible);
        return;
      }
      if (sheet !== null || !book || !readingPreferences || readingPreferences.flow === 'scrolled') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        readerRef.current?.previous();
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        readerRef.current?.next();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book, desktop, readingPreferences, sheet]);

  useEffect(() => {
    if (!desktop) return;
    const onChange = (): void => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [desktop]);

  if (!book || !readingPreferences) return <SafeAreaView style={styles.missingSafe}><Text style={styles.missing}>书籍不存在。</Text></SafeAreaView>;

  const session = new ReaderSessionController(book);
  const capability = detectReaderCapability(book);
  const readable = capability.status === 'ready' && Boolean(file) && !runtimeError;
  const immersive = readable && !controlsVisible && sheet === null;
  const currentPdfTocItem = book.format === 'pdf' && location?.type === 'pdf-page' ? pdfTocItemAtPage(toc, location.page) : null;
  const currentChapterTitle = currentPdfTocItem?.label ?? chapterTitleFromLocator(location) ?? (book.chapterTitle?.trim() || null);
  const immersiveChapterTitle = currentChapterTitle ?? book.title;

  // 阅读控制栏是浮层，不参与正文布局。固定安全区可以避免展开/收起时
  // EPUB 重新分页或 PDF 可视区域变化，导致正文跳动；顶部与 48pt 顶栏对齐，
  // 顶栏展开时不会切断第一行正文。
  const readerContentPadding = desktop
    ? { top: 56 + desktopTopInset, bottom: 32 }
    : { top: insets.top + 48, bottom: insets.bottom + 44 };

  const persistLocation = (event: ReaderLocationEvent) => {
    const key = readerLocationEventKey(book.id, event);
    if (latestLocationKeyRef.current === key) return;
    latestLocationKeyRef.current = key;
    setLocation(event.locator);
    latestLocationEventRef.current = event;
    if (pendingLocationRef.current) clearTimeout(pendingLocationRef.current);
    pendingLocationRef.current = setTimeout(flushLocation, READER_LOCATION_WRITE_DELAY_MS);
  };

  const persistPreferences = (next: ReadingPreferences) => {
    void updatePreferences({ readerPreferencesJson: updateReadingPreferencesJson(preferences.readerPreferencesJson, book.id, next) });
  };

  const handleTocChange = (items: ReaderTocItem[]) => {
    setToc(items);
    if (sameToc(items, bookRef.current?.chapterCache ?? [])) return;
    persistBookPatch({ chapterCache: items, engineVersion: session.adapter.engineVersion });
  };

  const openLibrary = (tab: LibraryTab) => {
    setLibraryTab(tab);
    if (desktop) {
      setSheet(null);
      setControlsVisible(true);
      if (tab === 'toc') setDesktopTocOpen(true);
      else setDesktopPanel(tab);
    } else {
      setSheet('library');
    }
  };

  const toggleLibraryPanel = (tab: LibraryTab) => {
    if (!desktop) return;
    setSheet(null);
    setLibraryTab(tab);
    if (tab === 'toc') setDesktopTocOpen((open) => !open);
    else setDesktopPanel(tab);
  };

  const toggleFullscreen = () => {
    if (!desktop) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

  // 底部进度行：PDF 打开页码跳转，其他格式打开目录；不额外造一个「假滑块」。
  const openProgress = () => {
    if (session.capabilities.pageJump) {
      setJumpDraft(String(location?.type === 'pdf-page' ? location.page : 1));
      setSheet('jump');
      return;
    }
    openLibrary('toc');
  };

  const toggleNightTheme = () => {
    if (readingPreferences.theme === 'night') {
      persistPreferences({ ...readingPreferences, theme: lastLightThemeRef.current });
      return;
    }
    lastLightThemeRef.current = readingPreferences.theme;
    persistPreferences({ ...readingPreferences, theme: 'night' });
  };

  const handleSelection = (selection: ReaderSelection) => {
    setPendingSelection(selection);
    setExcerptDraft(selection.text);
    openLibrary('excerpts');
  };

  const saveExcerpt = async () => {
    const text = excerptDraft.trim();
    if (!text || text.length > 20_000) {
      feedback.alert('无法保存', '摘抄不能为空且不能超过 20000 字。');
      return;
    }
    const locator = pendingSelection?.locator ?? manualLocator(book.format, location, book.chapterTitle ?? null);
    try {
      await createBookExcerpt({
        id: `excerpt_${Date.now()}`,
        bookId: book.id,
        bookTitle: book.title,
        text,
        location: serializeBookLocator(locator),
        locationType: locator.type,
        chapterTitle: locator.type === 'epub-cfi' || locator.type === 'reflow-cfi' ? locator.chapterTitle : book.chapterTitle ?? null,
        contextBefore: pendingSelection?.contextBefore ?? null,
        contextAfter: pendingSelection?.contextAfter ?? null,
        sourceKind: pendingSelection ? 'selection' : 'manual',
        note: null,
        createdAt: new Date().toISOString(),
      });
      setExcerptDraft('');
      setPendingSelection(null);
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const removeExcerpt = (excerptId: string) => {
    feedback.alert('删除这条书摘？', '已引用到读书笔记中的文字快照不会受到影响。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void deleteBookExcerpt(excerptId) },
    ]);
  };

  const writeNote = (sourceExcerptId?: string) => {
    setSheet(null);
    router.push({ pathname: '/editor', params: { sourceBookId: book.id, ...(sourceExcerptId ? { sourceExcerptId } : {}) } });
  };

  const jumpToPage = () => {
    const target = Number(jumpDraft);
    const pageCount = location?.type === 'pdf-page' ? location.pageCount : book.pageCount ?? null;
    if (!Number.isInteger(target) || target < 1 || (pageCount !== null && target > pageCount)) {
      feedback.alert('页码无效', pageCount ? `请输入 1 至 ${pageCount} 之间的整数。` : '请输入大于 0 的整数。');
      return;
    }
    const locator = createPdfLocator(target, pageCount);
    readerRef.current?.goTo(locator);
    setLocation(locator);
    setSheet(null);
  };

  const setPdfZoom = (scale: number) => {
    if (!session.capabilities.zoom) return;
    const nextScale = Math.min(5, Math.max(1, Number(scale.toFixed(2))));
    readerRef.current?.setZoom?.(nextScale);
    persistPreferences({ ...readingPreferences, pdfScale: nextScale });
  };

  const selectFont = (fontName: string | null, fontFamily = readingPreferences.fontFamily) => {
    persistPreferences({ ...readingPreferences, fontFamily, fontName });
    setSheet('display');
  };

  const locationLabel = formatLocation(book.format, location, book.progress);
  const hudProgressLabel = formatHudProgress(book.format, location, book.progress);
  const progression = readerProgression(book.format, location, book.progress);
  const currentTocHref = currentTocItemHref(book.format, location, book.chapterHref ?? null, toc);
  const controlBarOpacity = controlsProgress;
  const immersiveHudOpacity = controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const fontSearchValue = fontSearch.trim().toLocaleLowerCase();
  const visibleSystemFonts = fontSearchValue
    ? systemFonts.filter((name) => name.toLocaleLowerCase().includes(fontSearchValue))
    : systemFonts;
  const selectedFontLabel = readingPreferences.fontName
    ?? (readingPreferences.fontFamily === 'serif' ? '默认衬线' : '默认无衬线');
  const nightMode = readingPreferences.theme === 'night';

  const handleSingleTap = () => {
    setControlsVisible((visible) => !visible);
  };

      const readerSurface = (
      <View style={[styles.readerSurface, { backgroundColor: palette.background }]}>
        {readable && file ? (
          <BookReader
            ref={readerRef}
            book={book}
            uri={file.localPath}
            initialLocator={location ?? session.initialLocator}
            preferences={readingPreferences}
            contentPadding={readerContentPadding}
            excerpts={excerpts}
            palette={palette}
            onLocationChange={persistLocation}
            onSelection={handleSelection}
            onTocChange={handleTocChange}
            onReady={() => {
              setReadyBookId(book.id);
              if (bookRef.current?.engineVersion !== session.adapter.engineVersion) persistBookPatch({ engineVersion: session.adapter.engineVersion });
            }}
            onMetadata={handleMetadata}
            onError={(message) => setRuntimeError(message || '书籍无法打开')}
            onSingleTap={handleSingleTap}
          />
        ) : (
          <ReaderError palette={palette} status={runtimeError ? (isProtectedReaderError(runtimeError) ? 'protected' : 'failed') : capability.status} message={runtimeError || capability.message || (file ? null : '书籍文件不存在')} onBack={() => router.back()} />
        )}

        {readable && !controlsVisible && sheet === null && book.format !== 'pdf' && readingPreferences.flow !== 'scrolled' ? (
          <View style={[StyleSheet.absoluteFill, { pointerEvents: 'box-none' }]}>
            <Pressable accessibilityLabel="上一页" accessibilityRole="button" onPress={() => readerRef.current?.previous()} style={styles.pageTurnLeft} />
            <Pressable accessibilityLabel="下一页" accessibilityRole="button" onPress={() => readerRef.current?.next()} style={styles.pageTurnRight} />
          </View>
        ) : null}

        {readable && sheet === null ? (
          <Animated.View
            accessibilityElementsHidden={!immersive}
            importantForAccessibility={immersive ? 'auto' : 'no-hide-descendants'}
           style={[[
              styles.immersiveChapterLayer,
              {
                top: insets.top + spacing.xs + desktopTopInset,
                opacity: immersiveHudOpacity,
                transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) }],
              },
            ], { pointerEvents: 'none' }]}
          >
            <Text ellipsizeMode="tail" numberOfLines={1} style={[styles.immersiveChapterTitle, { color: palette.muted }]}>{immersiveChapterTitle}</Text>
          </Animated.View>
        ) : null}

        {readable && sheet === null ? (
          <Animated.View
            accessibilityElementsHidden={!immersive}
            importantForAccessibility={immersive ? 'auto' : 'no-hide-descendants'}
           style={[[
              styles.immersiveHudLayer,
              {
                bottom: Math.max(spacing.xs, insets.bottom + spacing.xs),
                opacity: immersiveHudOpacity,
                transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 8] }) }],
              },
            ], { pointerEvents: immersive ? 'auto' : 'none' }]}
          >
            <ImmersiveReaderHud progressLabel={hudProgressLabel} onOpenControls={() => setControlsVisible(true)} palette={palette} />
          </Animated.View>
        ) : null}
      </View>
      );

  return (
    <SafeAreaView edges={[]} style={[styles.safe, { backgroundColor: palette.background }]}>
      <StatusBar animated hidden={readable && !readingPreferences.showStatusBar} hideTransitionAnimation="fade" style={readingPreferences.theme === 'night' ? 'light' : 'dark'} />

      {desktop ? (
        <View style={styles.desktopReaderRoot}>
          {readable ? (
            <View style={styles.desktopReaderRow}>
              {controlsVisible && desktopTocOpen ? (
                <View testID="desktop-reader-toc" style={[styles.desktopReaderSidebar, styles.desktopReaderTocSidebar, { paddingTop: 56 + desktopTopInset, borderRightColor: palette.line, backgroundColor: palette.surface }]}>
                  <DesktopTocPanel currentHref={currentTocHref} items={toc} onSelect={(item) => {
                    const locator = tocItemLocator(book, location, item);
                    if (locator) readerRef.current?.goTo(locator);
                  }} palette={palette} />
                </View>
              ) : null}
              <View style={styles.desktopReaderMain}>
                <View style={[styles.desktopReaderMeasure, book.format === 'pdf' && styles.desktopReaderMeasureWide]}>{readerSurface}</View>
              </View>
              {controlsVisible && desktopPanel === 'excerpts' ? (
                <View testID="desktop-reader-notes" style={[styles.desktopReaderSidebar, styles.desktopReaderNotes, { paddingTop: 56 + desktopTopInset, borderLeftColor: palette.line, backgroundColor: palette.surface }]}>
                  <DesktopExcerptPanel draft={excerptDraft} excerpts={excerpts} highlights={session.capabilities.highlights} manual={!session.capabilities.selection || !pendingSelection} onChangeDraft={setExcerptDraft} onCreateNote={() => writeNote()} onDelete={removeExcerpt} onLocate={jumpToExcerpt} onSave={() => void saveExcerpt()} onWrite={writeNote} palette={palette} />
                </View>
              ) : null}
              {controlsVisible && desktopPanel === 'notes' ? (
                <View testID="desktop-reader-notes-panel" style={[styles.desktopReaderSidebar, styles.desktopReaderNotes, { paddingTop: 56 + desktopTopInset, borderLeftColor: palette.line, backgroundColor: palette.surface }]}>
                  <DesktopNotesPanel notes={bookNotes} onCreate={() => writeNote()} onOpen={(postId) => router.push(`/post/${postId}`)} palette={palette} />
                </View>
              ) : null}
            </View>
          ) : <View style={styles.desktopReaderMain}>{readerSurface}</View>}
          {readable ? (
            <>
              <Animated.View
                testID="desktop-reader-topbar"
                accessibilityElementsHidden={!controlsVisible}
                importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
               style={[[
                  styles.desktopReaderTopbar,
                  {
                    minHeight: 56 + desktopTopInset,
                    paddingTop: desktopTopInset,
                    paddingRight: 20 + desktopWindowControlsInset,
                    backgroundColor: palette.chrome,
                    borderBottomColor: palette.line,
                    opacity: controlBarOpacity,
                    transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
                  },
                ], { pointerEvents: controlsVisible ? 'auto' : 'none' }]}
              >
                <Pressable accessibilityLabel="退出阅读" accessibilityRole="button" onPress={() => { flushLocation(); if (router.canGoBack()) router.back(); else router.replace('/bookshelf' as never); }} style={({ pressed }) => [styles.desktopReaderExit, pressed && styles.pressed]}>
                  <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={18} tintColor={palette.muted} type="hierarchical" />
                  <Text style={[styles.desktopReaderExitText, { color: palette.muted }]}>书架</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`阅读进度 ${locationLabel}，打开进度信息`} onPress={openProgress} style={({ pressed }) => [styles.desktopReaderTitleBlock, pressed && styles.pressed]}>
                  <Text numberOfLines={1} style={[styles.desktopReaderTopbarTitle, { color: palette.text }]}>{book.title}</Text>
                  <Text numberOfLines={1} style={[styles.desktopReaderTopbarMeta, { color: palette.muted }]}>{immersiveChapterTitle} · {locationLabel}</Text>
                </Pressable>
                <View style={styles.desktopReaderActions}>
                  <DesktopReaderAction accessibilityLabel="上一页" icon={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} onPress={() => readerRef.current?.previous()} palette={palette} />
                  <DesktopReaderAction accessibilityLabel="下一页" icon={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} onPress={() => readerRef.current?.next()} palette={palette} />
                  <DesktopReaderAction active={desktopTocOpen} disabled={!session.capabilities.toc} label="目录" onPress={() => toggleLibraryPanel('toc')} palette={palette} />
                  <DesktopReaderAction active={desktopPanel === 'excerpts'} label={excerpts.length ? `书摘 ${excerpts.length}` : '书摘'} onPress={() => toggleLibraryPanel('excerpts')} palette={palette} />
                  <DesktopReaderAction active={desktopPanel === 'notes'} label="笔记" onPress={() => toggleLibraryPanel('notes')} palette={palette} />
                  <DesktopReaderAction accessibilityLabel={nightMode ? '切换到浅色主题' : '切换到夜间主题'} icon={nightMode ? { android: 'light_mode', ios: 'sun.max', web: 'light_mode' } : { android: 'dark_mode', ios: 'moon', web: 'dark_mode' }} onPress={toggleNightTheme} palette={palette} />
                  <DesktopReaderAction accessibilityLabel="阅读设置" icon={{ android: 'text_fields', ios: 'textformat', web: 'text_fields' }} onPress={() => setSheet('display')} palette={palette} />
                  <DesktopReaderAction accessibilityLabel={fullscreen ? '退出全屏' : '全屏阅读'} icon={fullscreen ? { android: 'fullscreen_exit', ios: 'arrow.down.right.and.arrow.up.left', web: 'fullscreen_exit' } : { android: 'fullscreen', ios: 'arrow.up.left.and.arrow.down.right', web: 'fullscreen' }} onPress={toggleFullscreen} palette={palette} />
                  <DesktopReaderAction accessibilityLabel="查看阅读信息" icon={{ android: 'info', ios: 'info.circle', web: 'info' }} onPress={() => setSheet('info')} palette={palette} />
                </View>
                <View style={[styles.desktopReaderTopbarProgress, { backgroundColor: palette.line }]}>
                  <View style={[styles.desktopReaderTopbarProgressFill, { width: `${Math.round(Math.max(0, Math.min(1, progression)) * 100)}%`, backgroundColor: palette.accent }]} />
                </View>
              </Animated.View>
              {controlsVisible ? null : <View  testID="desktop-reader-drag" style={[[styles.desktopReaderDragStrip, { height: Math.max(30, desktopTopInset) }], { pointerEvents: 'auto' }]} />}
            </>
          ) : null}
        </View>
      ) : (
        <>
      <Animated.View
        accessibilityElementsHidden={!controlsVisible}
        importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
       style={[[
          styles.header,
          {
            minHeight: 48 + insets.top,
            paddingTop: insets.top,
            backgroundColor: palette.background,
            borderBottomColor: palette.line,
            opacity: controlBarOpacity,
            transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
          },
        ], { pointerEvents: controlsVisible ? 'auto' : 'none' }]}
      >
        {isDesktopShell() ? null : <IconButton label="返回书架" name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} onPress={() => { flushLocation(); router.back(); }} tint={palette.text} />}
        <View style={styles.headerCopy}>
          <Text ellipsizeMode="tail" numberOfLines={1} style={[styles.headerTitle, { color: palette.text }]}>{book.title}</Text>
          {currentChapterTitle ? <Text ellipsizeMode="tail" numberOfLines={1} style={[styles.headerChapter, { color: palette.muted }]}>{currentChapterTitle}</Text> : null}
        </View>
        <IconButton label="查看阅读信息" name={{ android: 'info', ios: 'info.circle', web: 'info' }} onPress={() => setSheet('info')} tint={palette.text} />
      </Animated.View>


        {readerSurface}
      <Animated.View
        accessibilityElementsHidden={!controlsVisible}
        importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
       style={[[
          styles.bottomControls,
          {
            paddingBottom: insets.bottom,
            backgroundColor: palette.background,
            opacity: controlBarOpacity,
            transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
          },
        ], { pointerEvents: controlsVisible ? 'auto' : 'none' }]}
      >
        <View style={[[styles.progressTrack, { backgroundColor: palette.line }], { pointerEvents: 'none' }]}>
          <View style={[styles.progressFill, { width: `${Math.round(progression * 100)}%`, backgroundColor: palette.accent }]} />
        </View>
        <Pressable
          accessibilityLabel={book.format === 'pdf' ? `阅读进度 ${locationLabel}，跳转页码` : `当前 ${immersiveChapterTitle}，阅读进度 ${locationLabel}，打开目录`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={openProgress}
         style={({ pressed }) => [styles.progressRow, pressed && styles.pressed]}
        >
          <Text ellipsizeMode="tail" numberOfLines={1} style={[styles.progressChapter, { color: palette.text }]}>{immersiveChapterTitle}</Text>
          <Text style={[styles.progressValue, { color: palette.muted }]}>{locationLabel}</Text>
          <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={13} style={styles.progressChevron} tintColor={palette.muted} type="hierarchical" />
        </Pressable>
        <View style={styles.readerTools}>
          <ReaderTool icon={{ android: 'menu_book', ios: 'list.bullet', web: 'menu_book' }} label="目录" disabled={!session.capabilities.toc} onPress={() => openLibrary('toc')} tint={palette.muted} />
          <ReaderTool icon={{ android: 'format_quote', ios: 'quote.bubble', web: 'format_quote' }} label={excerpts.length ? `书摘 ${excerpts.length}` : '书摘'} onPress={() => openLibrary('excerpts')} tint={palette.muted} />
          <ReaderTool icon={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} label="笔记" onPress={() => openLibrary('notes')} tint={palette.muted} />
          <ReaderTool accessibilityLabel={nightMode ? '切换到浅色主题' : '切换到夜间主题'} icon={nightMode ? { android: 'light_mode', ios: 'sun.max', web: 'light_mode' } : { android: 'dark_mode', ios: 'moon', web: 'dark_mode' }} label={nightMode ? '日间' : '夜间'} onPress={toggleNightTheme} tint={nightMode ? palette.accent : palette.muted} />
          <ReaderTool icon={{ android: 'text_fields', ios: 'textformat', web: 'text_fields' }} label="设置" onPress={() => setSheet('display')} tint={palette.muted} />
        </View>
      </Animated.View>

        </>
      )}

      <ReaderSheetShell onClose={() => setSheet(null)} open={sheet === 'jump'} palette={palette} paddingBottom={Math.max(spacing.lg, insets.bottom + spacing.md)} title="跳转页码">
        {location?.type === 'pdf-page' && location.pageCount ? <Text style={[styles.sheetHint, { color: palette.muted }]}>全书共 {location.pageCount} 页</Text> : null}
        <TextInput autoFocus keyboardType="number-pad" maxLength={6} onChangeText={setJumpDraft} onSubmitEditing={jumpToPage} placeholder="输入页码" placeholderTextColor={palette.muted} returnKeyType="done" selectTextOnFocus style={[styles.sheetInput, { backgroundColor: palette.background, color: palette.text }]} value={jumpDraft} />
        <Pressable onPress={jumpToPage} style={({ pressed }) => [styles.primaryAction, { backgroundColor: palette.accent }, pressed && styles.pressed]}><Text style={styles.primaryActionText}>前往该页</Text></Pressable>
      </ReaderSheetShell>

      <ReaderSheetShell compact onClose={() => setSheet(null)} open={sheet === 'info'} palette={palette} paddingBottom={Math.max(spacing.lg, insets.bottom + spacing.md)} title="阅读信息">
        <ReadingInfoPanel book={book} file={file ?? null} locationLabel={currentChapterTitle ?? locationLabel} outlineCount={toc.length} palette={palette} progressLabel={readingProgressLabel(book, location)} />
      </ReaderSheetShell>

      <ReaderSheetShell onClose={() => setSheet(null)} open={sheet === 'library'} palette={palette} paddingBottom={Math.max(spacing.lg, insets.bottom + spacing.md)} title="阅读工具">
        <View style={[styles.tabs, { borderBottomColor: palette.line }]}>
          <SheetTab active={libraryTab === 'toc'} disabled={!session.capabilities.toc} label="目录" onPress={() => setLibraryTab('toc')} palette={palette} />
          <SheetTab active={libraryTab === 'excerpts'} label={`书摘 ${excerpts.length}`} onPress={() => setLibraryTab('excerpts')} palette={palette} />
          <SheetTab active={libraryTab === 'notes'} label="笔记" onPress={() => setLibraryTab('notes')} palette={palette} />
        </View>
        {libraryTab === 'toc' ? <TocPanel currentHref={currentTocHref} items={toc} onSelect={(item) => {
          const locator = tocItemLocator(book, location, item);
          if (locator) readerRef.current?.goTo(locator);
          setSheet(null);
        }} palette={palette} /> : null}
        {libraryTab === 'excerpts' ? <ExcerptPanel draft={excerptDraft} excerpts={excerpts} highlights={session.capabilities.highlights} manual={!session.capabilities.selection || !pendingSelection} onChangeDraft={setExcerptDraft} onDelete={removeExcerpt} onLocate={jumpToExcerpt} onSave={() => void saveExcerpt()} onWrite={writeNote} palette={palette} /> : null}
        {libraryTab === 'notes' ? <View style={styles.notesPanel}><Text style={[styles.notesTitle, { color: palette.text }]}>关于《{book.title}》</Text><Text style={[styles.notesCopy, { color: palette.muted }]}>笔记会进入时间线，并保留当前书籍来源。</Text><Pressable onPress={() => writeNote()} style={[styles.primaryAction, { backgroundColor: palette.accent }]}><Text style={styles.primaryActionText}>写读书笔记</Text></Pressable></View> : null}
      </ReaderSheetShell>

      <ReaderSheetShell compact onClose={() => setSheet(null)} open={sheet === 'display'} palette={palette} paddingBottom={Math.max(spacing.md, insets.bottom + spacing.sm)} title="显示设置">
        <ScrollView contentContainerStyle={styles.displayContent} showsVerticalScrollIndicator={false}>
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: readingPreferences.showStatusBar }} onPress={() => persistPreferences({ ...readingPreferences, showStatusBar: !readingPreferences.showStatusBar })} style={({ pressed }) => [styles.statusBarSetting, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
            <Text style={[styles.settingRowLabel, { color: palette.text }]}>显示系统状态栏</Text>
            <View style={[styles.switchTrack, { backgroundColor: readingPreferences.showStatusBar ? palette.accent : palette.line }]}><View style={[styles.switchThumb, readingPreferences.showStatusBar && styles.switchThumbOn]} /></View>
          </Pressable>
          <SettingLabel color={palette.muted}>阅读主题</SettingLabel>
          <View style={styles.themeOptions}>{READER_THEMES.map((option) => <Pressable key={option.id} accessibilityState={{ selected: readingPreferences.theme === option.id }} onPress={() => persistPreferences({ ...readingPreferences, theme: option.id })} style={({ pressed }) => [styles.themeOption, { borderColor: readingPreferences.theme === option.id ? palette.accent : palette.line }, pressed && styles.pressed]}><View style={[styles.themeSwatch, { backgroundColor: option.swatch }]} /><Text style={[styles.themeLabel, { color: readingPreferences.theme === option.id ? palette.accent : palette.text }]}>{option.label}</Text></Pressable>)}</View>
          {session.capabilities.reflow ? <>
            <SettingLabel color={palette.muted}>排版</SettingLabel>
            <View>
              {session.capabilities.fontSize ? <SettingRow label="字号" palette={palette}><Stepper label={`${readingPreferences.fontSize} px`} onDecrease={() => persistPreferences({ ...readingPreferences, fontSize: Math.max(14, readingPreferences.fontSize - 1) })} onIncrease={() => persistPreferences({ ...readingPreferences, fontSize: Math.min(32, readingPreferences.fontSize + 1) })} palette={palette} /></SettingRow> : null}
              {session.capabilities.lineHeight ? <SettingRow label="行距" palette={palette}><Stepper label={readingPreferences.lineHeight.toFixed(1)} onDecrease={() => persistPreferences({ ...readingPreferences, lineHeight: Math.max(1.3, Number((readingPreferences.lineHeight - 0.1).toFixed(1))) })} onIncrease={() => persistPreferences({ ...readingPreferences, lineHeight: Math.min(2.4, Number((readingPreferences.lineHeight + 0.1).toFixed(1))) })} palette={palette} /></SettingRow> : null}
              <SettingRow label="段距" palette={palette}><Stepper label={`${readingPreferences.paragraphSpacing.toFixed(1)} em`} onDecrease={() => persistPreferences({ ...readingPreferences, paragraphSpacing: Math.max(0, Number((readingPreferences.paragraphSpacing - 0.1).toFixed(1))) })} onIncrease={() => persistPreferences({ ...readingPreferences, paragraphSpacing: Math.min(1.5, Number((readingPreferences.paragraphSpacing + 0.1).toFixed(1))) })} palette={palette} /></SettingRow>
              <SettingRow label="页边距" palette={palette}><Stepper label={`${readingPreferences.pageMargin} px`} onDecrease={() => persistPreferences({ ...readingPreferences, pageMargin: Math.max(12, readingPreferences.pageMargin - 2) })} onIncrease={() => persistPreferences({ ...readingPreferences, pageMargin: Math.min(44, readingPreferences.pageMargin + 2) })} palette={palette} /></SettingRow>
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: readingPreferences.firstLineIndent }} onPress={() => persistPreferences({ ...readingPreferences, firstLineIndent: !readingPreferences.firstLineIndent })} style={({ pressed }) => [styles.settingRow, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
                <Text style={[styles.settingRowLabel, { color: palette.text }]}>首行缩进</Text>
                <View style={[styles.switchTrack, { backgroundColor: readingPreferences.firstLineIndent ? palette.accent : palette.line }]}><View style={[styles.switchThumb, readingPreferences.firstLineIndent && styles.switchThumbOn]} /></View>
              </Pressable>
              <SettingRow label="字体" palette={palette}>
                <Pressable accessibilityLabel={`当前字体：${selectedFontLabel}`} onPress={() => {
                  setFontSearch('');
                  setSheet('font');
                }} style={({ pressed }) => [styles.fontSettingButton, { backgroundColor: palette.surface }, pressed && styles.pressed]}>
                  <Text numberOfLines={1} style={[styles.fontSettingValue, { color: palette.text }]}>{selectedFontLabel}</Text>
                  <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={14} tintColor={palette.muted} type="hierarchical" />
                </Pressable>
              </SettingRow>
              <SettingRow label="翻页" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface }]}><Segment active={readingPreferences.flow === 'paginated'} label="左右" onPress={() => persistPreferences({ ...readingPreferences, flow: 'paginated' })} palette={palette} /><Segment active={readingPreferences.flow === 'scrolled'} label="上下" onPress={() => persistPreferences({ ...readingPreferences, flow: 'scrolled' })} palette={palette} /></View></SettingRow>
            </View>
          </> : null}
          {session.capabilities.zoom ? <><SettingLabel color={palette.muted}>PDF 页面</SettingLabel><View><SettingRow label="配色" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface }]}><Segment active={readingPreferences.pdfThemeEnabled} label="跟随主题" onPress={() => persistPreferences({ ...readingPreferences, pdfThemeEnabled: true })} palette={palette} /><Segment active={!readingPreferences.pdfThemeEnabled} label="保留原色" onPress={() => persistPreferences({ ...readingPreferences, pdfThemeEnabled: false })} palette={palette} /></View></SettingRow><SettingRow label="缩放" palette={palette}><Stepper label={`${readingPreferences.pdfScale.toFixed(1)}x`} onDecrease={() => setPdfZoom(readingPreferences.pdfScale - 0.25)} onIncrease={() => setPdfZoom(readingPreferences.pdfScale + 0.25)} palette={palette} /></SettingRow><SettingRow label="快捷缩放" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface }]}><Segment active={readingPreferences.pdfScale === 1} label="适合宽度" onPress={() => setPdfZoom(1)} palette={palette} /><Segment active={readingPreferences.pdfScale === 1.5} label="150%" onPress={() => setPdfZoom(1.5)} palette={palette} /></View></SettingRow><SettingRow label="阅读方向" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface }]}><Segment active={!readingPreferences.pdfHorizontal} label="纵向" onPress={() => persistPreferences({ ...readingPreferences, pdfHorizontal: false })} palette={palette} /><Segment active={readingPreferences.pdfHorizontal} label="横向" onPress={() => persistPreferences({ ...readingPreferences, pdfHorizontal: true })} palette={palette} /></View></SettingRow></View></> : null}
          <Pressable accessibilityRole="button" onPress={() => {
            void updatePreferences({ readerPreferencesJson: updateDefaultReadingPreferencesJson(preferences.readerPreferencesJson, readingPreferences) })
              .then(() => feedback.notice('已设为新打开书籍的默认阅读设置'))
              .catch((cause: unknown) => feedback.alert('设置失败', cause instanceof Error ? cause.message : '请稍后重试。'));
          }} style={({ pressed }) => [styles.defaultPreferencesButton, { borderColor: palette.line }, pressed && styles.pressed]}>
            <Text style={[styles.defaultPreferencesText, { color: palette.accent }]}>设为新书的默认阅读设置</Text>
          </Pressable>
        </ScrollView>
      </ReaderSheetShell>

      <ReaderSheetShell onClose={() => setSheet(null)} open={sheet === 'font'} palette={palette} paddingBottom={Math.max(spacing.lg, insets.bottom + spacing.md)} title="选择字体">
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setFontSearch}
          placeholder="搜索系统字体"
          placeholderTextColor={palette.muted}
         style={[styles.fontSearchInput, { backgroundColor: palette.background, color: palette.text }]}
          value={fontSearch}
        />
        <ScrollView contentContainerStyle={styles.fontList} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <SettingLabel color={palette.muted}>内置</SettingLabel>
          <FontOption active={!readingPreferences.fontName && readingPreferences.fontFamily === 'serif'} label="默认衬线" onPress={() => selectFont(null, 'serif')} palette={palette} previewFontFamily="serif" />
          <FontOption active={!readingPreferences.fontName && readingPreferences.fontFamily === 'sans'} label="默认无衬线" onPress={() => selectFont(null, 'sans')} palette={palette} previewFontFamily="sans-serif" />
          <SettingLabel color={palette.muted}>系统字体</SettingLabel>
          {!fontsLoaded ? <Text style={[styles.fontStateText, { color: palette.muted }]}>正在读取系统字体…</Text> : null}
          {fontsLoaded && visibleSystemFonts.length === 0 ? <Text style={[styles.fontStateText, { color: palette.muted }]}>{systemFonts.length === 0 ? '当前运行环境无法读取系统字体' : '没有匹配的字体'}</Text> : null}
          {visibleSystemFonts.map((name) => <FontOption key={name} active={readingPreferences.fontName === name} label={name} onPress={() => selectFont(name)} palette={palette} previewFontFamily={name} />)}
        </ScrollView>
      </ReaderSheetShell>
    </SafeAreaView>
  );
}

function ReaderError({ palette, status, message, onBack }: { palette: ReturnType<typeof readerPalette>; status: string; message: string | null; onBack(): void }) {
  const title = status === 'protected' ? '书籍受保护' : status === 'failed' ? '解析失败' : '暂不支持阅读';
  return <View style={styles.readerError}><View style={[styles.errorIcon, { backgroundColor: palette.accentSoft }]}><SymbolView name={{ android: 'menu_book', ios: 'book.closed', web: 'menu_book' }} size={28} tintColor={palette.accent} type="hierarchical" /></View><Text style={[styles.readerErrorTitle, { color: palette.text }]}>{title}</Text><Text style={[styles.readerErrorText, { color: palette.muted }]}>{message || '原始文件仍保留在书架，可以重新导入其他版本。'}</Text><Pressable onPress={onBack} style={[styles.secondaryAction, { borderColor: palette.line }]}><Text style={[styles.secondaryActionText, { color: palette.text }]}>返回书架</Text></Pressable></View>;
}

function DesktopPaneHeading({ actionLabel, countLabel, label, onAction, palette }: { actionLabel?: string; countLabel: string; label: string; onAction?(): void; palette: ReturnType<typeof readerPalette> }) {
  return <View style={styles.desktopPaneHeading}>
    <View style={styles.desktopPaneHeadingCopy}>
      <Text style={[styles.desktopPaneHeadingTitle, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.desktopPaneHeadingCount, { color: palette.muted }]}>{countLabel}</Text>
    </View>
    {actionLabel && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.desktopPaneHeadingAction, pressed && styles.pressed]}><Text style={[styles.desktopPaneHeadingActionText, { color: palette.accent }]}>{actionLabel}</Text></Pressable> : null}
  </View>;
}

function DesktopTocPanel({ items, currentHref, onSelect, palette }: { items: ReaderTocItem[]; currentHref: string | null; onSelect(item: ReaderTocItem): void; palette: ReturnType<typeof readerPalette> }) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = normalizedQuery ? items.filter((item) => item.label.toLocaleLowerCase().includes(normalizedQuery)) : items;
  return <>
    <DesktopPaneHeading countLabel={`${items.length} 节`} label="目录" palette={palette} />
    <View style={[styles.desktopPaneSearch, { borderColor: palette.line, backgroundColor: palette.background }]}>
      <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={13} tintColor={palette.muted} type="hierarchical" />
      <TextInput accessibilityLabel="筛选大纲" autoCapitalize="none" autoCorrect={false} onChangeText={setQuery} placeholder="筛选章节" placeholderTextColor={palette.muted} style={[styles.desktopPaneSearchInput, { color: palette.text }]} value={query} />
      {query ? <Pressable accessibilityLabel="清除大纲筛选" onPress={() => setQuery('')} style={styles.desktopPaneSearchClear}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={14} tintColor={palette.muted} type="hierarchical" /></Pressable> : null}
    </View>
    <ScrollView contentContainerStyle={styles.desktopPaneList} style={styles.desktopPaneScroll}>
      {filtered.map((item, index) => {
        const active = currentHref === item.href;
        const page = pdfPageFromTocHref(item.href);
        return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} key={`${item.href}:${item.label}:${index}`} onPress={() => onSelect(item)} style={({ pressed }) => [styles.desktopTocRow, { paddingLeft: 4 + Math.min(item.depth, 4) * 10, backgroundColor: active ? palette.accentSoft : 'transparent' }, pressed && styles.pressed]}>
          <View style={[styles.desktopTocMark, { backgroundColor: active ? palette.accent : 'transparent' }]} />
          <Text numberOfLines={2} style={[styles.desktopTocLabel, item.depth === 0 && styles.desktopTocRootLabel, { color: active ? palette.accent : palette.text }]}>{item.label}</Text>
          {page ? <Text style={[styles.desktopTocPage, { color: active ? palette.accent : palette.muted }]}>{page}</Text> : null}
        </Pressable>;
      })}
      {filtered.length === 0 ? <Text style={[styles.desktopPaneEmptyText, { color: palette.muted }]}>{items.length === 0 ? '这本书没有可用大纲' : '没有匹配的章节'}</Text> : null}
    </ScrollView>
  </>;
}

function DesktopExcerptPanel({ draft, excerpts, highlights, manual, onChangeDraft, onCreateNote, onDelete, onLocate, onSave, onWrite, palette }: { draft: string; excerpts: BookExcerpt[]; highlights: boolean; manual: boolean; onChangeDraft(value: string): void; onCreateNote(): void; onDelete(id: string): void; onLocate(excerpt: BookExcerpt): void; onSave(): void; onWrite(id: string): void; palette: ReturnType<typeof readerPalette> }) {
  const hint = manual ? '未选中文本，保存时会绑定当前阅读位置。' : highlights ? '已带入选区文字，保存后可回显高亮。' : '已带入选区文字，将以摘抄保留。';
  return <>
    <DesktopPaneHeading actionLabel="写读书笔记" countLabel={`${excerpts.length} 条`} label="书摘" onAction={onCreateNote} palette={palette} />
    <Text style={[styles.desktopPaneHint, { color: palette.muted }]}>{hint}</Text>
    <TextInput accessibilityLabel="输入摘抄内容" maxLength={20_000} multiline onChangeText={onChangeDraft} placeholder="输入摘抄内容" placeholderTextColor={palette.muted} style={[styles.desktopExcerptInput, { borderColor: palette.line, backgroundColor: palette.background, color: palette.text }]} textAlignVertical="top" value={draft} />
    <Pressable accessibilityRole="button" disabled={!draft.trim()} onPress={onSave} style={({ pressed }) => [styles.desktopExcerptSave, { backgroundColor: palette.accent }, !draft.trim() && styles.disabled, pressed && styles.pressed]}><Text style={[styles.desktopExcerptSaveText, { color: palette.background }]}>保存书摘</Text></Pressable>
    <ScrollView contentContainerStyle={styles.desktopPaneList} keyboardShouldPersistTaps="handled" style={styles.desktopPaneScroll}>
      {excerpts.map((excerpt) => <View key={excerpt.id} style={[styles.desktopExcerptCard, { borderColor: palette.line }]}>
        <Pressable accessibilityHint="跳转到原文位置" accessibilityLabel={`跳到书摘位置：${excerpt.text}`} accessibilityRole="button" onPress={() => onLocate(excerpt)} style={({ pressed }) => pressed && styles.pressed}>
          <Text numberOfLines={6} style={[styles.desktopExcerptQuote, { color: palette.text }]}>{excerpt.text}</Text>
          {excerpt.note ? <Text numberOfLines={3} style={[styles.desktopExcerptNote, { color: palette.muted }]}>{excerpt.note}</Text> : null}
          <View style={styles.desktopExcerptMeta}>
            <Text numberOfLines={1} style={[styles.desktopExcerptLocation, { color: palette.muted }]}>{formatExcerptLocation(excerpt)}</Text>
            <Text style={[styles.desktopExcerptDate, { color: palette.muted }]}>{formatExcerptDate(excerpt.createdAt)}</Text>
          </View>
        </Pressable>
        <View style={styles.desktopExcerptActions}>
          <Pressable accessibilityLabel="引用书摘写观后感" accessibilityRole="button" onPress={() => onWrite(excerpt.id)} style={({ pressed }) => [styles.desktopExcerptAction, pressed && styles.pressed]}><SymbolView name={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} size={14} tintColor={palette.accent} type="hierarchical" /><Text style={[styles.desktopExcerptActionText, { color: palette.accent }]}>写观后感</Text></Pressable>
          <Pressable accessibilityLabel="删除书摘" accessibilityRole="button" onPress={() => onDelete(excerpt.id)} style={({ pressed }) => [styles.desktopExcerptDelete, pressed && styles.pressed]}><SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={15} tintColor={colors.danger} type="hierarchical" /></Pressable>
        </View>
      </View>)}
      {excerpts.length === 0 ? <Text style={[styles.desktopPaneEmptyText, { color: palette.muted }]}>还没有书摘</Text> : null}
    </ScrollView>
  </>;
}

function DesktopNotesPanel({ notes, onCreate, onOpen, palette }: { notes: Array<{ post: Post; source: ReadingNoteSource }>; onCreate(): void; onOpen(postId: string): void; palette: ReturnType<typeof readerPalette> }) {
  return <>
    <DesktopPaneHeading actionLabel="写读书笔记" countLabel={`${notes.length} 篇`} label="笔记" onAction={onCreate} palette={palette} />
    <ScrollView contentContainerStyle={styles.desktopPaneList} style={styles.desktopPaneScroll}>
      {notes.map(({ post, source }) => <Pressable accessibilityLabel={`打开 ${post.dayKey.replaceAll('-', '.')} 的读书笔记`} accessibilityRole="button" key={post.id} onPress={() => onOpen(post.id)} style={({ pressed }) => [styles.desktopNoteCard, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
        <View style={styles.desktopNoteMetaRow}>
          <Text style={[styles.desktopNoteDate, { color: palette.muted }]}>{post.dayKey.replaceAll('-', '.')}</Text>
          {source.quoteSnapshots.length ? <Text style={[styles.desktopNoteMeta, { color: palette.muted }]}>{`${source.quoteSnapshots.length} 段引用`}</Text> : null}
          <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={14} tintColor={palette.muted} type="hierarchical" />
        </View>
        <Text numberOfLines={4} style={[styles.desktopNotePreview, { color: palette.text }]}>{notePreview(post.bodyMarkdown)}</Text>
        {source.quoteSnapshots[0]?.text ? <Text numberOfLines={2} style={[styles.desktopNoteQuote, { borderLeftColor: palette.line, color: palette.muted }]}>“{source.quoteSnapshots[0].text}”</Text> : null}
      </Pressable>)}
      {notes.length === 0 ? <View style={styles.desktopPaneEmpty}><SymbolView name={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} size={22} tintColor={palette.muted} type="hierarchical" /><Text style={[styles.desktopPaneEmptyText, { color: palette.muted }]}>还没有读书笔记</Text></View> : null}
    </ScrollView>
  </>;
}

function TocPanel({ items, currentHref, onSelect, palette }: { items: ReaderTocItem[]; currentHref: string | null; onSelect(item: ReaderTocItem): void; palette: ReturnType<typeof readerPalette> }) {
  return <ScrollView contentContainerStyle={styles.tocList} style={styles.toolScroll}>{items.map((item, index) => {
    const active = currentHref === item.href;
    const page = pdfPageFromTocHref(item.href);
    return <Pressable key={`${item.href}:${item.label}:${index}`} accessibilityState={{ selected: active }} onPress={() => onSelect(item)} style={({ pressed }) => [styles.tocRow, { paddingLeft: spacing.xs + Math.min(item.depth, 4) * spacing.md, borderBottomColor: palette.line }, pressed && styles.pressed]}><View style={[styles.tocCurrentMark, { backgroundColor: active ? palette.accent : 'transparent' }]} /><Text numberOfLines={2} style={[styles.tocLabel, item.depth === 0 && styles.tocRootLabel, { color: active ? palette.accent : palette.text }]}>{item.label}</Text>{page ? <Text style={[styles.tocPage, { color: active ? palette.accent : palette.muted }]}>{page}</Text> : null}</Pressable>;
  })}{items.length === 0 ? <Text style={[styles.emptyText, { color: palette.muted }]}>这本书没有可用大纲</Text> : null}</ScrollView>;
}

function ReadingInfoPanel({ book, file, locationLabel, outlineCount, palette, progressLabel }: { book: Book; file: Media | null; locationLabel: string; outlineCount: number; palette: ReturnType<typeof readerPalette>; progressLabel: string }) {
  return <View style={styles.readingInfo}>
    <Text numberOfLines={2} style={[styles.readingInfoTitle, { color: palette.text }]}>{book.title}</Text>
    <Text numberOfLines={1} style={[styles.readingInfoAuthor, { color: palette.muted }]}>{book.author?.trim() || '未知作者'}</Text>
    <View style={styles.readingInfoRows}>
      <ReadingInfoRow label="阅读进度" palette={palette} value={progressLabel} />
      <ReadingInfoRow label="当前位置" palette={palette} value={locationLabel} />
      <ReadingInfoRow label="文件格式" palette={palette} value={book.format.toUpperCase()} />
      <ReadingInfoRow label="大纲" palette={palette} value={outlineCount ? `${outlineCount} 项` : '无可用大纲'} />
      <ReadingInfoRow label="原始文件" palette={palette} value={file?.originalName?.trim() || '未知'} />
      <ReadingInfoRow label="文件大小" palette={palette} value={formatFileSize(file?.sizeBytes ?? null)} />
    </View>
  </View>;
}

function ReadingInfoRow({ label, palette, value }: { label: string; palette: ReturnType<typeof readerPalette>; value: string }) {
  return <View style={[styles.readingInfoRow, { borderBottomColor: palette.line }]}><Text style={[styles.readingInfoLabel, { color: palette.muted }]}>{label}</Text><Text numberOfLines={2} style={[styles.readingInfoValue, { color: palette.text }]}>{value}</Text></View>;
}

function ExcerptPanel({ draft, excerpts, highlights, manual, onChangeDraft, onDelete, onLocate, onSave, onWrite, palette }: { draft: string; excerpts: BookExcerpt[]; highlights: boolean; manual: boolean; onChangeDraft(value: string): void; onDelete(id: string): void; onLocate(excerpt: BookExcerpt): void; onSave(): void; onWrite(id: string): void; palette: ReturnType<typeof readerPalette> }) {
  const hint = manual
    ? '手动录入的书摘会绑定当前阅读位置。'
    : highlights
      ? '已从阅读器选区取得文字，保存后会恢复高亮。'
      : '已从阅读器选区取得文字，保存后会作为摘抄保留；当前格式不支持高亮回显。';
  return <View style={styles.excerptPanel}>
    <Text style={[styles.sheetHint, { color: palette.muted }]}>{hint}</Text>
    <TextInput maxLength={20_000} multiline onChangeText={onChangeDraft} placeholder="输入摘抄内容" placeholderTextColor={palette.muted} style={[styles.excerptInput, { backgroundColor: palette.background, color: palette.text }]} textAlignVertical="top" value={draft} />
    <Pressable disabled={!draft.trim()} onPress={onSave} style={({ pressed }) => [styles.primaryAction, { backgroundColor: palette.accent }, !draft.trim() && styles.disabled, pressed && styles.pressed]}><Text style={styles.primaryActionText}>保存书摘</Text></Pressable>
    <ScrollView contentContainerStyle={styles.toolList} keyboardShouldPersistTaps="handled" style={styles.excerptScroll}>
      {excerpts.map((excerpt) => <View key={excerpt.id} style={[styles.excerpt, { borderTopColor: palette.line }]}>
        <Pressable accessibilityHint="跳转到原文位置" accessibilityLabel={`跳到书摘位置：${excerpt.text}`} accessibilityRole="button" onPress={() => onLocate(excerpt)} style={({ pressed }) => pressed && styles.pressed}>
          <Text numberOfLines={5} style={[styles.quote, { color: palette.text }]}>{excerpt.text}</Text>
        </Pressable>
        <View style={styles.excerptFooter}>
          <Text style={[styles.excerptLocation, { color: palette.muted }]}>{formatExcerptLocation(excerpt)}</Text>
          <View style={styles.excerptActions}>
            <IconButton label="引用书摘写观后感" name={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} onPress={() => onWrite(excerpt.id)} tint={palette.accent} />
            <IconButton label="删除书摘" name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} onPress={() => onDelete(excerpt.id)} tint={colors.danger} />
          </View>
        </View>
      </View>)}
      {excerpts.length === 0 ? <Text style={[styles.emptyText, { color: palette.muted }]}>还没有书摘</Text> : null}
    </ScrollView>
  </View>;
}

function DesktopReaderAction({ accessibilityLabel, active = false, disabled = false, icon, label, onPress, palette }: { accessibilityLabel?: string; active?: boolean; disabled?: boolean; icon?: ComponentProps<typeof SymbolView>['name']; label?: string; onPress(): void; palette: ReturnType<typeof readerPalette> }) {
  const color = active ? palette.accent : palette.muted;
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" accessibilityState={{ selected: active, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.desktopReaderAction, active && { backgroundColor: palette.accentSoft }, disabled && styles.disabled, pressed && styles.pressed]}>{icon ? <SymbolView name={icon} size={16} tintColor={color} type="hierarchical" /> : null}{label ? <Text numberOfLines={1} style={[styles.desktopReaderActionText, { color }]}>{label}</Text> : null}</Pressable>;
}

function ReaderTool({ accessibilityLabel, icon, label, onPress, tint, disabled = false }: { accessibilityLabel?: string; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void; tint: string; disabled?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.readerTool, disabled && styles.disabled, pressed && styles.pressed]}><SymbolView name={icon} size={21} tintColor={tint} type="hierarchical" /><Text numberOfLines={1} style={[styles.readerToolText, { color: tint }]}>{label}</Text></Pressable>;
}

function ImmersiveReaderHud({ progressLabel, onOpenControls, palette }: { progressLabel: string; onOpenControls(): void; palette: ReturnType<typeof readerPalette> }) {
  const [now, setNow] = useState(() => new Date());
  const powerState = Battery.usePowerState();

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const update = () => setNow(new Date());
    const timeout = setTimeout(() => {
      update();
      interval = setInterval(update, 60_000);
    }, 60_000 - Date.now() % 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') update();
    });
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
      subscription.remove();
    };
  }, []);

  const batteryPercent = powerState.batteryLevel >= 0 ? Math.round(Math.min(1, powerState.batteryLevel) * 100) : null;
  const batteryLevel = batteryPercent === null ? '电量未知' : `电量 ${batteryPercent}%`;
  const batteryColor = batteryPercent !== null && batteryPercent <= 20 ? colors.danger : palette.muted;
  const batteryIcon = batterySymbol(batteryPercent, powerState.batteryState === Battery.BatteryState.CHARGING);

  return <Pressable accessibilityLabel={`显示阅读控制，阅读进度 ${progressLabel}，${batteryLevel}，当前时间 ${formatReaderTime(now)}`} hitSlop={12} onPress={onOpenControls} style={({ pressed }) => [styles.immersiveHud, pressed && styles.pressed]}>
    <Text numberOfLines={1} style={[styles.immersiveHudMeta, { color: palette.muted }]}>{progressLabel}</Text>
    <View style={styles.immersiveHudRight}>
      <Text style={[styles.immersiveHudMeta, { color: palette.muted }]}>{formatReaderTime(now)}</Text>
      <View style={styles.immersiveBattery}><SymbolView name={batteryIcon} size={14} tintColor={batteryColor} type="hierarchical" /><Text style={[styles.immersiveHudMeta, { color: batteryColor }]}>{batteryPercent === null ? '--' : `${batteryPercent}%`}</Text></View>
    </View>
  </Pressable>;
}

function batterySymbol(percent: number | null, charging: boolean): ComponentProps<typeof SymbolView>['name'] {
  if (charging) return { android: 'battery_charging_full', ios: 'battery.100.bolt', web: 'battery_charging_full' };
  if (percent === null) return { android: 'battery_unknown', ios: 'battery.0', web: 'battery_unknown' };
  if (percent <= 20) return { android: 'battery_alert', ios: 'battery.0', web: 'battery_alert' };
  if (percent <= 40) return { android: 'battery_20', ios: 'battery.25', web: 'battery_20' };
  if (percent <= 65) return { android: 'battery_50', ios: 'battery.50', web: 'battery_50' };
  if (percent <= 85) return { android: 'battery_80', ios: 'battery.75', web: 'battery_80' };
  return { android: 'battery_full', ios: 'battery.100', web: 'battery_full' };
}

function IconButton({ label, name, onPress, tint }: { label: string; name: ComponentProps<typeof SymbolView>['name']; onPress(): void; tint: string }) {
  return <Pressable accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}><SymbolView name={name} size={20} tintColor={tint} type="hierarchical" /></Pressable>;
}

function ReaderSheetShell({ children, compact = false, onClose, open, paddingBottom, palette, title }: PropsWithChildren<{ compact?: boolean; onClose(): void; open: boolean; paddingBottom: number; palette: ReturnType<typeof readerPalette>; title: string }>) {
  return <DraggableBottomSheet handleStyle={{ backgroundColor: palette.line }} keyboardAvoiding onClose={onClose} open={open} sheetStyle={[styles.sheet, compact && styles.compactSheet, { paddingBottom, backgroundColor: palette.chrome }]}><View style={[styles.sheetHeader, compact && styles.compactSheetHeader]}><Text style={[styles.sheetTitle, { color: palette.text }]}>{title}</Text></View>{children}</DraggableBottomSheet>;
}

function SheetTab({ active, disabled = false, label, onPress, palette }: { active: boolean; disabled?: boolean; label: string; onPress(): void; palette: ReturnType<typeof readerPalette> }) {
  return <Pressable disabled={disabled} onPress={onPress} style={[styles.tab, disabled && styles.disabled, active && { borderBottomColor: palette.accent }]}><Text style={[styles.tabText, { color: active ? palette.accent : palette.muted }]}>{label}</Text></Pressable>;
}

function SettingLabel({ children, color }: PropsWithChildren<{ color: string }>) {
  return <Text style={[styles.settingLabel, { color }]}>{children}</Text>;
}

function SettingRow({ children, label, palette }: PropsWithChildren<{ label: string; palette: ReturnType<typeof readerPalette> }>) {
  return <View style={[styles.settingRow, { borderBottomColor: palette.line }]}><Text style={[styles.settingRowLabel, { color: palette.text }]}>{label}</Text><View style={styles.settingRowControl}>{children}</View></View>;
}

function FontOption({ active, label, onPress, palette, previewFontFamily }: { active: boolean; label: string; onPress(): void; palette: ReturnType<typeof readerPalette>; previewFontFamily: string }) {
  return <Pressable accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.fontOption, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
    <View style={styles.fontOptionCopy}>
      <Text numberOfLines={1} style={[styles.fontOptionLabel, { color: active ? palette.accent : palette.text }]}>{label}</Text>
      <Text numberOfLines={1} style={[styles.fontOptionPreview, { color: palette.muted, fontFamily: previewFontFamily }]}>山川湖海 Aa 123</Text>
    </View>
    {active ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={17} tintColor={palette.accent} type="hierarchical" /> : null}
  </Pressable>;
}

function Stepper({ label, onDecrease, onIncrease, palette }: { label: string; onDecrease(): void; onIncrease(): void; palette: ReturnType<typeof readerPalette> }) {
  return <View style={[styles.stepper, { backgroundColor: palette.surface }]}><Pressable accessibilityLabel="减小" onPress={onDecrease} style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}><SymbolView name={{ android: 'remove', ios: 'minus', web: 'remove' }} size={16} tintColor={palette.text} type="hierarchical" /></Pressable><Text style={[styles.stepperValue, { color: palette.text }]}>{label}</Text><Pressable accessibilityLabel="增大" onPress={onIncrease} style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={16} tintColor={palette.text} type="hierarchical" /></Pressable></View>;
}

function Segment({ active, label, onPress, palette }: { active: boolean; label: string; onPress(): void; palette: ReturnType<typeof readerPalette> }) {
  return <Pressable accessibilityState={{ selected: active }} onPress={onPress} style={[styles.segment, active && { backgroundColor: palette.chrome }]}><Text numberOfLines={1} style={[styles.segmentText, { color: active ? palette.accent : palette.muted }]}>{label}</Text></Pressable>;
}

function manualLocator(format: string, location: BookLocator | null, chapterTitle: string | null): BookLocator {
  if (format === 'pdf') return location?.type === 'pdf-page' ? location : createPdfLocator(1);
  if (location?.type === 'epub-cfi') return location;
  if (location?.type === 'reflow-cfi') return location;
  if (format !== 'epub') return createReflowLocator('', null, chapterTitle, 0);
  return { type: 'manual', location: location ? serializeBookLocator(location) : null, chapterTitle };
}

function formatLocation(format: string, locator: BookLocator | null, progression: number) {
  if (format === 'pdf') {
    const page = locator?.type === 'pdf-page' ? locator.page : 1;
    const total = locator?.type === 'pdf-page' ? locator.pageCount : null;
    return total ? `${page} / ${total}` : `第 ${page} 页`;
  }
  return `${Math.round(readerProgression(format, locator, progression) * 100)}%`;
}

function readerProgression(format: string, locator: BookLocator | null, fallback: number): number {
  const value = format === 'pdf' && locator?.type === 'pdf-page'
    ? locator.pageCount
      ? (locator.page - 1) / Math.max(1, locator.pageCount - 1)
      : fallback
    : locator?.type === 'epub-cfi' || locator?.type === 'reflow-cfi'
      ? locator.progression
      : fallback;
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function tocItemLocator(book: Book, location: BookLocator | null, item: ReaderTocItem): BookLocator | null {
  if (book.format === 'pdf') {
    const page = pdfPageFromTocHref(item.href);
    const pageCount = location?.type === 'pdf-page' ? location.pageCount : book.pageCount ?? null;
    return page ? createPdfLocator(page, pageCount) : null;
  }
  if (book.format === 'epub') return createEpubLocator('', item.href, item.label, book.progress);
  if (['mobi', 'txt', 'html', 'fb2'].includes(book.format)) return createReflowLocator('', item.href, item.label, book.progress);
  return null;
}

function currentTocItemHref(format: Book['format'], location: BookLocator | null, chapterHref: string | null, items: ReaderTocItem[]): string | null {
  if (format !== 'pdf') {
    if (location?.type === 'epub-cfi' || location?.type === 'reflow-cfi') return location.href ?? chapterHref;
    return chapterHref;
  }
  if (location?.type !== 'pdf-page') return null;
  return pdfTocItemAtPage(items, location.page)?.href ?? null;
}

function pdfTocItemAtPage(items: ReaderTocItem[], currentPage: number): ReaderTocItem | null {
  let current: { item: ReaderTocItem; page: number } | null = null;
  for (const item of items) {
    const page = pdfPageFromTocHref(item.href);
    if (page && page <= currentPage && (!current || page >= current.page)) current = { item, page };
  }
  return current?.item ?? null;
}

function pdfPageFromTocHref(href: string): number | null {
  const page = Number(href.match(/^pdf:(\d+)$/)?.[1]);
  return Number.isInteger(page) && page > 0 ? page : null;
}

function readingProgressLabel(book: Book, location: BookLocator | null): string {
  return `${Math.round(readerProgression(book.format, location, book.progress) * 100)}%`;
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function chapterTitleFromLocator(locator: BookLocator | null): string | null {
  if (locator?.type !== 'epub-cfi' && locator?.type !== 'reflow-cfi' && locator?.type !== 'manual') return null;
  return locator.chapterTitle?.trim() || null;
}

function formatHudProgress(format: string, locator: BookLocator | null, progression: number) {
  const percent = Math.round(readerProgression(format, locator, progression) * 100);
  if (format === 'pdf' && locator?.type === 'pdf-page') {
    return locator.pageCount ? `${locator.page}/${locator.pageCount}  ${percent}%` : `第 ${locator.page} 页  ${percent}%`;
  }
  return `${percent}%`;
}

function formatExcerptLocation(excerpt: BookExcerpt) {
  if (excerpt.locationType === 'pdf-page') return `第 ${pageFromBookLocation(excerpt.location)} 页 / ${excerpt.sourceKind === 'selection' ? '选区' : '手动'}`;
  if (excerpt.locationType === 'epub-cfi' || excerpt.locationType === 'reflow-cfi') return `${excerpt.chapterTitle || '正文'} / 选区`;
  return excerpt.chapterTitle || '手动摘抄';
}

function formatExcerptDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

function notePreview(markdown: string): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || '空笔记';
}

function sameToc(left: ReaderTocItem[], right: ReaderTocItem[]) {
  return left.length === right.length && left.every((item, index) => item.href === right[index]?.href && item.label === right[index]?.label && item.depth === right[index]?.depth);
}

function readerLocationEventKey(bookId: string, event: ReaderLocationEvent): string {
  return `${bookId}:${event.locator.type}:${serializeBookLocator(event.locator) ?? ''}:${event.progression}:${event.chapterHref ?? ''}:${event.chapterTitle ?? ''}:${event.pageCount ?? ''}`;
}

function formatReaderTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function isProtectedReaderError(message: string): boolean {
  const normalized = message.toLocaleLowerCase();
  return normalized.includes('password') || normalized.includes('密码') || normalized.includes('protected') || normalized.includes('加密');
}

function readerPalette(theme: ReaderTheme) {
  if (theme === 'night') return { background: '#141815', chrome: '#1E231F', surface: '#29312B', line: 'rgba(233, 236, 230, 0.13)', text: '#E9ECE6', muted: '#9AA49B', accent: '#86AF90', accentSoft: '#29382D' };
  if (theme === 'warm') return { background: '#EFE4CB', chrome: '#F8F0DF', surface: '#E6D9BD', line: 'rgba(64, 58, 48, 0.14)', text: '#3D372C', muted: '#756A58', accent: '#55705F', accentSoft: '#DCE7D8' };
  if (theme === 'green') return { background: '#E8F0DE', chrome: '#F1F7EA', surface: '#D9E6CF', line: 'rgba(41, 55, 43, 0.13)', text: '#28362A', muted: '#5F6B60', accent: '#4C7256', accentSoft: '#D1E4D2' };
  return { background: '#F8F7F2', chrome: '#FFFFFF', surface: '#EFEFE8', line: 'rgba(36, 40, 36, 0.11)', text: '#242824', muted: '#666C63', accent: '#2F6B4D', accentSoft: '#DCE8DF' };
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 },
  safe: { flex: 1 },
  missingSafe: { flex: 1, backgroundColor: colors.paper },
  missing: { margin: spacing.lg, color: colors.inkSoft },
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  headerCopy: { flex: 1, minWidth: 0, paddingVertical: 5, alignItems: 'flex-start' },
  headerTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 14, lineHeight: 18 },
  headerChapter: { maxWidth: '100%', marginTop: 1, fontSize: 11, lineHeight: 14 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  readerSurface: { flex: 1 },
  desktopReaderRow: { flex: 1, minHeight: 0, flexDirection: 'row' },
  desktopReaderMain: { flex: 1, minWidth: 0, minHeight: 0 },
  desktopReaderSidebar: { width: 190, minHeight: 0, paddingTop: spacing.md, paddingHorizontal: spacing.md, borderRightWidth: StyleSheet.hairlineWidth },
  desktopReaderNotes: { width: 272, borderRightWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  desktopPaneHeading: { minHeight: 28, marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  desktopPaneHeadingCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  desktopPaneHeadingTitle: { fontFamily: typography.display, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  desktopPaneHeadingCount: { fontFamily: typography.mono, fontSize: 10, letterSpacing: 0.4, ...TABULAR_NUMS },
  desktopPaneHeadingAction: { minHeight: 28, justifyContent: 'center', paddingHorizontal: 2 },
  desktopPaneHeadingActionText: { fontSize: 11, fontWeight: '600' },
  desktopPaneSearch: { minHeight: 30, marginBottom: spacing.xs, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  desktopPaneSearchInput: { flex: 1, minWidth: 0, paddingVertical: 0, fontSize: 11, lineHeight: 16 },
  desktopPaneSearchClear: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  desktopPaneScroll: { flex: 1, marginHorizontal: -4 },
  desktopPaneList: { paddingBottom: spacing.lg },
  desktopTocRow: { minHeight: 34, paddingVertical: 4, paddingRight: 4, flexDirection: 'row', alignItems: 'center', borderRadius: 6 },
  desktopTocMark: { width: 2, height: 14, marginRight: 6, flexShrink: 0, borderRadius: 1 },
  desktopTocLabel: { flex: 1, minWidth: 0, fontFamily: typography.display, fontSize: 12, lineHeight: 17 },
  desktopTocRootLabel: { fontSize: 13, fontWeight: '600' },
  desktopTocPage: { width: 28, marginLeft: 6, fontFamily: typography.mono, fontSize: 10, textAlign: 'right', ...TABULAR_NUMS },
  desktopPaneHint: { marginBottom: 6, fontSize: 10, lineHeight: 15 },
  desktopExcerptInput: { minHeight: 64, maxHeight: 110, padding: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, fontSize: 12, lineHeight: 18 },
  desktopExcerptSave: { minHeight: 32, marginTop: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  desktopExcerptSaveText: { fontSize: 11, fontWeight: '700' },
  desktopExcerptCard: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  desktopExcerptQuote: { fontFamily: typography.display, fontSize: 12.5, lineHeight: 20 },
  desktopExcerptNote: { marginTop: 5, fontSize: 11, lineHeight: 16 },
  desktopExcerptMeta: { marginTop: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5 },
  desktopExcerptLocation: { flex: 1, minWidth: 0, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  desktopExcerptDate: { fontFamily: typography.mono, fontSize: 9, ...TABULAR_NUMS },
  desktopExcerptActions: { marginTop: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopExcerptAction: { minHeight: 24, paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', gap: 4 },
  desktopExcerptActionText: { fontSize: 10, fontWeight: '600' },
  desktopExcerptDelete: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopNoteCard: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  desktopNoteMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  desktopNoteDate: { flex: 1, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  desktopNoteMeta: { fontSize: 10 },
  desktopNotePreview: { marginTop: 5, fontFamily: typography.display, fontSize: 13, lineHeight: 20 },
  desktopNoteQuote: { marginTop: 7, paddingLeft: 8, borderLeftWidth: 2, fontSize: 10.5, lineHeight: 16 },
  desktopPaneEmpty: { alignItems: 'center', gap: 8 },
  desktopPaneEmptyText: { paddingVertical: 24, fontSize: 11, lineHeight: 17, textAlign: 'center' },
  readerError: { flex: 1, paddingHorizontal: spacing.xl, alignItems: 'center', justifyContent: 'center' },
  errorIcon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 29 },
  readerErrorTitle: { marginTop: spacing.lg, fontFamily: typography.display, fontSize: 19 },
  readerErrorText: { maxWidth: 300, marginTop: spacing.sm, fontSize: 12, lineHeight: 20, textAlign: 'center' },
  secondaryAction: { minWidth: 128, minHeight: 46, marginTop: spacing.lg, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  secondaryActionText: { fontSize: 12, fontWeight: '600' },
  immersiveChapterLayer: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 18, minHeight: 24, justifyContent: 'center' },
  immersiveChapterTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 11, lineHeight: 16, opacity: 0.8 },
  immersiveHudLayer: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 18 },
  immersiveHud: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  immersiveHudRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  immersiveHudMeta: { fontFamily: typography.mono, fontSize: 11, fontVariant: ['tabular-nums'], opacity: 0.8 },
  immersiveBattery: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  bottomControls: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 20, paddingHorizontal: spacing.md },
  progressTrack: { height: 2, marginHorizontal: -spacing.md, overflow: 'hidden' },
  progressFill: { height: 2 },
  progressRow: { minHeight: 38, flexDirection: 'row', alignItems: 'center' },
  progressChapter: { flex: 1, minWidth: 0, marginRight: spacing.sm, fontFamily: typography.display, fontSize: 12, lineHeight: 17 },
  progressValue: { fontFamily: typography.mono, fontSize: 11, fontVariant: ['tabular-nums'] },
  progressChevron: { marginLeft: spacing.xs },
  readerTools: { minHeight: 64, flexDirection: 'row', justifyContent: 'space-between' },
  pageTurnLeft: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '18%' },
  pageTurnRight: { position: 'absolute', right: 0, top: 0, bottom: 0, width: '18%' },
  defaultPreferencesButton: { minHeight: 44, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  defaultPreferencesText: { fontSize: 11, fontWeight: '700' },
  readerTool: { flex: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center' },
  readerToolText: { maxWidth: 68, marginTop: 5, fontSize: 11 },
  disabled: { opacity: 0.32 },
  pressed: { opacity: 0.58 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdropStrong },
  sheet: { height: '82%', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  compactSheet: { height: '72%' },
  handle: { width: 36, height: 4, marginBottom: spacing.sm, alignSelf: 'center', borderRadius: 2 },
  sheetHeader: { minHeight: 46, flexDirection: 'row', alignItems: 'center' },
  compactSheetHeader: { minHeight: 38 },
  sheetTitle: { flex: 1, fontFamily: typography.display, fontSize: 18 },
  sheetHint: { marginTop: spacing.sm, fontSize: 11, lineHeight: 18 },
  sheetInput: { minHeight: 52, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderRadius: 12, fontFamily: typography.mono, fontSize: 16, fontVariant: ['tabular-nums'] },
  fontSearchInput: { minHeight: 48, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: 12, fontSize: 13 },
  fontList: { paddingBottom: spacing.lg },
  fontStateText: { paddingVertical: spacing.xl, fontSize: 11, textAlign: 'center' },
  fontOption: { minHeight: 64, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  fontOptionCopy: { flex: 1, minWidth: 0, marginRight: spacing.md },
  fontOptionLabel: { fontSize: 12, fontWeight: '600' },
  fontOptionPreview: { marginTop: 4, fontSize: 15 },
  primaryAction: { minHeight: 48, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  primaryActionText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  tabs: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  toolScroll: { flex: 1 },
  toolList: { paddingBottom: spacing.lg },
  tocList: { paddingTop: spacing.xs, paddingBottom: spacing.lg },
  tocRow: { minHeight: 48, paddingRight: spacing.xs, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  tocCurrentMark: { width: 2, height: 16, marginRight: spacing.sm, borderRadius: 1 },
  tocLabel: { flex: 1, fontFamily: typography.display, fontSize: 13, lineHeight: 20 },
  tocRootLabel: { fontSize: 14, fontWeight: '600' },
  tocPage: { width: 42, marginLeft: spacing.sm, fontFamily: typography.mono, fontSize: 11, textAlign: 'right', fontVariant: ['tabular-nums'] },
  emptyText: { paddingVertical: spacing.xl, fontSize: 12, textAlign: 'center' },
  excerptPanel: { flex: 1 },
  excerptInput: { minHeight: 96, maxHeight: 150, marginTop: spacing.md, padding: spacing.md, borderRadius: 12, fontSize: 13, lineHeight: 21 },
  excerptScroll: { flex: 1, marginTop: spacing.md },
  excerpt: { paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  quote: { fontFamily: typography.display, fontSize: 14, lineHeight: 23 },
  excerptFooter: { marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center' },
  excerptLocation: { flex: 1, fontFamily: typography.mono, fontSize: 11, fontVariant: ['tabular-nums'] },
  excerptActions: { flexDirection: 'row' },
  notesPanel: { paddingTop: spacing.xl },
  notesTitle: { fontFamily: typography.display, fontSize: 18 },
  notesCopy: { marginTop: spacing.sm, fontSize: 12, lineHeight: 18 },
  readingInfo: { paddingTop: spacing.xs },
  readingInfoTitle: { fontFamily: typography.display, fontSize: 20, lineHeight: 27 },
  readingInfoAuthor: { marginTop: spacing.xs, fontSize: 12 },
  readingInfoRows: { marginTop: spacing.md },
  readingInfoRow: { minHeight: 44, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  readingInfoLabel: { width: 72, flexShrink: 0, fontSize: 11 },
  readingInfoValue: { flex: 1, minWidth: 0, fontSize: 11, lineHeight: 17, textAlign: 'right', fontVariant: ['tabular-nums'] },
  displayContent: { paddingBottom: spacing.sm },
  statusBarSetting: { minHeight: 44, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  switchTrack: { width: 40, height: 24, marginLeft: spacing.md, padding: 2, borderRadius: 12 },
  switchThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.paper },
  switchThumbOn: { alignSelf: 'flex-end' },
  settingLabel: { marginTop: spacing.md, marginBottom: spacing.xs, fontSize: 11, fontWeight: '700' },
  themeOptions: { flexDirection: 'row', gap: spacing.xs },
  themeOption: { flex: 1, minWidth: 0, minHeight: 42, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  themeSwatch: { width: 18, height: 18, flexShrink: 0, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.16)', borderRadius: 9 },
  themeLabel: { fontSize: 11, fontWeight: '600' },
  settingRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  settingRowLabel: { flex: 1, minWidth: 0, marginRight: spacing.sm, fontSize: 12, fontWeight: '600' },
  settingRowControl: { width: '68%', maxWidth: 210, minWidth: 176 },
  fontSettingButton: { minHeight: 38, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderRadius: 10 },
  fontSettingValue: { flex: 1, minWidth: 0, marginRight: spacing.xs, fontSize: 11, fontWeight: '600', textAlign: 'right' },
  stepper: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 10 },
  stepperButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { fontFamily: typography.mono, fontSize: 13, fontVariant: ['tabular-nums'] },
  segmented: { minHeight: 38, padding: 2, flexDirection: 'row', borderRadius: 10 },
  segment: { flex: 1, minWidth: 0, minHeight: 34, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  segmentText: { fontSize: 11, fontWeight: '600' },
  desktopReaderRoot: { flex: 1, minHeight: 0 },
  desktopReaderTocSidebar: { width: 228 },
  desktopReaderMeasure: { flex: 1, width: '100%', maxWidth: 780, alignSelf: 'center' },
  desktopReaderMeasureWide: { maxWidth: 1280 },
  desktopReaderTopbar: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  desktopReaderExit: { minHeight: 32, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 6 },
  desktopReaderExitText: { fontSize: typography.size.caption, fontWeight: '600' },
  desktopReaderTitleBlock: { flex: 1, minWidth: 0, alignItems: 'flex-start', paddingVertical: spacing.xs, paddingLeft: 4 },
  desktopReaderTopbarTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  desktopReaderTopbarMeta: { maxWidth: '100%', marginTop: 2, fontSize: typography.size.meta },
  desktopReaderTopbarProgress: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, overflow: 'hidden' },
  desktopReaderTopbarProgressFill: { height: '100%' },
  desktopReaderActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  desktopReaderAction: { minHeight: 30, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 6 },
  desktopReaderActionText: { fontSize: typography.size.meta, fontWeight: '600' },
  desktopReaderDragStrip: { position: 'absolute', top: 0, left: 0, right: 0, height: 30, zIndex: 25 },
}));
