import * as DocumentPicker from 'expo-document-picker';
import { Directory, File as ExpoFile, Paths } from 'expo-file-system';
import type { Media } from '@still-alive/types';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { inferMimeTypeFromName } from './lan-file-importer';
import { extractStillAliveMediaRefs, hasExtractableMediaText } from './lan-clipboard-parse';

export interface LanStagedAttachment {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
  temporary?: boolean;
}

function createStageId(): string {
  return `st_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function clockTag(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function normalizeMime(fileName: string, rawMime?: string | null): string {
  const cleaned = (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleaned && cleaned !== 'application/octet-stream') return cleaned;
  return inferMimeTypeFromName(fileName);
}

function extensionFromMime(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  switch (base) {
    case 'image/png': return '.png';
    case 'image/jpeg':
    case 'image/jpg': return '.jpg';
    case 'image/gif': return '.gif';
    case 'image/webp': return '.webp';
    case 'image/heic':
    case 'image/heif': return '.heic';
    case 'image/bmp': return '.bmp';
    case 'image/svg+xml': return '.svg';
    case 'image/avif': return '.avif';
    case 'video/mp4': return '.mp4';
    case 'video/quicktime': return '.mov';
    case 'audio/mpeg': return '.mp3';
    case 'audio/mp4': return '.m4a';
    case 'audio/wav': return '.wav';
    case 'application/pdf': return '.pdf';
    default: return '.bin';
  }
}

function safeCacheName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? 'file.bin';
  const dot = base.lastIndexOf('.');
  const rawExt = dot > 0 ? base.slice(dot).replace(/[^A-Za-z0-9.]/g, '').slice(0, 14) : '';
  return `paste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${rawExt}`;
}

function ensurePasteDirectory(): Directory {
  const dir = new Directory(Paths.cache, 'lan-paste');
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}

async function writeBytesToPasteCache(bytes: Uint8Array, fileName: string, mimeType: string): Promise<LanStagedAttachment> {
  if (isDesktopShell()) {
    const bridge = requireDesktopBridge();
    const dirUri = `${bridge.paths.cache}lan-paste/`;
    bridge.fs.mkdir(dirUri, { intermediates: true, idempotent: true });
    const uri = `${dirUri}${safeCacheName(fileName)}`;
    bridge.fs.write(uri, bytes);
    return {
      id: createStageId(),
      uri,
      name: fileName,
      mimeType,
      size: bytes.byteLength,
      temporary: true,
    };
  }
  const dir = ensurePasteDirectory();
  const file = new ExpoFile(dir, safeCacheName(fileName));
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return {
    id: createStageId(),
    uri: file.uri,
    name: fileName,
    mimeType,
    size: bytes.byteLength,
    temporary: true,
  };
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function fileNameFromUri(uri: string): string {
  const raw = uri.split(/[?#]/)[0]?.split('/').pop() ?? '';
  try {
    return decodeURIComponent(raw) || 'file.bin';
  } catch {
    return raw || 'file.bin';
  }
}

export async function pickLanAttachments(): Promise<LanStagedAttachment[]> {
  if (isDesktopShell()) {
    const result = await requireDesktopBridge().dialog.pickFiles({ title: '选择要发送的文件', multiple: true });
    if (result.canceled || !result.files.length) return [];
    return result.files.map((f) => ({
      id: createStageId(),
      uri: f.uri,
      name: f.name,
      mimeType: inferMimeTypeFromName(f.name),
      size: f.size,
      temporary: false,
    }));
  }
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled || !result.assets.length) return [];
  return result.assets.map((asset) => ({
    id: createStageId(),
    uri: asset.uri,
    name: asset.name,
    mimeType: normalizeMime(asset.name, asset.mimeType),
    size: asset.size ?? undefined,
    temporary: false,
  }));
}

export function resolveMediaListToAttachments(
  mediaIds: readonly string[],
  stillAliveDataUris: readonly string[],
  mediaList: readonly Media[],
): LanStagedAttachment[] {
  const byId = new Map<string, Media>();
  const byUri = new Map<string, Media>();
  for (const item of mediaList) {
    byId.set(item.id, item);
    if (item.localPath) byUri.set(item.localPath, item);
  }

  const results: LanStagedAttachment[] = [];
  const addedUris = new Set<string>();

  const pushMedia = (item: Media) => {
    if (!item.localPath || addedUris.has(item.localPath)) return;
    addedUris.add(item.localPath);
    const name = item.originalName || `${item.id}${extensionFromMime(item.mimeType)}`;
    results.push({
      id: createStageId(),
      uri: item.localPath,
      name,
      mimeType: normalizeMime(name, item.mimeType),
      size: item.sizeBytes ?? undefined,
      temporary: false,
    });
  };

  for (const id of mediaIds) {
    const matched = byId.get(id);
    if (matched) pushMedia(matched);
  }

  for (const uri of stillAliveDataUris) {
    const matched = byUri.get(uri);
    if (matched) {
      pushMedia(matched);
      continue;
    }
    if (addedUris.has(uri) || !isDesktopShell()) continue;
    try {
      const stat = requireDesktopBridge().fs.stat(uri);
      if (stat.exists && !stat.isDirectory) {
        addedUris.add(uri);
        const name = fileNameFromUri(uri);
        results.push({
          id: createStageId(),
          uri,
          name,
          mimeType: inferMimeTypeFromName(name),
          size: stat.size,
          temporary: false,
        });
      }
    } catch {
      // ignore inaccessible URI
    }
  }

  return results;
}

export async function materializeDataImages(
  images: ReadonlyArray<{ mimeType: string; base64: string }>,
): Promise<LanStagedAttachment[]> {
  const staged: LanStagedAttachment[] = [];
  for (let i = 0; i < images.length; i += 1) {
    const entry = images[i]!;
    const name = `剪贴板图片-${clockTag()}${i > 0 ? `-${i + 1}` : ''}${extensionFromMime(entry.mimeType)}`;
    const bytes = decodeBase64ToBytes(entry.base64);
    if (bytes.byteLength === 0) continue;
    staged.push(await writeBytesToPasteCache(bytes, name, entry.mimeType));
  }
  return staged;
}

export async function materializeDomFiles(files: readonly File[]): Promise<LanStagedAttachment[]> {
  const staged: LanStagedAttachment[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    const mimeType = normalizeMime(file.name, file.type);
    const fallbackName = mimeType.startsWith('image/')
      ? `剪贴板图片-${clockTag()}${i > 0 ? `-${i + 1}` : ''}${extensionFromMime(mimeType)}`
      : `剪贴板文件-${clockTag()}${i > 0 ? `-${i + 1}` : ''}`;
    const name = file.name && file.name !== 'image.png' ? file.name : fallbackName;
    const bytes = new Uint8Array(await file.arrayBuffer());
    staged.push(await writeBytesToPasteCache(bytes, name, mimeType));
  }
  return staged;
}

export function clipboardEventHasAttachments(clipboardData: DataTransfer): boolean {
  if (clipboardData.files && clipboardData.files.length > 0) return true;
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') return true;
    }
  }
  if (clipboardData.types && Array.from(clipboardData.types).includes('Files')) {
    return true;
  }
  const plain = clipboardData.getData('text/plain');
  const html = clipboardData.getData('text/html');
  return hasExtractableMediaText(plain, html);
}

export async function materializeWebClipboardEvent(
  clipboardData: DataTransfer,
  mediaList: readonly Media[],
): Promise<{ attachments: LanStagedAttachment[]; remainingText: string; handled: boolean }> {
  // Capture all DataTransfer data synchronously before any await.
  const fromItems: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  const domFiles = fromItems.length > 0 ? fromItems : Array.from(clipboardData.files ?? []);
  const hasFilesType = Boolean(clipboardData.types && Array.from(clipboardData.types).includes('Files'));
  const plain = clipboardData.getData('text/plain');
  const html = clipboardData.getData('text/html');

  if (domFiles.length > 0 || hasFilesType) {
    if (isDesktopShell()) {
      const nativeFiles = await requireDesktopBridge().clipboard.readAttachments().catch(() => []);
      if (nativeFiles.length > 0) {
        return {
          attachments: nativeFiles.map((f) => ({
            id: createStageId(),
            uri: f.uri,
            name: f.name,
            mimeType: normalizeMime(f.name, f.mimeType),
            size: f.size,
            temporary: true,
          })),
          remainingText: '',
          handled: true,
        };
      }
    }
    if (domFiles.length > 0) {
      return {
        attachments: await materializeDomFiles(domFiles),
        remainingText: '',
        handled: true,
      };
    }
  }

  const refs = extractStillAliveMediaRefs(plain, html);
  const resolved = resolveMediaListToAttachments(refs.mediaIds, refs.stillAliveDataUris, mediaList);
  const dataImageFiles = refs.dataImages.length > 0 ? await materializeDataImages(refs.dataImages) : [];
  const attachments = [...resolved, ...dataImageFiles];

  if (attachments.length > 0) {
    return {
      attachments,
      remainingText: refs.remainingText,
      handled: true,
    };
  }

  return {
    attachments: [],
    remainingText: plain,
    handled: false,
  };
}

export function cleanupStagedAttachment(item: LanStagedAttachment): void {
  if (!item.temporary) return;
  try {
    if (isDesktopShell()) {
      requireDesktopBridge().fs.remove(item.uri, { recursive: false, idempotent: true });
      return;
    }
    const file = new ExpoFile(item.uri);
    if (file.exists) file.delete();
  } catch {
    // ignore cleanup failure
  }
}
