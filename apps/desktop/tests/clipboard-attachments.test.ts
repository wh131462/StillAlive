import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  clipboard: {
    has: vi.fn(async () => false),
    read: vi.fn(async () => []),
    readText: vi.fn(async () => ''),
  },
}));

import {
  inferDesktopAttachmentMime,
  parseMacNsFilenamesPlist,
  parseUriListPaths,
  parseWindowsDropFiles,
  parseWindowsFileNameW,
} from '../src/main/clipboard-attachments';

describe('clipboard-attachments parsers', () => {
  it('parses macOS NSFilenamesPboardType plist with XML entity decoding', () => {
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<array>
  <string>/Users/test/Documents/report &amp; notes.pdf</string>
  <string>/Users/test/Pictures/a&lt;b&gt;&quot;c&quot;&apos;d.png</string>
</array>
</plist>`;
    expect(parseMacNsFilenamesPlist(plist)).toEqual([
      '/Users/test/Documents/report & notes.pdf',
      '/Users/test/Pictures/a<b>"c"\'d.png',
    ]);
  });

  it('parses file:// URI lists while skipping comments and blanks', () => {
    const root = process.platform === 'win32' ? 'C:\\Temp' : '/tmp';
    const hello = path.join(root, 'hello world.txt');
    const pdf = path.join(root, 'a.pdf');
    const raw = [
      '# comment',
      '',
      pathToFileURL(hello).href,
      'https://example.com/skip',
      pathToFileURL(pdf).href,
      '',
    ].join('\r\n');
    expect(parseUriListPaths(raw)).toEqual([
      hello,
      pdf,
    ]);
  });

  it('parses Windows DROPFILES buffers for UTF-16LE and ANSI modes', () => {
    const headerWide = Buffer.alloc(20);
    headerWide.writeUInt32LE(20, 0);
    headerWide.writeUInt32LE(1, 16);
    const bodyWide = Buffer.from('C:\\Temp\\a.pdf\0C:\\Temp\\b.png\0\0', 'utf16le');
    expect(parseWindowsDropFiles(Buffer.concat([headerWide, bodyWide]))).toEqual([
      'C:\\Temp\\a.pdf',
      'C:\\Temp\\b.png',
    ]);

    const headerAnsi = Buffer.alloc(20);
    headerAnsi.writeUInt32LE(20, 0);
    headerAnsi.writeUInt32LE(0, 16);
    const bodyAnsi = Buffer.from('C:\\Temp\\c.txt\0\0', 'latin1');
    expect(parseWindowsDropFiles(Buffer.concat([headerAnsi, bodyAnsi]))).toEqual([
      'C:\\Temp\\c.txt',
    ]);

    expect(parseWindowsDropFiles(Buffer.alloc(10))).toEqual([]);
  });

  it('parses Windows FileNameW null-terminated UTF-16LE buffer', () => {
    const buf = Buffer.from('C:\\Docs\\demo.docx\0ignored', 'utf16le');
    expect(parseWindowsFileNameW(buf)).toEqual(['C:\\Docs\\demo.docx']);
  });

  it('infers desktop attachment MIME without charset suffix', () => {
    expect(inferDesktopAttachmentMime('/a/b/doc.md')).toBe('text/markdown');
    expect(inferDesktopAttachmentMime('/a/b/sheet.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(inferDesktopAttachmentMime('/a/b/file.pdf')).toBe('application/pdf');
    expect(inferDesktopAttachmentMime('/a/b/raw.unknown')).toBe('application/octet-stream');
  });
});
