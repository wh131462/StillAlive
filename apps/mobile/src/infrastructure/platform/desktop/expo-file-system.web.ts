import { requireDesktopBridge } from './desktop-bridge';

type UriInput = string | File | Directory;

function bridge() {
  return requireDesktopBridge();
}

function inputUri(value: UriInput): string {
  return typeof value === 'string' ? value : value.uri;
}

function isAbsoluteUri(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value);
}

function joinUri(...inputs: UriInput[]): string {
  let result = '';
  for (const input of inputs) {
    const part = inputUri(input);
    if (!result) {
      result = part;
      continue;
    }
    if (isAbsoluteUri(part)) {
      result = part;
      continue;
    }
    const segments = part.split('/').filter((segment) => segment.length > 0);
    if (segments.length === 0) {
      if (!result.endsWith('/')) result += '/';
      continue;
    }
    if (!result.endsWith('/')) result += '/';
    result += segments.map((segment) => encodeURIComponent(segment)).join('/');
  }
  return result;
}

function ensureTrailingSlash(uri: string): string {
  return uri.endsWith('/') ? uri : `${uri}/`;
}

function withoutTrailingSlash(uri: string): string {
  return uri.length > 1 && uri.endsWith('/') ? uri.slice(0, -1) : uri;
}

function nameOf(uri: string): string {
  const trimmed = withoutTrailingSlash(uri);
  const index = trimmed.lastIndexOf('/');
  return decodeURIComponent(index >= 0 ? trimmed.slice(index + 1) : trimmed);
}

function parentOf(uri: string): string {
  const trimmed = withoutTrailingSlash(uri);
  const index = trimmed.lastIndexOf('/');
  const schemeEnd = trimmed.indexOf('://');
  if (index < 0 || (schemeEnd >= 0 && index <= schemeEnd + 2)) return ensureTrailingSlash(uri);
  return trimmed.slice(0, index + 1);
}

export enum FileMode {
  ReadWrite = 'rw',
  ReadOnly = 'r',
  WriteOnly = 'w',
  Append = 'wa',
  Truncate = 'wt'
}

export const EncodingType = {
  UTF8: 'utf8',
  Base64: 'base64'
} as const;

export interface FileWriteOptions {
  encoding?: 'utf8' | 'base64';
  append?: boolean;
}

export interface FileCreateOptions {
  intermediates?: boolean;
  overwrite?: boolean;
}

export interface DirectoryCreateOptions {
  intermediates?: boolean;
  idempotent?: boolean;
}

export interface RelocationOptions {
  overwrite?: boolean;
}

export class FileHandle {
  private readonly handleId: number;
  private readonly fileSize: number;
  private currentOffset = 0;

  constructor(uri: string, mode: FileMode) {
    const result = bridge().fs.openHandle(uri, mode);
    this.handleId = result.id;
    this.fileSize = result.size;
  }

  get offset(): number | null {
    return this.currentOffset;
  }

  set offset(value: number | null) {
    if (value === null) return;
    this.currentOffset = value;
    bridge().fs.handleSeek(this.handleId, value);
  }

  get size(): number | null {
    return this.fileSize;
  }

  readBytes(length: number): Uint8Array {
    const result = bridge().fs.handleRead(this.handleId, length);
    this.currentOffset = result.offset;
    return result.bytes;
  }

  writeBytes(bytes: Uint8Array): void {
    const result = bridge().fs.handleWrite(this.handleId, bytes);
    this.currentOffset = result.offset;
  }

  close(): void {
    bridge().fs.handleClose(this.handleId);
  }
}

export class File {
  uri: string;

  constructor(...uris: UriInput[]) {
    if (uris.length === 0) throw new Error('File 需要一个 URI');
    this.uri = joinUri(...uris);
  }

  get name(): string {
    return nameOf(this.uri);
  }

  get extension(): string {
    const name = this.name;
    const index = name.lastIndexOf('.');
    return index > 0 ? name.slice(index) : '';
  }

  get parentDirectory(): Directory {
    return new Directory(parentOf(this.uri));
  }

  get exists(): boolean {
    return bridge().fs.stat(this.uri).exists;
  }

  get size(): number {
    return bridge().fs.stat(this.uri).size;
  }

  get md5(): string {
    return this.exists ? bridge().fs.md5(this.uri) : '';
  }

  get modificationTime(): number | null {
    const stat = bridge().fs.stat(this.uri);
    return stat.exists ? stat.modificationTime : null;
  }

  get lastModified(): number | null {
    return this.modificationTime;
  }

  get creationTime(): number | null {
    const stat = bridge().fs.stat(this.uri);
    return stat.exists ? stat.creationTime : null;
  }

  get type(): string {
    const extension = this.extension.toLowerCase();
    if (extension === '.png') return 'image/png';
    if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
    if (extension === '.webp') return 'image/webp';
    if (extension === '.gif') return 'image/gif';
    if (extension === '.pdf') return 'application/pdf';
    if (extension === '.epub') return 'application/epub+zip';
    return 'application/octet-stream';
  }

  async text(): Promise<string> {
    return bridge().fs.readText(this.uri);
  }

  textSync(): string {
    return bridge().fs.readTextSync(this.uri);
  }

  async base64(): Promise<string> {
    return bridge().fs.readBase64(this.uri);
  }

  base64Sync(): string {
    return bridge().fs.readBase64Sync(this.uri);
  }

  async bytes(): Promise<Uint8Array> {
    return bridge().fs.readBytes(this.uri);
  }

  bytesSync(): Uint8Array {
    return bridge().fs.readBytesSync(this.uri);
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    const bytes = await this.bytes();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  create(options?: FileCreateOptions): void {
    bridge().fs.createFile(this.uri, options);
  }

  write(content: string | Uint8Array, options?: FileWriteOptions): void {
    bridge().fs.write(this.uri, content, options);
  }

  delete(): void {
    bridge().fs.remove(this.uri, { recursive: false });
  }

  async copy(destination: Directory | File, options?: RelocationOptions): Promise<void> {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.copy(this.uri, destinationUri, options);
  }

  async move(destination: Directory | File, options?: RelocationOptions): Promise<void> {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.move(this.uri, destinationUri, options);
    this.uri = destinationUri;
  }

  copySync(destination: Directory | File, options?: RelocationOptions): void {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.copy(this.uri, destinationUri, options);
  }

  moveSync(destination: Directory | File, options?: RelocationOptions): void {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.move(this.uri, destinationUri, options);
    this.uri = destinationUri;
  }

  rename(newName: string): void {
    this.uri = bridge().fs.rename(this.uri, newName);
  }

  open(mode: FileMode = FileMode.ReadWrite): FileHandle {
    return new FileHandle(this.uri, mode);
  }

  static async pickFileAsync(): Promise<never> {
    throw new Error('桌面文件选择器尚未接入');
  }

  static async pickDirectoryAsync(): Promise<never> {
    throw new Error('桌面目录选择器尚未接入');
  }
}

export class Directory {
  uri: string;

  constructor(...uris: UriInput[]) {
    if (uris.length === 0) throw new Error('Directory 需要一个 URI');
    this.uri = ensureTrailingSlash(joinUri(...uris));
  }

  get name(): string {
    return nameOf(this.uri);
  }

  get parentDirectory(): Directory {
    return new Directory(parentOf(this.uri));
  }

  get exists(): boolean {
    return bridge().fs.stat(this.uri).exists;
  }

  get size(): number | null {
    const stat = bridge().fs.stat(this.uri);
    return stat.exists ? stat.size : null;
  }

  create(options?: DirectoryCreateOptions): void {
    bridge().fs.mkdir(this.uri, options);
  }

  delete(): void {
    bridge().fs.remove(this.uri, { recursive: true });
  }

  list(): (Directory | File)[] {
    return bridge().fs.list(this.uri).map((entry) => (entry.isDirectory ? new Directory(entry.uri) : new File(entry.uri)));
  }

  createFile(name: string, _mimeType: string | null): File {
    return new File(this.uri, name);
  }

  createDirectory(name: string): Directory {
    return new Directory(this.uri, name);
  }

  async copy(destination: Directory | File, options?: RelocationOptions): Promise<void> {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.copy(this.uri, destinationUri, options);
  }

  async move(destination: Directory | File, options?: RelocationOptions): Promise<void> {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.move(this.uri, destinationUri, options);
    this.uri = ensureTrailingSlash(destinationUri);
  }

  copySync(destination: Directory | File, options?: RelocationOptions): void {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.copy(this.uri, destinationUri, options);
  }

  moveSync(destination: Directory | File, options?: RelocationOptions): void {
    const destinationUri = destination instanceof Directory ? joinUri(destination.uri, this.name) : destination.uri;
    bridge().fs.move(this.uri, destinationUri, options);
    this.uri = ensureTrailingSlash(destinationUri);
  }

  rename(newName: string): void {
    this.uri = ensureTrailingSlash(bridge().fs.rename(this.uri, newName));
  }

  static async pickDirectoryAsync(): Promise<never> {
    throw new Error('桌面目录选择器尚未接入');
  }
}

export class Paths {
  static get document(): Directory {
    return new Directory(bridge().paths.document);
  }

  static get cache(): Directory {
    return new Directory(bridge().paths.cache);
  }

  static get bundle(): Directory {
    return new Directory(bridge().paths.document);
  }

  static info(...uris: string[]): { exists: boolean; isDirectory: boolean | null } {
    if (uris.length !== 1) throw new Error('Paths.info 只接受一个 URI');
    const stat = bridge().fs.stat(uris[0]!);
    return { exists: stat.exists, isDirectory: stat.exists ? stat.isDirectory : null };
  }

  static get totalDiskSpace(): number {
    return 0;
  }

  static get availableDiskSpace(): number {
    return 0;
  }
}
