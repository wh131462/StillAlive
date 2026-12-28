export type FileVisualCategory =
  | 'pdf'
  | 'word'
  | 'excel'
  | 'ppt'
  | 'image'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'html'
  | 'json'
  | 'code'
  | 'archive'
  | 'book'
  | 'backup'
  | 'text'
  | 'generic';

export interface FileTypeVisual {
  category: FileVisualCategory;
  badge: string;
  primary: string;
  primaryDeep: string;
  surface: string;
  fold: string;
  badgeText: string;
}

interface PaletteSpec {
  primary: string;
  primaryDeep: string;
  surface: string;
  fold: string;
  badgeText: string;
}

const PALETTES: Record<FileVisualCategory, PaletteSpec> = {
  pdf: { primary: '#E5534B', primaryDeep: '#C63A32', surface: '#FDECEB', fold: '#F5B7B1', badgeText: '#FFFFFF' },
  word: { primary: '#3B7DDD', primaryDeep: '#255EB8', surface: '#EBF3FD', fold: '#B5D0F6', badgeText: '#FFFFFF' },
  excel: { primary: '#2B9B67', primaryDeep: '#1D784E', surface: '#E8F7EF', fold: '#A8DFC4', badgeText: '#FFFFFF' },
  ppt: { primary: '#E8743B', primaryDeep: '#C95822', surface: '#FDF0E8', fold: '#F7C6AD', badgeText: '#FFFFFF' },
  image: { primary: '#1FA3A8', primaryDeep: '#157C82', surface: '#E6F7F8', fold: '#A5DFE1', badgeText: '#FFFFFF' },
  video: { primary: '#6D5BD0', primaryDeep: '#5140B0', surface: '#F0EDFC', fold: '#C7BEF2', badgeText: '#FFFFFF' },
  audio: { primary: '#D94E7A', primaryDeep: '#B83660', surface: '#FDECF2', fold: '#F2B6CA', badgeText: '#FFFFFF' },
  markdown: { primary: '#3E5875', primaryDeep: '#2B3F56', surface: '#ECF1F6', fold: '#B8C7D8', badgeText: '#FFFFFF' },
  html: { primary: '#DE6A3A', primaryDeep: '#BC4E23', surface: '#FCF0EA', fold: '#F2C2AC', badgeText: '#FFFFFF' },
  json: { primary: '#D4962A', primaryDeep: '#B37918', surface: '#FCF6E6', fold: '#EED59D', badgeText: '#FFFFFF' },
  code: { primary: '#4B6CE6', primaryDeep: '#3451C2', surface: '#EDF1FD', fold: '#BAC8F7', badgeText: '#FFFFFF' },
  archive: { primary: '#B9823C', primaryDeep: '#946326', surface: '#F9F2E8', fold: '#E2C8A5', badgeText: '#FFFFFF' },
  book: { primary: '#2A7F5F', primaryDeep: '#1E5C45', surface: '#E6F4EE', fold: '#ACD7C5', badgeText: '#FFFFFF' },
  backup: { primary: '#1E5C45', primaryDeep: '#154231', surface: '#E6F2EC', fold: '#A9CDBF', badgeText: '#F5D68A' },
  text: { primary: '#61707B', primaryDeep: '#495660', surface: '#EFF2F4', fold: '#C3CDD4', badgeText: '#FFFFFF' },
  generic: { primary: '#7D766E', primaryDeep: '#615B54', surface: '#F2F0EC', fold: '#D4CFC7', badgeText: '#FFFFFF' },
};

const WORD_EXTS = new Set(['doc', 'docx', 'rtf', 'odt', 'pages']);
const EXCEL_EXTS = new Set(['xls', 'xlsx', 'csv', 'tsv', 'numbers', 'ods']);
const PPT_EXTS = new Set(['ppt', 'pptx', 'key', 'odp']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'svg', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'wma']);
const MARKDOWN_EXTS = new Set(['md', 'markdown', 'mdx']);
const HTML_EXTS = new Set(['html', 'htm', 'xhtml']);
const JSON_EXTS = new Set(['json', 'geojson', 'jsonl', 'yaml', 'yml', 'toml', 'xml']);
const CODE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift',
  'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'php', 'css', 'scss', 'less', 'sql', 'sh', 'zsh',
  'bash', 'graphql', 'gradle',
]);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'dmg', 'iso']);
const BOOK_EXTS = new Set(['epub', 'mobi', 'azw', 'azw3', 'fb2', 'djvu']);
const TEXT_EXTS = new Set(['txt', 'log', 'ini', 'conf', 'cfg', 'env', 'properties']);

function extractFileName(value: string | null | undefined): string {
  if (!value) return '';
  const cleaned = value.split(/[?#]/)[0] ?? '';
  return cleaned.replace(/\\/g, '/').split('/').pop() ?? cleaned;
}

function extractExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return '';
  const ext = fileName.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
}

function normalizeMime(mimeType: string | null | undefined): string {
  return (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function compactBadge(ext: string, fallback: string): string {
  if (!ext) return fallback;
  const upper = ext.toUpperCase();
  if (upper === 'JPEG') return 'JPG';
  if (upper === 'MARKDOWN') return 'MD';
  if (upper === 'GEOJSON' || upper === 'JSONL') return 'JSON';
  if (upper === 'JAVASCRIPT') return 'JS';
  if (upper === 'TYPESCRIPT') return 'TS';
  if (upper === 'YAML') return 'YML';
  if (upper.length <= 4) return upper;
  return fallback;
}

function makeVisual(category: FileVisualCategory, badge: string): FileTypeVisual {
  const palette = PALETTES[category];
  return {
    category,
    badge,
    primary: palette.primary,
    primaryDeep: palette.primaryDeep,
    surface: palette.surface,
    fold: palette.fold,
    badgeText: palette.badgeText,
  };
}

export function classifyFileTypeVisual(
  fileName?: string | null,
  mimeType?: string | null,
): FileTypeVisual {
  const baseName = extractFileName(fileName);
  const ext = extractExtension(baseName);
  const mime = normalizeMime(mimeType);

  if (/^still-alive-.*\.zip$/i.test(baseName)) {
    return makeVisual('backup', 'BAK');
  }

  if (ext === 'pdf' || mime === 'application/pdf') {
    return makeVisual('pdf', 'PDF');
  }
  if (
    WORD_EXTS.has(ext) ||
    mime === 'application/msword' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/rtf' ||
    mime === 'application/vnd.oasis.opendocument.text'
  ) {
    return makeVisual('word', compactBadge(ext, 'DOC'));
  }
  if (
    EXCEL_EXTS.has(ext) ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return makeVisual('excel', compactBadge(ext, 'XLS'));
  }
  if (
    PPT_EXTS.has(ext) ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.oasis.opendocument.presentation'
  ) {
    return makeVisual('ppt', compactBadge(ext, 'PPT'));
  }
  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) {
    return makeVisual('image', compactBadge(ext, 'IMG'));
  }
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) {
    return makeVisual('video', compactBadge(ext, 'VID'));
  }
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
    return makeVisual('audio', compactBadge(ext, 'AUD'));
  }
  if (MARKDOWN_EXTS.has(ext) || mime === 'text/markdown' || mime === 'text/x-markdown') {
    return makeVisual('markdown', 'MD');
  }
  if (HTML_EXTS.has(ext) || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return makeVisual('html', 'HTML');
  }
  if (
    JSON_EXTS.has(ext) ||
    mime === 'application/json' ||
    mime.endsWith('+json') ||
    mime === 'application/xml' ||
    mime === 'text/xml' ||
    mime === 'application/x-yaml' ||
    mime === 'application/yaml' ||
    mime === 'application/toml'
  ) {
    const badge = ext === 'yaml' || ext === 'yml'
      ? 'YAML'
      : ext === 'toml'
        ? 'TOML'
        : ext === 'xml' || mime === 'application/xml' || mime === 'text/xml'
          ? 'XML'
          : 'JSON';
    return makeVisual('json', badge);
  }
  if (
    CODE_EXTS.has(ext) ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/typescript'
  ) {
    return makeVisual('code', compactBadge(ext, 'CODE'));
  }
  if (
    ARCHIVE_EXTS.has(ext) ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/vnd.rar' ||
    mime === 'application/x-7z-compressed' ||
    mime === 'application/gzip' ||
    mime === 'application/x-tar' ||
    mime === 'application/x-apple-diskimage'
  ) {
    return makeVisual('archive', compactBadge(ext, 'ZIP'));
  }
  if (
    BOOK_EXTS.has(ext) ||
    mime === 'application/epub+zip' ||
    mime === 'application/x-mobipocket-ebook' ||
    mime === 'application/vnd.amazon.ebook'
  ) {
    return makeVisual('book', compactBadge(ext, 'BOOK'));
  }
  if (TEXT_EXTS.has(ext) || mime.startsWith('text/')) {
    return makeVisual('text', compactBadge(ext, 'TXT'));
  }

  return makeVisual('generic', ext && ext.length <= 4 ? ext.toUpperCase() : 'FILE');
}
