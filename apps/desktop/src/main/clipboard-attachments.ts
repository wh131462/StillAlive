import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipboard } from 'electron';
import type { DesktopClipboardAttachment } from '@still-alive/types';
import type { FileService } from './file-service';
import { contentTypeFor } from './protocol';

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

export function parseMacNsFilenamesPlist(raw: string): string[] {
  const results: string[] = [];
  const regex = /<string>([\s\S]*?)<\/string>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const content = match[1];
    if (!content) continue;
    const decoded = decodeXmlEntities(content).trim();
    if (decoded) results.push(decoded);
  }
  return results;
}

export function parseUriListPaths(raw: string): string[] {
  const results: string[] = [];
  const lines = raw.replace(/\0/g, '\n').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!trimmed.toLowerCase().startsWith('file://')) continue;
    try {
      const converted = fileURLToPath(trimmed);
      if (converted) results.push(converted);
    } catch {
      // ignore malformed URI entries
    }
  }
  return results;
}

export function parseWindowsDropFiles(buffer: Buffer): string[] {
  if (buffer.length < 20) return [];
  const offset = buffer.readUInt32LE(0);
  const fWide = buffer.readUInt32LE(16);
  if (offset < 20 || offset >= buffer.length) return [];

  const body = buffer.subarray(offset);
  const results: string[] = [];
  if (fWide !== 0) {
    const decoded = body.toString('utf16le');
    for (const part of decoded.split('\0')) {
      if (!part) break;
      const trimmed = part.trim();
      if (trimmed) results.push(trimmed);
    }
  } else {
    const decoded = body.toString('latin1');
    for (const part of decoded.split('\0')) {
      if (!part) break;
      const trimmed = part.trim();
      if (trimmed) results.push(trimmed);
    }
  }
  return results;
}

export function parseWindowsFileNameW(buffer: Buffer): string[] {
  if (buffer.length < 2) return [];
  const decoded = buffer.toString('utf16le');
  const first = decoded.split('\0')[0]?.trim() ?? '';
  return first ? [first] : [];
}

export function inferDesktopAttachmentMime(filePath: string): string {
  const raw = contentTypeFor(filePath);
  const base = raw.split(';')[0]?.trim();
  return base || 'application/octet-stream';
}

function imageExtFromMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/png': return '.png';
    case 'image/jpeg':
    case 'image/jpg': return '.jpg';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    case 'image/bmp': return '.bmp';
    default: return '.png';
  }
}

async function readBlobFromItems(items: Electron.ClipboardItem[], format: string): Promise<Blob | null> {
  const lower = format.toLowerCase();
  for (const item of items) {
    const matched = item.types.find((type) => type.toLowerCase() === lower);
    if (!matched) continue;
    try {
      const value = await item.getType(matched);
      if (value && typeof value === 'object' && 'arrayBuffer' in value && typeof value.arrayBuffer === 'function') {
        return value as Blob;
      }
    } catch {
      // ignore unreadable entry
    }
  }
  return null;
}

async function readCandidateFilePaths(items: Electron.ClipboardItem[]): Promise<string[]> {
  if (process.platform === 'darwin') {
    const plistBlob = await readBlobFromItems(items, 'electron application/osclipboard;format="NSFilenamesPboardType"');
    if (plistBlob) {
      const parsed = parseMacNsFilenamesPlist(await plistBlob.text());
      if (parsed.length > 0) return parsed;
    }
    const fileUrlBlob = await readBlobFromItems(items, 'electron application/osclipboard;format="public.file-url"');
    if (fileUrlBlob) {
      const parsed = parseUriListPaths(await fileUrlBlob.text());
      if (parsed.length > 0) return parsed;
    }
  }

  if (process.platform === 'win32') {
    const dropBlob = await readBlobFromItems(items, 'electron application/osclipboard;format="CF_HDROP"');
    if (dropBlob) {
      const parsed = parseWindowsDropFiles(Buffer.from(await dropBlob.arrayBuffer()));
      if (parsed.length > 0) return parsed;
    }
    const fileNameBlob = await readBlobFromItems(items, 'electron application/osclipboard;format="FileNameW"');
    if (fileNameBlob) {
      const parsed = parseWindowsFileNameW(Buffer.from(await fileNameBlob.arrayBuffer()));
      if (parsed.length > 0) return parsed;
    }
  }

  const uriListBlob = await readBlobFromItems(items, 'text/uri-list');
  if (uriListBlob) {
    const parsed = parseUriListPaths(await uriListBlob.text());
    if (parsed.length > 0) return parsed;
  }
  return [];
}

function ensurePasteDir(files: FileService): string {
  const dir = path.join(files.roots.cache, 'lan-paste');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function formatClockTag(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export async function readDesktopClipboardAttachments(
  files: FileService,
): Promise<DesktopClipboardAttachment[]> {
  let items: Electron.ClipboardItem[];
  try {
    items = await clipboard.read();
  } catch {
    return [];
  }
  if (!items.length) return [];

  const rawPaths = await readCandidateFilePaths(items);
  const seen = new Set<string>();
  const regularPaths: string[] = [];

  for (const candidate of rawPaths) {
    const normalized = path.resolve(candidate);
    if (seen.has(normalized)) continue;
    try {
      const stat = fs.statSync(normalized);
      if (stat.isFile()) {
        seen.add(normalized);
        regularPaths.push(normalized);
      }
    } catch {
      // ignore missing/inaccessible paths
    }
  }

  if (regularPaths.length > 0) {
    const dir = ensurePasteDir(files);
    const attachments: DesktopClipboardAttachment[] = [];
    for (const sourcePath of regularPaths) {
      const name = path.basename(sourcePath);
      const ext = path.extname(name).replace(/[^A-Za-z0-9.]/g, '').slice(0, 16);
      const dest = path.join(dir, `paste-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
      await fs.promises.copyFile(sourcePath, dest);
      const stat = await fs.promises.stat(dest);
      attachments.push({
        name,
        uri: files.uriFor('cache', dest, false),
        mimeType: inferDesktopAttachmentMime(sourcePath),
        size: stat.size,
      });
    }
    return attachments;
  }

  const preferredImageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
  for (const item of items) {
    const matchedType = preferredImageTypes.find((type) =>
      item.types.some((t) => t.toLowerCase() === type),
    );
    if (!matchedType) continue;
    const blob = await readBlobFromItems([item], matchedType);
    if (!blob) continue;
    const buffer = Buffer.from(await blob.arrayBuffer());
    if (buffer.length === 0) continue;
    const dir = ensurePasteDir(files);
    const ext = imageExtFromMime(matchedType);
    const dest = path.join(dir, `paste-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    await fs.promises.writeFile(dest, buffer);
    return [{
      name: `剪贴板图片-${formatClockTag(new Date())}${ext}`,
      uri: files.uriFor('cache', dest, false),
      mimeType: matchedType,
      size: buffer.length,
    }];
  }

  return [];
}
