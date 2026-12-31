import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { Animated, AppState, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Battery from 'expo-battery';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Book, BookExcerpt, Media, ReaderTheme, ReaderTocItem, ReadingPreferences } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { feedback } from '../../shared/feedback';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { getSystemFontFamilies } from '../../infrastructure/platform/system-fonts';
import { BookReader } from './book-reader-view';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import type { BookLocator, ReaderAnchor, ReaderLocationEvent, ReaderSearchMatch, ReaderSelection, ReaderSurfaceHandle } from './book-reader';
import { applyPageTurnMode, createEpubLocator, createPdfLocator, createReflowLocator, detectReaderCapability, effectivePageTurnMode, locatorFromBook, locatorFromExcerpt, pageFromBookLocation, ReaderSessionController, readingPreferencesForBook, serializeBookLocator, updateDefaultReadingPreferencesJson, updateReadingPreferencesJson } from './book-reader';
import { getDesktopBridge, isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import {
  DesktopInfoCard,
  DesktopJumpCard,
  DesktopLeftDrawer,
  DesktopRightDrawer,
  formatExcerptLocation,
  formatFileSize,
  FROSTED_CHROME_STYLE,
  MobileProgressScrubber,
  pdfPageFromTocHref,
  READER_THEMES,
  ReaderHighlightPopover,
  readerPalette,
  ReaderProgressDock,
  ReaderSelectionPopover,
  type ReaderLeftDrawerTab,
  type ReaderPalette,
  type ReaderRightDrawerTab,
} from './reader-overlays';

type ReaderSheet = 'library' | 'display' | 'font' | 'jump' | 'info' | null;
type LibraryTab = 'toc' | 'excerpts' | 'notes';

const READER_LOCATION_WRITE_DELAY_MS = 800;
const JUMP_BACK_TIMEOUT_MS = 15_000;

export default function ReaderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const desktop = isDesktopShell();
  const desktopPlatform = getDesktopBridge()?.app.platform ?? '';
  const [desktopWindowFullscreen, setDesktopWindowFullscreen] = useState(() => (
    typeof document !== 'undefined' && document.documentElement.dataset.desktopFullscreen === 'true'
  ));
  const [fullscreen, setFullscreen] = useState(false);
  const desktopFullScreen = fullscreen || desktopWindowFullscreen;
  const desktopTopInset = desktop && desktopPlatform === 'darwin' && !desktopFullScreen ? 32 : 0;
  const desktopWindowControlsInset = desktop && (desktopPlatform === 'win32' || desktopPlatform === 'linux') ? 138 : 0;
  const { id, excerptId } = useLocalSearchParams<{ id: string; excerptId?: string }>();
  const { books, bookExcerpts, createBookExcerpt, deleteBookExcerpt, media, posts, preferences, readingNoteSources, updateBook, updateBookExcerpt, updatePreferences } = useAppState();
  const book = books.find((item) => item.id === id);
  const file = book ? media.find((item) => item.id === book.fileMediaId) : null;
  const cover = book?.coverMediaId ? media.find((item) => item.id === book.coverMediaId) ?? null : null;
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
  const locationRef = useRef<BookLocator | null>(null);
  const lastLightThemeRef = useRef<ReaderTheme>('paper');
  const jumpBackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchSeqRef = useRef(0);
  const controlsProgress = useRef(new Animated.Value(desktop ? 1 : 0)).current;

  const [controlsVisible, setControlsVisible] = useState(desktop);
  const [readyBookId, setReadyBookId] = useState<string | null>(null);
  const [leftDrawer, setLeftDrawer] = useState<ReaderLeftDrawerTab | null>(null);
  const [rightDrawer, setRightDrawer] = useState<ReaderRightDrawerTab | null>(null);
  const [sheet, setSheet] = useState<ReaderSheet>(null);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('toc');
  const [toc, setToc] = useState<ReaderTocItem[]>(book?.chapterCache ?? []);
  const [location, setLocation] = useState<BookLocator | null>(() => book ? locatorFromBook(book) : null);
  const [excerptDraft, setExcerptDraft] = useState('');
  const [pendingSelection, setPendingSelection] = useState<ReaderSelection | null>(null);
  const [activeSelection, setActiveSelection] = useState<ReaderSelection | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<{ excerpt: BookExcerpt; anchor: ReaderAnchor | null } | null>(null);
  const [jumpBack, setJumpBack] = useState<{ locator: BookLocator; label: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ReaderSearchMatch[]>([]);
  const [searching, setSearching] = useState(false);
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

  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  // 清理 jumpBack 定时器
  useEffect(() => () => {
    if (jumpBackTimerRef.current) clearTimeout(jumpBackTimerRef.current);
  }, []);

  const recordJumpBack = useCallback((fromLocator: BookLocator | null, label: string) => {
    if (!fromLocator) return;
    if (jumpBackTimerRef.current) clearTimeout(jumpBackTimerRef.current);
    setJumpBack({ locator: fromLocator, label });
    jumpBackTimerRef.current = setTimeout(() => {
      setJumpBack(null);
      jumpBackTimerRef.current = null;
    }, JUMP_BACK_TIMEOUT_MS);
  }, []);

  const clearJumpBack = useCallback(() => {
    if (jumpBackTimerRef.current) {
      clearTimeout(jumpBackTimerRef.current);
      jumpBackTimerRef.current = null;
    }
    setJumpBack(null);
  }, []);

  const jumpToExcerpt = useCallback((excerpt: BookExcerpt) => {
    const locator = locatorFromExcerpt(excerpt);
    if (!locator) {
      feedback.notice('这条书摘没有可跳转的位置');
      return;
    }
    const currentLoc = locationRef.current;
    const currentBook = bookRef.current;
    if (currentLoc && currentBook) {
      recordJumpBack(currentLoc, jumpBackLabelFor(currentBook, currentLoc));
    }
    setActiveSelection(null);
    setActiveHighlight(null);
    readerRef.current?.goTo(locator);
    setSheet(null);
  }, [recordJumpBack]);

  useEffect(() => {
    if (!excerptId || openedExcerptRef.current === excerptId) return;
    if (!excerpts.some((excerpt) => excerpt.id === excerptId)) return;
    openedExcerptRef.current = excerptId;
    setLibraryTab('excerpts');
    if (desktop) {
      setControlsVisible(true);
      setRightDrawer('excerpts');
    } else {
      setSheet('library');
    }
  }, [desktop, excerptId, excerpts]);

  useEffect(() => {
    if (!excerptId || !book || readyBookId !== book.id || jumpedExcerptRef.current === excerptId) return;
    const excerpt = excerpts.find((item) => item.id === excerptId);
    if (!excerpt) return;
    jumpedExcerptRef.current = excerptId;
    jumpToExcerpt(excerpt);
  }, [book, excerptId, excerpts, jumpToExcerpt, readyBookId]);

  useEffect(() => {
    const shouldLoad = desktop ? rightDrawer === 'display' : sheet === 'font';
    if (!shouldLoad || fontsLoaded) return;
    let active = true;
    void getSystemFontFamilies().then((families) => {
      if (active) setSystemFonts(families);
    }).finally(() => {
      if (active) setFontsLoaded(true);
    });
    return () => { active = false; };
  }, [desktop, fontsLoaded, rightDrawer, sheet]);

  // 桌面端书内全文搜索（防抖 + 序号去重）
  useEffect(() => {
    if (!desktop || leftDrawer !== 'search') return;
    const q = searchQuery.trim();
    if (!q) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const seq = searchSeqRef.current + 1;
    searchSeqRef.current = seq;
    setSearching(true);
    const timer = setTimeout(() => {
      const searchFn = readerRef.current?.search;
      if (!searchFn) {
        if (searchSeqRef.current === seq) {
          setSearchResults([]);
          setSearching(false);
        }
        return;
      }
      void searchFn(q)
        .then((matches) => {
          if (searchSeqRef.current === seq) setSearchResults(matches);
        })
        .catch(() => {
          if (searchSeqRef.current === seq) setSearchResults([]);
        })
        .finally(() => {
          if (searchSeqRef.current === seq) setSearching(false);
        });
    }, 240);
    return () => clearTimeout(timer);
  }, [desktop, leftDrawer, searchQuery]);

  // 记住上一次浅色主题
  useEffect(() => {
    const theme = readingPreferences?.theme;
    if (theme && theme !== 'night') lastLightThemeRef.current = theme;
  }, [readingPreferences?.theme]);

  // 如果 activeHighlight 对应的书摘被删除，关闭气泡
  useEffect(() => {
    if (!activeHighlight) return;
    const latest = excerpts.find((item) => item.id === activeHighlight.excerpt.id);
    if (!latest) setActiveHighlight(null);
    else if (latest !== activeHighlight.excerpt) setActiveHighlight({ ...activeHighlight, excerpt: latest });
  }, [activeHighlight, excerpts]);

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
      duration: controlsVisible ? 200 : 170,
      easing: controlsVisible ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [controlsProgress, controlsVisible]);

  const handleEscapeCascade = useCallback(() => {
    if (activeSelection) {
      setActiveSelection(null);
      readerRef.current?.clearSelection?.();
      return;
    }
    if (activeHighlight) {
      setActiveHighlight(null);
      return;
    }
    if (sheet !== null) {
      setSheet(null);
      return;
    }
    if (leftDrawer !== null || rightDrawer !== null) {
      setLeftDrawer(null);
      setRightDrawer(null);
      return;
    }
    setControlsVisible((visible) => !visible);
  }, [activeHighlight, activeSelection, leftDrawer, rightDrawer, sheet]);

  const handleKeyCommand = useCallback((command: 'prev' | 'next' | 'toggle-chrome' | 'search' | 'toc') => {
    if (command === 'toggle-chrome') {
      handleEscapeCascade();
      return;
    }
    if (command === 'search') {
      setControlsVisible(true);
      setLeftDrawer('search');
      return;
    }
    if (command === 'toc') {
      setControlsVisible(true);
      setLeftDrawer((current) => current === 'toc' ? null : 'toc');
      return;
    }
    if (command === 'prev') {
      setActiveSelection(null);
      setActiveHighlight(null);
      readerRef.current?.previous();
      return;
    }
    if (command === 'next') {
      setActiveSelection(null);
      setActiveHighlight(null);
      readerRef.current?.next();
    }
  }, [handleEscapeCascade]);

  useEffect(() => {
    if (!desktop) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        handleKeyCommand('search');
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleEscapeCascade();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (sheet !== null) return;
      if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        handleKeyCommand('toc');
        return;
      }
      if (!book || !readingPreferences || effectivePageTurnMode(readingPreferences) === 'scroll') return;
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        handleKeyCommand('prev');
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        handleKeyCommand('next');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book, desktop, handleEscapeCascade, handleKeyCommand, readingPreferences, sheet]);

  useEffect(() => {
    if (!desktop || typeof document === 'undefined') return;
    const syncFullscreen = (): void => {
      setFullscreen(Boolean(document.fullscreenElement));
      setDesktopWindowFullscreen(document.documentElement.dataset.desktopFullscreen === 'true');
    };
    syncFullscreen();
    document.addEventListener('fullscreenchange', syncFullscreen);
    const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(syncFullscreen) : null;
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-fullscreen'] });
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      observer?.disconnect();
    };
  }, [desktop]);

  if (!book || !readingPreferences) {
    return <SafeAreaView style={styles.missingSafe}><Text style={styles.missing}>书籍不存在。</Text></SafeAreaView>;
  }

  const session = new ReaderSessionController(book);
  const capability = detectReaderCapability(book);
  const readable = capability.status === 'ready' && Boolean(file) && !runtimeError;
  const immersive = readable && !controlsVisible && sheet === null && !leftDrawer && !rightDrawer;
  const currentPdfTocItem = book.format === 'pdf' && location?.type === 'pdf-page' ? pdfTocItemAtPage(toc, location.page) : null;
  const currentChapterTitle = currentPdfTocItem?.label ?? chapterTitleFromLocator(location) ?? (book.chapterTitle?.trim() || null);
  const immersiveChapterTitle = currentChapterTitle ?? book.title;
  const pageTurnMode = effectivePageTurnMode(readingPreferences);
  const isScrollMode = pageTurnMode === 'scroll';
  const doubleSpread = desktop && book.format !== 'pdf' && !isScrollMode && readingPreferences.spread === 'double';
  const showEdgeArrows = desktop && readable && !isScrollMode;

  // 固定内容安全区，避免悬浮顶栏 / 进度坞显隐时导致 EPUB 重新分页或正文跳动
  const readerContentPadding = desktop
    ? { top: (doubleSpread ? 28 : 60 + desktopTopInset), bottom: (doubleSpread ? 28 : 74) }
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
      if (tab === 'toc') setLeftDrawer('toc');
      else setRightDrawer(tab);
    } else {
      setSheet('library');
    }
  };

  const toggleLeftDrawer = (tab: ReaderLeftDrawerTab) => {
    if (!desktop) return;
    setSheet(null);
    setControlsVisible(true);
    setLeftDrawer((current) => current === tab ? null : tab);
  };

  const toggleRightDrawer = (tab: ReaderRightDrawerTab) => {
    if (!desktop) return;
    setSheet(null);
    setControlsVisible(true);
    setRightDrawer((current) => current === tab ? null : tab);
  };

  const toggleFullscreen = () => {
    if (!desktop) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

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
    if (desktop) {
      setActiveHighlight(null);
      setActiveSelection(selection);
      return;
    }
    setPendingSelection(selection);
    setExcerptDraft(selection.text);
    openLibrary('excerpts');
  };

  const handleSelectionDismiss = () => {
    setActiveSelection(null);
  };

  const createExcerptRecord = async (text: string, locator: BookLocator, note: string | null, selection: ReaderSelection | null): Promise<string | null> => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 20_000) {
      feedback.alert('无法保存', '摘抄不能为空且不能超过 20000 字。');
      return null;
    }
    const idValue = `excerpt_${Date.now()}`;
    try {
      await createBookExcerpt({
        id: idValue,
        bookId: book.id,
        bookTitle: book.title,
        text: trimmed,
        location: serializeBookLocator(locator),
        locationType: locator.type,
        chapterTitle: locator.type === 'epub-cfi' || locator.type === 'reflow-cfi' ? locator.chapterTitle : book.chapterTitle ?? null,
        contextBefore: selection?.contextBefore ?? null,
        contextAfter: selection?.contextAfter ?? null,
        sourceKind: selection ? 'selection' : 'manual',
        note,
        createdAt: new Date().toISOString(),
      });
      return idValue;
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
      return null;
    }
  };

  const saveExcerpt = async () => {
    const locator = pendingSelection?.locator ?? manualLocator(book.format, location, book.chapterTitle ?? null);
    const createdId = await createExcerptRecord(excerptDraft, locator, null, pendingSelection);
    if (!createdId) return;
    setExcerptDraft('');
    setPendingSelection(null);
    feedback.notice('已保存书摘');
  };

  const saveInlineSelection = async (note: string | null) => {
    if (!activeSelection) return;
    const selection = activeSelection;
    const createdId = await createExcerptRecord(selection.text, selection.locator, note, selection);
    if (!createdId) return;
    setActiveSelection(null);
    readerRef.current?.clearSelection?.();
    feedback.notice(note ? '已高亮并保存批注' : '已高亮摘抄');
  };

  const copySelectionText = () => {
    if (!activeSelection) return;
    const text = activeSelection.text;
    setActiveSelection(null);
    readerRef.current?.clearSelection?.();
    void Clipboard.setStringAsync(text)
      .then(() => feedback.notice('已复制'))
      .catch(() => feedback.alert('复制失败', '请稍后重试。'));
  };

  const writeFromInlineSelection = async () => {
    if (!activeSelection) return;
    const selection = activeSelection;
    const createdId = await createExcerptRecord(selection.text, selection.locator, null, selection);
    setActiveSelection(null);
    readerRef.current?.clearSelection?.();
    if (createdId) writeNote(createdId);
  };

  const updateExcerptNote = (excerpt: BookExcerpt, note: string | null) => {
    void updateBookExcerpt({ ...excerpt, note })
      .then(() => feedback.notice(note ? '批注已保存' : '批注已清除'))
      .catch((cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'));
  };

  const copyExcerptText = (excerpt: BookExcerpt) => {
    void Clipboard.setStringAsync(excerpt.text)
      .then(() => feedback.notice('已复制'))
      .catch(() => feedback.alert('复制失败', '请稍后重试。'));
  };

  const removeExcerpt = (targetExcerptId: string) => {
    feedback.alert('删除这条书摘？', '已引用到读书笔记中的文字快照不会受到影响。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          setActiveHighlight((current) => current?.excerpt.id === targetExcerptId ? null : current);
          void deleteBookExcerpt(targetExcerptId);
        },
      },
    ]);
  };

  const writeNote = (sourceExcerptId?: string) => {
    setSheet(null);
    setActiveSelection(null);
    setActiveHighlight(null);
    router.push({ pathname: '/editor', params: { sourceBookId: book.id, ...(sourceExcerptId ? { sourceExcerptId } : {}) } });
  };

  const jumpToPageNumber = (target: number) => {
    const pageCount = location?.type === 'pdf-page' ? location.pageCount : book.pageCount ?? null;
    if (!Number.isInteger(target) || target < 1 || (pageCount !== null && target > pageCount)) {
      feedback.alert('页码无效', pageCount ? `请输入 1 至 ${pageCount} 之间的整数。` : '请输入大于 0 的整数。');
      return;
    }
    if (location) recordJumpBack(location, jumpBackLabelFor(book, location));
    const locator = createPdfLocator(target, pageCount);
    readerRef.current?.goTo(locator);
    setLocation(locator);
    setSheet(null);
  };

  const jumpToPage = () => jumpToPageNumber(Number(jumpDraft));

  const setPdfZoom = (scale: number) => {
    if (!session.capabilities.zoom) return;
    const nextScale = Math.min(5, Math.max(1, Number(scale.toFixed(2))));
    readerRef.current?.setZoom?.(nextScale);
    persistPreferences({ ...readingPreferences, pdfScale: nextScale });
  };

  const handleScrubCommit = useCallback((ratio: number) => {
    const currentLoc = locationRef.current;
    const currentBook = bookRef.current;
    if (currentLoc && currentBook) recordJumpBack(currentLoc, jumpBackLabelFor(currentBook, currentLoc));
    setActiveSelection(null);
    setActiveHighlight(null);
    readerRef.current?.goToProgress?.(ratio);
  }, [recordJumpBack]);

  const handleSelectTocItem = (item: ReaderTocItem) => {
    const locator = tocItemLocator(book, location, item);
    if (!locator) return;
    if (location) recordJumpBack(location, jumpBackLabelFor(book, location));
    setActiveSelection(null);
    setActiveHighlight(null);
    readerRef.current?.goTo(locator);
    if (!desktop) setSheet(null);
  };

  const handleSelectSearchMatch = (match: ReaderSearchMatch) => {
    if (location) recordJumpBack(location, jumpBackLabelFor(book, location));
    setActiveSelection(null);
    setActiveHighlight(null);
    readerRef.current?.goTo(match.locator);
  };

  const handleJumpBack = () => {
    if (!jumpBack) return;
    const target = jumpBack.locator;
    clearJumpBack();
    setActiveSelection(null);
    setActiveHighlight(null);
    readerRef.current?.goTo(target);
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
  const currentPdfPage = location?.type === 'pdf-page' ? location.page : 1;
  const currentPdfPageCount = location?.type === 'pdf-page' ? location.pageCount : book.pageCount ?? null;

  const handleSingleTap = () => {
    if (activeSelection) {
      setActiveSelection(null);
      readerRef.current?.clearSelection?.();
      return;
    }
    if (activeHighlight) {
      setActiveHighlight(null);
      return;
    }
    if (desktop && (leftDrawer || rightDrawer)) {
      setLeftDrawer(null);
      setRightDrawer(null);
      return;
    }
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
          onSelectionDismiss={handleSelectionDismiss}
          onExcerptPress={(excerpt, anchor) => {
            setActiveSelection(null);
            setActiveHighlight({ excerpt, anchor });
          }}
          onKeyCommand={desktop ? handleKeyCommand : undefined}
          onTocChange={handleTocChange}
          onReady={() => {
            setReadyBookId(book.id);
            if (bookRef.current?.engineVersion !== session.adapter.engineVersion) {
              persistBookPatch({ engineVersion: session.adapter.engineVersion });
            }
          }}
          onMetadata={handleMetadata}
          onError={(message) => setRuntimeError(message || '书籍无法打开')}
          onSingleTap={handleSingleTap}
        />
      ) : (
        <ReaderError
          palette={palette}
          status={runtimeError ? (isProtectedReaderError(runtimeError) ? 'protected' : 'failed') : capability.status}
          message={runtimeError || capability.message || (file ? null : '书籍文件不存在')}
          onBack={() => router.back()}
        />
      )}

      {!desktop && readable && !controlsVisible && sheet === null && !isScrollMode ? (
        <View style={[StyleSheet.absoluteFill, { pointerEvents: 'box-none' }]}>
          <Pressable accessibilityLabel="上一页" accessibilityRole="button" onPress={() => readerRef.current?.previous()} style={styles.pageTurnLeft} />
          <Pressable accessibilityLabel="下一页" accessibilityRole="button" onPress={() => readerRef.current?.next()} style={styles.pageTurnRight} />
        </View>
      ) : null}

      {readable && sheet === null && !leftDrawer && !rightDrawer ? (
        <Animated.View
          accessibilityElementsHidden={!immersive}
          importantForAccessibility={immersive ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.immersiveChapterLayer,
            {
              top: insets.top + spacing.xs + desktopTopInset,
              opacity: immersiveHudOpacity,
              transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) }],
              pointerEvents: 'none',
            },
          ]}
        >
          <Text ellipsizeMode="tail" numberOfLines={1} style={[styles.immersiveChapterTitle, { color: palette.muted }]}>{immersiveChapterTitle}</Text>
        </Animated.View>
      ) : null}

      {readable && sheet === null && !leftDrawer && !rightDrawer ? (
        <Animated.View
          accessibilityElementsHidden={!immersive}
          importantForAccessibility={immersive ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.immersiveHudLayer,
            {
              bottom: Math.max(spacing.xs, insets.bottom + spacing.xs),
              opacity: immersiveHudOpacity,
              transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 8] }) }],
              pointerEvents: immersive ? 'auto' : 'none',
            },
          ]}
        >
          <ImmersiveReaderHud progressLabel={hudProgressLabel} onOpenControls={() => setControlsVisible(true)} palette={palette} />
        </Animated.View>
      ) : null}
    </View>
  );

  const bookFrameShadow = Platform.OS === 'web' && doubleSpread
    ? ({
        boxShadow: palette.isNight
          ? '0 22px 60px rgba(0, 0, 0, 0.58)'
          : '0 18px 48px rgba(18, 26, 22, 0.14)',
      } as unknown as ViewStyle)
    : undefined;

  return (
    <SafeAreaView edges={[]} style={[styles.safe, { backgroundColor: doubleSpread ? palette.desk : palette.background }]}>
      <StatusBar animated hidden={readable && !readingPreferences.showStatusBar} hideTransitionAnimation="fade" style={readingPreferences.theme === 'night' ? 'light' : 'dark'} />

      {desktop ? (
        <View style={[styles.desktopReaderRoot, { backgroundColor: doubleSpread ? palette.desk : palette.background }]}>
          <View style={[styles.desktopReaderMain, doubleSpread && { paddingTop: 64 + desktopTopInset, paddingBottom: 78, paddingHorizontal: 28 }]}>
            <View
              testID="desktop-reader-canvas"
              style={[
                styles.desktopReaderMeasure,
                doubleSpread && [styles.desktopBookFrame, bookFrameShadow, { borderColor: palette.line, backgroundColor: palette.background }],
                book.format === 'pdf' && styles.desktopReaderMeasureWide,
              ]}
            >
              {readerSurface}
            </View>
          </View>

          {showEdgeArrows && !leftDrawer ? (
            <Pressable
              accessibilityLabel="上一页"
              accessibilityRole="button"
              onPress={() => handleKeyCommand('prev')}
              style={({ pressed }) => [
                styles.edgeArrowBtn,
                styles.edgeArrowLeft,
                {
                  backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.72 : 0.8),
                  borderColor: palette.line,
                },
                pressed && styles.pressed,
              ]}
              testID="desktop-reader-edge-prev"
            >
              <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={20} tintColor={palette.text} type="hierarchical" />
            </Pressable>
          ) : null}
          {showEdgeArrows && !rightDrawer ? (
            <Pressable
              accessibilityLabel="下一页"
              accessibilityRole="button"
              onPress={() => handleKeyCommand('next')}
              style={({ pressed }) => [
                styles.edgeArrowBtn,
                styles.edgeArrowRight,
                {
                  backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.72 : 0.8),
                  borderColor: palette.line,
                },
                pressed && styles.pressed,
              ]}
              testID="desktop-reader-edge-next"
            >
              <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={20} tintColor={palette.text} type="hierarchical" />
            </Pressable>
          ) : null}

          {readable ? (
            <>
              <Animated.View
                testID="desktop-reader-topbar"
                accessibilityElementsHidden={!controlsVisible}
                importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
                style={[
                  styles.desktopReaderTopbar,
                  FROSTED_CHROME_STYLE,
                  {
                    minHeight: 54 + desktopTopInset,
                    paddingTop: desktopTopInset,
                    paddingRight: 18 + desktopWindowControlsInset,
                    backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.84 : 0.88),
                    borderBottomColor: palette.line,
                    opacity: controlBarOpacity,
                    transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
                    pointerEvents: controlsVisible ? 'auto' : 'none',
                  },
                ]}
              >
                <Pressable
                  accessibilityLabel="退出阅读"
                  accessibilityRole="button"
                  onPress={() => { flushLocation(); if (router.canGoBack()) router.back(); else router.replace('/bookshelf' as never); }}
                  style={({ pressed }) => [styles.desktopReaderExit, pressed && styles.pressed]}
                >
                  <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={18} tintColor={palette.muted} type="hierarchical" />
                  <Text style={[styles.desktopReaderExitText, { color: palette.muted }]}>书架</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel={`阅读进度 ${locationLabel}，打开目录或跳转`}
                  accessibilityRole="button"
                  onPress={openProgress}
                  style={({ pressed }) => [styles.desktopReaderTitleBlock, pressed && styles.pressed]}
                >
                  <Text numberOfLines={1} style={[styles.desktopReaderTopbarTitle, { color: palette.text }]}>{book.title}</Text>
                  <Text numberOfLines={1} style={[styles.desktopReaderTopbarMeta, { color: palette.muted }]}>{immersiveChapterTitle} · {locationLabel}</Text>
                </Pressable>

                <View style={styles.desktopReaderActions}>
                  <DesktopReaderAction active={leftDrawer === 'toc'} disabled={!session.capabilities.toc} label="目录" onPress={() => toggleLeftDrawer('toc')} palette={palette} />
                  <DesktopReaderAction accessibilityLabel="书内搜索" active={leftDrawer === 'search'} icon={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} onPress={() => toggleLeftDrawer('search')} palette={palette} />
                  <DesktopReaderAction active={rightDrawer === 'excerpts'} label={excerpts.length ? `书摘 ${excerpts.length}` : '书摘'} onPress={() => toggleRightDrawer('excerpts')} palette={palette} />
                  <DesktopReaderAction active={rightDrawer === 'notes'} label={bookNotes.length ? `笔记 ${bookNotes.length}` : '笔记'} onPress={() => toggleRightDrawer('notes')} palette={palette} />
                  <View style={[styles.topbarDivider, { backgroundColor: palette.line }]} />
                  {session.capabilities.reflow && !isScrollMode ? (
                    <DesktopReaderAction
                      accessibilityLabel={doubleSpread ? '切换到单页' : '切换到双页'}
                      active={doubleSpread}
                      icon={{ android: 'chrome_reader_mode', ios: 'book', web: 'chrome_reader_mode' }}
                      onPress={() => persistPreferences({ ...readingPreferences, spread: doubleSpread ? 'single' : 'double' })}
                      palette={palette}
                    />
                  ) : null}
                  <DesktopReaderAction active={rightDrawer === 'display'} accessibilityLabel="阅读设置" icon={{ android: 'text_fields', ios: 'textformat', web: 'text_fields' }} onPress={() => toggleRightDrawer('display')} palette={palette} />
                  <DesktopReaderAction
                    accessibilityLabel={nightMode ? '切换到浅色主题' : '切换到夜间主题'}
                    icon={nightMode ? { android: 'light_mode', ios: 'sun.max', web: 'light_mode' } : { android: 'dark_mode', ios: 'moon', web: 'dark_mode' }}
                    onPress={toggleNightTheme}
                    palette={palette}
                  />
                  <DesktopReaderAction
                    accessibilityLabel={fullscreen ? '退出全屏' : '全屏阅读'}
                    icon={fullscreen ? { android: 'fullscreen_exit', ios: 'arrow.down.right.and.arrow.up.left', web: 'fullscreen_exit' } : { android: 'fullscreen', ios: 'arrow.up.left.and.arrow.down.right', web: 'fullscreen' }}
                    onPress={toggleFullscreen}
                    palette={palette}
                  />
                  <DesktopReaderAction accessibilityLabel="查看阅读信息" icon={{ android: 'info', ios: 'info.circle', web: 'info' }} onPress={() => setSheet('info')} palette={palette} />
                </View>
              </Animated.View>

              {controlsVisible ? null : (
                <View
                  testID="desktop-reader-drag"
                  style={[styles.desktopReaderDragStrip, { height: Math.max(24, desktopTopInset), pointerEvents: 'auto' }]}
                  {...(Platform.OS === 'web'
                    ? ({ onMouseEnter: () => setControlsVisible(true) } as object)
                    : null)}
                />
              )}

              <ReaderProgressDock
                bookFormat={book.format}
                chapterTitle={immersiveChapterTitle}
                controlsProgress={controlsProgress}
                controlsVisible={controlsVisible && !activeSelection && !activeHighlight}
                jumpBack={jumpBack}
                locationLabel={locationLabel}
                onClearJumpBack={clearJumpBack}
                onJumpBack={handleJumpBack}
                onOpenJump={() => {
                  setJumpDraft(String(currentPdfPage));
                  setSheet('jump');
                }}
                onOpenToc={() => toggleLeftDrawer('toc')}
                onScrubCommit={handleScrubCommit}
                onSetPdfZoom={setPdfZoom}
                palette={palette}
                pdfScale={readingPreferences.pdfScale}
                pdfZoomEnabled={session.capabilities.zoom}
                progression={progression}
                toc={toc}
              />

              {leftDrawer ? (
                <DesktopLeftDrawer
                  currentHref={currentTocHref}
                  onClose={() => setLeftDrawer(null)}
                  onSearchChange={setSearchQuery}
                  onSelectSearchMatch={handleSelectSearchMatch}
                  onSelectTab={setLeftDrawer}
                  onSelectToc={handleSelectTocItem}
                  palette={palette}
                  searchQuery={searchQuery}
                  searchResults={searchResults}
                  searching={searching}
                  tab={leftDrawer}
                  toc={toc}
                  tocEnabled={session.capabilities.toc}
                  topOffset={66 + desktopTopInset}
                />
              ) : null}

              {rightDrawer ? (
                <DesktopRightDrawer
                  bookNotes={bookNotes}
                  capabilities={{
                    reflow: session.capabilities.reflow,
                    fontSize: session.capabilities.fontSize,
                    lineHeight: session.capabilities.lineHeight,
                    zoom: session.capabilities.zoom,
                    highlights: session.capabilities.highlights,
                  }}
                  draft={excerptDraft}
                  excerpts={excerpts}
                  fontsLoaded={fontsLoaded}
                  manual={!session.capabilities.selection || !pendingSelection}
                  onChangeDraft={setExcerptDraft}
                  onClose={() => setRightDrawer(null)}
                  onCopyExcerpt={copyExcerptText}
                  onCreateNote={() => writeNote()}
                  onDeleteExcerpt={removeExcerpt}
                  onLocateExcerpt={jumpToExcerpt}
                  onOpenNote={(postId) => router.push(`/post/${postId}`)}
                  onPersistPreferences={persistPreferences}
                  onSaveAsDefault={() => {
                    void updatePreferences({ readerPreferencesJson: updateDefaultReadingPreferencesJson(preferences.readerPreferencesJson, readingPreferences) })
                      .then(() => feedback.notice('已设为新打开书籍的默认阅读设置'))
                      .catch((cause: unknown) => feedback.alert('设置失败', cause instanceof Error ? cause.message : '请稍后重试。'));
                  }}
                  onSaveExcerpt={() => void saveExcerpt()}
                  onSelectTab={setRightDrawer}
                  onSetPdfZoom={setPdfZoom}
                  onUpdateExcerptNote={updateExcerptNote}
                  onWriteFromExcerpt={writeNote}
                  palette={palette}
                  preferences={readingPreferences}
                  systemFonts={systemFonts}
                  tab={rightDrawer}
                  topOffset={66 + desktopTopInset}
                />
              ) : null}

              {activeSelection ? (
                <ReaderSelectionPopover
                  onCopy={copySelectionText}
                  onDismiss={() => {
                    setActiveSelection(null);
                    readerRef.current?.clearSelection?.();
                  }}
                  onSave={(note) => void saveInlineSelection(note)}
                  onWrite={() => void writeFromInlineSelection()}
                  palette={palette}
                  selection={activeSelection}
                  topSafe={58 + desktopTopInset}
                />
              ) : null}

              {activeHighlight ? (
                <ReaderHighlightPopover
                  anchor={activeHighlight.anchor}
                  excerpt={activeHighlight.excerpt}
                  onClose={() => setActiveHighlight(null)}
                  onCopy={copyExcerptText}
                  onDelete={removeExcerpt}
                  onUpdateNote={updateExcerptNote}
                  onWrite={writeNote}
                  palette={palette}
                  topSafe={58 + desktopTopInset}
                />
              ) : null}
            </>
          ) : null}

          {sheet === 'info' ? (
            <DesktopInfoCard
              book={book}
              cover={cover}
              file={file ?? null}
              locationLabel={currentChapterTitle ?? locationLabel}
              onClose={() => setSheet(null)}
              outlineCount={toc.length}
              palette={palette}
              progress={progression}
              progressLabel={readingProgressLabel(book, location)}
            />
          ) : null}

          {sheet === 'jump' ? (
            <DesktopJumpCard
              currentPage={currentPdfPage}
              jumpDraft={jumpDraft}
              onChangeDraft={setJumpDraft}
              onClose={() => setSheet(null)}
              onJumpTo={jumpToPageNumber}
              onSubmit={jumpToPage}
              pageCount={currentPdfPageCount}
              palette={palette}
            />
          ) : null}
        </View>
      ) : (
        <>
          <Animated.View
            accessibilityElementsHidden={!controlsVisible}
            importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
            style={[
              styles.header,
              {
                minHeight: 48 + insets.top,
                paddingTop: insets.top,
                backgroundColor: palette.background,
                borderBottomColor: palette.line,
                opacity: controlBarOpacity,
                transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
                pointerEvents: controlsVisible ? 'auto' : 'none',
              },
            ]}
          >
            <IconButton label="返回书架" name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} onPress={() => { flushLocation(); router.back(); }} tint={palette.text} />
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
            style={[
              styles.bottomControls,
              {
                paddingBottom: insets.bottom,
                backgroundColor: withAlpha(palette.background, 0.96),
                borderTopColor: palette.line,
                opacity: controlBarOpacity,
                transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
                pointerEvents: controlsVisible ? 'auto' : 'none',
              },
            ]}
          >
            <MobileProgressScrubber onScrubCommit={handleScrubCommit} palette={palette} progression={progression} />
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
            {libraryTab === 'toc' ? <TocPanel currentHref={currentTocHref} items={toc} onSelect={handleSelectTocItem} palette={palette} /> : null}
            {libraryTab === 'excerpts' ? (
              <ExcerptPanel
                draft={excerptDraft}
                excerpts={excerpts}
                highlights={session.capabilities.highlights}
                manual={!session.capabilities.selection || !pendingSelection}
                onChangeDraft={setExcerptDraft}
                onCopy={copyExcerptText}
                onDelete={removeExcerpt}
                onEditNote={(excerpt) => {
                  feedback.prompt('编辑批注', '这句书摘让你想到什么？', (value) => {
                    updateExcerptNote(excerpt, value.trim() || null);
                  }, excerpt.note ?? '');
                }}
                onLocate={jumpToExcerpt}
                onSave={() => void saveExcerpt()}
                onWrite={writeNote}
                palette={palette}
              />
            ) : null}
            {libraryTab === 'notes' ? (
              <View style={styles.notesPanel}>
                <Text style={[styles.notesTitle, { color: palette.text }]}>关于《{book.title}》</Text>
                <Text style={[styles.notesCopy, { color: palette.muted }]}>笔记会进入时间线，并保留当前书籍来源。</Text>
                <Pressable onPress={() => writeNote()} style={[styles.primaryAction, { backgroundColor: palette.accent }]}><Text style={styles.primaryActionText}>写读书笔记</Text></Pressable>
              </View>
            ) : null}
          </ReaderSheetShell>

          <ReaderSheetShell compact onClose={() => setSheet(null)} open={sheet === 'display'} palette={palette} paddingBottom={Math.max(spacing.md, insets.bottom + spacing.sm)} title="显示设置">
            <ScrollView contentContainerStyle={styles.displayContent} showsVerticalScrollIndicator={false}>
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: readingPreferences.showStatusBar }} onPress={() => persistPreferences({ ...readingPreferences, showStatusBar: !readingPreferences.showStatusBar })} style={({ pressed }) => [styles.statusBarSetting, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
                <Text style={[styles.settingRowLabel, { color: palette.text }]}>显示系统状态栏</Text>
                <View style={[styles.switchTrack, { backgroundColor: readingPreferences.showStatusBar ? palette.accent : palette.line }]}><View style={[styles.switchThumb, readingPreferences.showStatusBar && styles.switchThumbOn]} /></View>
              </Pressable>
              <SettingLabel color={palette.muted}>阅读主题</SettingLabel>
              <View style={styles.themeOptions}>
                {READER_THEMES.map((option) => {
                  const selected = readingPreferences.theme === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityLabel={option.label}
                      accessibilityState={{ selected }}
                      onPress={() => persistPreferences({ ...readingPreferences, theme: option.id })}
                      style={({ pressed }) => [
                        styles.themePaperCard,
                        {
                          backgroundColor: option.swatch,
                          borderColor: selected ? option.accent : palette.line,
                          borderWidth: selected ? 2 : 1,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.themePaperAa, { color: option.ink }]}>Aa</Text>
                      <View style={styles.themePaperLines}>
                        <View style={[styles.themePaperLine, { backgroundColor: option.line, width: '92%' }]} />
                        <View style={[styles.themePaperLine, { backgroundColor: option.line, width: '68%' }]} />
                      </View>
                      <Text style={[styles.themeLabel, { color: selected ? option.accent : option.ink }]}>{option.label}</Text>
                      {selected ? <View style={[styles.themePaperDot, { backgroundColor: option.accent }]} /> : null}
                    </Pressable>
                  );
                })}
              </View>
              {session.capabilities.reflow ? <>
                <SettingLabel color={palette.muted}>排版</SettingLabel>
                <View>
                  {session.capabilities.fontSize ? <SettingRow icon={{ android: 'format_size', ios: 'textformat.size', web: 'format_size' }} label="字号" palette={palette}><Stepper bg={palette.surface} label={`${readingPreferences.fontSize} px`} onDecrease={() => persistPreferences({ ...readingPreferences, fontSize: Math.max(14, readingPreferences.fontSize - 1) })} onIncrease={() => persistPreferences({ ...readingPreferences, fontSize: Math.min(32, readingPreferences.fontSize + 1) })} palette={palette} /></SettingRow> : null}
                  {session.capabilities.lineHeight ? <SettingRow icon={{ android: 'format_line_spacing', ios: 'arrow.up.and.down.text.horizontal', web: 'format_line_spacing' }} label="行距" palette={palette}><Stepper bg={palette.surface} label={readingPreferences.lineHeight.toFixed(1)} onDecrease={() => persistPreferences({ ...readingPreferences, lineHeight: Math.max(1.3, Number((readingPreferences.lineHeight - 0.1).toFixed(1))) })} onIncrease={() => persistPreferences({ ...readingPreferences, lineHeight: Math.min(2.4, Number((readingPreferences.lineHeight + 0.1).toFixed(1))) })} palette={palette} /></SettingRow> : null}
                  <SettingRow icon={{ android: 'space_bar', ios: 'distribute.vertical.center', web: 'space_bar' }} label="段距" palette={palette}><Stepper bg={palette.surface} label={`${readingPreferences.paragraphSpacing.toFixed(1)} em`} onDecrease={() => persistPreferences({ ...readingPreferences, paragraphSpacing: Math.max(0, Number((readingPreferences.paragraphSpacing - 0.1).toFixed(1))) })} onIncrease={() => persistPreferences({ ...readingPreferences, paragraphSpacing: Math.min(1.5, Number((readingPreferences.paragraphSpacing + 0.1).toFixed(1))) })} palette={palette} /></SettingRow>
                  <SettingRow icon={{ android: 'padding', ios: 'rectangle.inset.filled', web: 'padding' }} label="页边距" palette={palette}><Stepper bg={palette.surface} label={`${readingPreferences.pageMargin} px`} onDecrease={() => persistPreferences({ ...readingPreferences, pageMargin: Math.max(12, readingPreferences.pageMargin - 2) })} onIncrease={() => persistPreferences({ ...readingPreferences, pageMargin: Math.min(44, readingPreferences.pageMargin + 2) })} palette={palette} /></SettingRow>
                  <Pressable accessibilityRole="switch" accessibilityState={{ checked: readingPreferences.firstLineIndent }} onPress={() => persistPreferences({ ...readingPreferences, firstLineIndent: !readingPreferences.firstLineIndent })} style={({ pressed }) => [styles.settingRow, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
                    <View style={styles.settingLabelWrap}>
                      <SymbolView name={{ android: 'format_indent_increase', ios: 'increase.indent', web: 'format_indent_increase' }} size={15} tintColor={palette.muted} type="hierarchical" />
                      <Text style={[styles.settingRowLabel, { color: palette.text }]}>首行缩进</Text>
                    </View>
                    <View style={[styles.switchTrack, { backgroundColor: readingPreferences.firstLineIndent ? palette.accent : palette.line }]}><View style={[styles.switchThumb, readingPreferences.firstLineIndent && styles.switchThumbOn]} /></View>
                  </Pressable>
                  <SettingRow icon={{ android: 'font_download', ios: 'textformat', web: 'font_download' }} label="字体" palette={palette}>
                    <Pressable accessibilityLabel={`当前字体：${selectedFontLabel}`} onPress={() => { setFontSearch(''); setSheet('font'); }} style={({ pressed }) => [styles.fontSettingButton, { backgroundColor: palette.surface, borderColor: palette.line }, pressed && styles.pressed]}>
                      <Text numberOfLines={1} style={[styles.fontSettingValue, { color: palette.text }]}>{selectedFontLabel}</Text>
                      <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={14} tintColor={palette.muted} type="hierarchical" />
                    </Pressable>
                  </SettingRow>
                  <SettingRow icon={{ android: 'auto_stories', ios: 'book.pages', web: 'auto_stories' }} label="阅读方式" palette={palette}>
                    <View style={[styles.segmented, { backgroundColor: palette.surface, borderColor: palette.line }]}>
                      <Segment active={pageTurnMode === 'curl'} label="仿真" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'curl'))} palette={palette} />
                      <Segment active={pageTurnMode === 'slide'} label="左右" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'slide'))} palette={palette} />
                      <Segment active={pageTurnMode === 'scroll'} label="上下" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'scroll'))} palette={palette} />
                    </View>
                  </SettingRow>
                </View>
              </> : null}
              {session.capabilities.zoom ? <>
                <SettingLabel color={palette.muted}>PDF 页面</SettingLabel>
                <View>
                  <SettingRow icon={{ android: 'auto_stories', ios: 'book.pages', web: 'auto_stories' }} label="阅读方式" palette={palette}>
                    <View style={[styles.segmented, { backgroundColor: palette.surface, borderColor: palette.line }]}>
                      <Segment active={pageTurnMode === 'curl'} label="仿真" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'curl'))} palette={palette} />
                      <Segment active={pageTurnMode === 'slide'} label="左右" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'slide'))} palette={palette} />
                      <Segment active={pageTurnMode === 'scroll'} label="上下" onPress={() => persistPreferences(applyPageTurnMode(readingPreferences, 'scroll'))} palette={palette} />
                    </View>
                  </SettingRow>
                  <SettingRow label="配色" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface, borderColor: palette.line }]}><Segment active={readingPreferences.pdfThemeEnabled} label="跟随主题" onPress={() => persistPreferences({ ...readingPreferences, pdfThemeEnabled: true })} palette={palette} /><Segment active={!readingPreferences.pdfThemeEnabled} label="保留原色" onPress={() => persistPreferences({ ...readingPreferences, pdfThemeEnabled: false })} palette={palette} /></View></SettingRow>
                  <SettingRow label="缩放" palette={palette}><Stepper bg={palette.surface} label={`${readingPreferences.pdfScale.toFixed(1)}x`} onDecrease={() => setPdfZoom(readingPreferences.pdfScale - 0.25)} onIncrease={() => setPdfZoom(readingPreferences.pdfScale + 0.25)} palette={palette} /></SettingRow>
                  <SettingRow label="快捷缩放" palette={palette}><View style={[styles.segmented, { backgroundColor: palette.surface, borderColor: palette.line }]}><Segment active={readingPreferences.pdfScale === 1} label="适合宽度" onPress={() => setPdfZoom(1)} palette={palette} /><Segment active={readingPreferences.pdfScale === 1.5} label="150%" onPress={() => setPdfZoom(1.5)} palette={palette} /></View></SettingRow>
                </View>
              </> : null}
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
        </>
      )}
    </SafeAreaView>
  );
}

function ReaderError({ palette, status, message, onBack }: { palette: ReaderPalette; status: string; message: string | null; onBack(): void }) {
  const title = status === 'protected' ? '书籍受保护' : status === 'failed' ? '解析失败' : '暂不支持阅读';
  return <View style={styles.readerError}><View style={[styles.errorIcon, { backgroundColor: palette.accentSoft }]}><SymbolView name={{ android: 'menu_book', ios: 'book.closed', web: 'menu_book' }} size={28} tintColor={palette.accent} type="hierarchical" /></View><Text style={[styles.readerErrorTitle, { color: palette.text }]}>{title}</Text><Text style={[styles.readerErrorText, { color: palette.muted }]}>{message || '原始文件仍保留在书架，可以重新导入其他版本。'}</Text><Pressable onPress={onBack} style={[styles.secondaryAction, { borderColor: palette.line }]}><Text style={[styles.secondaryActionText, { color: palette.text }]}>返回书架</Text></Pressable></View>;
}

function TocPanel({ items, currentHref, onSelect, palette }: { items: ReaderTocItem[]; currentHref: string | null; onSelect(item: ReaderTocItem): void; palette: ReaderPalette }) {
  return <ScrollView contentContainerStyle={styles.tocList} style={styles.toolScroll}>{items.map((item, index) => {
    const active = currentHref === item.href;
    const page = pdfPageFromTocHref(item.href);
    return <Pressable key={`${item.href}:${item.label}:${index}`} accessibilityState={{ selected: active }} onPress={() => onSelect(item)} style={({ pressed }) => [styles.tocRow, { paddingLeft: spacing.xs + Math.min(item.depth, 4) * spacing.md, borderBottomColor: palette.line }, pressed && styles.pressed]}><View style={[styles.tocCurrentMark, { backgroundColor: active ? palette.accent : 'transparent' }]} /><Text numberOfLines={2} style={[styles.tocLabel, item.depth === 0 && styles.tocRootLabel, { color: active ? palette.accent : palette.text }]}>{item.label}</Text>{page ? <Text style={[styles.tocPage, { color: active ? palette.accent : palette.muted }]}>{page}</Text> : null}</Pressable>;
  })}{items.length === 0 ? <Text style={[styles.emptyText, { color: palette.muted }]}>这本书没有可用大纲</Text> : null}</ScrollView>;
}

function ReadingInfoPanel({ book, file, locationLabel, outlineCount, palette, progressLabel }: { book: Book; file: Media | null; locationLabel: string; outlineCount: number; palette: ReaderPalette; progressLabel: string }) {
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

function ReadingInfoRow({ label, palette, value }: { label: string; palette: ReaderPalette; value: string }) {
  return <View style={[styles.readingInfoRow, { borderBottomColor: palette.line }]}><Text style={[styles.readingInfoLabel, { color: palette.muted }]}>{label}</Text><Text numberOfLines={2} style={[styles.readingInfoValue, { color: palette.text }]}>{value}</Text></View>;
}

function ExcerptPanel({ draft, excerpts, highlights, manual, onChangeDraft, onCopy, onDelete, onEditNote, onLocate, onSave, onWrite, palette }: { draft: string; excerpts: BookExcerpt[]; highlights: boolean; manual: boolean; onChangeDraft(value: string): void; onCopy(excerpt: BookExcerpt): void; onDelete(id: string): void; onEditNote(excerpt: BookExcerpt): void; onLocate(excerpt: BookExcerpt): void; onSave(): void; onWrite(id: string): void; palette: ReaderPalette }) {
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
        {excerpt.note ? <Pressable onPress={() => onEditNote(excerpt)}><Text numberOfLines={3} style={[styles.mobileExcerptNote, { borderLeftColor: palette.accent, color: palette.muted }]}>{excerpt.note}</Text></Pressable> : null}
        <View style={styles.excerptFooter}>
          <Text style={[styles.excerptLocation, { color: palette.muted }]}>{formatExcerptLocation(excerpt)}</Text>
          <View style={styles.excerptActions}>
            <IconButton label={excerpt.note ? '编辑批注' : '添加批注'} name={{ android: 'edit', ios: 'pencil', web: 'edit' }} onPress={() => onEditNote(excerpt)} tint={palette.muted} />
            <IconButton label="复制书摘" name={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} onPress={() => onCopy(excerpt)} tint={palette.muted} />
            <IconButton label="引用书摘写观后感" name={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} onPress={() => onWrite(excerpt.id)} tint={palette.accent} />
            <IconButton label="删除书摘" name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} onPress={() => onDelete(excerpt.id)} tint={colors.danger} />
          </View>
        </View>
      </View>)}
      {excerpts.length === 0 ? <Text style={[styles.emptyText, { color: palette.muted }]}>还没有书摘</Text> : null}
    </ScrollView>
  </View>;
}

function DesktopReaderAction({ accessibilityLabel, active = false, disabled = false, icon, label, onPress, palette }: { accessibilityLabel?: string; active?: boolean; disabled?: boolean; icon?: ComponentProps<typeof SymbolView>['name']; label?: string; onPress(): void; palette: ReaderPalette }) {
  const color = active ? palette.accent : palette.muted;
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" accessibilityState={{ selected: active, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.desktopReaderAction, active && { backgroundColor: palette.accentSoft }, disabled && styles.disabled, pressed && styles.pressed]}>{icon ? <SymbolView name={icon} size={16} tintColor={color} type="hierarchical" /> : null}{label ? <Text numberOfLines={1} style={[styles.desktopReaderActionText, { color }]}>{label}</Text> : null}</Pressable>;
}

function ReaderTool({ accessibilityLabel, icon, label, onPress, tint, disabled = false }: { accessibilityLabel?: string; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void; tint: string; disabled?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.readerTool, disabled && styles.disabled, pressed && styles.pressed]}><SymbolView name={icon} size={21} tintColor={tint} type="hierarchical" /><Text numberOfLines={1} style={[styles.readerToolText, { color: tint }]}>{label}</Text></Pressable>;
}

function ImmersiveReaderHud({ progressLabel, onOpenControls, palette }: { progressLabel: string; onOpenControls(): void; palette: ReaderPalette }) {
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

  const desktop = isDesktopShell();
  const batteryPercent = powerState.batteryLevel >= 0 ? Math.round(Math.min(1, powerState.batteryLevel) * 100) : null;
  const batteryLevel = batteryPercent === null ? '电量未知' : `电量 ${batteryPercent}%`;
  const batteryColor = batteryPercent !== null && batteryPercent <= 20 ? colors.danger : palette.muted;
  const batteryIcon = batterySymbol(batteryPercent, powerState.batteryState === Battery.BatteryState.CHARGING);

  return <Pressable accessibilityLabel={desktop ? `显示阅读控制，阅读进度 ${progressLabel}，当前时间 ${formatReaderTime(now)}` : `显示阅读控制，阅读进度 ${progressLabel}，${batteryLevel}，当前时间 ${formatReaderTime(now)}`} hitSlop={12} onPress={onOpenControls} style={({ pressed }) => [styles.immersiveHud, pressed && styles.pressed]}>
    <Text numberOfLines={1} style={[styles.immersiveHudMeta, { color: palette.muted }]}>{progressLabel}</Text>
    <View style={styles.immersiveHudRight}>
      <Text style={[styles.immersiveHudMeta, { color: palette.muted }]}>{formatReaderTime(now)}</Text>
      {desktop ? null : <View style={styles.immersiveBattery}><SymbolView name={batteryIcon} size={14} tintColor={batteryColor} type="hierarchical" /><Text style={[styles.immersiveHudMeta, { color: batteryColor }]}>{batteryPercent === null ? '--' : `${batteryPercent}%`}</Text></View>}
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

function ReaderSheetShell({ children, compact = false, onClose, open, paddingBottom, palette, title }: PropsWithChildren<{ compact?: boolean; onClose(): void; open: boolean; paddingBottom: number; palette: ReaderPalette; title: string }>) {
  return <DraggableBottomSheet handleStyle={{ backgroundColor: palette.line }} keyboardAvoiding onClose={onClose} open={open} sheetStyle={[styles.sheet, compact && styles.compactSheet, { paddingBottom, backgroundColor: palette.chrome }]}><View style={[styles.sheetHeader, compact && styles.compactSheetHeader]}><Text style={[styles.sheetTitle, { color: palette.text }]}>{title}</Text></View>{children}</DraggableBottomSheet>;
}

function SheetTab({ active, disabled = false, label, onPress, palette }: { active: boolean; disabled?: boolean; label: string; onPress(): void; palette: ReaderPalette }) {
  return <Pressable disabled={disabled} onPress={onPress} style={[styles.tab, disabled && styles.disabled, active && { borderBottomColor: palette.accent }]}><Text style={[styles.tabText, { color: active ? palette.accent : palette.muted }]}>{label}</Text></Pressable>;
}

function SettingLabel({ children, color }: PropsWithChildren<{ color: string }>) {
  return <Text style={[styles.settingLabel, { color }]}>{children}</Text>;
}

function SettingRow({ children, icon, label, palette }: PropsWithChildren<{ icon?: ComponentProps<typeof SymbolView>['name']; label: string; palette: ReaderPalette }>) {
  return <View style={[styles.settingRow, { borderBottomColor: palette.line }]}><View style={styles.settingLabelWrap}>{icon ? <SymbolView name={icon} size={15} tintColor={palette.muted} type="hierarchical" /> : null}<Text style={[styles.settingRowLabel, { color: palette.text }]}>{label}</Text></View><View style={styles.settingRowControl}>{children}</View></View>;
}

function FontOption({ active, label, onPress, palette, previewFontFamily }: { active: boolean; label: string; onPress(): void; palette: ReaderPalette; previewFontFamily: string }) {
  return <Pressable accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.fontOption, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
    <View style={styles.fontOptionCopy}>
      <Text numberOfLines={1} style={[styles.fontOptionLabel, { color: active ? palette.accent : palette.text }]}>{label}</Text>
      <Text numberOfLines={1} style={[styles.fontOptionPreview, { color: palette.muted, fontFamily: previewFontFamily }]}>山川湖海 Aa 123</Text>
    </View>
    {active ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={17} tintColor={palette.accent} type="hierarchical" /> : null}
  </Pressable>;
}

function Stepper({ bg, label, onDecrease, onIncrease, palette }: { bg?: string; label: string; onDecrease(): void; onIncrease(): void; palette: ReaderPalette }) {
  return <View style={[styles.stepper, { backgroundColor: bg ?? palette.surface, borderColor: palette.line }]}><Pressable accessibilityLabel="减小" onPress={onDecrease} style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}><SymbolView name={{ android: 'remove', ios: 'minus', web: 'remove' }} size={16} tintColor={palette.text} type="hierarchical" /></Pressable><Text style={[styles.stepperValue, { color: palette.text }]}>{label}</Text><Pressable accessibilityLabel="增大" onPress={onIncrease} style={({ pressed }) => [styles.stepperButton, pressed && styles.pressed]}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={16} tintColor={palette.text} type="hierarchical" /></Pressable></View>;
}

function Segment({ active, label, onPress, palette }: { active: boolean; label: string; onPress(): void; palette: ReaderPalette }) {
  return <Pressable accessibilityState={{ selected: active }} onPress={onPress} style={[styles.segment, active && { backgroundColor: palette.chrome }]}><Text numberOfLines={1} style={[styles.segmentText, { color: active ? palette.accent : palette.muted }]}>{label}</Text></Pressable>;
}

function manualLocator(format: string, location: BookLocator | null, chapterTitle: string | null): BookLocator {
  if (format === 'pdf') return location?.type === 'pdf-page' ? location : createPdfLocator(1);
  if (location?.type === 'epub-cfi') return location;
  if (location?.type === 'reflow-cfi') return location;
  if (format !== 'epub') return createReflowLocator('', null, chapterTitle, 0);
  return { type: 'manual', location: location ? serializeBookLocator(location) : null, chapterTitle };
}

function jumpBackLabelFor(book: Book, locator: BookLocator): string {
  if (book.format === 'pdf' && locator.type === 'pdf-page') return `第 ${locator.page} 页`;
  if ((locator.type === 'epub-cfi' || locator.type === 'reflow-cfi') && locator.chapterTitle) return locator.chapterTitle;
  return formatLocation(book.format, locator, book.progress);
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

function readingProgressLabel(book: Book, location: BookLocator | null): string {
  return `${Math.round(readerProgression(book.format, location, book.progress) * 100)}%`;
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

const styles = createThemedStyles(() => ({
  safe: { flex: 1 },
  missingSafe: { flex: 1, backgroundColor: colors.paper },
  missing: { margin: spacing.lg, color: colors.inkSoft },
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  headerCopy: { flex: 1, minWidth: 0, paddingVertical: 5, alignItems: 'flex-start' },
  headerTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 14, lineHeight: 18 },
  headerChapter: { maxWidth: '100%', marginTop: 1, fontSize: 11, lineHeight: 14 },
  iconButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  readerSurface: { flex: 1 },
  desktopReaderRoot: { flex: 1, minHeight: 0, position: 'relative' },
  desktopReaderMain: { flex: 1, minWidth: 0, minHeight: 0 },
  desktopReaderMeasure: { flex: 1, width: '100%', maxWidth: 800, alignSelf: 'center' },
  desktopReaderMeasureWide: { maxWidth: 1280 },
  desktopBookFrame: { maxWidth: 1160, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  edgeArrowBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -22,
    width: 40,
    height: 44,
    zIndex: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 22,
  },
  edgeArrowLeft: { left: 18 },
  edgeArrowRight: { right: 18 },
  desktopReaderTopbar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 35,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  desktopReaderExit: { minHeight: 32, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 7 },
  desktopReaderExitText: { fontSize: typography.size.caption, fontWeight: '600' },
  desktopReaderTitleBlock: { flex: 1, minWidth: 0, alignItems: 'flex-start', paddingVertical: 4, paddingLeft: 2 },
  desktopReaderTopbarTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  desktopReaderTopbarMeta: { maxWidth: '100%', marginTop: 1, fontSize: 11, ...TABULAR_NUMS },
  desktopReaderActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  topbarDivider: { width: StyleSheet.hairlineWidth, height: 18, marginHorizontal: 5 },
  desktopReaderAction: { minHeight: 30, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 7 },
  desktopReaderActionText: { fontSize: 11.5, fontWeight: '600', ...TABULAR_NUMS },
  desktopReaderDragStrip: { position: 'absolute', top: 0, left: 0, right: 0, height: 24, zIndex: 25 },
  readerError: { flex: 1, paddingHorizontal: spacing.xl, alignItems: 'center', justifyContent: 'center' },
  errorIcon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 29 },
  readerErrorTitle: { marginTop: spacing.lg, fontFamily: typography.display, fontSize: 19 },
  readerErrorText: { maxWidth: 300, marginTop: spacing.sm, fontSize: 12, lineHeight: 20, textAlign: 'center' },
  secondaryAction: { minWidth: 128, minHeight: 46, marginTop: spacing.lg, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  secondaryActionText: { fontSize: 12, fontWeight: '600' },
  immersiveChapterLayer: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 18, minHeight: 24, justifyContent: 'center' },
  immersiveChapterTitle: { maxWidth: '100%', fontFamily: typography.display, fontSize: 11, lineHeight: 16, opacity: 0.78 },
  immersiveHudLayer: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 18 },
  immersiveHud: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  immersiveHudRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  immersiveHudMeta: { fontFamily: typography.mono, fontSize: 11, fontVariant: ['tabular-nums'], opacity: 0.78 },
  immersiveBattery: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  bottomControls: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 20, paddingHorizontal: spacing.md, paddingTop: 2, borderTopWidth: StyleSheet.hairlineWidth },
  progressRow: { minHeight: 34, flexDirection: 'row', alignItems: 'center' },
  progressChapter: { flex: 1, minWidth: 0, marginRight: spacing.sm, fontFamily: typography.display, fontSize: 12, lineHeight: 17 },
  progressValue: { fontFamily: typography.mono, fontSize: 11, fontVariant: ['tabular-nums'] },
  progressChevron: { marginLeft: spacing.xs },
  readerTools: { minHeight: 60, flexDirection: 'row', justifyContent: 'space-between' },
  pageTurnLeft: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '18%' },
  pageTurnRight: { position: 'absolute', right: 0, top: 0, bottom: 0, width: '18%' },
  defaultPreferencesButton: { minHeight: 44, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  defaultPreferencesText: { fontSize: 11, fontWeight: '700' },
  readerTool: { flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center' },
  readerToolText: { maxWidth: 68, marginTop: 4, fontSize: 11 },
  disabled: { opacity: 0.32 },
  pressed: { opacity: 0.58 },
  sheet: { height: '82%', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  compactSheet: { height: '72%' },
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
  mobileExcerptNote: { marginTop: 8, paddingLeft: 10, borderLeftWidth: 2, fontSize: 12, lineHeight: 18 },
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
  themeOptions: { flexDirection: 'row', gap: 8 },
  themePaperCard: { flex: 1, minWidth: 0, height: 74, padding: 8, justifyContent: 'space-between', alignItems: 'flex-start', borderRadius: 10, position: 'relative', overflow: 'hidden' },
  themePaperAa: { fontFamily: typography.display, fontSize: 16, fontWeight: '600', lineHeight: 18 },
  themePaperLines: { width: '100%', gap: 3 },
  themePaperLine: { height: 2, borderRadius: 1 },
  themePaperDot: { position: 'absolute', top: 6, right: 6, width: 6, height: 6, borderRadius: 3 },
  themeLabel: { fontSize: 10, fontWeight: '700' },
  settingRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  settingLabelWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: spacing.sm },
  settingRowLabel: { flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: '600' },
  settingRowControl: { width: '68%', maxWidth: 210, minWidth: 176 },
  fontSettingButton: { minHeight: 38, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  fontSettingValue: { flex: 1, minWidth: 0, marginRight: spacing.xs, fontSize: 11, fontWeight: '600', textAlign: 'right' },
  stepper: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  stepperButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { fontFamily: typography.mono, fontSize: 13, fontVariant: ['tabular-nums'] },
  segmented: { minHeight: 38, padding: 2, flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  segment: { flex: 1, minWidth: 0, minHeight: 34, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  segmentText: { fontSize: 11, fontWeight: '600' },
}));
