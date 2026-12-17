import { Directory, File, FileMode } from './expo-file-system.web';
import { requireDesktopBridge } from './desktop-bridge';

export const documentDirectory: string = `${requireDesktopBridge().paths.document.replace(/\/?$/, '/')}`;
export const cacheDirectory: string = `${requireDesktopBridge().paths.cache.replace(/\/?$/, '/')}`;
export const bundleDirectory: string | null = null;

export interface FileInfo {
  exists: boolean;
  uri: string;
  isDirectory?: boolean;
  size?: number;
  modificationTime?: number;
  md5?: string;
}

export async function makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void> {
  new Directory(uri).create({ intermediates: Boolean(options?.intermediates), idempotent: true });
}

export async function copyAsync(options: { from: string; to: string }): Promise<void> {
  requireDesktopBridge().fs.copy(options.from, options.to, { overwrite: true });
}

export async function moveAsync(options: { from: string; to: string }): Promise<void> {
  requireDesktopBridge().fs.move(options.from, options.to, { overwrite: true });
}

export async function deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void> {
  requireDesktopBridge().fs.remove(uri, { recursive: true, idempotent: Boolean(options?.idempotent) });
}

export async function getInfoAsync(uri: string, options?: { md5?: boolean }): Promise<FileInfo> {
  const stat = requireDesktopBridge().fs.stat(uri);
  if (!stat.exists) return { exists: false, uri };
  const result: FileInfo = {
    exists: true,
    uri,
    isDirectory: stat.isDirectory,
    size: stat.size,
    modificationTime: stat.modificationTime
  };
  if (options?.md5 && !stat.isDirectory) result.md5 = requireDesktopBridge().fs.md5(uri);
  return result;
}

export async function readAsStringAsync(uri: string, options?: { encoding?: string }): Promise<string> {
  if (options?.encoding === 'base64') return requireDesktopBridge().fs.readBase64(uri);
  return requireDesktopBridge().fs.readText(uri);
}

export async function writeAsStringAsync(uri: string, contents: string, options?: { encoding?: string }): Promise<void> {
  requireDesktopBridge().fs.write(uri, contents, {
    encoding: options?.encoding === 'base64' ? 'base64' : 'utf8'
  });
}

export async function readDirectoryAsync(uri: string): Promise<string[]> {
  return new Directory(uri).list().map((entry) => entry.name);
}

export function createDownloadResumable(): never {
  throw new Error('桌面端不支持 legacy 下载任务');
}

export class FileSystemFile extends File {}
export class FileSystemDirectory extends Directory {}
export { FileMode };
