import { requireOptionalNativeModule } from 'expo-modules-core';
import { Buffer } from 'buffer';

export interface NativeArchiveBytesEntry {
  path: string;
  base64: string;
  compress: boolean;
}

export interface NativeArchiveFileEntry {
  path: string;
  sourceUri: string;
}

export type NativeArchiveEntry = NativeArchiveBytesEntry | NativeArchiveFileEntry;

export interface NativeArchiveProgress {
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
}

export interface NativeArchiveOptions {
  outputUri: string;
  schemaVersion: number;
  exportedAt: string;
  appVersion: string;
  entries: NativeArchiveEntry[];
}

interface NativeBackupArchiveModule {
  writeArchiveAsync(options: NativeArchiveOptions): Promise<{ size: number }>;
  cancelArchiveAsync(): Promise<void>;
  beginExportSessionAsync(): Promise<void>;
  endExportSessionAsync(): Promise<void>;
  addListener(eventName: 'onArchiveProgress', listener: (progress: NativeArchiveProgress) => void): { remove(): void };
}

/** 旧构建或 Web 上没有这个模块时返回 null，调用方回退到 fflate 打包。 */
export const nativeBackupArchive = requireOptionalNativeModule<NativeBackupArchiveModule>('StillAliveBackupArchive');

export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** Android 前台服务 + 屏幕常亮；iOS 后台任务 + 屏幕常亮。模块缺失时静默跳过。 */
export async function beginExportSession(): Promise<void> {
  await nativeBackupArchive?.beginExportSessionAsync().catch(() => undefined);
}

export async function endExportSession(): Promise<void> {
  await nativeBackupArchive?.endExportSessionAsync().catch(() => undefined);
}
