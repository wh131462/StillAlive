import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import type { ImagePickerAsset } from 'expo-image-picker';
import type { Media } from '@still-alive/types';
import { writePersistentError, writePersistentLog } from '../platform/persistent-log';

export async function persistPickedImage(asset: ImagePickerAsset): Promise<Media> {
  return persistPickedMedia(asset);
}

export async function persistPickedMedia(asset: ImagePickerAsset): Promise<Media> {
  const id = createLocalId('media');
  writePersistentLog('INFO', 'media.persist.picked.started', { id, uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType, type: asset.type });
  const extension = fileExtension(asset);
  const documentDirectory = LegacyFileSystem.documentDirectory;
  if (!documentDirectory) throw new Error('应用数据目录不可用');
  const directoryUri = `${documentDirectory}media`;
  const destinationUri = `${directoryUri}/${id}${extension}`;

  try {
    await LegacyFileSystem.makeDirectoryAsync(directoryUri, { intermediates: true });
    await LegacyFileSystem.copyAsync({ from: asset.uri, to: destinationUri });
    const info = await LegacyFileSystem.getInfoAsync(destinationUri, { md5: true });
    if (!info.exists || info.isDirectory || info.size <= 0) throw new Error('媒体文件为空');
    const media: Media = {
      id,
      localPath: destinationUri,
      mimeType: asset.mimeType ?? mimeTypeForExtension(extension, asset.type),
      width: asset.width || null,
      height: asset.height || null,
      checksum: info.md5 ?? '',
      createdAt: new Date().toISOString(),
      kind: asset.type === 'video' || asset.mimeType?.startsWith('video/') ? 'video' : 'image',
      originalName: asset.fileName ?? null,
      sizeBytes: info.size,
    };
    writePersistentLog('INFO', 'media.persist.picked.finished', { id: media.id, sizeBytes: media.sizeBytes, kind: media.kind });
    return media;
  } catch (cause) {
    writePersistentError('media.persist.picked.failed', cause, { id, uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType });
    await LegacyFileSystem.deleteAsync(destinationUri, { idempotent: true }).catch((cleanupCause) => writePersistentError('media.persist.picked.rollback.failed', cleanupCause, { id, destinationUri }));
    throw cause;
  }
}

export async function persistVoiceRecording(uri: string, originalName?: string | null): Promise<Media> {
  if (uri.startsWith('blob:')) return persistBlobVoiceRecording(uri);
  const id = createLocalId('media');
  writePersistentLog('INFO', 'media.persist.voice.started', { id, uri });
  const directory = new Directory(Paths.document, 'media');
  directory.create({ idempotent: true, intermediates: true });
  const source = new File(uri);
  const extension = source.extension || '.m4a';
  const destination = new File(directory, `${id}${extension}`);
  try {
    await source.move(destination);
    if (!destination.exists || destination.size <= 0) throw new Error('录音文件为空');
    const media: Media = {
      id,
      localPath: destination.uri,
      mimeType: mimeTypeForAudioExtension(extension),
      width: null,
      height: null,
      checksum: destination.md5 ?? '',
      createdAt: new Date().toISOString(),
      originalName: originalName ?? null,
      sizeBytes: destination.size,
    };
    writePersistentLog('INFO', 'media.persist.voice.finished', { id: media.id, sizeBytes: media.sizeBytes, localPath: media.localPath });
    return media;
  } catch (cause) {
    writePersistentError('media.persist.voice.failed', cause, { id, uri });
    if (destination.exists) destination.delete();
    throw cause;
  }
}

/** 桌面端 MediaRecorder 输出的是 blob URL，需要先取回字节再写入应用数据目录。 */
async function persistBlobVoiceRecording(uri: string): Promise<Media> {
  const id = createLocalId('media');
  writePersistentLog('INFO', 'media.persist.voice.started', { id, uri });
  const directory = new Directory(Paths.document, 'media');
  directory.create({ idempotent: true, intermediates: true });
  let destination: File | null = null;
  try {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('录音文件读取失败');
    const blob = await response.blob();
    if (blob.size <= 0) throw new Error('录音文件为空');
    const mimeType = (blob.type.split(';')[0] || 'audio/webm').trim().toLowerCase();
    const extension = audioExtensionForMimeType(mimeType);
    destination = new File(directory, `${id}${extension}`);
    destination.write(new Uint8Array(await blob.arrayBuffer()));
    if (!destination.exists || destination.size <= 0) throw new Error('录音文件为空');
    const media: Media = {
      id,
      localPath: destination.uri,
      mimeType,
      width: null,
      height: null,
      checksum: destination.md5 ?? '',
      createdAt: new Date().toISOString(),
      sizeBytes: destination.size,
    };
    writePersistentLog('INFO', 'media.persist.voice.finished', { id: media.id, sizeBytes: media.sizeBytes, localPath: media.localPath });
    return media;
  } catch (cause) {
    writePersistentError('media.persist.voice.failed', cause, { id, uri });
    if (destination?.exists) destination.delete();
    throw cause;
  }
}

export async function persistAlbumMedia(personId: string | null, albumId: string, asset: ImagePickerAsset): Promise<Media> {
  const id = createLocalId('media');
  writePersistentLog('INFO', 'media.persist.album.started', { id, personId, albumId, uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType });
  const targetDirectory = personId
    ? new Directory(Paths.document, 'people', personId, 'albums', albumId)
    : new Directory(Paths.document, 'self', 'albums', albumId);
  targetDirectory.create({ idempotent: true, intermediates: true });
  const temporaryDirectory = new Directory(Paths.cache, 'album-imports');
  temporaryDirectory.create({ idempotent: true, intermediates: true });
  const extension = fileExtension(asset);
  const temporary = new File(temporaryDirectory, `${id}${extension}`);
  const destination = new File(targetDirectory, `${id}${extension}`);
  try {
    await new File(asset.uri).copy(temporary);
    if (!temporary.exists || temporary.size <= 0) throw new Error('媒体文件为空');
    await temporary.move(destination);
    const media: Media = {
      id,
      localPath: destination.uri,
      mimeType: asset.mimeType ?? mimeTypeForExtension(extension, asset.type),
      width: asset.width || null,
      height: asset.height || null,
      checksum: destination.md5 ?? '',
      createdAt: new Date().toISOString(),
      kind: asset.type === 'video' || asset.mimeType?.startsWith('video/') ? 'video' : 'image',
      originalName: asset.fileName ?? null,
      sizeBytes: destination.size,
    };
    writePersistentLog('INFO', 'media.persist.album.finished', { id: media.id, sizeBytes: media.sizeBytes, localPath: media.localPath });
    return media;
  } catch (cause) {
    writePersistentError('media.persist.album.failed', cause, { id, personId, albumId, uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType });
    if (temporary.exists) temporary.delete();
    if (destination.exists) destination.delete();
    throw cause;
  }
}

export function deletePersonAlbumDirectory(personId: string | null, albumId?: string): void {
  const directory = personId
    ? albumId ? new Directory(Paths.document, 'people', personId, 'albums', albumId) : new Directory(Paths.document, 'people', personId)
    : albumId ? new Directory(Paths.document, 'self', 'albums', albumId) : new Directory(Paths.document, 'self');
  if (directory.exists) directory.delete();
}

export function cleanupOrphanedAlbumFiles(media: Media[]): void {
  const referencedPaths = new Set(media.map((item) => item.localPath));
  cleanupAlbumDirectories(new Directory(Paths.document, 'self', 'albums'), referencedPaths);
  const peopleDirectory = new Directory(Paths.document, 'people');
  if (!peopleDirectory.exists) return;
  for (const personEntry of peopleDirectory.list()) {
    if (!(personEntry instanceof Directory)) continue;
    cleanupAlbumDirectories(new Directory(personEntry, 'albums'), referencedPaths);
  }
}

function cleanupAlbumDirectories(albumsDirectory: Directory, referencedPaths: Set<string>): void {
  if (!albumsDirectory.exists) return;
  for (const albumEntry of albumsDirectory.list()) {
    if (!(albumEntry instanceof Directory)) continue;
    for (const file of albumEntry.list()) if (file instanceof File && !referencedPaths.has(file.uri)) file.delete();
    if (albumEntry.list().length === 0) albumEntry.delete();
  }
}

function fileExtension(asset: ImagePickerAsset): string {
  const match = asset.fileName?.match(/\.[a-zA-Z0-9]+$/);
  if (match) return match[0].toLowerCase();
  const uriMatch = asset.uri.split(/[?#]/, 1)[0]?.match(/\.[a-zA-Z0-9]+$/);
  if (uriMatch) return uriMatch[0].toLowerCase();
  if (asset.mimeType === 'image/png') return '.png';
  if (asset.mimeType === 'image/webp') return '.webp';
  if (asset.mimeType === 'image/heic' || asset.mimeType === 'image/heif') return '.heic';
  if (asset.mimeType === 'video/quicktime') return '.mov';
  if (asset.mimeType === 'video/x-m4v') return '.m4v';
  if (asset.mimeType === 'video/webm') return '.webm';
  if (asset.type === 'video' || asset.mimeType?.startsWith('video/')) return '.mp4';
  return '.jpg';
}

function mimeTypeForExtension(extension: string, assetType?: ImagePickerAsset['type']): string {
  if (extension === '.png') return 'image/png';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.heic' || extension === '.heif') return 'image/heic';
  if (extension === '.mov') return 'video/quicktime';
  if (extension === '.m4v') return 'video/x-m4v';
  if (extension === '.webm') return 'video/webm';
  if (extension === '.3gp') return 'video/3gpp';
  if (assetType === 'video' || extension === '.mp4') return 'video/mp4';
  return 'image/jpeg';
}

function mimeTypeForAudioExtension(extension: string): string {
  if (extension === '.mp3') return 'audio/mpeg';
  if (extension === '.aac') return 'audio/aac';
  if (extension === '.wav') return 'audio/wav';
  if (extension === '.flac') return 'audio/flac';
  if (extension === '.ogg' || extension === '.oga' || extension === '.opus') return 'audio/ogg';
  if (extension === '.webm' || extension === '.weba') return 'audio/webm';
  if (extension === '.caf') return 'audio/x-caf';
  if (extension === '.3gp') return 'audio/3gpp';
  return 'audio/mp4';
}

function audioExtensionForMimeType(mimeType: string): string {
  if (mimeType.includes('webm')) return '.weba';
  if (mimeType.includes('ogg')) return '.ogg';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return '.m4a';
  if (mimeType.includes('mpeg')) return '.mp3';
  if (mimeType.includes('wav')) return '.wav';
  return '.weba';
}

function createLocalId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
