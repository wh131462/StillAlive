import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Constants, { AppOwnership } from 'expo-constants';
import { Reader, useReader } from '@epubjs-react-native/core';
import type { Annotation, Location, Section, Theme, Toc } from '@epubjs-react-native/core';
import type Pdf from 'react-native-pdf';
import type { PdfRef, TableContent } from 'react-native-pdf';
import type { Book, BookExcerpt, ReaderTheme, ReaderTocItem, ReadingPreferences } from '@still-alive/types';
import type { BookLocator, ReaderAnchor, ReaderLocationEvent, ReaderSelection, ReaderSurfaceHandle } from './book-reader';
import { createEpubLocator, createPdfLocator, createReflowLocator, effectivePageTurnMode } from './book-reader';
import { isReflowBookFormat, prepareReflowBook } from './book-reflow-cache';
import { useEpubFileSystem } from './epub-file-system';
import { readPdfBookMetadata } from '../../infrastructure/files/book-cover-thumbnail';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { DesktopBookReader } from './desktop-book-reader';
import { MobilePageTurnOverlay, type PageTurnEvent } from './page-turn-stage';

export interface BookReaderProps {
  book: Book;
  uri: string;
  initialLocator: BookLocator | null;
  preferences: ReadingPreferences;
  contentPadding: { top: number; bottom: number };
  excerpts: BookExcerpt[];
  palette: {
    background: string;
    text: string;
    muted: string;
    accent: string;
    highlightFill?: string;
    highlightOpacity?: string;
    highlightBlend?: string;
  };
  onLocationChange(event: ReaderLocationEvent): void;
  onSelection(selection: ReaderSelection): void;
  onTocChange(toc: ReaderTocItem[]): void;
  onReady(): void;
  onMetadata?(metadata: { title: string | null; author: string | null }): void;
  onError(message: string): void;
  onSingleTap(): void;
  onExcerptPress?(excerpt: BookExcerpt, anchor: ReaderAnchor | null): void;
  onSelectionDismiss?(): void;
  onKeyCommand?(command: 'prev' | 'next' | 'toggle-chrome' | 'search' | 'toc'): void;
  sourceFormat?: 'epub' | 'reflow';
}

export const BookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function BookReader(props, ref) {
  if (isDesktopShell()) return <DesktopBookReader {...props} ref={ref} />;
  if (props.book.format === 'epub') return <EpubBookReader {...props} key={props.book.id} ref={ref} />;
  if (props.book.format === 'pdf') return <PdfBookReader {...props} ref={ref} />;
  if (isReflowBookFormat(props.book.format)) return <ReflowBookReader {...props} ref={ref} />;
  return <NativeModuleUnavailable palette={props.palette} />;
});

const ReflowBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function ReflowBookReader(props, ref) {
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSource(null);
    setError(null);
    void prepareReflowBook(props.uri, props.book.id, props.book.format)
      .then((uri) => { if (active) setSource(uri); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : '重排书籍转换失败'); });
    return () => { active = false; };
  }, [props.book.format, props.book.id, props.uri]);

  useEffect(() => {
    if (error) props.onError(error);
  }, [error, props.onError]);

  if (error) return <ReaderConversionError message={error} palette={props.palette} />;
  if (!source) return <LoadingReader color={props.palette.muted} label="正在准备阅读内容" />;
  return <EpubBookReader {...props} ref={ref} sourceFormat="reflow" uri={source} />;
});

const EpubBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function EpubBookReader({ book, uri, initialLocator, preferences, contentPadding, excerpts, palette, onLocationChange, onSelection, onTocChange, onReady, onMetadata, onError, onSingleTap, sourceFormat = 'epub' }, ref) {
  const { addAnnotation, changeFontFamily, changeFontSize, changeTheme, getMeta, goNext, goPrevious, goToLocation, injectJavascript, removeSelection, section } = useReader();
  const [dimensions, setDimensions] = useState({ width: 1, height: 1 });
  const [readerReady, setReaderReady] = useState(false);
  const initialMetadataRef = useRef(getMeta());
  const theme = useMemo(() => epubTheme(preferences, palette), [palette, preferences]);
  const fontFamily = useMemo(() => readerFontFamily(preferences), [preferences.fontFamily, preferences.fontName]);
  const initialThemeRef = useRef(theme);
  const pageTurnMode = effectivePageTurnMode(preferences);
  const scrolled = pageTurnMode === 'scroll';
  const turnSeqRef = useRef(0);
  const [turnEvent, setTurnEvent] = useState<PageTurnEvent | null>(null);
  const initialAnnotations = useMemo(() => excerpts.flatMap<Annotation>((excerpt) => (excerpt.locationType === 'epub-cfi' || excerpt.locationType === 'reflow-cfi') && excerpt.location?.match(/^(?:epubcfi\(|reflow:)/) ? [{ type: 'highlight', cfiRange: excerpt.location.replace(/^reflow:/, ''), cfiRangeText: excerpt.text, sectionIndex: 0, data: { excerptId: excerpt.id }, styles: { color: palette.accent, opacity: 0.28 } }] : []), [excerpts, palette.accent]);
  const currentChapter = section ? { href: section.href, title: section.label } : { href: initialLocator?.type === 'epub-cfi' || initialLocator?.type === 'reflow-cfi' ? initialLocator.href : null, title: initialLocator?.type === 'epub-cfi' || initialLocator?.type === 'reflow-cfi' ? initialLocator.chapterTitle : null };

  useImperativeHandle(ref, () => ({
    previous: () => {
      if (pageTurnMode !== 'scroll') {
        turnSeqRef.current += 1;
        setTurnEvent({ seq: turnSeqRef.current, direction: 'prev' });
      }
      goPrevious();
    },
    next: () => {
      if (pageTurnMode !== 'scroll') {
        turnSeqRef.current += 1;
        setTurnEvent({ seq: turnSeqRef.current, direction: 'next' });
      }
      goNext();
    },
    goTo: (locator) => {
      if (locator.type !== 'epub-cfi' && locator.type !== 'reflow-cfi') return;
      if (locator.cfi) {
        goToLocation(locator.cfi);
        return;
      }
      const href = locator.href;
      if (!href) return;
      // In continuous flow epub.js keeps the previous scroll offset when
      // displaying a chapter href. Reset only plain chapter links; fragment
      // links already identify an exact anchor and must retain their offset.
      if (scrolled && !href.includes('#')) {
        const target = JSON.stringify(href);
        injectJavascript(`rendition.once('relocated', () => rendition.moveTo(0)); rendition.display(${target}); true`);
      } else {
        goToLocation(href);
      }
    },
    goToProgress: (ratio: number) => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      injectJavascript(`(function(){var r=${clamped};if(book&&book.locations&&book.locations.length&&book.locations.length()>0){var cfi=book.locations.cfiFromPercentage(r);if(cfi)rendition.display(cfi);}else if(book&&book.spine&&book.spine.spineItems&&book.spine.spineItems.length){var len=book.spine.spineItems.length;var idx=Math.min(len-1,Math.max(0,Math.floor(r*len)));var item=book.spine.get(idx);if(item)rendition.display(item.href);}})(); true`);
    },
  }), [goNext, goPrevious, goToLocation, injectJavascript, pageTurnMode, scrolled]);

  useEffect(() => {
    changeTheme(theme);
    changeFontSize(`${preferences.fontSize}px`);
    changeFontFamily(fontFamily);
  }, [changeFontFamily, changeFontSize, changeTheme, fontFamily, preferences.fontSize, theme]);

  useEffect(() => {
    if (!readerReady || !onMetadata) return;
    const metadata = getMeta();
    if (metadata === initialMetadataRef.current) return;
    onMetadata({ title: metadata.title.trim() || null, author: metadata.author.trim() || null });
  }, [getMeta, onMetadata, readerReady]);

  const saveSelection = (cfiRange: string, text: string) => {
    const value = text.trim();
    if (!value) return true;
    onSelection({
      text: value,
      locator: sourceFormat === 'reflow' ? createReflowLocator(cfiRange, currentChapter.href, currentChapter.title, 0) : createEpubLocator(cfiRange, currentChapter.href, currentChapter.title, 0),
      contextBefore: null,
      contextAfter: null,
    });
    addAnnotation('highlight', cfiRange, {}, { color: palette.accent, opacity: 0.28 });
    removeSelection();
    return true;
  };

  return (
    <View style={[styles.fill, { backgroundColor: palette.background, paddingTop: contentPadding.top, paddingBottom: contentPadding.bottom }]}>
      <View onLayout={(event) => setDimensions({ width: Math.max(1, event.nativeEvent.layout.width), height: Math.max(1, event.nativeEvent.layout.height) })} style={styles.readerFill}>
        <Reader
          key={`${book.id}:${sourceFormat}:${preferences.flow}`}
          src={uri}
          fileSystem={useEpubFileSystem}
          width={dimensions.width}
          height={dimensions.height}
          initialLocation={initialLocator?.type === 'epub-cfi' || initialLocator?.type === 'reflow-cfi' ? initialLocator.cfi || initialLocator.href || undefined : undefined}
          defaultTheme={initialThemeRef.current}
          flow={scrolled ? 'scrolled-continuous' : 'paginated'}
          manager={scrolled ? 'continuous' : 'default'}
          snap={false}
          spread="none"
          enableSwipe={!scrolled}
          keepScrollOffsetOnLocationChange={scrolled}
          enableSelection
          menuItems={[{ label: '摘抄', action: saveSelection }]}
          initialAnnotations={initialAnnotations}
          onReady={() => {
            changeTheme(theme);
            changeFontSize(`${preferences.fontSize}px`);
            changeFontFamily(fontFamily);
            setReaderReady(true);
            onReady();
          }}
          onSingleTap={onSingleTap}
          onDisplayError={(reason) => onError(reason || (sourceFormat === 'reflow' ? '重排书籍无法打开' : 'EPUB 无法打开'))}
          onNavigationLoaded={({ toc }) => onTocChange(flattenToc(toc))}
          onLocationChange={(_total, location, progression, currentSection) => onLocationChange(epubLocationEvent(location, progression, currentSection, sourceFormat === 'reflow'))}
          renderOpeningBookComponent={() => <LoadingReader label="正在排版" color={palette.muted} />}
          openingBookComponentContainerStyle={{ width: dimensions.width, height: dimensions.height, backgroundColor: palette.background }}
        />
        <MobilePageTurnOverlay
          mode={pageTurnMode}
          palette={{
            background: palette.background,
            surface: palette.background,
            line: `${palette.muted}33`,
            accent: palette.accent,
            isNight: palette.highlightBlend === 'screen',
          }}
          turnEvent={turnEvent}
        />
      </View>
    </View>
  );
});

const PdfBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function PdfBookReader({ uri, initialLocator, preferences, contentPadding, palette, onLocationChange, onSelection, onTocChange, onReady, onMetadata, onError, onSingleTap }, ref) {
  const PdfComponent = useMemo(loadPdfComponent, []);
  const initialPageRef = useRef(initialLocator?.type === 'pdf-page' ? initialLocator.page : 1);
  const currentPageRef = useRef(initialPageRef.current);
  const pagePropRef = useRef(initialPageRef.current);
  const pageCountRef = useRef(initialLocator?.type === 'pdf-page' ? initialLocator.pageCount : null);
  const tocRef = useRef<ReaderTocItem[]>([]);
  const horizontalRef = useRef(effectivePageTurnMode(preferences) !== 'scroll');
  const pageTurnMode = effectivePageTurnMode(preferences);
  const horizontal = pageTurnMode !== 'scroll';
  const turnSeqRef = useRef(0);
  const [turnEvent, setTurnEvent] = useState<PageTurnEvent | null>(null);
  const pdfRef = useRef<PdfRef>(null);
  const selectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeScale, setActiveScale] = useState(preferences.pdfScale);
  const [loaded, setLoaded] = useState(false);
  const pdfAppearance = useMemo(() => pdfThemeAppearance(preferences.theme, preferences.pdfThemeEnabled, palette.background), [palette.background, preferences.pdfThemeEnabled, preferences.theme]);

  useEffect(() => {
    setActiveScale(preferences.pdfScale);
  }, [preferences.pdfScale]);

  if (horizontalRef.current !== horizontal) {
    horizontalRef.current = horizontal;
    pagePropRef.current = currentPageRef.current;
  }

  useEffect(() => {
    if (!PdfComponent) onError('PDF 阅读需要 development build；Expo Go 不包含 PDF 原生模块。');
  }, [PdfComponent, onError]);

  useEffect(() => () => {
    if (selectionTimerRef.current) clearTimeout(selectionTimerRef.current);
  }, []);

  useEffect(() => setLoaded(false), [uri]);

  useEffect(() => {
    if (!onMetadata) return;
    let active = true;
    void readPdfBookMetadata(uri).then((metadata) => {
      if (active && (metadata.title || metadata.author)) onMetadata(metadata);
    });
    return () => { active = false; };
  }, [onMetadata, uri]);

  useImperativeHandle(ref, () => ({
    previous: () => {
      if (pageTurnMode !== 'scroll') {
        turnSeqRef.current += 1;
        setTurnEvent({ seq: turnSeqRef.current, direction: 'prev' });
      }
      pdfRef.current?.setPage(Math.max(1, currentPageRef.current - 1));
    },
    next: () => {
      if (pageTurnMode !== 'scroll') {
        turnSeqRef.current += 1;
        setTurnEvent({ seq: turnSeqRef.current, direction: 'next' });
      }
      pdfRef.current?.setPage(Math.min(pageCountRef.current ?? currentPageRef.current + 1, currentPageRef.current + 1));
    },
    goTo: (locator) => {
      if (locator.type === 'pdf-page') pdfRef.current?.setPage(Math.min(locator.pageCount ?? pageCountRef.current ?? locator.page, Math.max(1, locator.page)));
    },
    setZoom: (scale) => {
      const nextScale = clampScale(scale);
      setActiveScale(nextScale);
    },
    goToProgress: (ratio: number) => {
      const count = pageCountRef.current;
      if (!count || count < 1) return;
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      const targetPage = Math.max(1, Math.min(count, Math.round(1 + clamped * (count - 1))));
      pdfRef.current?.setPage(targetPage);
    },
  }), [pageTurnMode]);

  const emitLocation = (nextPage: number, nextPageCount: number | null) => {
    const count = nextPageCount && nextPageCount > 0 ? nextPageCount : null;
    const currentSection = pdfOutlineSection(tocRef.current, nextPage);
    currentPageRef.current = nextPage;
    pageCountRef.current = count;
    onLocationChange({ locator: createPdfLocator(nextPage, count), progression: count ? (nextPage - 1) / Math.max(1, count - 1) : 0, chapterHref: currentSection?.href ?? null, chapterTitle: currentSection?.label ?? null, pageCount: count });
  };

  if (!PdfComponent) return <NativeModuleUnavailable palette={palette} />;

  return (
    <View style={[styles.fill, { backgroundColor: palette.background, paddingTop: contentPadding.top, paddingBottom: contentPadding.bottom }]}>
      <View style={[styles.readerFill, pdfAppearance.surface]}>
        <PdfComponent
          ref={pdfRef}
          source={{ uri }}
          page={pagePropRef.current}
          scale={activeScale}
          minScale={1}
          maxScale={5}
          horizontal={horizontal}
          enablePaging={horizontal}
          enableAntialiasing
          enableDoubleTapZoom
          enableAnnotationRendering
          enableTextSelection
          fitPolicy={0}
          spacing={horizontal ? 0 : 8}
          scrollEnabled
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          progressContainerStyle={{ backgroundColor: palette.background }}
          onLoadComplete={(count, _path, _size, tableContents) => {
            const firstPage = Math.min(count, Math.max(1, currentPageRef.current));
            const outline = flattenPdfOutline(tableContents);
            pagePropRef.current = firstPage;
            tocRef.current = outline;
            onTocChange(outline);
            emitLocation(firstPage, count);
            setLoaded(true);
            onReady();
          }}
          onPageChanged={(nextPage, count) => emitLocation(nextPage, count)}
          onPageSingleTap={onSingleTap}
          onTextSelectionChange={(event) => {
            if (event.nativeEvent.type !== 'selectionChanged' || !event.nativeEvent.text.trim()) return;
            const selectedText = event.nativeEvent.text.trim();
            if (selectionTimerRef.current) clearTimeout(selectionTimerRef.current);
            selectionTimerRef.current = setTimeout(() => onSelection({ text: selectedText, locator: createPdfLocator(currentPageRef.current, pageCountRef.current), contextBefore: null, contextAfter: null }), 350);
          }}
          onScaleChanged={() => {}}
          onError={(cause) => onError(cause instanceof Error ? cause.message : String(cause))}
          renderActivityIndicator={(progress) => <LoadingReader color={palette.muted} label={progress > 0 ? `正在载入 ${Math.round(progress * 100)}%` : '正在载入'} progress={progress} />}
         style={[styles.readerFill, styles.pdfDocument]}
        />
        {loaded && pdfAppearance.overlay ? <View style={[[styles.pdfThemeOverlay, pdfAppearance.overlay], { pointerEvents: 'none' }]} /> : null}
        <MobilePageTurnOverlay
          mode={pageTurnMode}
          palette={{
            background: palette.background,
            surface: palette.background,
            line: `${palette.muted}33`,
            accent: palette.accent,
            isNight: preferences.theme === 'night',
          }}
          turnEvent={turnEvent}
        />
      </View>
    </View>
  );
});

function flattenPdfOutline(items: TableContent[] | undefined, depth = 0): ReaderTocItem[] {
  if (!items?.length) return [];
  return items.flatMap((item) => {
    const title = item.title?.trim();
    const pageIndex = Number(item.pageIdx);
    const page = Number.isFinite(pageIndex) && pageIndex >= 0 ? Math.floor(pageIndex) + 1 : 1;
    const entry: ReaderTocItem[] = title ? [{ href: `pdf:${page}`, label: title, depth }] : [];
    return [...entry, ...flattenPdfOutline(item.children, depth + (title ? 1 : 0))];
  });
}

function pdfOutlineSection(items: ReaderTocItem[], page: number): ReaderTocItem | null {
  let current: { item: ReaderTocItem; page: number } | null = null;
  for (const item of items) {
    const outlinePage = Number(item.href.match(/^pdf:(\d+)$/)?.[1]);
    if (Number.isInteger(outlinePage) && outlinePage > 0 && outlinePage <= page && (!current || outlinePage >= current.page)) current = { item, page: outlinePage };
  }
  return current?.item ?? null;
}

function loadPdfComponent(): typeof Pdf | null {
  if (Constants.appOwnership === AppOwnership.Expo) return null;
  try {
    const module = require('react-native-pdf') as { default?: typeof Pdf };
    return module.default ?? (module as unknown as typeof Pdf);
  } catch {
    return null;
  }
}

function epubLocationEvent(location: Location, progression: number, section: Section | null, reflow: boolean): ReaderLocationEvent {
  const safeProgression = normalizeEpubProgression(progression, location.start.percentage);
  return {
    locator: reflow ? createReflowLocator(location.start.cfi, location.start.href, section?.label ?? null, safeProgression) : createEpubLocator(location.start.cfi, location.start.href, section?.label ?? null, safeProgression),
    progression: safeProgression,
    chapterHref: section?.href ?? location.start.href,
    chapterTitle: section?.label ?? null,
    pageCount: null,
  };
}

function normalizeEpubProgression(progression: number, fallback: number): number {
  const value = Number.isFinite(progression) ? progression : fallback;
  return Math.max(0, Math.min(1, value > 1 ? value / 100 : value));
}

function flattenToc(items: Toc, depth = 0): ReaderTocItem[] {
  return items.flatMap((item) => [
    { href: item.href, label: item.label.trim() || '未命名章节', depth },
    ...flattenToc((item.subitems ?? []) as Toc, depth + 1),
  ]);
}

function epubTheme(preferences: ReadingPreferences, palette: BookReaderProps['palette']): Theme {
  const family = readerFontFamily(preferences);
  // epub.js 会把这里的键原样写进 CSS，因此必须使用带连字符的 CSS 属性名，
  // 不能使用 paddingRight/fontSize 这类 React 风格写法（浏览器会整条忽略）。
  return {
    'html, body': { background: `${palette.background} !important`, color: `${palette.text} !important` },
    body: {
      'padding-left': `${preferences.pageMargin}px !important`,
      'padding-right': `${preferences.pageMargin}px !important`,
      'font-family': `${family} !important`,
      'font-size': `${preferences.fontSize}px !important`,
      'line-height': `${preferences.lineHeight} !important`,
      'overflow-wrap': 'break-word !important',
      'text-align': 'justify !important',
    },
    'article, section, main, div, p, li, blockquote, span, td, th, dt, dd, figcaption': { background: 'transparent !important', color: `${palette.text} !important`, 'font-family': `${family} !important`, 'line-height': `${preferences.lineHeight} !important`, 'letter-spacing': '0 !important' },
    p: {
      'text-indent': preferences.firstLineIndent ? '2em !important' : '0 !important',
      'margin-top': '0 !important',
      'margin-bottom': `${preferences.paragraphSpacing}em !important`,
      'text-align': 'justify !important',
    },
    'h1, h2, h3, h4': { color: `${palette.text} !important`, 'font-family': `${family} !important`, 'font-weight': '700 !important', 'letter-spacing': '0 !important', 'line-height': '1.45 !important', 'margin-top': '1.4em !important', 'margin-bottom': '0.9em !important', 'text-indent': '0 !important' },
    a: { color: `${palette.accent} !important` },
    'img, svg, video': { 'max-width': '100% !important', height: 'auto !important' },
    '::selection': { background: `${palette.accent}55` },
  };
}

function readerFontFamily(preferences: ReadingPreferences): string {
  const fallback = preferences.fontFamily === 'serif'
    ? 'Georgia, "Songti SC", serif'
    : '-apple-system, "PingFang SC", sans-serif';
  if (!preferences.fontName) return fallback;
  const custom = preferences.fontName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${custom}", ${fallback}`;
}

function pdfThemeAppearance(theme: ReaderTheme, enabled: boolean, background: string): { surface: ViewStyle; overlay: ViewStyle | null } {
  if (!enabled) return { surface: { backgroundColor: background }, overlay: null };
  const blendModeSupported = Platform.OS !== 'android' || Number(Platform.Version) >= 29;
  if (blendModeSupported) {
    return {
      surface: { backgroundColor: '#FFFFFF', isolation: 'isolate' },
      overlay: theme === 'night'
        ? { backgroundColor: invertHex(background), mixBlendMode: 'difference' }
        : { backgroundColor: background, mixBlendMode: 'multiply' },
    };
  }
  if (theme === 'night') return { surface: { backgroundColor: '#FFFFFF', filter: [{ invert: 1 }, { brightness: 0.94 }] }, overlay: null };
  if (theme === 'warm') return { surface: { backgroundColor: '#FFFFFF', filter: [{ sepia: 0.24 }, { saturate: 0.82 }, { brightness: 0.98 }] }, overlay: null };
  if (theme === 'green') return { surface: { backgroundColor: '#FFFFFF', filter: [{ sepia: 0.14 }, { hueRotate: 72 }, { saturate: 0.74 }, { brightness: 0.98 }] }, overlay: null };
  return { surface: { backgroundColor: background }, overlay: null };
}

function invertHex(value: string): string {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (!match) return '#EAE6E9';
  return `#${match.slice(1).map((part) => (255 - Number.parseInt(part, 16)).toString(16).padStart(2, '0')).join('')}`;
}

function LoadingReader({ label, color, progress }: { label: string; color: string; progress?: number }) {
  const normalizedProgress = typeof progress === 'number' && Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : null;
  return <View style={styles.loading}><ActivityIndicator color={color} /><Text style={[styles.loadingText, { color }]}>{label}</Text>{normalizedProgress !== null ? <View style={styles.loadingTrack}><View style={[styles.loadingFill, { width: `${Math.round(normalizedProgress * 100)}%`, backgroundColor: color }]} /></View> : null}</View>;
}

function NativeModuleUnavailable({ palette }: { palette: BookReaderProps['palette'] }) {
  return <View style={[styles.loading, { backgroundColor: palette.background }]}><Text style={[styles.loadingText, { color: palette.text }]}>PDF 阅读需要 development build</Text><Text style={[styles.moduleHint, { color: palette.muted }]}>Expo Go 不包含 PDF 原生模块</Text></View>;
}

function ReaderConversionError({ message, palette }: { message: string; palette: BookReaderProps['palette'] }) {
  return <View style={[styles.loading, { backgroundColor: palette.background }]}><Text style={[styles.loadingText, { color: palette.text }]}>书籍转换失败</Text><Text style={[styles.moduleHint, { color: palette.muted }]}>{message}</Text></View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  readerFill: { flex: 1 },
  pdfDocument: { backgroundColor: 'transparent' },
  pdfThemeOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  loading: { width: '100%', height: '100%', flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { marginTop: 12, fontSize: 12 },
  loadingTrack: { width: 148, height: 4, marginTop: 10, overflow: 'hidden', borderRadius: 2, backgroundColor: 'rgba(116, 122, 116, 0.18)' },
  loadingFill: { height: '100%', borderRadius: 2 },
  moduleHint: { marginTop: 6, fontSize: 12 },
});

function clampScale(value: number): number {
  return Number.isFinite(value) ? Math.min(5, Math.max(1, value)) : 1;
}
