const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heic',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
};

const AUDIO_MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  weba: 'audio/webm',
};

const IMAGE_EXTENSION_BY_MIME = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['image/heic', 'heic'],
  ['image/avif', 'avif'],
  ['image/bmp', 'bmp'],
]);
const VIDEO_EXTENSION_BY_MIME = new Map<string, string>([
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/x-m4v', 'm4v'],
  ['video/webm', 'webm'],
  ['video/x-matroska', 'mkv'],
  ['video/x-msvideo', 'avi'],
]);
const AUDIO_EXTENSION_BY_MIME = new Map<string, string>([
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/aac', 'aac'],
  ['audio/wav', 'wav'],
  ['audio/flac', 'flac'],
  ['audio/ogg', 'ogg'],
  ['audio/webm', 'weba'],
]);

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown']);
const HTML_EXTENSIONS = new Set(['html', 'htm', 'xhtml']);
const TEXT_EXTENSIONS = new Set(['txt']);
const MARKDOWN_MIME_TYPES = new Set(['text/markdown', 'text/x-markdown']);
const HTML_MIME_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const TEXT_MIME_TYPES = new Set(['text/plain']);

export const MAX_EMBEDDED_IMAGE_BYTES = 32 * 1024 * 1024;

export type EditorClipboardFileKind = 'image' | 'video' | 'audio' | 'markdown' | 'html' | 'text' | 'unsupported';

export interface EditorClipboardFileInfo {
  kind: EditorClipboardFileKind;
  mimeType: string;
  extension: string;
}

function normalizeMimeType(value: string | undefined): string {
  const normalized = (value ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized === 'image/jpg' || normalized === 'image/pjpeg') return 'image/jpeg';
  if (normalized === 'image/x-png') return 'image/png';
  if (normalized === 'image/heif') return 'image/heic';
  return normalized;
}

function extensionOfFileName(name: string | undefined): string {
  const baseName = (name ?? '').replaceAll('\\', '/').split('/').pop() ?? '';
  const extension = baseName.includes('.') ? baseName.slice(baseName.lastIndexOf('.') + 1).toLowerCase() : '';
  return /^[a-z0-9]{1,12}$/.test(extension) ? extension : '';
}

/**
 * 只根据剪贴板 File 的名字与 MIME 分类。扩展名优先，避免 macOS 对 .heic / .mkv
 * 等文件给出空 MIME；缺失扩展名时再按 MIME 补齐。
 */
export function classifyEditorClipboardFile(file: Pick<File, 'name' | 'type'>): EditorClipboardFileInfo {
  const extension = extensionOfFileName(file.name);
  const mimeType = normalizeMimeType(file.type);
  const unsupported = (): EditorClipboardFileInfo => ({
    kind: 'unsupported',
    mimeType: mimeType || 'application/octet-stream',
    extension: extension ? `.${extension}` : '',
  });

  if (MARKDOWN_EXTENSIONS.has(extension) || MARKDOWN_MIME_TYPES.has(mimeType)) {
    return { kind: 'markdown', mimeType: 'text/markdown', extension: '.md' };
  }
  if (HTML_EXTENSIONS.has(extension) || HTML_MIME_TYPES.has(mimeType)) {
    return { kind: 'html', mimeType: 'text/html', extension: '.html' };
  }
  if (TEXT_EXTENSIONS.has(extension) || TEXT_MIME_TYPES.has(mimeType)) {
    return { kind: 'text', mimeType: 'text/plain', extension: '.txt' };
  }

  const imageMime = IMAGE_MIME_BY_EXTENSION[extension] ?? (IMAGE_EXTENSION_BY_MIME.has(mimeType) ? mimeType : '');
  if (imageMime) return { kind: 'image', mimeType: imageMime, extension: `.${IMAGE_EXTENSION_BY_MIME.get(imageMime) ?? extension}` };

  const audioMime = AUDIO_MIME_BY_EXTENSION[extension] ?? (AUDIO_EXTENSION_BY_MIME.has(mimeType) ? mimeType : '');
  if (audioMime && !(extension === 'webm' && mimeType.startsWith('video/'))) {
    return { kind: 'audio', mimeType: audioMime, extension: `.${AUDIO_EXTENSION_BY_MIME.get(audioMime) ?? extension}` };
  }

  const videoMime = VIDEO_MIME_BY_EXTENSION[extension] ?? (VIDEO_EXTENSION_BY_MIME.has(mimeType) ? mimeType : '');
  if (videoMime) return { kind: 'video', mimeType: videoMime, extension: `.${VIDEO_EXTENSION_BY_MIME.get(videoMime) ?? extension}` };

  return unsupported();
}

export function imageExtensionForMimeType(mimeType: string): string {
  return IMAGE_EXTENSION_BY_MIME.get(normalizeMimeType(mimeType)) ?? '';
}

/** 图片剪贴板在 Chromium 里可能同时出现在 items 与 files；items 顺序更准确。 */
export function clipboardFiles(clipboard: DataTransfer): File[] {
  const fromItems: File[] = [];
  for (const item of Array.from(clipboard.items ?? [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) fromItems.push(file);
  }
  if (fromItems.length) return fromItems;
  return Array.from(clipboard.files ?? []);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function imageFileFromBytes(bytes: Uint8Array, name: string, mimeType: string): File {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new File([buffer], name, { type: mimeType });
}

function decodePercentEncodedBytes(value: string): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '%' && /^[0-9a-fA-F]{2}$/.test(value.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(value.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      for (const byte of encoder.encode(char)) bytes.push(byte);
    }
  }
  return Uint8Array.from(bytes);
}

/** 解析 HTML/剪贴板内嵌的 data:image。只接受与编辑器图片白名单一致的 MIME。 */
export function fileFromEmbeddedImage(dataUrl: string, index: number): File | null {
  const value = dataUrl.trim();
  if (!value.toLowerCase().startsWith('data:')) return null;
  const comma = value.indexOf(',');
  if (comma < 4) return null;
  const metadata = value.slice(5, comma).split(';');
  const mimeType = normalizeMimeType(metadata.shift());
  const extension = imageExtensionForMimeType(mimeType);
  if (!extension) return null;
  const isBase64 = metadata.some((part) => part.trim().toLowerCase() === 'base64');
  const payload = value.slice(comma + 1);
  if (!payload) return null;
  try {
    if (isBase64) {
      if (payload.length > Math.ceil(MAX_EMBEDDED_IMAGE_BYTES * 4 / 3) + 4) return null;
      const bytes = decodeBase64(payload);
      if (!bytes.byteLength || bytes.byteLength > MAX_EMBEDDED_IMAGE_BYTES) return null;
      return imageFileFromBytes(bytes, `pasted-image-${index + 1}.${extension}`, mimeType);
    }
    const bytes = decodePercentEncodedBytes(payload);
    if (!bytes.byteLength || bytes.byteLength > MAX_EMBEDDED_IMAGE_BYTES) return null;
    return imageFileFromBytes(bytes, `pasted-image-${index + 1}.${extension}`, mimeType);
  } catch {
    return null;
  }
}
