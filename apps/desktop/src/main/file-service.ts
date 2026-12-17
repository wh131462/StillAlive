import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DesktopDirectoryEntry, DesktopFileStat } from '@still-alive/types';

export const DATA_PROTOCOL = 'stillalive-data';
export type DataRoot = 'document' | 'cache';
export type FileModeValue = 'r' | 'rw' | 'w' | 'wa' | 'wt';

interface OpenHandle {
  fd: number;
  offset: number;
  size: number;
}

function errorCode(error: unknown): string | null {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : null;
}

/**
 * 应用数据目录内的文件服务。URI 形如
 * stillalive-data://document/media/example.jpg。
 * 所有路径在解析后必须仍位于对应根目录内。
 */
export class FileService {
  readonly roots: Record<DataRoot, string>;
  private readonly handles = new Map<number, OpenHandle>();
  private nextHandleId = 1;

  constructor(documentDirectory: string, cacheDirectory: string) {
    this.roots = {
      document: path.resolve(documentDirectory),
      cache: path.resolve(cacheDirectory)
    };
    fs.mkdirSync(this.roots.document, { recursive: true });
    fs.mkdirSync(this.roots.cache, { recursive: true });
  }

  resolveUri(uri: string): { root: DataRoot; absolutePath: string } {
    const schemeSeparator = uri.indexOf('://');
    if (schemeSeparator >= 0) {
      const pathStart = uri.indexOf('/', schemeSeparator + 3);
      const rawPath = pathStart >= 0 ? uri.slice(pathStart) : '';
      let decodedPath = rawPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        throw new Error(`无效的文件 URI：${uri}`);
      }
      if (decodedPath.split('/').some((segment) => segment === '..' || segment === '.')) {
        throw new Error('拒绝路径穿越');
      }
    }
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      throw new Error(`无效的文件 URI：${uri}`);
    }
    if (url.protocol !== `${DATA_PROTOCOL}:`) throw new Error(`不支持的文件 URI 协议：${url.protocol}`);
    const root = url.hostname as DataRoot;
    if (root !== 'document' && root !== 'cache') throw new Error(`未知的数据根目录：${root}`);
    let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (path.isAbsolute(relative)) throw new Error('拒绝访问绝对路径');
    const rootDirectory = this.roots[root];
    const absolutePath = path.resolve(rootDirectory, relative);
    if (absolutePath !== rootDirectory && !absolutePath.startsWith(rootDirectory + path.sep)) {
      throw new Error('拒绝访问应用数据目录之外的路径');
    }
    return { root, absolutePath };
  }

  uriFor(root: DataRoot, absolutePath: string, isDirectory: boolean): string {
    const rootDirectory = this.roots[root];
    const relative = path.relative(rootDirectory, path.resolve(absolutePath));
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('路径不在应用数据目录内');
    const encoded = relative.split(path.sep).filter(Boolean).map((segment) => encodeURIComponent(segment)).join('/');
    const base = `${DATA_PROTOCOL}://${root}/`;
    if (!encoded) return base;
    return `${base}${encoded}${isDirectory ? '/' : ''}`;
  }

  rootAndAbsolute(uri: string): { root: DataRoot; absolutePath: string } {
    return this.resolveUri(uri);
  }

  stat(uri: string): DesktopFileStat {
    const { absolutePath } = this.resolveUri(uri);
    try {
      const stat = fs.statSync(absolutePath);
      return {
        exists: true,
        isDirectory: stat.isDirectory(),
        size: stat.isFile() ? stat.size : 0,
        modificationTime: stat.mtimeMs,
        creationTime: stat.birthtimeMs
      };
    } catch (error) {
      if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') {
        return { exists: false, isDirectory: false, size: 0, modificationTime: 0, creationTime: 0 };
      }
      throw error;
    }
  }

  list(uri: string): DesktopDirectoryEntry[] {
    const { root, absolutePath } = this.resolveUri(uri);
    return fs.readdirSync(absolutePath, { withFileTypes: true }).map((entry) => {
      const entryPath = path.join(absolutePath, entry.name);
      const isDirectory = entry.isDirectory();
      return { uri: this.uriFor(root, entryPath, isDirectory), name: entry.name, isDirectory };
    });
  }

  mkdir(uri: string, options?: { intermediates?: boolean; idempotent?: boolean }): void {
    const { absolutePath } = this.resolveUri(uri);
    try {
      fs.mkdirSync(absolutePath, { recursive: Boolean(options?.intermediates) });
    } catch (error) {
      if (options?.idempotent && errorCode(error) === 'EEXIST') return;
      throw error;
    }
  }

  remove(uri: string, options?: { recursive?: boolean; idempotent?: boolean }): void {
    const { absolutePath } = this.resolveUri(uri);
    try {
      fs.rmSync(absolutePath, { recursive: Boolean(options?.recursive), force: Boolean(options?.idempotent) });
    } catch (error) {
      if (options?.idempotent && errorCode(error) === 'ENOENT') return;
      throw error;
    }
  }

  copy(fromUri: string, toUri: string, options?: { overwrite?: boolean }): void {
    const from = this.resolveUri(fromUri).absolutePath;
    const to = this.resolveUri(toUri).absolutePath;
    const overwrite = Boolean(options?.overwrite);
    if (fs.existsSync(to) && !overwrite) throw new Error('目标已存在');
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const stat = fs.statSync(from);
    if (stat.isDirectory()) {
      fs.cpSync(from, to, { recursive: true, force: overwrite, errorOnExist: !overwrite });
    } else {
      fs.copyFileSync(from, to);
    }
  }

  move(fromUri: string, toUri: string, options?: { overwrite?: boolean }): void {
    const from = this.resolveUri(fromUri).absolutePath;
    const to = this.resolveUri(toUri).absolutePath;
    const overwrite = Boolean(options?.overwrite);
    if (fs.existsSync(to)) {
      if (!overwrite) throw new Error('目标已存在');
      fs.rmSync(to, { recursive: true, force: true });
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
      fs.renameSync(from, to);
    } catch (error) {
      if (errorCode(error) !== 'EXDEV') throw error;
      fs.cpSync(from, to, { recursive: true });
      fs.rmSync(from, { recursive: true, force: true });
    }
  }

  rename(uri: string, newName: string): string {
    if (!newName || newName.includes('/') || newName.includes('\\') || newName === '.' || newName === '..') throw new Error('无效的新文件名');
    const { root, absolutePath } = this.resolveUri(uri);
    const nextPath = path.join(path.dirname(absolutePath), newName);
    fs.renameSync(absolutePath, nextPath);
    return this.uriFor(root, nextPath, this.stat(this.uriFor(root, nextPath, false)).isDirectory);
  }

  createFile(uri: string, options?: { intermediates?: boolean; overwrite?: boolean }): void {
    const { absolutePath } = this.resolveUri(uri);
    const exists = fs.existsSync(absolutePath);
    if (exists) {
      if (!options?.overwrite) throw new Error('文件已存在');
      fs.writeFileSync(absolutePath, '');
      return;
    }
    if (options?.intermediates) fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, '', { flag: 'wx' });
  }

  write(uri: string, data: string | Uint8Array, options?: { append?: boolean; encoding?: 'utf8' | 'base64' }): void {
    const { absolutePath } = this.resolveUri(uri);
    let buffer: Buffer;
    if (typeof data === 'string') {
      buffer = options?.encoding === 'base64' ? Buffer.from(data, 'base64') : Buffer.from(data, 'utf8');
    } else {
      buffer = Buffer.from(data);
    }
    if (options?.append) fs.appendFileSync(absolutePath, buffer);
    else fs.writeFileSync(absolutePath, buffer);
  }

  readText(uri: string): string {
    return fs.readFileSync(this.resolveUri(uri).absolutePath, 'utf8');
  }

  readBase64(uri: string): string {
    return fs.readFileSync(this.resolveUri(uri).absolutePath).toString('base64');
  }

  readBytes(uri: string): Uint8Array {
    const buffer = fs.readFileSync(this.resolveUri(uri).absolutePath);
    return Uint8Array.from(buffer);
  }

  md5(uri: string): string {
    const buffer = fs.readFileSync(this.resolveUri(uri).absolutePath);
    return crypto.createHash('md5').update(buffer).digest('hex');
  }

  openHandle(uri: string, mode: FileModeValue): { id: number; size: number } {
    const { absolutePath } = this.resolveUri(uri);
    const flags = mode === 'r' ? 'r' : mode === 'rw' ? 'r+' : mode === 'wa' ? 'a' : 'w';
    const fd = fs.openSync(absolutePath, flags);
    const size = fs.fstatSync(fd).size;
    const id = this.nextHandleId++;
    this.handles.set(id, { fd, offset: mode === 'wa' ? size : 0, size });
    return { id, size };
  }

  handleRead(handleId: number, length: number): { bytes: Uint8Array; offset: number } {
    const handle = this.requireHandle(handleId);
    const buffer = Buffer.allocUnsafe(Math.max(0, length));
    const bytesRead = fs.readSync(handle.fd, buffer, 0, buffer.length, handle.offset);
    handle.offset += bytesRead;
    return { bytes: Uint8Array.from(buffer.subarray(0, bytesRead)), offset: handle.offset };
  }

  handleWrite(handleId: number, bytes: Uint8Array): { offset: number } {
    const handle = this.requireHandle(handleId);
    const buffer = Buffer.from(bytes);
    const written = fs.writeSync(handle.fd, buffer, 0, buffer.length, handle.offset);
    handle.offset += written;
    handle.size = Math.max(handle.size, handle.offset);
    return { offset: handle.offset };
  }

  handleSeek(handleId: number, offset: number): void {
    const handle = this.requireHandle(handleId);
    handle.offset = Math.max(0, Math.trunc(offset));
  }

  handleClose(handleId: number): void {
    const handle = this.handles.get(handleId);
    if (!handle) return;
    this.handles.delete(handleId);
    fs.closeSync(handle.fd);
  }

  closeAllHandles(): void {
    for (const handleId of [...this.handles.keys()]) {
      try {
        this.handleClose(handleId);
      } catch {
        // 退出时的清理失败不需要阻塞应用退出。
      }
    }
  }

  private requireHandle(handleId: number): OpenHandle {
    const handle = this.handles.get(handleId);
    if (!handle) throw new Error(`文件句柄已关闭：${handleId}`);
    return handle;
  }
}
