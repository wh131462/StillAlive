import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import ePub from 'epubjs';
import type { Book as EpubBook, Contents, Location, NavItem, Rendition } from 'epubjs';
import { File } from 'expo-file-system';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ReaderTocItem } from '@still-alive/types';
import type { BookLocator, ReaderAnchor, ReaderLocationEvent, ReaderSearchMatch, ReaderSelection, ReaderSurfaceHandle } from './book-reader';
import { createEpubLocator, createPdfLocator, createReflowLocator, effectivePageTurnMode } from './book-reader';
import { isReflowBookFormat, prepareReflowBook } from './book-reflow-cache';
import type { BookReaderProps } from './book-reader-view';
import { readPdfBookMetadata } from '../../infrastructure/files/book-cover-thumbnail';
import { DesktopPageTurnOverlay, type PageTurnEvent } from './page-turn-stage';

const MAX_SEARCH_RESULTS = 80;
const DOUBLE_SPREAD_MIN_WIDTH = 900;

interface EpubSpineSectionLike {
  href: string;
  index: number;
  document?: Document | null;
  load(request: unknown): Promise<unknown>;
  find(query: string): Array<{ cfi: string; excerpt: string }>;
  unload(): void;
}

function flattenToc(items: NavItem[], depth = 0): ReaderTocItem[] {
  return items.flatMap((item) => [
    { href: item.href, label: item.label.trim() || '未命名章节', depth },
    ...flattenToc((item.subitems ?? []) as NavItem[], depth + 1),
  ]);
}

function fontFamily(preferences: BookReaderProps['preferences']): string {
  const fallback = preferences.fontFamily === 'serif'
    ? 'Georgia, "Songti SC", "Noto Serif CJK SC", serif'
    : '-apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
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

function normalizeExcerptCfi(location: string | null | undefined): string | null {
  if (!location) return null;
  if (location.startsWith('epubcfi(')) return location;
  if (location.startsWith('reflow:epubcfi(')) return location.slice('reflow:'.length);
  return null;
}

function buildEpubRules(preferences: BookReaderProps['preferences'], palette: BookReaderProps['palette']): Record<string, Record<string, string>> {
  const family = fontFamily(preferences);
  const selectionBg = palette.highlightFill ? `${palette.highlightFill}66` : `${palette.accent}55`;
  return {
    'html, body': {
      'background-color': `${palette.background} !important`,
      color: `${palette.text} !important`,
    },
    body: {
      'font-family': `${family} !important`,
      'line-height': `${preferences.lineHeight} !important`,
      'padding-left': `${preferences.pageMargin}px !important`,
      'padding-right': `${preferences.pageMargin}px !important`,
      'overflow-wrap': 'break-word',
      'text-align': 'justify',
    },
    'article, section, main, div, p, li, blockquote, span, td, th, dt, dd, figcaption': {
      background: 'transparent !important',
      color: `${palette.text} !important`,
      'font-family': `${family} !important`,
      'line-height': `${preferences.lineHeight} !important`,
    },
    p: {
      'margin-bottom': `${preferences.paragraphSpacing}em !important`,
      'text-indent': preferences.firstLineIndent ? '2em !important' : '0 !important',
    },
    'h1, h2, h3, h4': {
      color: `${palette.text} !important`,
      'font-family': `${family} !important`,
      'text-indent': '0 !important',
      'line-height': '1.42 !important',
    },
    a: { color: `${palette.accent} !important` },
    'img, svg, video': { 'max-width': '100% !important', height: 'auto !important' },
    '::selection': { background: selectionBg },
  };
}

function anchorFromEvent(event: Event | undefined): ReaderAnchor | null {
  if (!event) return null;
  const target = event.currentTarget as Element | null;
  if (target?.getBoundingClientRect) {
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom };
    }
  }
  const mouse = event as MouseEvent;
  if (Number.isFinite(mouse.clientX) && Number.isFinite(mouse.clientY) && (mouse.clientX > 0 || mouse.clientY > 0)) {
    return { x: mouse.clientX, y: mouse.clientY - 12, bottom: mouse.clientY + 12 };
  }
  return null;
}

function extractSelectionContext(range: Range | null): { before: string | null; after: string | null } {
  if (!range) return { before: null, after: null };
  let before: string | null = null;
  let after: string | null = null;
  if (range.startContainer.nodeType === Node.TEXT_NODE && range.startContainer.textContent) {
    const start = Math.max(0, range.startOffset - 40);
    before = range.startContainer.textContent.slice(start, range.startOffset).trim() || null;
  }
  if (range.endContainer.nodeType === Node.TEXT_NODE && range.endContainer.textContent) {
    after = range.endContainer.textContent.slice(range.endOffset, range.endOffset + 40).trim() || null;
  }
  return { before, after };
}

function firstNonEmptyTextNode(root: Node, startOffset?: number): Node | null {
  const doc = root.ownerDocument;
  if (!doc) return null;
  if (root.nodeType === Node.TEXT_NODE) return (root.textContent?.length ?? 0) > 0 ? root : null;
  const searchRoot = startOffset !== undefined && root.childNodes[startOffset] ? root.childNodes[startOffset] : root;
  if (searchRoot.nodeType === Node.TEXT_NODE) return (searchRoot.textContent?.length ?? 0) > 0 ? searchRoot : null;
  const walker = doc.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if ((node.textContent?.length ?? 0) > 0) return node;
    node = walker.nextNode();
  }
  if (searchRoot !== root) {
    const fallbackWalker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let fallback = fallbackWalker.nextNode();
    while (fallback) {
      if ((fallback.textContent?.length ?? 0) > 0) return fallback;
      fallback = fallbackWalker.nextNode();
    }
  }
  return null;
}

function lastNonEmptyTextNode(root: Node, endOffset?: number): Node | null {
  const doc = root.ownerDocument;
  if (!doc) return null;
  if (root.nodeType === Node.TEXT_NODE) return (root.textContent?.length ?? 0) > 0 ? root : null;
  const searchRoot = endOffset !== undefined && endOffset > 0 && root.childNodes[endOffset - 1]
    ? root.childNodes[endOffset - 1]
    : root;
  if (searchRoot.nodeType === Node.TEXT_NODE) return (searchRoot.textContent?.length ?? 0) > 0 ? searchRoot : null;
  const walker = doc.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  let node = walker.nextNode();
  while (node) {
    if ((node.textContent?.length ?? 0) > 0) last = node;
    node = walker.nextNode();
  }
  if (!last && searchRoot !== root) {
    const fallbackWalker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let fallback = fallbackWalker.nextNode();
    while (fallback) {
      if ((fallback.textContent?.length ?? 0) > 0) last = fallback;
      fallback = fallbackWalker.nextNode();
    }
  }
  return last;
}

function normalizeRangeToTextNodes(range: Range): Range {
  if (range.startContainer.nodeType === Node.TEXT_NODE && range.endContainer.nodeType === Node.TEXT_NODE) {
    return range;
  }
  const cloned = range.cloneRange();
  try {
    if (range.startContainer.nodeType !== Node.TEXT_NODE) {
      const first = firstNonEmptyTextNode(range.startContainer, range.startOffset);
      if (first) cloned.setStart(first, 0);
    }
    if (range.endContainer.nodeType !== Node.TEXT_NODE) {
      const last = lastNonEmptyTextNode(range.endContainer, range.endOffset);
      if (last) cloned.setEnd(last, last.textContent?.length ?? 0);
    }
    return cloned;
  } catch {
    return range;
  }
}

function refreshHighlightPanes(rendition: Rendition | null): void {
  if (!rendition) return;
  try {
    const raw = (rendition as unknown as {
      views?: () => { _views?: Array<{ pane?: { render(): void } }> } | Array<{ pane?: { render(): void } }>;
    }).views?.();
    const list = Array.isArray(raw) ? raw : raw?._views ?? [];
    for (const view of list) {
      try { view.pane?.render(); } catch { /* ignore individual pane render errors */ }
    }
  } catch {
    // Ignore views access errors during teardown.
  }
}

function getRenditionContentsList(rendition: Rendition): Contents[] {
  const raw = rendition.getContents() as unknown;
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as Contents[]) : [raw as Contents];
}

function hasGeneratedLocations(book: EpubBook | null): boolean {
  if (!book?.locations) return false;
  const loc = book.locations as unknown as { length?: () => number };
  return typeof loc.length === 'function' && loc.length() > 0;
}

/**
 * 桌面端 epub.js 阅读器：直接使用 iframe DOM 渲染，不经过 WebView。
 * 同时承接 EPUB 与已经转换为 EPUB 的 TXT / HTML / MOBI / FB2。
 * 将生命周期与样式/排版/高亮热更新解耦，调整主题、字号、页边距与单双页时零重载。
 */
export const DesktopBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopBookReader(props, ref) {
  if (props.book.format === 'pdf') return <DesktopPdfReader {...props} ref={ref} />;
  return <DesktopEpubReader {...props} ref={ref} />;
});

const DesktopEpubReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopEpubReader(props, ref) {
  const containerRef = useRef<View>(null);
  const bookRef = useRef<EpubBook | null>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const latestPropsRef = useRef(props);
  const tocRef = useRef<ReaderTocItem[]>([]);
  const currentLocatorRef = useRef<BookLocator | null>(props.initialLocator);
  const bookIdRef = useRef(props.book.id);
  const renderedHighlightsRef = useRef<Map<string, { cfi: string; styleKey: string }>>(new Map());
  const lastSpreadRef = useRef<'auto' | 'none' | null>(null);
  const locationsReadyRef = useRef(false);
  const turnSeqRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [renditionVersion, setRenditionVersion] = useState(0);
  const [turnEvent, setTurnEvent] = useState<PageTurnEvent | null>(null);

  const pageTurnMode = effectivePageTurnMode(props.preferences);
  const pageTurnModeRef = useRef(pageTurnMode);
  pageTurnModeRef.current = pageTurnMode;

  if (bookIdRef.current !== props.book.id) {
    bookIdRef.current = props.book.id;
    currentLocatorRef.current = props.initialLocator;
  }
  latestPropsRef.current = props;

  const triggerTurn = useCallback((direction: 'next' | 'prev') => {
    latestPropsRef.current.onSelectionDismiss?.();
    const mode = pageTurnModeRef.current;
    if (mode === 'curl' || mode === 'slide') {
      turnSeqRef.current += 1;
      setTurnEvent({ seq: turnSeqRef.current, direction });
    }
    if (direction === 'next') void renditionRef.current?.next();
    else void renditionRef.current?.prev();
  }, []);

  useImperativeHandle(ref, () => ({
    previous: () => triggerTurn('prev'),
    next: () => triggerTurn('next'),
    goTo: (locator) => {
      const target = initialTarget(locator);
      if (target) {
        latestPropsRef.current.onSelectionDismiss?.();
        void renditionRef.current?.display(target);
      }
    },
    clearSelection: () => {
      const rendition = renditionRef.current;
      if (!rendition) return;
      for (const contents of getRenditionContentsList(rendition)) {
        try { contents.window?.getSelection?.()?.removeAllRanges?.(); } catch { /* ignore */ }
      }
    },
    goToProgress: (ratio) => {
      const rendition = renditionRef.current;
      const book = bookRef.current;
      if (!rendition || !book) return;
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      latestPropsRef.current.onSelectionDismiss?.();
      if (hasGeneratedLocations(book)) {
        const cfi = book.locations.cfiFromPercentage(clamped);
        if (cfi) {
          void rendition.display(cfi);
          return;
        }
      }
      const spineItems = (book.spine as unknown as { spineItems?: EpubSpineSectionLike[] }).spineItems ?? [];
      if (spineItems.length > 0) {
        const idx = Math.min(spineItems.length - 1, Math.max(0, Math.floor(clamped * spineItems.length)));
        const section = spineItems[idx];
        if (section?.href) void rendition.display(section.href);
      }
    },
    search: async (rawQuery) => {
      const query = rawQuery.trim();
      const book = bookRef.current;
      if (!query || !book) return [];
      const current = latestPropsRef.current;
      const sourceFormat = current.book.format === 'epub' ? 'epub' : 'reflow';
      const spineItems = (book.spine as unknown as { spineItems?: EpubSpineSectionLike[] }).spineItems ?? [];
      const matches: ReaderSearchMatch[] = [];
      for (const section of spineItems) {
        if (matches.length >= MAX_SEARCH_RESULTS) break;
        const alreadyLoaded = Boolean(section.document);
        try {
          if (!alreadyLoaded) await section.load(book.load.bind(book));
          const found = section.find(query) ?? [];
          const chapterTitle = titleForHref(tocRef.current, section.href);
          for (const item of found) {
            if (matches.length >= MAX_SEARCH_RESULTS) break;
            const snippet = (item.excerpt ?? '').replace(/\s+/g, ' ').trim();
            if (!item.cfi || !snippet) continue;
            const locator = sourceFormat === 'epub'
              ? createEpubLocator(item.cfi, section.href, chapterTitle, 0)
              : createReflowLocator(item.cfi, section.href, chapterTitle, 0);
            matches.push({
              id: `${section.index}:${item.cfi}`,
              locator,
              chapterTitle,
              snippet,
            });
          }
        } catch {
          // Skip unreadable spine sections and keep searching remaining chapters.
        } finally {
          if (!alreadyLoaded) {
            try { section.unload(); } catch { /* ignore */ }
          }
        }
      }
      return matches;
    },
  }), [triggerTurn]);

  // 生命周期 effect：仅在书籍文件或翻页模式（paginated/scrolled）变化时重建 epub.js 实例
  useEffect(() => {
    let disposed = false;
    let book: EpubBook | null = null;
    let rendition: Rendition | null = null;
    let readySent = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeRaf: number | null = null;
    let lastSize = { width: 0, height: 0 };
    const contentCleanups: Array<() => void> = [];
    let lastWheelAt = 0;

    locationsReadyRef.current = false;
    renderedHighlightsRef.current.clear();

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
        bookRef.current = book;
        const epubBook = book;
        const preferences = current.preferences;
        const palette = current.palette;
        const sourceFormat = current.book.format === 'epub' ? 'epub' : 'reflow';

        const navigation = await epubBook.loaded.navigation;
        if (disposed) return;
        tocRef.current = flattenToc(navigation.toc as NavItem[]);
        latestPropsRef.current.onTocChange(tocRef.current);

        const metadata = (await epubBook.loaded.metadata) as { title?: string; creator?: string };
        if (disposed) return;
        if (metadata.title?.trim() || metadata.creator?.trim()) {
          latestPropsRef.current.onMetadata?.({ title: metadata.title?.trim() || null, author: metadata.creator?.trim() || null });
        }

        const element = containerRef.current as unknown as HTMLElement | null;
        if (!element) throw new Error('阅读区域尚未就绪');
        const initialRect = element.getBoundingClientRect();
        lastSize = { width: Math.round(initialRect.width), height: Math.round(initialRect.height) };
        const spineLength = (epubBook.spine as unknown as { length?: number }).length ?? 0;
        const scrolled = preferences.flow === 'scrolled';
        const initialSpread: 'auto' | 'none' = !scrolled && preferences.spread === 'double' ? 'auto' : 'none';
        lastSpreadRef.current = initialSpread;

        rendition = epubBook.renderTo(element, {
          width: '100%',
          height: '100%',
          flow: scrolled ? 'scrolled' : 'paginated',
          manager: scrolled ? 'continuous' : 'default',
          spread: initialSpread,
          minSpreadWidth: DOUBLE_SPREAD_MIN_WIDTH,
        });
        renditionRef.current = rendition;

        rendition.themes.default(buildEpubRules(preferences, palette));
        rendition.themes.fontSize(`${preferences.fontSize}px`);

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (!rect) return;
            const nextWidth = Math.round(rect.width);
            const nextHeight = Math.round(rect.height);
            if (nextWidth <= 0 || nextHeight <= 0) return;
            if (Math.abs(nextWidth - lastSize.width) <= 1 && Math.abs(nextHeight - lastSize.height) <= 1) return;
            lastSize = { width: nextWidth, height: nextHeight };
            if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
            resizeRaf = requestAnimationFrame(() => {
              resizeRaf = null;
              if (!disposed) {
                renditionRef.current?.resize(nextWidth, nextHeight);
                requestAnimationFrame(() => refreshHighlightPanes(renditionRef.current));
              }
            });
          });
          resizeObserver.observe(element);
        }

        rendition.hooks.content.register((contents: Contents) => {
          const document = contents.document as Document | undefined;
          if (!document) return;
          const onMouseDown = () => {
            latestPropsRef.current.onSelectionDismiss?.();
          };
          const onTap = (event: MouseEvent) => {
            if (contents.window.getSelection()?.toString().trim()) return;
            const target = event.target as Element | null;
            if (target?.closest?.('a, button, input, textarea, [role="button"]')) return;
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
            latestPropsRef.current.onSelectionDismiss?.();
            if (delta > 0) triggerTurn('next');
            else triggerTurn('prev');
          };
          const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f') {
              event.preventDefault();
              latestPropsRef.current.onKeyCommand?.('search');
              return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              latestPropsRef.current.onKeyCommand?.('toggle-chrome');
              return;
            }
            if (event.key.toLowerCase() === 't') {
              event.preventDefault();
              latestPropsRef.current.onKeyCommand?.('toc');
              return;
            }
            if (!scrolled) {
              if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
                event.preventDefault();
                latestPropsRef.current.onKeyCommand?.('prev');
              } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
                event.preventDefault();
                latestPropsRef.current.onKeyCommand?.('next');
              }
            }
          };
          document.addEventListener('mousedown', onMouseDown);
          document.addEventListener('click', onTap);
          document.addEventListener('wheel', onWheel, { passive: false });
          document.addEventListener('keydown', onKeyDown);
          contentCleanups.push(() => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('click', onTap);
            document.removeEventListener('wheel', onWheel);
            document.removeEventListener('keydown', onKeyDown);
          });
        });

        rendition.on('selected', (cfiRange: string, contents: Contents) => {
          const sel = contents.window.getSelection();
          const text = (sel?.toString() ?? '').trim();
          if (!text) return;
          const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
          const normalizedRange = range ? normalizeRangeToTextNodes(range) : null;
          let effectiveCfi = cfiRange;
          if (normalizedRange && range && (range.startContainer.nodeType !== Node.TEXT_NODE || range.endContainer.nodeType !== Node.TEXT_NODE)) {
            try {
              const computed = contents.cfiFromRange(normalizedRange);
              if (computed) effectiveCfi = computed;
            } catch {
              // Fall back to epub.js default CFI range.
            }
          }
          const iframeEl = contents.window.frameElement as HTMLElement | null;
          let anchor: ReaderAnchor | null = null;
          if (range && iframeEl?.getBoundingClientRect) {
            const iframeRect = iframeEl.getBoundingClientRect();
            const rangeRect = (normalizedRange ?? range).getBoundingClientRect();
            if (rangeRect.width > 0 || rangeRect.height > 0) {
              anchor = {
                x: iframeRect.left + rangeRect.left + rangeRect.width / 2,
                y: iframeRect.top + rangeRect.top,
                bottom: iframeRect.top + rangeRect.bottom,
              };
            }
          }
          const context = extractSelectionContext(normalizedRange ?? range);
          const currentLocation = rendition?.currentLocation() as unknown as Location | undefined;
          const href = currentLocation?.start.href ?? null;
          const chapterTitle = titleForHref(tocRef.current, href);
          const progression = currentLocation?.start.percentage ?? 0;
          const locator = sourceFormat === 'epub'
            ? createEpubLocator(effectiveCfi, href, chapterTitle, progression)
            : createReflowLocator(effectiveCfi, href, chapterTitle, progression);
          const selection: ReaderSelection = {
            text,
            locator,
            contextBefore: context.before,
            contextAfter: context.after,
            anchor,
          };
          latestPropsRef.current.onSelection(selection);
        });

        const target = initialTarget(currentLocatorRef.current);
        const initialHref = currentLocatorRef.current && (currentLocatorRef.current.type === 'epub-cfi' || currentLocatorRef.current.type === 'reflow-cfi')
          ? currentLocatorRef.current.href
          : null;
        let suppressPrependUntil = scrolled && target ? Date.now() + 550 : 0;

        rendition.on('relocated', (location: Location) => {
          if (disposed) return;
          latestPropsRef.current.onSelectionDismiss?.();
          const start = location.start;
          if (suppressPrependUntil > 0 && Date.now() < suppressPrependUntil && initialHref && start.href !== initialHref) {
            return;
          }
          if (Date.now() >= suppressPrependUntil) suppressPrependUntil = 0;
          const locProgress = locationsReadyRef.current && hasGeneratedLocations(epubBook) && start.cfi
            ? epubBook.locations.percentageFromCfi(start.cfi)
            : null;
          const rawProgression = typeof locProgress === 'number' && Number.isFinite(locProgress)
            ? Math.max(0, Math.min(1, locProgress))
            : Number.isFinite(start.percentage)
              ? Math.max(0, Math.min(1, start.percentage))
              : null;
          const page = start.displayed?.page ?? 1;
          const totalPages = start.displayed?.total ?? 1;
          const sectionProgression = spineLength > 0 ? (start.index + (totalPages > 1 ? (page - 1) / totalPages : 0)) / spineLength : 0;
          const progression = rawProgression !== null && (rawProgression > 0 || start.index === 0)
            ? rawProgression
            : Math.max(0, Math.min(1, sectionProgression));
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
            pageCount: null,
          };
          latestPropsRef.current.onLocationChange(event);
          notifyReady();
          requestAnimationFrame(() => refreshHighlightPanes(renditionRef.current));
        });

        try {
          await (target ? rendition.display(target) : rendition.display());
        } catch {
          await rendition.display();
        }
        if (disposed) return;
        setRenditionVersion((v) => v + 1);
        notifyReady();
        setLoading(false);

        // 后台生成精细 CFI 定位索引，完成后立即修正当前页精确进度
        void epubBook.locations.generate(1024).then(() => {
          if (disposed) return;
          locationsReadyRef.current = true;
          const loc = currentLocatorRef.current;
          if (!loc || (loc.type !== 'epub-cfi' && loc.type !== 'reflow-cfi') || !loc.cfi) return;
          if (!hasGeneratedLocations(epubBook)) return;
          const refined = epubBook.locations.percentageFromCfi(loc.cfi);
          if (typeof refined !== 'number' || !Number.isFinite(refined)) return;
          const clamped = Math.max(0, Math.min(1, refined));
          if (Math.abs(clamped - loc.progression) < 0.005) return;
          const updatedLocator = sourceFormat === 'epub'
            ? createEpubLocator(loc.cfi, loc.href, loc.chapterTitle, clamped)
            : createReflowLocator(loc.cfi, loc.href, loc.chapterTitle, clamped);
          currentLocatorRef.current = updatedLocator;
          latestPropsRef.current.onLocationChange({
            locator: updatedLocator,
            progression: clamped,
            chapterHref: loc.href,
            chapterTitle: loc.chapterTitle,
            pageCount: null,
          });
        }).catch(() => undefined);
      } catch (cause) {
        if (disposed) return;
        setLoading(false);
        latestPropsRef.current.onError(cause instanceof Error ? cause.message : '桌面阅读器无法打开书籍');
      }
    })();

    return () => {
      disposed = true;
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      resizeObserver?.disconnect();
      renderedHighlightsRef.current.clear();
      for (const cleanup of contentCleanups) cleanup();
      try { rendition?.destroy(); } catch { /* ignore reader cleanup errors */ }
      try { book?.destroy(); } catch { /* ignore reader cleanup errors */ }
      renditionRef.current = null;
      bookRef.current = null;
    };
  }, [props.book.id, props.book.format, props.uri, props.preferences.flow]);

  // 热更新 effect：切换主题、字号、行距、段距、页边距、首行缩进、字体与单双页时原地生效，零闪屏零重载
  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition || renditionVersion === 0) return;
    rendition.themes.default(buildEpubRules(props.preferences, props.palette));
    rendition.themes.fontSize(`${props.preferences.fontSize}px`);

    if (props.preferences.flow !== 'scrolled') {
      const nextSpread: 'auto' | 'none' = props.preferences.spread === 'double' ? 'auto' : 'none';
      if (lastSpreadRef.current !== nextSpread) {
        lastSpreadRef.current = nextSpread;
        rendition.spread(nextSpread, DOUBLE_SPREAD_MIN_WIDTH);
        requestAnimationFrame(() => {
          const el = containerRef.current as unknown as HTMLElement | null;
          if (!el || !renditionRef.current) return;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) renditionRef.current.resize(Math.round(rect.width), Math.round(rect.height));
          requestAnimationFrame(() => refreshHighlightPanes(renditionRef.current));
          setTimeout(() => refreshHighlightPanes(renditionRef.current), 60);
        });
        return;
      }
    }
    requestAnimationFrame(() => refreshHighlightPanes(renditionRef.current));
  }, [
    renditionVersion,
    props.palette.background,
    props.palette.text,
    props.palette.accent,
    props.palette.highlightFill,
    props.preferences.fontSize,
    props.preferences.lineHeight,
    props.preferences.paragraphSpacing,
    props.preferences.firstLineIndent,
    props.preferences.pageMargin,
    props.preferences.fontFamily,
    props.preferences.fontName,
    props.preferences.spread,
    props.preferences.flow,
  ]);

  // 实时书摘高亮同步 effect
  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition || renditionVersion === 0) return;
    const fill = props.palette.highlightFill ?? props.palette.accent;
    const opacity = props.palette.highlightOpacity ?? '0.32';
    const blend = props.palette.highlightBlend ?? 'multiply';
    const styleKey = `${fill}:${opacity}:${blend}`;

    const desired = new Map<string, string>();
    for (const excerpt of props.excerpts) {
      if (excerpt.locationType !== 'epub-cfi' && excerpt.locationType !== 'reflow-cfi') continue;
      const cfi = normalizeExcerptCfi(excerpt.location);
      if (cfi) desired.set(excerpt.id, cfi);
    }

    const rendered = renderedHighlightsRef.current;
    for (const [id, entry] of [...rendered.entries()]) {
      const nextCfi = desired.get(id);
      if (!nextCfi || nextCfi !== entry.cfi || entry.styleKey !== styleKey) {
        try { rendition.annotations.remove(entry.cfi, 'highlight'); } catch { /* ignore */ }
        rendered.delete(id);
      }
    }

    for (const [id, cfi] of desired.entries()) {
      if (rendered.has(id)) continue;
      try {
        rendition.annotations.highlight(
          cfi,
          { excerptId: id },
          (event?: Event) => {
            event?.stopPropagation?.();
            const latestExcerpt = latestPropsRef.current.excerpts.find((item) => item.id === id);
            if (!latestExcerpt) return;
            latestPropsRef.current.onExcerptPress?.(latestExcerpt, anchorFromEvent(event));
          },
          'still-epub-hl',
          {
            fill,
            'fill-opacity': opacity,
            'mix-blend-mode': blend,
            cursor: 'pointer',
          },
        );
        rendered.set(id, { cfi, styleKey });
      } catch {
        // Skip invalid or stale CFIs without breaking remaining highlights.
      }
    }
    requestAnimationFrame(() => refreshHighlightPanes(renditionRef.current));
  }, [
    renditionVersion,
    props.excerpts,
    props.palette.highlightFill,
    props.palette.highlightOpacity,
    props.palette.highlightBlend,
    props.palette.accent,
  ]);

  const showSpineCrease = props.preferences.flow !== 'scrolled' && props.preferences.spread === 'double' && !loading;
  const isNight = props.palette.highlightBlend === 'screen';
  const spineStyle = {
    backgroundImage: isNight
      ? 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.22) 44%, rgba(0,0,0,0.42) 50%, rgba(0,0,0,0.2) 56%, transparent 100%)'
      : 'linear-gradient(to right, transparent 0%, rgba(18,26,22,0.045) 44%, rgba(18,26,22,0.1) 50%, rgba(18,26,22,0.04) 56%, transparent 100%)',
  } as unknown as ViewStyle;

  return (
    <View style={[styles.wrap, { backgroundColor: props.palette.background, paddingTop: props.contentPadding.top, paddingBottom: props.contentPadding.bottom }]}>
      <View ref={containerRef} style={styles.host} />
      {showSpineCrease ? <View style={[styles.spineCrease, spineStyle, { pointerEvents: 'none' }]} /> : null}
      <DesktopPageTurnOverlay
        doubleSpread={showSpineCrease}
        interactiveCorners={pageTurnMode === 'curl' && !loading}
        mode={pageTurnMode}
        onTurn={triggerTurn}
        palette={{
          background: props.palette.background,
          surface: isNight ? '#1E2520' : '#EFEDE6',
          line: isNight ? 'rgba(233,236,230,0.14)' : 'rgba(36,40,36,0.13)',
          accent: props.palette.accent,
          isNight,
        }}
        turnEvent={turnEvent}
      />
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
  const scrollContainerRef = useRef<View>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestPropsRef = useRef(props);
  latestPropsRef.current = props;
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const pageCountRef = useRef(1);
  const readyRef = useRef(false);
  const turnSeqRef = useRef(0);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(props.initialLocator?.type === 'pdf-page' ? props.initialLocator.page : 1);
  const [activeScale, setActiveScale] = useState(props.preferences.pdfScale);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [turnEvent, setTurnEvent] = useState<PageTurnEvent | null>(null);
  const pageNumberRef = useRef(pageNumber);
  pageNumberRef.current = pageNumber;
  const scaleRef = useRef(activeScale);
  scaleRef.current = activeScale;

  const pageTurnMode = effectivePageTurnMode(props.preferences);
  const isScrollMode = pageTurnMode === 'scroll';
  const pageTurnModeRef = useRef(pageTurnMode);
  pageTurnModeRef.current = pageTurnMode;
  const isNight = props.palette.highlightBlend === 'screen';

  const scrollToPdfPage = useCallback((target: number, behavior: ScrollBehavior = 'smooth') => {
    const container = scrollContainerRef.current as unknown as HTMLElement | null;
    if (!container) return;
    const slot = container.querySelector<HTMLElement>(`[data-pdf-page="${target}"]`);
    slot?.scrollIntoView({ behavior, block: 'start' });
  }, []);

  const triggerPdfTurn = useCallback((direction: 'next' | 'prev') => {
    const current = pageNumberRef.current;
    const nextPage = direction === 'next'
      ? Math.min(pageCountRef.current, current + 1)
      : Math.max(1, current - 1);
    if (nextPage === current) return;
    const mode = pageTurnModeRef.current;
    if (mode === 'curl' || mode === 'slide') {
      let snapshotDataUrl: string | null = null;
      if (mode === 'curl' && activeCanvasRef.current) {
        try { snapshotDataUrl = activeCanvasRef.current.toDataURL('image/png'); } catch { snapshotDataUrl = null; }
      }
      turnSeqRef.current += 1;
      setTurnEvent({ seq: turnSeqRef.current, direction, snapshotDataUrl });
    }
    setPageNumber(nextPage);
    if (mode === 'scroll') scrollToPdfPage(nextPage);
  }, [scrollToPdfPage]);

  useEffect(() => {
    setActiveScale(props.preferences.pdfScale);
  }, [props.preferences.pdfScale]);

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
        setPageCount(document.numPages);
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
      pageCount: count,
    });
  }, [pdf, pageNumber]);

  const pdfFilterString = () => {
    const { pdfThemeEnabled, theme } = latestPropsRef.current.preferences;
    return !pdfThemeEnabled
      ? 'none'
      : theme === 'night'
        ? 'invert(0.9) hue-rotate(180deg)'
        : theme === 'warm'
          ? 'sepia(0.18) brightness(0.98)'
          : theme === 'green'
            ? 'sepia(0.12) hue-rotate(60deg) saturate(0.75) brightness(0.99)'
            : 'none';
  };

  // 单页 / 仿真模式渲染
  useEffect(() => {
    if (isScrollMode || !pdf || layout.width <= 0 || layout.height <= 0) return;
    const host = hostRef.current as unknown as HTMLElement | null;
    if (!host) return;
    let disposed = false;
    let renderTask: { cancel(): void; promise: Promise<void> } | null = null;
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.margin = '0 auto';
    canvas.style.borderRadius = '4px';
    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (disposed) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min((layout.width - 48) / baseViewport.width, (layout.height - 24) / baseViewport.height);
        const scale = Math.max(0.2, fitScale * activeScale);
        const viewport = page.getViewport({ scale });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        canvas.style.filter = pdfFilterString();
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建 PDF 画布');
        renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (disposed) return;
        activeCanvasRef.current = canvas;
        host.replaceChildren(canvas);
        if (!readyRef.current) {
          readyRef.current = true;
          latestPropsRef.current.onReady();
        }
      } catch (cause) {
        if (disposed) return;
        if ((cause as { name?: string })?.name === 'RenderingCancelledException') return;
        latestPropsRef.current.onError(cause instanceof Error ? cause.message : 'PDF 页面渲染失败');
      }
    })();
    return () => {
      disposed = true;
      try { renderTask?.cancel(); } catch { /* ignore render cancellation */ }
    };
  }, [isScrollMode, pdf, pageNumber, layout.width, layout.height, activeScale, props.preferences.pdfThemeEnabled, props.preferences.theme]);

  // 上下连续滚动模式渲染（IntersectionObserver 按需懒渲染多页）
  useEffect(() => {
    if (!isScrollMode || !pdf || layout.width <= 0) return;
    const container = scrollContainerRef.current as unknown as HTMLElement | null;
    if (!container) return;
    let disposed = false;
    const renderedKeys = new Map<number, string>();
    const activeTasks = new Map<number, { cancel(): void; promise: Promise<void> }>();
    const renderKey = `${Math.round(layout.width)}:${activeScale}:${props.preferences.pdfThemeEnabled}:${props.preferences.theme}`;

    const renderPageSlot = (pageIndex: number) => {
      if (disposed || renderedKeys.get(pageIndex) === renderKey) return;
      const slot = container.querySelector<HTMLElement>(`[data-pdf-page="${pageIndex}"]`);
      if (!slot) return;
      renderedKeys.set(pageIndex, renderKey);
      void (async () => {
        try {
          const page = await pdf.getPage(pageIndex);
          if (disposed) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const targetWidth = Math.max(240, Math.min(layout.width - 48, 960));
          const scale = Math.max(0.2, (targetWidth / baseViewport.width) * activeScale);
          const viewport = page.getViewport({ scale });
          const ratio = window.devicePixelRatio || 1;
          const canvas = document.createElement('canvas');
          canvas.style.display = 'block';
          canvas.style.borderRadius = '6px';
          canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
          canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.style.filter = pdfFilterString();
          slot.style.width = `${Math.floor(viewport.width)}px`;
          slot.style.minHeight = `${Math.floor(viewport.height)}px`;
          const context = canvas.getContext('2d');
          if (!context) return;
          const task = page.render({
            canvas,
            canvasContext: context,
            viewport,
            transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
          });
          activeTasks.set(pageIndex, task);
          await task.promise;
          activeTasks.delete(pageIndex);
          if (disposed) return;
          slot.replaceChildren(canvas);
          if (!readyRef.current) {
            readyRef.current = true;
            latestPropsRef.current.onReady();
          }
        } catch (cause) {
          activeTasks.delete(pageIndex);
          if ((cause as { name?: string })?.name === 'RenderingCancelledException') return;
        }
      })();
    };

    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const pageIndex = Number((entry.target as HTMLElement).dataset.pdfPage);
            if (Number.isInteger(pageIndex) && pageIndex >= 1) renderPageSlot(pageIndex);
          }
        }, { root: container, rootMargin: '500px 0px' })
      : null;

    const slots = container.querySelectorAll<HTMLElement>('[data-pdf-page]');
    slots.forEach((slot) => observer?.observe(slot));
    renderPageSlot(Math.max(1, pageNumberRef.current));
    if (pageNumberRef.current + 1 <= pdf.numPages) renderPageSlot(pageNumberRef.current + 1);
    if (pageNumberRef.current - 1 >= 1) renderPageSlot(pageNumberRef.current - 1);

    requestAnimationFrame(() => scrollToPdfPage(pageNumberRef.current, 'auto'));

    let scrollRaf: number | null = null;
    const onScroll = () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        if (disposed) return;
        const containerRect = container.getBoundingClientRect();
        const midY = containerRect.top + containerRect.height * 0.42;
        let closestPage = pageNumberRef.current;
        let closestDist = Number.POSITIVE_INFINITY;
        slots.forEach((slot) => {
          const rect = slot.getBoundingClientRect();
          const dist = Math.abs((rect.top + rect.bottom) / 2 - midY);
          if (dist < closestDist) {
            closestDist = dist;
            closestPage = Number(slot.dataset.pdfPage) || closestPage;
          }
        });
        if (closestPage !== pageNumberRef.current) setPageNumber(closestPage);
      });
    };
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.('button, a, input, textarea')) return;
      latestPropsRef.current.onSingleTap();
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    container.addEventListener('click', onClick);

    return () => {
      disposed = true;
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
      observer?.disconnect();
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('click', onClick);
      for (const task of activeTasks.values()) {
        try { task.cancel(); } catch { /* ignore */ }
      }
      activeTasks.clear();
    };
  }, [isScrollMode, pdf, pageCount, layout.width, activeScale, props.preferences.pdfThemeEnabled, props.preferences.theme, scrollToPdfPage]);

  useEffect(() => {
    if (isScrollMode) return;
    const host = hostRef.current as unknown as HTMLElement | null;
    if (!pdf || !host) return;
    let lastWheelAt = 0;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 4) return;
      if (scaleRef.current > 1.02) {
        const atTop = host.scrollTop <= 1;
        const atBottom = host.scrollTop + host.clientHeight >= host.scrollHeight - 1;
        if ((event.deltaY < 0 && !atTop) || (event.deltaY > 0 && !atBottom)) return;
      }
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelAt < 260) return;
      lastWheelAt = now;
      if (event.deltaY > 0) triggerPdfTurn('next');
      else triggerPdfTurn('prev');
    };
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.('button, a, input, textarea')) return;
      latestPropsRef.current.onSingleTap();
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('click', onClick);
    return () => {
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('click', onClick);
    };
  }, [isScrollMode, pdf, triggerPdfTurn]);

  useImperativeHandle(ref, () => ({
    previous: () => triggerPdfTurn('prev'),
    next: () => triggerPdfTurn('next'),
    goTo: (locator) => {
      if (locator.type === 'pdf-page') {
        const clamped = Math.max(1, Math.min(pageCountRef.current, locator.page));
        setPageNumber(clamped);
        if (pageTurnModeRef.current === 'scroll') scrollToPdfPage(clamped);
      }
    },
    setZoom: (scale) => setActiveScale(Math.min(5, Math.max(1, scale))),
    goToProgress: (ratio) => {
      const count = pageCountRef.current;
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      const target = Math.max(1, Math.min(count, Math.round(1 + clamped * (count - 1))));
      setPageNumber(target);
      if (pageTurnModeRef.current === 'scroll') scrollToPdfPage(target);
    },
    search: async (rawQuery) => {
      const query = rawQuery.trim().toLocaleLowerCase();
      const doc = pdfRef.current;
      if (!query || !doc) return [];
      const matches: ReaderSearchMatch[] = [];
      for (let pageIndex = 1; pageIndex <= doc.numPages; pageIndex += 1) {
        if (matches.length >= MAX_SEARCH_RESULTS) break;
        try {
          const page = await doc.getPage(pageIndex);
          const content = await page.getTextContent();
          const fullText = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ');
          const lower = fullText.toLocaleLowerCase();
          let from = 0;
          while (matches.length < MAX_SEARCH_RESULTS) {
            const idx = lower.indexOf(query, from);
            if (idx < 0) break;
            const start = Math.max(0, idx - 32);
            const end = Math.min(fullText.length, idx + query.length + 48);
            const snippet = `${start > 0 ? '…' : ''}${fullText.slice(start, end)}${end < fullText.length ? '…' : ''}`;
            matches.push({
              id: `pdf:${pageIndex}:${idx}`,
              locator: createPdfLocator(pageIndex, doc.numPages),
              chapterTitle: `第 ${pageIndex} 页`,
              snippet,
            });
            from = idx + Math.max(1, query.length);
          }
        } catch {
          // Skip unreadable PDF pages.
        }
      }
      return matches;
    },
  }), [scrollToPdfPage, triggerPdfTurn]);

  return (
    <View
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setLayout((current) => (current.width === width && current.height === height ? current : { width, height }));
      }}
      style={[styles.wrap, { backgroundColor: props.palette.background, paddingTop: props.contentPadding.top, paddingBottom: props.contentPadding.bottom }]}
    >
      {isScrollMode ? (
        <View
          ref={scrollContainerRef}
          testID="desktop-pdf-scroll-container"
          style={styles.pdfScrollHost}
        >
          {Array.from({ length: pageCount }, (_, index) => {
            const pageIndex = index + 1;
            return (
              <View
                key={pageIndex}
                {...({ dataSet: { pdfPage: String(pageIndex) } } as object)}
                style={[
                  styles.pdfScrollSlot,
                  {
                    backgroundColor: isNight ? '#1B201D' : '#FFFFFF',
                    boxShadow: isNight ? '0 10px 28px rgba(0,0,0,0.48)' : '0 8px 24px rgba(18,26,22,0.1)',
                  } as unknown as ViewStyle,
                ]}
              />
            );
          })}
        </View>
      ) : (
        <View ref={hostRef} style={styles.pdfHost} />
      )}

      {!isScrollMode ? (
        <DesktopPageTurnOverlay
          doubleSpread={false}
          interactiveCorners={pageTurnMode === 'curl' && !loading}
          mode={pageTurnMode}
          onTurn={triggerPdfTurn}
          palette={{
            background: props.palette.background,
            surface: isNight ? '#1E2520' : '#EFEDE6',
            line: isNight ? 'rgba(233,236,230,0.14)' : 'rgba(36,40,36,0.13)',
            accent: props.palette.accent,
            isNight,
          }}
          turnEvent={turnEvent}
        />
      ) : null}

      {loading ? (
        <View style={[[StyleSheet.absoluteFill, styles.loading, { backgroundColor: props.palette.background }], { pointerEvents: 'none' }]}>
          <ActivityIndicator color={props.palette.muted} />
          <Text style={[styles.loadingText, { color: props.palette.muted }]}>正在打开 PDF</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, minHeight: 0, position: 'relative' },
  host: { flex: 1, minHeight: 0, width: '100%' },
  spineCrease: { position: 'absolute', top: 0, bottom: 0, left: '50%', width: 40, marginLeft: -20, zIndex: 4 },
  pdfHost: { flex: 1, minHeight: 0, width: '100%', overflow: 'scroll' },
  pdfScrollHost: { flex: 1, minHeight: 0, width: '100%', overflow: 'scroll', alignItems: 'center', paddingVertical: 16, gap: 18 },
  pdfScrollSlot: { minHeight: 420, minWidth: 320, borderRadius: 6, overflow: 'hidden', flexShrink: 0 },
  loading: { alignItems: 'center', justifyContent: 'center', gap: 8 },
  loadingText: { fontSize: 12 },
});
