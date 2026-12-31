import type { Book, BookExcerpt, BookFormat, BookParseStatus, ReaderPageTurnMode, ReaderTocItem, ReadingPreferences } from '@still-alive/types';

export type BookLocator =
  | { type: 'epub-cfi'; cfi: string; href: string | null; chapterTitle: string | null; progression: number }
  | { type: 'reflow-cfi'; cfi: string; href: string | null; chapterTitle: string | null; progression: number }
  | { type: 'pdf-page'; page: number; pageCount: number | null }
  | { type: 'manual'; location: string | null; chapterTitle: string | null };

export interface ReaderCapabilities {
  reflow: boolean;
  toc: boolean;
  selection: boolean;
  highlights: boolean;
  fontSize: boolean;
  lineHeight: boolean;
  flow: boolean;
  pageJump: boolean;
  zoom: boolean;
}

export interface ReaderAnchor {
  x: number;
  y: number;
  bottom: number;
}

export interface ReaderSearchMatch {
  id: string;
  locator: BookLocator;
  chapterTitle: string | null;
  snippet: string;
}

export interface ReaderSelection {
  text: string;
  locator: BookLocator;
  contextBefore: string | null;
  contextAfter: string | null;
  anchor?: ReaderAnchor | null;
}

export interface ReaderLocationEvent {
  locator: BookLocator;
  progression: number;
  chapterHref: string | null;
  chapterTitle: string | null;
  pageCount: number | null;
}

export interface ReaderSurfaceHandle {
  previous(): void;
  next(): void;
  goTo(locator: BookLocator): void;
  setZoom?(scale: number): void;
  clearSelection?(): void;
  goToProgress?(ratio: number): void;
  search?(query: string): Promise<ReaderSearchMatch[]>;
}

export interface BookReaderAdapter {
  readonly format: BookFormat;
  readonly engineVersion: string;
  readonly capabilities: ReaderCapabilities;
  canOpen(book: Book): boolean;
}

export interface ReaderCapability {
  status: BookParseStatus;
  message: string | null;
}

export function detectReaderCapability(book: Book): ReaderCapability {
  if (book.parseStatus !== 'ready') return { status: book.parseStatus, message: book.parseMessage };
  if (['pdf', 'epub', 'mobi', 'txt', 'html', 'fb2'].includes(book.format)) return { status: 'ready', message: null };
  return { status: 'unsupported', message: '当前设备阅读适配器未启用该格式，原始文件仍保留在书架。' };
}

const EPUB_CAPABILITIES: ReaderCapabilities = { reflow: true, toc: true, selection: true, highlights: true, fontSize: true, lineHeight: true, flow: true, pageJump: false, zoom: false };
const PDF_CAPABILITIES: ReaderCapabilities = { reflow: false, toc: true, selection: true, highlights: false, fontSize: false, lineHeight: false, flow: false, pageJump: true, zoom: true };
const UNSUPPORTED_CAPABILITIES: ReaderCapabilities = { reflow: false, toc: false, selection: false, highlights: false, fontSize: false, lineHeight: false, flow: false, pageJump: false, zoom: false };

const ADAPTERS: Record<BookFormat, BookReaderAdapter> = {
  epub: { format: 'epub', engineVersion: 'epubjs-react-native@1.4.7', capabilities: EPUB_CAPABILITIES, canOpen: (book) => book.format === 'epub' && book.parseStatus === 'ready' },
  pdf: { format: 'pdf', engineVersion: 'react-native-pdf@7.0.5', capabilities: PDF_CAPABILITIES, canOpen: (book) => book.format === 'pdf' && book.parseStatus === 'ready' },
  mobi: { format: 'mobi', engineVersion: 'rebook@0.8.0 + epubjs-react-native@1.4.7', capabilities: EPUB_CAPABILITIES, canOpen: (book) => book.format === 'mobi' && book.parseStatus === 'ready' },
  txt: { format: 'txt', engineVersion: 'local-text-normalizer@1 + epubjs-react-native@1.4.7', capabilities: EPUB_CAPABILITIES, canOpen: (book) => book.format === 'txt' && book.parseStatus === 'ready' },
  html: { format: 'html', engineVersion: 'local-html-normalizer@1 + epubjs-react-native@1.4.7', capabilities: EPUB_CAPABILITIES, canOpen: (book) => book.format === 'html' && book.parseStatus === 'ready' },
  fb2: { format: 'fb2', engineVersion: 'rebook@0.8.0 + epubjs-react-native@1.4.7', capabilities: EPUB_CAPABILITIES, canOpen: (book) => book.format === 'fb2' && book.parseStatus === 'ready' },
  azw: { format: 'azw', engineVersion: 'archive-only', capabilities: UNSUPPORTED_CAPABILITIES, canOpen: () => false },
  azw3: { format: 'azw3', engineVersion: 'archive-only', capabilities: UNSUPPORTED_CAPABILITIES, canOpen: () => false },
};

export class ReaderSessionController {
  readonly adapter: BookReaderAdapter;
  readonly initialLocator: BookLocator | null;

  constructor(readonly book: Book) {
    this.adapter = ADAPTERS[book.format];
    this.initialLocator = locatorFromBook(book);
  }

  get capabilities(): ReaderCapabilities {
    return this.adapter.capabilities;
  }

  get toc(): ReaderTocItem[] {
    return this.book.chapterCache ?? [];
  }

  applyLocation(event: ReaderLocationEvent): Book {
    return {
      ...this.book,
      progress: clamp(event.progression, 0, 1),
      lastReadAt: new Date().toISOString(),
      location: serializeBookLocator(event.locator),
      locationType: event.locator.type,
      chapterHref: event.chapterHref,
      chapterTitle: event.chapterTitle,
      engineVersion: this.adapter.engineVersion,
      pageCount: event.pageCount,
      updatedAt: new Date().toISOString(),
    };
  }
}

export const DEFAULT_READING_PREFERENCES: ReadingPreferences = {
  theme: 'paper',
  showStatusBar: false,
  fontSize: 20,
  lineHeight: 1.8,
  paragraphSpacing: 0.3,
  firstLineIndent: true,
  pageMargin: 22,
  fontFamily: 'serif',
  fontName: null,
  flow: 'paginated',
  spread: 'single',
  pageTurnMode: 'slide',
  pdfScale: 1,
  pdfHorizontal: false,
  pdfThemeEnabled: true,
};

export function effectivePageTurnMode(preferences: Pick<ReadingPreferences, 'flow' | 'pageTurnMode'>): ReaderPageTurnMode {
  if (preferences.pageTurnMode === 'curl' || preferences.pageTurnMode === 'slide' || preferences.pageTurnMode === 'scroll') {
    return preferences.pageTurnMode;
  }
  return preferences.flow === 'scrolled' ? 'scroll' : 'slide';
}

export function applyPageTurnMode(preferences: ReadingPreferences, mode: ReaderPageTurnMode): ReadingPreferences {
  return {
    ...preferences,
    pageTurnMode: mode,
    flow: mode === 'scroll' ? 'scrolled' : 'paginated',
    pdfHorizontal: mode !== 'scroll',
  };
}

export function readingPreferencesForBook(json: string, bookId: string): ReadingPreferences {
  try {
    const all: unknown = JSON.parse(json);
    if (!all || typeof all !== 'object' || Array.isArray(all)) return DEFAULT_READING_PREFERENCES;
    const store = all as Record<string, unknown>;
    return sanitizePreferences(store[bookId] ?? store.__default__);
  } catch {
    return DEFAULT_READING_PREFERENCES;
  }
}

export function updateReadingPreferencesJson(json: string, bookId: string, preferences: ReadingPreferences): string {
  let all: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) all = parsed as Record<string, unknown>;
  } catch {
    // Invalid legacy preference data is replaced with a valid store.
  }
  return JSON.stringify({ ...all, [bookId]: sanitizePreferences(preferences) });
}

export function updateDefaultReadingPreferencesJson(json: string, preferences: ReadingPreferences): string {
  let all: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) all = parsed as Record<string, unknown>;
  } catch {
    // Invalid legacy preference data is replaced with a valid store.
  }
  return JSON.stringify({ ...all, __default__: sanitizePreferences(preferences) });
}

export function createPdfLocator(page: number, pageCount: number | null = null): BookLocator {
  return { type: 'pdf-page', page: normalizePage(page), pageCount: pageCount && pageCount > 0 ? Math.floor(pageCount) : null };
}

export function createEpubLocator(cfi: string, href: string | null, chapterTitle: string | null, progression: number): BookLocator {
  return { type: 'epub-cfi', cfi, href, chapterTitle, progression: clamp(progression, 0, 1) };
}

export function createReflowLocator(cfi: string, href: string | null, chapterTitle: string | null, progression: number): BookLocator {
  return { type: 'reflow-cfi', cfi, href, chapterTitle, progression: clamp(progression, 0, 1) };
}

export function serializeBookLocator(locator: BookLocator): string | null {
  if (locator.type === 'pdf-page') return `pdf:${normalizePage(locator.page)}`;
  if (locator.type === 'epub-cfi') return locator.cfi || locator.href;
  if (locator.type === 'reflow-cfi') return locator.cfi ? `reflow:${locator.cfi}` : locator.href ? `reflow-href:${locator.href}` : null;
  return locator.location;
}

export function locatorFromBook(book: Pick<Book, 'format' | 'location' | 'locationType' | 'chapterHref' | 'chapterTitle' | 'progress' | 'pageCount'>): BookLocator | null {
  if (!book.location && !book.chapterHref) return book.format === 'pdf' ? createPdfLocator(1, book.pageCount ?? null) : null;
  if (book.locationType === 'epub-cfi' || book.format === 'epub') {
    const cfi = book.location?.startsWith('epubcfi(') ? book.location : '';
    if (cfi || book.chapterHref) return createEpubLocator(cfi, book.chapterHref ?? null, book.chapterTitle ?? null, book.progress);
  }
  if (book.locationType === 'pdf-page' || book.format === 'pdf') return createPdfLocator(pageFromBookLocation(book.location), book.pageCount ?? null);
  if (book.locationType === 'reflow-cfi' || ['mobi', 'txt', 'html', 'fb2'].includes(book.format)) {
    const cfi = book.location?.startsWith('reflow:') ? book.location.slice('reflow:'.length) : '';
    const href = book.location?.startsWith('reflow-href:') ? book.location.slice('reflow-href:'.length) : book.chapterHref ?? null;
    if (cfi || href) return createReflowLocator(cfi, href, book.chapterTitle ?? null, book.progress);
  }
  return { type: 'manual', location: book.location, chapterTitle: book.chapterTitle ?? null };
}

export function locatorFromExcerpt(excerpt: Pick<BookExcerpt, 'location' | 'locationType' | 'chapterTitle'>): BookLocator | null {
  const location = excerpt.location?.trim() ?? '';
  if (!location) return null;
  const chapterTitle = excerpt.chapterTitle ?? null;
  if (excerpt.locationType === 'pdf-page' || /^(?:pdf|page):\d+$/.test(location)) return createPdfLocator(pageFromBookLocation(location));
  if (excerpt.locationType === 'reflow-cfi' || location.startsWith('reflow:') || location.startsWith('reflow-href:')) {
    if (location.startsWith('reflow-href:')) return createReflowLocator('', location.slice('reflow-href:'.length), chapterTitle, 0);
    return createReflowLocator(location.replace(/^reflow:/, ''), null, chapterTitle, 0);
  }
  if (excerpt.locationType === 'epub-cfi' || location.startsWith('epubcfi(')) {
    return location.startsWith('epubcfi(') ? createEpubLocator(location, null, chapterTitle, 0) : createEpubLocator('', location, chapterTitle, 0);
  }
  return null;
}

export function createBookLocation(page: number): string {
  return serializeBookLocator(createPdfLocator(page)) ?? 'pdf:1';
}

export function pageFromBookLocation(location: string | null): number {
  const page = Number(location?.match(/^(?:page|pdf):(\d+)$/)?.[1] ?? 1);
  return normalizePage(page);
}

function sanitizePreferences(value: unknown): ReadingPreferences {
  const candidate = value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<ReadingPreferences> : {};
  const explicitMode = candidate.pageTurnMode === 'curl' || candidate.pageTurnMode === 'slide' || candidate.pageTurnMode === 'scroll'
    ? candidate.pageTurnMode
    : null;
  const pageTurnMode: ReaderPageTurnMode = explicitMode ?? (candidate.flow === 'scrolled' ? 'scroll' : 'slide');
  return {
    theme: candidate.theme === 'warm' || candidate.theme === 'green' || candidate.theme === 'night' ? candidate.theme : 'paper',
    showStatusBar: candidate.showStatusBar === true,
    fontSize: clampNumber(candidate.fontSize, 14, 32, DEFAULT_READING_PREFERENCES.fontSize),
    lineHeight: clampNumber(candidate.lineHeight, 1.3, 2.4, DEFAULT_READING_PREFERENCES.lineHeight),
    paragraphSpacing: clampNumber(candidate.paragraphSpacing, 0, 1.5, DEFAULT_READING_PREFERENCES.paragraphSpacing),
    firstLineIndent: candidate.firstLineIndent !== false,
    pageMargin: clampNumber(candidate.pageMargin, 12, 44, DEFAULT_READING_PREFERENCES.pageMargin),
    fontFamily: candidate.fontFamily === 'sans' ? 'sans' : 'serif',
    fontName: sanitizeFontName(candidate.fontName),
    flow: pageTurnMode === 'scroll' ? 'scrolled' : 'paginated',
    spread: candidate.spread === 'double' ? 'double' : 'single',
    pageTurnMode,
    pdfScale: clampNumber(candidate.pdfScale, 1, 5, DEFAULT_READING_PREFERENCES.pdfScale),
    pdfHorizontal: explicitMode ? explicitMode !== 'scroll' : candidate.pdfHorizontal === true,
    pdfThemeEnabled: candidate.pdfThemeEnabled !== false,
  };
}

function sanitizeFontName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 128);
  return name || null;
}

function normalizePage(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, minimum, maximum) : fallback;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
