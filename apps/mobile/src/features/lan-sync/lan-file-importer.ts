import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { BookParseStatus, DayKey, Media, PersonAlbum, ReaderTocItem } from '@still-alive/types';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { bookFormatFromName, isSupportedAudioName, isSupportedBookName, persistLocalAssetFromUri } from '../../infrastructure/files/local-assets';
import { extractBookCover } from '../../infrastructure/files/book-cover-thumbnail';
import { classifyReflowError, isReflowBookFormat, probeReflowBook, reflowErrorMessage } from '../bookshelf/book-reflow-cache';
import { openFilePreview } from '../files/open-file-preview';
import { materializeBackupMedia, mergeBackupSnapshots, parseBackupArchive, releaseParsedBackup, removeMaterializedMedia } from '../backup/local-backup';
import type { BackupSnapshot } from '../../infrastructure/database/database-models';
import type { useRouter } from 'expo-router';

export type LanFileCategory = 'image' | 'video' | 'audio' | 'book' | 'backup' | 'other';

export function inferMimeTypeFromName(fileName: string): string {
  const ext = fileName.toLowerCase().match(/(\.[a-z0-9]+)$/)?.[1] ?? '';
  switch (ext) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.heic': return 'image/heic';
    case '.heif': return 'image/heif';
    case '.bmp': return 'image/bmp';
    case '.svg': return 'image/svg+xml';
    case '.avif': return 'image/avif';
    case '.mp4': return 'video/mp4';
    case '.mov': return 'video/quicktime';
    case '.m4v': return 'video/x-m4v';
    case '.webm': return 'video/webm';
    case '.mkv': return 'video/x-matroska';
    case '.avi': return 'video/x-msvideo';
    case '.mp3': return 'audio/mpeg';
    case '.m4a': return 'audio/mp4';
    case '.aac': return 'audio/aac';
    case '.wav': return 'audio/wav';
    case '.flac': return 'audio/flac';
    case '.ogg':
    case '.oga': return 'audio/ogg';
    case '.opus': return 'audio/opus';
    case '.wma': return 'audio/x-ms-wma';
    case '.pdf': return 'application/pdf';
    case '.epub': return 'application/epub+zip';
    case '.mobi': return 'application/x-mobipocket-ebook';
    case '.doc': return 'application/msword';
    case '.docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.xls': return 'application/vnd.ms-excel';
    case '.xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.ppt': return 'application/vnd.ms-powerpoint';
    case '.pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case '.csv': return 'text/csv';
    case '.tsv': return 'text/tab-separated-values';
    case '.txt':
    case '.log': return 'text/plain';
    case '.md':
    case '.markdown': return 'text/markdown';
    case '.html':
    case '.htm': return 'text/html';
    case '.json': return 'application/json';
    case '.xml': return 'application/xml';
    case '.yaml':
    case '.yml': return 'application/yaml';
    case '.ts':
    case '.tsx':
    case '.js':
    case '.jsx':
    case '.py':
    case '.css':
    case '.sql':
    case '.sh': return 'text/plain';
    case '.zip': return 'application/zip';
    case '.rar': return 'application/vnd.rar';
    case '.7z': return 'application/x-7z-compressed';
    case '.tar': return 'application/x-tar';
    case '.gz': return 'application/gzip';
    default: return 'application/octet-stream';
  }
}

function resolvePermanentMediaDirectory(portablePath: string): Directory {
  const parts = portablePath.split('/').filter(Boolean);
  if (parts[0] === 'people' && parts.length === 5 && parts[2] === 'albums') {
    return new Directory(Paths.document, 'people', parts[1], 'albums', parts[3]);
  }
  if (parts[0] === 'self' && parts.length === 4 && parts[1] === 'albums') {
    return new Directory(Paths.document, 'self', 'albums', parts[2]);
  }
  if (parts[0] === 'books') return new Directory(Paths.document, 'books');
  return new Directory(Paths.document, 'media');
}

export async function materializeReceivedLanMedia(
  tempUri: string,
  portablePath: string,
): Promise<{ uri: string; created: boolean }> {
  const source = new File(tempUri);
  if (!source.exists) throw new Error(`接收的媒体临时文件不存在：${portablePath}`);
  const fileName = portablePath.split('/').filter(Boolean).pop() ?? `media_${Date.now()}.bin`;
  const targetDir = resolvePermanentMediaDirectory(portablePath);
  targetDir.create({ idempotent: true, intermediates: true });

  const dotIndex = fileName.lastIndexOf('.');
  const stem = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
  const ext = dotIndex > 0 ? fileName.slice(dotIndex) : '';

  let candidate = new File(targetDir, fileName);
  if (candidate.exists && candidate.size === source.size) {
    return { uri: candidate.uri, created: false };
  }
  let suffix = 1;
  while (candidate.exists) {
    candidate = new File(targetDir, `${stem}-${suffix}${ext}`);
    suffix += 1;
  }
  await source.copy(candidate);
  if (!candidate.exists || candidate.size <= 0) {
    if (candidate.exists) candidate.delete();
    throw new Error(`持久化接收媒体失败：${portablePath}`);
  }
  return { uri: candidate.uri, created: true };
}

export function classifyLanFile(fileName: string, mimeType?: string | null): LanFileCategory {
  const lowerName = fileName.toLowerCase();
  const mime = (mimeType ?? '').toLowerCase();
  if (lowerName.startsWith('still-alive-') && lowerName.endsWith('.zip')) return 'backup';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|heif|bmp|svg)$/i.test(lowerName)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(lowerName)) return 'video';
  if (isSupportedAudioName(lowerName) || mime.startsWith('audio/')) return 'audio';
  if (isSupportedBookName(lowerName)) return 'book';
  return 'other';
}

export function previewLanFile(
  router: ReturnType<typeof useRouter>,
  file: { name: string; uri: string; mimeType?: string | null; sizeBytes?: number | null; createdAt?: string },
): void {
  const mimeType = file.mimeType && file.mimeType !== 'application/octet-stream'
    ? file.mimeType
    : inferMimeTypeFromName(file.name);
  openFilePreview(router, [
    {
      name: file.name,
      url: file.uri,
      type: mimeType,
      size: file.sizeBytes ?? undefined,
      createdAt: file.createdAt,
    },
  ], 0);
}

export async function saveOrShareLanFile(file: { name: string; uri: string; mimeType?: string | null }): Promise<'saved' | 'shared' | 'canceled'> {
  if (isDesktopShell()) {
    const ext = file.name.includes('.') ? file.name.split('.').pop() ?? '' : '';
    const result = await requireDesktopBridge().dialog.saveFile({
      title: '另存为',
      defaultName: file.name,
      sourceUri: file.uri,
      filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined,
    });
    return result.canceled ? 'canceled' : 'saved';
  }
  const available = await Sharing.isAvailableAsync();
  if (!available) throw new Error('当前设备不支持系统分享');
  await Sharing.shareAsync(file.uri, {
    dialogTitle: file.name,
    mimeType: file.mimeType ?? undefined,
  });
  return 'shared';
}

export async function persistReceivedMediaIntoDocument(
  sourceUri: string,
  fileName: string,
  mimeType: string,
  kind?: 'image' | 'video' | 'audio' | 'book',
): Promise<Media> {
  const dirName = kind === 'book' ? 'books' : 'media';
  const dir = new Directory(Paths.document, dirName);
  dir.create({ idempotent: true, intermediates: true });
  const id = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const extMatch = fileName.match(/(\.[a-zA-Z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const source = new File(sourceUri);
  const destination = new File(dir, `${id}${ext}`);
  await source.copy(destination);
  if (!destination.exists || destination.size <= 0) {
    if (destination.exists) destination.delete();
    throw new Error('复制接收文件失败');
  }
  return {
    id,
    localPath: destination.uri,
    mimeType: mimeType || 'application/octet-stream',
    width: null,
    height: null,
    checksum: destination.md5 ?? '',
    createdAt: new Date().toISOString(),
    kind: kind ?? (mimeType.startsWith('video/') ? 'video' : mimeType.startsWith('audio/') ? 'audio' : 'image'),
    originalName: fileName,
    sizeBytes: destination.size,
  };
}

export interface LanImportDeps {
  albums: PersonAlbum[];
  today: DayKey;
  saveMedia(item: Media): Promise<void>;
  discardMedia(item: Media): Promise<void>;
  createAlbum(personId: string | null, name: string): Promise<PersonAlbum>;
  addPhotoToAlbum(albumId: string, item: Media): Promise<void>;
  savePost(bodyMarkdown: string, personIds?: string[], dayKey?: DayKey): Promise<unknown>;
  createBook(book: {
    id: string; fileMediaId: string; coverMediaId: string | null; title: string; author: string | null;
    format: ReturnType<typeof bookFormatFromName> extends infer F ? Exclude<F, null> : never;
    parseStatus: BookParseStatus; parseMessage: string | null; progress: number; lastReadAt: string | null;
    location: string | null; locationType: null; chapterHref: null; chapterTitle: null;
    engineVersion: null; pageCount: null; chapterCache: ReaderTocItem[]; createdAt: string; updatedAt: string;
  }): Promise<void>;
  importMusicTrack(item: Media): Promise<unknown>;
  createBackupSnapshot(): Promise<BackupSnapshot>;
  restoreBackupSnapshot(snapshot: BackupSnapshot): Promise<void>;
}

export async function importLanFileToModule(
  target: 'album' | 'post' | 'book' | 'music' | 'backup',
  file: { name: string; uri: string; mimeType?: string | null },
  deps: LanImportDeps,
): Promise<string> {
  if (target === 'album') {
    const category = classifyLanFile(file.name, file.mimeType);
    const kind = category === 'video' ? 'video' : 'image';
    const media = await persistReceivedMediaIntoDocument(file.uri, file.name, file.mimeType || `${kind}/*`, kind);
    try {
      const existingAlbum = deps.albums.find((a) => a.personId === null && a.name === '局域网接收');
      const album = existingAlbum ?? await deps.createAlbum(null, '局域网接收');
      await deps.addPhotoToAlbum(album.id, media);
      return `已导入相册「${album.name}」`;
    } catch (cause) {
      await deps.discardMedia(media).catch(() => undefined);
      throw cause;
    }
  }

  if (target === 'post') {
    const category = classifyLanFile(file.name, file.mimeType);
    const kind = category === 'video' ? 'video' : category === 'audio' ? 'audio' : 'image';
    const media = await persistReceivedMediaIntoDocument(file.uri, file.name, file.mimeType || 'application/octet-stream', kind);
    try {
      await deps.saveMedia(media);
      const token = kind === 'audio'
        ? `![语音](audio://${media.id}?duration=0)`
        : `![${file.name}](media://${media.id})`;
      await deps.savePost(token, [], deps.today);
      return '已创建为新记录';
    } catch (cause) {
      await deps.discardMedia(media).catch(() => undefined);
      throw cause;
    }
  }

  if (target === 'book') {
    const format = bookFormatFromName(file.name);
    if (!format) throw new Error('不支持的书籍格式');
    const asset = await persistLocalAssetFromUri('book', file.uri, file.name, file.mimeType ?? null);
    const now = new Date().toISOString();
    const readable = format === 'pdf' || format === 'epub' || isReflowBookFormat(format);
    let parseStatus: BookParseStatus = readable ? 'ready' : 'unsupported';
    let parseMessage: string | null = readable ? null : `${format.toUpperCase()} 当前仅归档`;
    let parsedTitle: string | null = null;
    let parsedAuthor: string | null = null;
    let chapterCache: ReaderTocItem[] = [];
    if (isReflowBookFormat(format)) {
      try {
        const probe = await probeReflowBook(asset.localPath, format);
        parsedTitle = probe.title;
        parsedAuthor = probe.author;
        chapterCache = probe.chapterCache;
      } catch (cause) {
        parseStatus = classifyReflowError(cause);
        parseMessage = reflowErrorMessage(cause);
      }
    }
    const cover = await extractBookCover(asset, format).catch(() => null);
    try {
      await deps.saveMedia(asset);
      if (cover) await deps.saveMedia(cover);
      const title = parsedTitle || file.name.replace(/\.[^.]+$/, '') || '未命名书籍';
      await deps.createBook({
        id: `book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        fileMediaId: asset.id,
        coverMediaId: cover?.id ?? null,
        title,
        author: parsedAuthor,
        format,
        parseStatus,
        parseMessage,
        progress: 0,
        lastReadAt: null,
        location: null,
        locationType: null,
        chapterHref: null,
        chapterTitle: null,
        engineVersion: null,
        pageCount: null,
        chapterCache,
        createdAt: now,
        updatedAt: now,
      });
      return `已加入书架：${title}`;
    } catch (cause) {
      await deps.discardMedia(asset).catch(() => undefined);
      if (cover) await deps.discardMedia(cover).catch(() => undefined);
      throw cause;
    }
  }

  if (target === 'music') {
    const asset = await persistLocalAssetFromUri('audio', file.uri, file.name, file.mimeType ?? null);
    try {
      await deps.importMusicTrack(asset);
      return `已导入音乐盒：${file.name}`;
    } catch (cause) {
      await deps.discardMedia(asset).catch(() => undefined);
      throw cause;
    }
  }

  // target === 'backup'
  const parsed = await parseBackupArchive(file.uri);
  let materialized: ReturnType<typeof materializeBackupMedia> | null = null;
  try {
    const current = await deps.createBackupSnapshot();
    const merged = mergeBackupSnapshots(current, parsed.snapshot);
    materialized = materializeBackupMedia(parsed, { snapshot: merged, retainedMedia: current.media });
    await deps.restoreBackupSnapshot(materialized.snapshot);
    return `已合并备份（${parsed.snapshot.posts.length} 条记录）`;
  } catch (cause) {
    if (materialized) removeMaterializedMedia(materialized);
    throw cause;
  } finally {
    releaseParsedBackup(parsed);
  }
}
