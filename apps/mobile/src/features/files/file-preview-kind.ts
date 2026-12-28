export type PreviewKind =
  | 'image'
  | 'video'
  | 'pdf'
  | 'audio'
  | 'docx'
  | 'doc'
  | 'xlsx'
  | 'pptx'
  | 'ppt'
  | 'msg'
  | 'epub'
  | 'mobi'
  | 'markdown'
  | 'html'
  | 'json'
  | 'csv'
  | 'xml'
  | 'subtitle'
  | 'zip'
  | 'font'
  | 'cad'
  | 'text'
  | 'unsupported';

export type PreviewThemeId = 'moss' | 'sand' | 'midnight';

export interface PreviewFileDescriptor {
  name: string;
  type: string;
  url?: string;
}

const CAD_EXTENSIONS = new Set(['.dxf', '.stl', '.obj', '.gltf', '.glb']);

const NATIVE_IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.bmp',
]);

const DOM_IMAGE_EXTENSIONS = new Set([
  '.svg', '.ico', '.avif', '.tif', '.tiff', '.psd',
  '.jp2', '.jpx', '.j2k',
  '.cr2', '.nef', '.arw', '.dng', '.raf', '.orf', '.rw2',
]);

const DOM_IMAGE_MIME_TYPES = new Set([
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/avif',
  'image/tiff',
  'image/vnd.adobe.photoshop',
  'image/x-photoshop',
  'image/jp2',
  'image/jpx',
]);

const IMAGE_EXTENSIONS = new Set([
  ...NATIVE_IMAGE_EXTENSIONS,
  ...DOM_IMAGE_EXTENSIONS,
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.3gp', '.ogv', '.flv',
]);

const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.oga', '.opus', '.wma', '.caf',
]);

const MOBI_EXTENSIONS = new Set(['.mobi', '.azw', '.azw3', '.kf8']);
const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.lrc', '.elrc', '.ass', '.ssa', '.ttml', '.dfxp']);
const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.woff', '.woff2']);
const TS_SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.cts', '.mts']);
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdx']);
const HTML_EXTENSIONS = new Set(['.html', '.htm', '.xhtml']);
const JSON_EXTENSIONS = new Set(['.json', '.jsonc', '.geojson', '.jsonl']);
const CSV_EXTENSIONS = new Set(['.csv', '.tsv']);

const TEXT_EXTENSIONS = new Set([
  '.txt', '.log', '.lock', '.ini', '.conf', '.cfg', '.env', '.yaml', '.yml', '.toml',
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.cts', '.mts',
  '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
  '.py', '.rb', '.go', '.mod', '.rs', '.java', '.kt', '.scala', '.swift', '.dart', '.lua', '.vim',
  '.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.php',
  '.sh', '.zsh', '.bash', '.ps1', '.bat', '.cmd',
  '.sql', '.graphql', '.gql', '.proto', '.prisma',
  '.tf', '.tfvars', '.properties', '.gradle', '.diff', '.patch', '.tex', '.map',
]);

const KNOWN_TEXT_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'cmakelists.txt',
  'license',
  'licence',
  'readme',
  'changelog',
  'contributing',
  'authors',
  'gemfile',
  'rakefile',
  'podfile',
  'procfile',
  'vagrantfile',
  'brewfile',
  'justfile',
  'jenkinsfile',
  'codeowners',
]);

function extractBaseName(value: string | undefined): string {
  if (!value) return '';
  const cleaned = value.split(/[?#]/)[0] ?? '';
  return cleaned.split(/[\\/]/).pop() ?? cleaned;
}

function extractExtension(value: string | undefined): string {
  const base = extractBaseName(value).toLowerCase();
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  const ext = base.slice(dot);
  return /^\.[a-z0-9]{1,12}$/.test(ext) ? ext : '';
}

function normalizeMime(mimeType: string | undefined): string {
  return (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

export function classifyPreviewFile(file: PreviewFileDescriptor): PreviewKind {
  const mime = normalizeMime(file.type);
  const ext = extractExtension(file.name) || extractExtension(file.url);
  const baseName = extractBaseName(file.name).toLowerCase();

  if (
    CAD_EXTENSIONS.has(ext) ||
    mime === 'application/dxf' ||
    mime === 'application/vnd.ms-pki.stl' ||
    mime === 'model/stl' ||
    mime === 'model/obj' ||
    mime === 'model/gltf+json' ||
    mime === 'model/gltf-binary'
  ) {
    return 'cad';
  }
  if (mime === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (mime.includes('wordprocessingml') || ext === '.docx') return 'docx';
  if (ext === '.doc' || mime === 'application/msword' || mime === 'application/vnd.ms-word') return 'doc';
  if (
    mime.includes('spreadsheetml') ||
    ext === '.xlsx' ||
    ext === '.xls' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/excel' ||
    mime === 'application/x-excel' ||
    mime === 'application/x-msexcel'
  ) {
    return 'xlsx';
  }
  if (mime.includes('presentationml') || ext === '.pptx') return 'pptx';
  if (ext === '.ppt' || mime === 'application/vnd.ms-powerpoint' || mime === 'application/mspowerpoint') return 'ppt';
  if (mime.includes('ms-outlook') || ext === '.msg') return 'msg';
  if (mime.includes('epub') || ext === '.epub') return 'epub';
  if (
    MOBI_EXTENSIONS.has(ext) ||
    mime === 'application/x-mobipocket-ebook' ||
    mime === 'application/vnd.amazon.ebook'
  ) {
    return 'mobi';
  }
  if (mime === 'text/csv' || mime === 'text/tab-separated-values' || CSV_EXTENSIONS.has(ext)) return 'csv';
  if (ext === '.xml' || mime === 'application/xml' || mime === 'text/xml') return 'xml';
  if (
    SUBTITLE_EXTENSIONS.has(ext) ||
    mime === 'text/vtt' ||
    mime === 'application/x-subrip' ||
    mime === 'application/ttml+xml'
  ) {
    return 'subtitle';
  }
  if (ext === '.zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') return 'zip';
  if (
    FONT_EXTENSIONS.has(ext) ||
    mime.startsWith('font/') ||
    mime === 'application/font-woff' ||
    mime === 'application/font-woff2' ||
    mime === 'application/x-font-ttf' ||
    mime === 'application/x-font-otf' ||
    mime === 'application/font-sfnt'
  ) {
    return 'font';
  }
  if (TS_SOURCE_EXTENSIONS.has(ext)) {
    return mime === 'video/mp2t' ? 'video' : 'text';
  }
  if (mime.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (mime === 'text/markdown' || mime === 'text/x-markdown' || MARKDOWN_EXTENSIONS.has(ext)) return 'markdown';
  if (mime === 'text/html' || HTML_EXTENSIONS.has(ext)) return 'html';
  if (mime === 'application/json' || mime.endsWith('+json') || JSON_EXTENSIONS.has(ext)) return 'json';
  if (
    mime.startsWith('text/') ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/x-yaml' ||
    mime === 'application/yaml' ||
    mime === 'application/toml' ||
    TEXT_EXTENSIONS.has(ext) ||
    KNOWN_TEXT_FILENAMES.has(baseName) ||
    (baseName.startsWith('.') && baseName.length > 1 && !baseName.includes('/'))
  ) {
    return 'text';
  }
  return 'unsupported';
}

export function isDarkPreviewKind(kind: PreviewKind): boolean {
  return kind === 'image' || kind === 'video' || kind === 'cad';
}

export function usesDomImageRenderer(file: PreviewFileDescriptor): boolean {
  const mime = normalizeMime(file.type);
  const ext = extractExtension(file.name) || extractExtension(file.url);
  return DOM_IMAGE_EXTENSIONS.has(ext) || DOM_IMAGE_MIME_TYPES.has(mime);
}

export function usesDomDocumentRenderer(kind: PreviewKind, file: PreviewFileDescriptor): boolean {
  if (kind === 'image') return usesDomImageRenderer(file);
  return (
    kind === 'docx' ||
    kind === 'doc' ||
    kind === 'xlsx' ||
    kind === 'pptx' ||
    kind === 'ppt' ||
    kind === 'msg' ||
    kind === 'epub' ||
    kind === 'mobi' ||
    kind === 'markdown' ||
    kind === 'json' ||
    kind === 'csv' ||
    kind === 'xml' ||
    kind === 'subtitle' ||
    kind === 'zip' ||
    kind === 'font' ||
    kind === 'cad' ||
    kind === 'text'
  );
}

export function isHorizontalInteractiveKind(kind: PreviewKind, file: PreviewFileDescriptor): boolean {
  return usesDomDocumentRenderer(kind, file) || kind === 'pdf' || kind === 'html';
}

export function previewKindTitle(kind: PreviewKind): string {
  switch (kind) {
    case 'image': return '图片信息';
    case 'video': return '视频信息';
    case 'audio': return '音频信息';
    case 'pdf': return 'PDF 信息';
    case 'docx':
    case 'doc': return 'Word 文档信息';
    case 'xlsx': return '表格信息';
    case 'pptx':
    case 'ppt': return '演示文稿信息';
    case 'msg': return '邮件信息';
    case 'epub':
    case 'mobi': return '电子书信息';
    case 'markdown': return 'Markdown 信息';
    case 'html': return '网页信息';
    case 'json': return 'JSON 信息';
    case 'csv': return '表格数据信息';
    case 'xml': return 'XML 信息';
    case 'subtitle': return '字幕信息';
    case 'zip': return '压缩包信息';
    case 'font': return '字体信息';
    case 'cad': return '模型 / CAD 信息';
    case 'text': return '文本信息';
    default: return '文件信息';
  }
}

export function previewStageColor(appTheme: PreviewThemeId, darkStage: boolean): string {
  if (darkStage) return '#111412';
  if (appTheme === 'midnight') return '#0E1310';
  if (appTheme === 'sand') return '#E9E1D4';
  return '#EAE8E0';
}

export function previewFormatLabel(file: PreviewFileDescriptor): string {
  const ext = extractExtension(file.name) || extractExtension(file.url);
  if (ext) {
    const clean = ext.slice(1).toUpperCase();
    return clean === 'JPG' ? 'JPEG' : clean;
  }
  const mime = normalizeMime(file.type);
  const subtype = mime.split('/')[1];
  if (!subtype || subtype === 'octet-stream') return '文件';
  if (subtype === 'jpeg') return 'JPEG';
  if (subtype === 'svg+xml') return 'SVG';
  if (subtype === 'plain') return 'TXT';
  return subtype.replace(/^x-/, '').toUpperCase();
}

export function sanitizePreviewHtml(html: string): string {
  let result = html;
  // Remove active/embedded tags with paired bodies
  result = result.replace(/<(script|iframe|object|embed|form|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
  // Remove self-closing or unclosed dangerous tags
  result = result.replace(/<\/?(script|iframe|object|embed|form|base|link|meta|noscript)\b[^>]*>/gi, '');
  // Remove inline event handlers (on*="...", on*='...', on*=...)
  result = result.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi, '');
  // Remove srcdoc attributes
  result = result.replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi, '');
  // Neutralize javascript:, vbscript:, and data:text/html URLs in common URL attributes
  result = result.replace(
    /\s+(href|src|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    (full, attr: string, dq?: string, sq?: string, bare?: string) => {
      const value = (dq ?? sq ?? bare ?? '').trim().replace(/[\u0000-\u0020]+/g, '').toLowerCase();
      if (
        value.startsWith('javascript:') ||
        value.startsWith('vbscript:') ||
        value.startsWith('data:text/html')
      ) {
        return ` ${attr}="#"`;
      }
      return full;
    },
  );
  return result;
}

export function isTsvFile(file: PreviewFileDescriptor): boolean {
  const mime = normalizeMime(file.type);
  const ext = extractExtension(file.name) || extractExtension(file.url);
  return mime === 'text/tab-separated-values' || ext === '.tsv';
}

export function parseCsvPreviewRows(
  text: string,
  maxRows = 200,
  delimiter: ',' | '\t' = ',',
): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let truncated = false;

  const pushRow = () => {
    currentRow.push(currentField);
    currentField = '';
    if (rows.length < maxRows) {
      rows.push(currentRow);
    } else {
      truncated = true;
    }
    currentRow = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }
    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
      continue;
    }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      pushRow();
      if (truncated) break;
      continue;
    }
    if (ch === '\n') {
      pushRow();
      if (truncated) break;
      continue;
    }
    currentField += ch;
  }

  if (!truncated && (currentField.length > 0 || currentRow.length > 0)) {
    pushRow();
  }

  return { rows, truncated };
}

export function formatJsonPreview(text: string): { formatted: string; valid: boolean } {
  try {
    const parsed: unknown = JSON.parse(text);
    return { formatted: JSON.stringify(parsed, null, 2), valid: true };
  } catch {
    return { formatted: text, valid: false };
  }
}
