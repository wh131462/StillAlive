import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';
import { DATA_PROTOCOL, FileService } from './file-service';
import { APP_HOST, APP_PROTOCOL } from './paths';

// Chromium 渲染进程只加载应用自身的打包资源。样式仍允许 inline，
// 因为 react-native-web 在运行时通过 style 标签注入布局样式。
const APP_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: stillalive-data:",
  "media-src 'self' blob: stillalive-data:",
  "font-src 'self' data:",
  "connect-src 'self' blob: https: http: ws: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' stillalive-data: blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join('; ');

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heic',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.weba': 'audio/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

export function contentTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

export function registerPrivilegedSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: DATA_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ]);
}

function isWithin(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

export function registerAppProtocol(rendererRoot: string): void {
  protocol.handle(APP_PROTOCOL, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== APP_HOST) return new Response('Not Found', { status: 404 });
      let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!relative) relative = 'index.html';
      let filePath = path.resolve(rendererRoot, relative);
      if (!isWithin(rendererRoot, filePath)) return new Response('Forbidden', { status: 403 });
      let exists = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
      if (!exists) {
        if (path.extname(relative) !== '') return new Response('Not Found', { status: 404 });
        filePath = path.join(rendererRoot, 'index.html');
        exists = fs.existsSync(filePath);
      }
      if (!exists) return new Response('Not Found', { status: 404 });
      const response = await net.fetch(pathToFileURL(filePath).toString());
      if (filePath === path.join(rendererRoot, 'index.html')) {
        const headers = new Headers(response.headers);
        headers.set('Content-Security-Policy', APP_CONTENT_SECURITY_POLICY);
        headers.set('Cache-Control', 'no-store');
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
      return response;
    } catch {
      return new Response('Internal Error', { status: 500 });
    }
  });
}

function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return null;
  return { start, end };
}

export function registerDataProtocol(files: FileService): void {
  protocol.handle(DATA_PROTOCOL, async (request) => {
    try {
      const absolutePath = files.resolveUri(request.url).absolutePath;
      const stat = fs.statSync(absolutePath);
      if (!stat.isFile()) return new Response('Not Found', { status: 404 });
      const contentType = contentTypeFor(absolutePath);
      const rangeHeader = request.headers.get('range');
      const range = rangeHeader ? parseRange(rangeHeader, stat.size) : null;
      if (rangeHeader && !range) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
      }
      if (request.method === 'HEAD') {
        return new Response(null, { status: 200, headers: { 'Content-Type': contentType, 'Content-Length': String(stat.size), 'Accept-Ranges': 'bytes' } });
      }
      const start = range?.start ?? 0;
      const end = range?.end ?? Math.max(0, stat.size - 1);
      const stream = stat.size === 0 ? Readable.from([]) : fs.createReadStream(absolutePath, { start, end });
      const body = Readable.toWeb(stream) as unknown as ConstructorParameters<typeof Response>[0];
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Length': String(stat.size === 0 ? 0 : end - start + 1),
        'Accept-Ranges': 'bytes'
      };
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
      return new Response(body, { status: range ? 206 : 200, headers });
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
  });
}
