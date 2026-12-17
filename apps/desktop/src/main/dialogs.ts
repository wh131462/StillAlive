import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, type BrowserWindow, type FileFilter, type OpenDialogOptions, type SaveDialogOptions } from 'electron';
import type {
  DesktopDialogFileFilter,
  DesktopPickFilesOptions,
  DesktopPickFilesResult,
  DesktopPickedFile,
  DesktopSaveFileOptions,
  DesktopSaveFileResult
} from '@still-alive/types';
import { FileService } from './file-service';

function toFilters(filters: DesktopDialogFileFilter[] | undefined): FileFilter[] | undefined {
  if (!filters?.length) return undefined;
  const result = filters
    .filter((filter) => filter && typeof filter.name === 'string' && Array.isArray(filter.extensions))
    .map((filter) => ({
      name: filter.name,
      extensions: filter.extensions.filter((extension): extension is string => typeof extension === 'string').map((extension) => extension.replace(/^\./, ''))
    }))
    .filter((filter) => filter.extensions.length > 0);
  return result.length > 0 ? result : undefined;
}

async function copyPickedFileIntoCache(files: FileService, pickedPath: string): Promise<DesktopPickedFile> {
  const importDirectory = path.join(files.roots.cache, 'imports');
  fs.mkdirSync(importDirectory, { recursive: true });
  const extension = path.extname(pickedPath).replace(/[^A-Za-z0-9.]/g, '').slice(0, 16);
  const destination = path.join(importDirectory, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${extension}`);
  await fs.promises.copyFile(pickedPath, destination);
  return {
    name: path.basename(pickedPath),
    uri: files.uriFor('cache', destination, false),
    size: fs.statSync(destination).size
  };
}

export async function pickFilesThroughDialog(
  parent: BrowserWindow | null,
  files: FileService,
  options?: DesktopPickFilesOptions
): Promise<DesktopPickFilesResult> {
  const dialogOptions: OpenDialogOptions = {
    title: options?.title ?? '选择文件',
    properties: options?.multiple ? ['openFile' as const, 'multiSelections' as const] : ['openFile' as const]
  };
  const filters = toFilters(options?.filters);
  if (filters) dialogOptions.filters = filters;
  const result = parent ? await dialog.showOpenDialog(parent, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled) return { canceled: true, files: [] };
  return { canceled: false, files: await Promise.all(result.filePaths.map((filePath) => copyPickedFileIntoCache(files, filePath))) };
}

export async function saveFileThroughDialog(
  parent: BrowserWindow | null,
  files: FileService,
  options: DesktopSaveFileOptions
): Promise<DesktopSaveFileResult> {
  const sourcePath = files.resolveUri(options.sourceUri).absolutePath;
  const sourceName = path.basename(sourcePath);
  const defaultName = options.defaultName ? path.basename(options.defaultName) : sourceName;
  const defaultPath = path.join(app.getPath('downloads'), defaultName);
  const dialogOptions: SaveDialogOptions = {
    title: options.title ?? '保存文件',
    defaultPath
  };
  const filters = toFilters(options.filters);
  if (filters) dialogOptions.filters = filters;
  const result = parent ? await dialog.showSaveDialog(parent, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
  if (result.canceled || !result.filePath) return { canceled: true };
  if (path.resolve(result.filePath) === path.resolve(sourcePath)) return { canceled: false, filePath: result.filePath };
  await fs.promises.copyFile(sourcePath, result.filePath);
  return { canceled: false, filePath: result.filePath };
}
