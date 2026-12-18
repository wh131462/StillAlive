import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, type BrowserWindow, type FileFilter, type OpenDialogOptions, type SaveDialogOptions } from 'electron';
import type {
  DesktopDialogFileFilter,
  DesktopPickDirectoryOptions,
  DesktopPickDirectoryResult,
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

function collectMatchingFiles(directory: string, extensions: Set<string>): string[] {
  const matches: string[] = [];
  const visited = new Set<string>();
  const visit = (current: string): void => {
    let realPath: string;
    try {
      realPath = fs.realpathSync(current);
    } catch {
      return;
    }
    if (visited.has(realPath)) return;
    visited.add(realPath);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).slice(1).toLowerCase();
      if (extensions.size === 0 || extensions.has(extension)) matches.push(entryPath);
    }
  };
  visit(directory);
  return matches;
}

export async function pickDirectoryThroughDialog(
  parent: BrowserWindow | null,
  files: FileService,
  options?: DesktopPickDirectoryOptions
): Promise<DesktopPickDirectoryResult> {
  const dialogOptions: OpenDialogOptions = {
    title: options?.title ?? '选择文件夹',
    properties: ['openDirectory' as const]
  };
  const result = parent ? await dialog.showOpenDialog(parent, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled || !result.filePaths[0]) return { canceled: true, files: [] };

  const extensions = new Set<string>();
  for (const filter of toFilters(options?.filters) ?? []) {
    for (const extension of filter.extensions) extensions.add(extension.toLowerCase());
  }
  const picked: DesktopPickedFile[] = [];
  for (const filePath of collectMatchingFiles(result.filePaths[0], extensions)) {
    picked.push(await copyPickedFileIntoCache(files, filePath));
  }
  return { canceled: false, files: picked };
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
