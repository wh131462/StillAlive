import { File, Paths } from 'expo-file-system';

const BACKUP_PREFIX = 'still-alive-';
const BACKUP_EXTENSION = '.zip';

/** 导出成功后保留的备份份数：当前这份 + 上一份。 */
export const BACKUP_RETENTION = 2;

export interface BackupFileInfo {
  uri: string;
  name: string;
  size: number;
  modifiedAt: number | null;
}

export function listBackupFiles(): BackupFileInfo[] {
  try {
    return Paths.cache.list()
      .filter((item): item is File => item instanceof File && item.name.startsWith(BACKUP_PREFIX) && item.name.endsWith(BACKUP_EXTENSION))
      .map((file) => ({ uri: file.uri, name: file.name, size: file.size ?? 0, modifiedAt: file.modificationTime ?? null }))
      .sort((left, right) => (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0));
  } catch {
    return [];
  }
}

export function deleteBackupFile(uri: string): void {
  const file = new File(uri);
  if (file.exists) file.delete();
}

/** 只保留最近 keep 份。只在导出成功后调用，失败或取消时旧备份不动。 */
export function pruneBackupFiles(keep: number = BACKUP_RETENTION): void {
  for (const file of listBackupFiles().slice(Math.max(0, keep))) {
    try { deleteBackupFile(file.uri); } catch { /* 清理旧备份失败不影响本次导出 */ }
  }
  try {
    for (const item of Paths.cache.list()) {
      if (item instanceof File && item.name.startsWith(BACKUP_PREFIX) && item.name.endsWith(`${BACKUP_EXTENSION}.tmp`)) item.delete();
    }
  } catch {
    // 残留下载中的临时包清理失败不影响本次导出。
  }
}
