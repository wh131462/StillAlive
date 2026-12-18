import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import ePub from 'epubjs';
import type { Book as EpubBook, Contents, Location, NavItem, Rendition } from 'epubjs';
import { File } from 'expo-file-system';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ReaderTocItem } from '@still-alive/types';
import type { BookLocator, ReaderLocationEvent, ReaderSelection, ReaderSurfaceHandle } from './book-reader';
import { createEpubLocator, createReflowLocator } from './book-reader';
import { createPdfLocator } from './book-reader';
import { isReflowBookFormat, prepareReflowBook } from './book-reflow-cache';
import type { BookReaderProps } from './book-reader-view';
import { readPdfBookMetadata } from '../../infrastructure/files/book-cover-thumbnail';

function flattenToc(items: NavItem[], depth = 0): ReaderTocItem[] {
  return items.flatMap((item) => [
    { href: item.href, label: item.label.trim() || '未命名章节', depth },
    ...flattenToc((item.subitems ?? []) as NavItem[], depth + 1)
  ]);
}

function fontFamily(preferences: BookReaderProps['preferences']): string {
  const fallback = preferences.fontFamily === 'serif' ? 'Georgia, "Songti SC", serif' : '-apple-system, "PingFang SC", sans-serif';
  if (!preferences.fontName) return fallback;
  return `"${preferences.fontName.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", ${fallback}`;
}

function titleForHref(toc: ReaderTocItem[], href: string | null): string | null {
  if (!href) return null;
  const found = toc.find((item) => item.href === href) ?? toc.find((item) => item.href.split('#')[0] === href.split('#')[0]);
  return found?.label ?? null;
}

function initialTarget(locator: BookLocator | null): string | undefined {
  if (!locator) return undefined;
  if (locator.type === 'epub-cfi' || locator.type === 'reflow-cfi') return locator.cfi || locator.href || undefined;
  if (locator.type === 'manual') return locator.location || undefined;
  return undefined;
}

/**
 * 桌面端 epub.js 阅读器：直接使用 iframe DOM 渲染，不经过 WebView。
 * 同时承接 EPUB 与已经转换为 EPUB 的 TXT / HTML / MOBI / FB2。
 */
export const DesktopBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopBookReader(props, ref) {
  if (props.book.format === 'pdf') return <DesktopPdfReader {...props} ref={ref} />;
  return <DesktopEpubReader {...props} ref={ref} />;
});

const DesktopEpubReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopEpubReader(props, ref) {
  const containerRef = useRef<View>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const latestPropsRef = useRef(props);
  const tocRef = useRef<ReaderTocItem[]>([]);
  const currentLocatorRef = useRef<BookLocator | null>(props.initialLocator);
  const bookIdRef = useRef(props.book.id);
  const [loading, setLoading] = useState(true);

  if (bookIdRef.current !== props.book.id) {
    bookIdRef.current = props.book.id;
    currentLocatorRef.current = props.initialLocator;
  }
  latestPropsRef.current = props;

  useImperativeHandle(ref, () => ({
    previous: () => renditionRef.current?.prev(),
    next: () => renditionRef.current?.next(),
    goTo: (locator) => {
      const target = initialTarget(locator);
      if (target) void renditionRef.current?.display(target);
    }
  }), []);

  useEffect(() => {
    let disposed = false;
    let book: EpubBook | null = null;
    let rendition: Rendition | null = null;
    let readySent = false;
    const contentCleanups: Array<() => void> = [];
    let lastWheelAt = 0;
    const notifyReady = () => {
      if (readySent || disposed) return;
      readySent = true;
      latestPropsRef.current.onReady();
    };

    setLoading(true);
    void (async () => {
      try {
        const current = latestPropsRef.current;
        let sourceUri = current.uri;
        if (current.book.format !== 'epub') {
          if (!isReflowBookFormat(current.book.format)) throw new Error(`暂不支持 ${current.book.format.toUpperCase()} 桌面阅读`);
          sourceUri = await prepareReflowBook(current.uri, current.book.id, current.book.format);
        }
        if (disposed) return;
        const bytes = await new File(sourceUri).bytes();
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        book = ePub(buffer);
        const epubBook = book;
        const preferences = current.preferences;
        const palette = current.palette;
        const sourceFormat = current.book.format === 'epub' ? 'epub' : 'reflow';

        const navigation = await epubBook.loaded.navigation;
        if (disposed) return;
        tocRef.current = flattenToc(navigation.toc as NavItem[]);
        current.onTocChange(tocRef.current);

        const metadata = (await epubBook.loaded.metadata) as { title?: string; creator?: string };
        if (disposed) return;
        if (metadata.title?.trim() || metadata.creator?.trim()) {
          current.onMetadata?.({ title: metadata.title?.trim() || null, author: metadata.creator?.trim() || null });
        }

        const element = containerRef.current as unknown as HTMLElement | null;
        if (!element) throw new Error('阅读区域尚未就绪');
        const spineLength = (epubBook.spine as unknown as { length?: number }).length ?? 0;
        const scrolled = preferences.flow === 'scrolled';
        rendition = epubBook.renderTo(element, {
          width: '100%',
          height: '100%',
          flow: scrolled ? 'scrolled-doc' : 'paginated',
          manager: scrolled ? 'continuous' : 'default',
          spread: 'none'
        });
        renditionRef.current = rendition;

        rendition.themes.default({
          'html, body': { 'background-color': `${palette.background} !important`, 'color': `${palette.text} !important` },
          body: {
            'font-family': fontFamily(preferences),
            'line-height': String(preferences.lineHeight),
            'padding-left': `${preferences.pageMargin}px`,
            'padding-right': `${preferences.pageMargin}px`
          },
          p: {
            'margin-bottom': `${preferences.paragraphSpacing}em`,
            'text-indent': preferences.firstLineIndent ? '2em' : '0'
          }
        });
        rendition.themes.fontSize(`${preferences.fontSize}px`);

        rendition.hooks.content.register((contents: Contents) => {
          const document = contents.document as Document | undefined;
          if (!document) return;
          const onTap = () => {
            if (contents.window.getSelection()?.toString().trim()) return;
            latestPropsRef.current.onSingleTap();
          };
          const onWheel = (event: WheelEvent) => {
            if (scrolled) return;
            const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
            if (Math.abs(delta) < 4) return;
            event.preventDefault();
            const now = Date.now();
            if (now - lastWheelAt < 260) return;
            lastWheelAt = now;
            if (delta > 0) void rendition?.next();
            else void rendition?.prev();
          };
          document.addEventListener('click', onTap);
          document.addEventListener('wheel', onWheel, { passive: false });
          contentCleanups.push(() => {
            document.removeEventListener('click', onTap);
            document.removeEventListener('wheel', onWheel);
          });
        });

        rendition.on('selected', (cfiRange: string, contents: Contents) => {
          const text = (contents.window.getSelection()?.toString() ?? '').trim();
          if (!text) return;
          const currentLocation = rendition?.currentLocation() as unknown as Location | undefined;
          const href = currentLocation?.start.href ?? null;
          const chapterTitle = titleForHref(tocRef.current, href);
          const progression = currentLocation?.start.percentage ?? 0;
          const locator = sourceFormat === 'epub'
            ? createEpubLocator(cfiRange, href, chapterTitle, progression)
            : createReflowLocator(cfiRange, href, chapterTitle, progression);
          const selection: ReaderSelection = { text, locator, contextBefore: null, contextAfter: null };
          latestPropsRef.current.onSelection(selection);
        });

        rendition.on('relocated', (location: Location) => {
          if (disposed) return;
          const start = location.start;
          const rawProgression = Number.isFinite(start.percentage) ? Math.max(0, Math.min(1, start.percentage)) : null;
          const page = start.displayed?.page ?? 1;
          const totalPages = start.displayed?.total ?? 1;
          const sectionProgression = spineLength > 0 ? (start.index + (totalPages > 1 ? (page - 1) / totalPages : 0)) / spineLength : 0;
          const progression = rawProgression !== null && (rawProgression > 0 || start.index === 0) ? rawProgression : Math.max(0, Math.min(1, sectionProgression));
          const chapterTitle = titleForHref(tocRef.current, start.href);
          const locator = sourceFormat === 'epub'
            ? createEpubLocator(start.cfi, start.href, chapterTitle, progression)
            : createReflowLocator(start.cfi, start.href, chapterTitle, progression);
          currentLocatorRef.current = locator;
          const event: ReaderLocationEvent = {
            locator,
            progression,
            chapterHref: start.href,
            chapterTitle,
            pageCount: null
          };
          latestPropsRef.current.onLocationChange(event);
          notifyReady();
        });

        const target = initialTarget(currentLocatorRef.current);
        try {
          await (target ? rendition.display(target) : rendition.display());
        } catch {
          await rendition.display();
        }
        if (disposed) return;
        notifyReady();
        setLoading(false);
      } catch (cause) {
        if (disposed) return;
        setLoading(false);
        latestPropsRef.current.onError(cause instanceof Error ? cause.message : '桌面阅读器无法打开书籍');
      }
    })();

    return () => {
      disposed = true;
      for (const cleanup of contentCleanups) cleanup();
      try { rendition?.destroy(); } catch { /* ignore reader cleanup errors */ }
      try { book?.destroy(); } catch { /* ignore reader cleanup errors */ }
      renditionRef.current = null;
    };
  }, [props.book.id, props.book.format, props.uri, props.preferences]);

  return (
    <View style={[styles.wrap, { backgroundColor: props.palette.background, paddingTop: props.contentPadding.top, paddingBottom: props.contentPadding.bottom }]}>
      <View ref={containerRef} style={styles.host} />
      {loading ? (
        <View style={[[StyleSheet.absoluteFill, styles.loading, { backgroundColor: props.palette.background }], { pointerEvents: 'none' }]}>
          <ActivityIndicator color={props.palette.muted} />
          <Text style={[styles.loadingText, { color: props.palette.muted }]}>正在排版</Text>
        </View>
      ) : null}
    </View>
  );
});

interface PdfOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items?: PdfOutlineItem[];
}

async function pdfOutlineToToc(document: PDFDocumentProxy, items: PdfOutlineItem[], depth = 0): Promise<ReaderTocItem[]> {
  const result: ReaderTocItem[] = [];
  for (const item of items) {
    let page = 1;
    try {
      const destination = typeof item.dest === 'string' ? await document.getDestination(item.dest) : item.dest;
      if (destination?.[0]) page = (await document.getPageIndex(destination[0] as never)) + 1;
    } catch {
      // Some outlines point to named destinations that the PDF does not expose.
    }
    result.push({ href: `pdf:${page}`, label: item.title.trim() || '未命名章节', depth });
    if (item.items?.length) result.push(...await pdfOutlineToToc(document, item.items, depth + 1));
  }
  return result;
}

const DesktopPdfReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopPdfReader(props, ref) {
  const hostRef = useRef<View>(null);
  const latestPropsRef = useRef(props);
  latestPropsRef.current = props;
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const pageCountRef = useRef(1);
  const readyRef = useRef(false);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(props.initialLocator?.type === 'pdf-page' ? props.initialLocator.page : 1);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const pageNumberRef = useRef(pageNumber);
  pageNumberRef.current = pageNumber;

  useEffect(() => {
    let disposed = false;
    readyRef.current = false;
    setLoading(true);
    void (async () => {
      try {
        const bytes = await new File(props.uri).bytes();
        if (disposed) return;
        pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('/pdf.worker.min.mjs', window.location.origin).toString();
        const document = await pdfjsLib.getDocument({ data: bytes }).promise;
        if (disposed) {
          void document.loadingTask.destroy();
          return;
        }
        pdfRef.current = document;
        pageCountRef.current = document.numPages;
        const initialPage = Math.min(Math.max(1, pageNumberRef.current), document.numPages);
        setPageNumber(initialPage);
        setPdf(document);
        setLoading(false);

        void readPdfBookMetadata(props.uri).then((metadata) => {
          if (!disposed && (metadata.title || metadata.author)) latestPropsRef.current.onMetadata?.(metadata);
        });
        void document.getOutline().then((outline) => {
          if (disposed) return;
          if (!outline?.length) {
            latestPropsRef.current.onTocChange([]);
            return;
          }
          void pdfOutlineToToc(document, outline as unknown as PdfOutlineItem[]).then((toc) => {
            if (!disposed) latestPropsRef.current.onTocChange(toc);
          });
        }).catch(() => {
          if (!disposed) latestPropsRef.current.onTocChange([]);
        });
      } catch (cause) {
        if (!disposed) {
          setLoading(false);
          latestPropsRef.current.onError(cause instanceof Error ? cause.message : 'PDF 无法打开');
        }
      }
    })();
    return () => {
      disposed = true;
      const document = pdfRef.current;
      pdfRef.current = null;
      if (document) void document.loadingTask.destroy();
    };
  }, [props.uri]);

  useEffect(() => {
    if (!pdf) return;
    const count = pdf.numPages;
    const page = Math.max(1, Math.min(pageNumber, count));
    const locator = createPdfLocator(page, count);
    latestPropsRef.current.onLocationChange({
      locator,
      progression: count > 1 ? (page - 1) / (count - 1) : 0,
      chapterHref: null,
      chapterTitle: null,
      pageCount: count
    });
  }, [pdf, pageNumber]);

  useEffect(() => {
    if (!pdf || layout.width <= 0 || layout.height <= 0) return;
    const host = hostRef.current as unknown as HTMLElement | null;
    if (!host) return;
    let disposed = false;
    let renderTask: { cancel(): void; promise: Promise<void> } | null = null;
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.margin = '0 auto';
    host.replaceChildren(canvas);
    setRendering(true);
    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (disposed) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min((layout.width - 36) / baseViewport.width, (layout.height - 12) / baseViewport.height);
        const scale = Math.max(0.2, fitScale * latestPropsRef.current.preferences.pdfScale);
        const viewport = page.getViewport({ scale });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        canvas.style.filter = latestPropsRef.current.preferences.pdfThemeEnabled && latestPropsRef.current.preferences.theme === 'night'
          ? 'invert(0.9) hue-rotate(180deg)'
          : 'none';
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建 PDF 画布');
        renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined
        });
        await renderTask.promise;
        if (disposed) return;
        setRendering(false);
        if (!readyRef.current) {
          readyRef.current = true;
          latestPropsRef.current.onReady();
        }
      } catch (cause) {
        if (disposed) return;
        setRendering(false);
        latestPropsRef.current.onError(cause instanceof Error ? cause.message : 'PDF 页面渲染失败');
      }
    })();
    return () => {
      disposed = true;
      try { renderTask?.cancel(); } catch { /* ignore render cancellation */ }
      canvas.remove();
    };
  }, [pdf, pageNumber, layout.width, layout.height, props.preferences]);

  useEffect(() => {
    const host = hostRef.current as unknown as HTMLElement | null;
    if (!pdf || !host) return;
    let lastWheelAt = 0;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 4) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelAt < 260) return;
      lastWheelAt = now;
      if (event.deltaY > 0) setPageNumber((page) => Math.min(pageCountRef.current, page + 1));
      else setPageNumber((page) => Math.max(1, page - 1));
    };
    const onClick = () => latestPropsRef.current.onSingleTap();
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('click', onClick);
    return () => {
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('click', onClick);
    };
  }, [pdf]);

  useImperativeHandle(ref, () => ({
    previous: () => setPageNumber((page) => Math.max(1, page - 1)),
    next: () => setPageNumber((page) => Math.min(pageCountRef.current, page + 1)),
    goTo: (locator) => {
      if (locator.type === 'pdf-page') setPageNumber(Math.max(1, Math.min(pageCountRef.current, locator.page)));
    }
  }), []);

  return (
    <View style={[styles.wrap, { backgroundColor: props.palette.background, paddingTop: props.contentPadding.top, paddingBottom: props.contentPadding.bottom }]}>
      <View
        ref={hostRef}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setLayout((current) => (current.width === width && current.height === height ? current : { width, height }));
        }}
       style={styles.pdfHost}
      />
      {loading || rendering ? (
        <View style={[[StyleSheet.absoluteFill, styles.loading, { backgroundColor: props.palette.background }], { pointerEvents: 'none' }]}>
          <ActivityIndicator color={props.palette.muted} />
          <Text style={[styles.loadingText, { color: props.palette.muted }]}>{loading ? '正在打开 PDF' : '正在渲染页面'}</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, minHeight: 0 },
  host: { flex: 1, minHeight: 0, width: '100%' },
  pdfHost: { flex: 1, minHeight: 0, width: '100%', overflow: 'scroll' },
  loading: { alignItems: 'center', justifyContent: 'center', gap: 8 },
  loadingText: { fontSize: 12 }
});
