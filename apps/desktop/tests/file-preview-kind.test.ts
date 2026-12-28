import { describe, expect, it } from 'vitest';
import {
  classifyPreviewFile,
  formatJsonPreview,
  isDarkPreviewKind,
  isHorizontalInteractiveKind,
  isTsvFile,
  parseCsvPreviewRows,
  previewFormatLabel,
  previewKindTitle,
  previewStageColor,
  sanitizePreviewHtml,
  usesDomDocumentRenderer,
  usesDomImageRenderer,
} from '../../mobile/src/features/files/file-preview-kind';

describe('file-preview-kind', () => {
  it('classifies PDF, media, office, ebook, structured data, archive, font, cad, code, and unsupported files', () => {
    expect(classifyPreviewFile({ name: 'report.pdf', type: 'application/octet-stream' })).toBe('pdf');
    expect(classifyPreviewFile({ name: 'scan', type: 'application/pdf' })).toBe('pdf');
    expect(classifyPreviewFile({ name: 'photo.HEIC', type: 'application/octet-stream' })).toBe('image');
    expect(classifyPreviewFile({ name: 'design.psd', type: 'application/octet-stream' })).toBe('image');
    expect(classifyPreviewFile({ name: 'scan.tiff', type: 'application/octet-stream' })).toBe('image');
    expect(classifyPreviewFile({ name: 'vector.svg', type: 'image/svg+xml' })).toBe('image');
    expect(classifyPreviewFile({ name: 'raw.dng', type: 'application/octet-stream' })).toBe('image');
    expect(classifyPreviewFile({ name: 'clip.mov', type: 'video/quicktime' })).toBe('video');
    expect(classifyPreviewFile({ name: 'stream.ts', type: 'video/mp2t' })).toBe('video');
    expect(classifyPreviewFile({ name: 'track.m4a', type: 'application/octet-stream' })).toBe('audio');
    expect(classifyPreviewFile({ name: 'memo.caf', type: 'application/octet-stream' })).toBe('audio');

    expect(classifyPreviewFile({ name: 'doc.docx', type: 'application/octet-stream' })).toBe('docx');
    expect(classifyPreviewFile({ name: 'legacy.doc', type: 'application/msword' })).toBe('doc');
    expect(classifyPreviewFile({ name: 'sheet.xlsx', type: 'application/octet-stream' })).toBe('xlsx');
    expect(classifyPreviewFile({ name: 'legacy.xls', type: 'application/vnd.ms-excel' })).toBe('xlsx');
    expect(classifyPreviewFile({ name: 'slides.pptx', type: 'application/octet-stream' })).toBe('pptx');
    expect(classifyPreviewFile({ name: 'legacy.ppt', type: 'application/vnd.ms-powerpoint' })).toBe('ppt');
    expect(classifyPreviewFile({ name: 'mail.msg', type: 'application/octet-stream' })).toBe('msg');
    expect(classifyPreviewFile({ name: 'book.epub', type: 'application/octet-stream' })).toBe('epub');
    expect(classifyPreviewFile({ name: 'book.mobi', type: 'application/octet-stream' })).toBe('mobi');
    expect(classifyPreviewFile({ name: 'book.azw3', type: 'application/octet-stream' })).toBe('mobi');

    expect(classifyPreviewFile({ name: 'notes.md', type: 'application/octet-stream' })).toBe('markdown');
    expect(classifyPreviewFile({ name: 'page.html', type: 'application/octet-stream' })).toBe('html');
    expect(classifyPreviewFile({ name: 'config.json', type: 'application/octet-stream' })).toBe('json');
    expect(classifyPreviewFile({ name: 'tsconfig.jsonc', type: 'application/octet-stream' })).toBe('json');
    expect(classifyPreviewFile({ name: 'table.csv', type: 'application/octet-stream' })).toBe('csv');
    expect(classifyPreviewFile({ name: 'table.tsv', type: 'application/octet-stream' })).toBe('csv');
    expect(isTsvFile({ name: 'table.tsv', type: 'application/octet-stream' })).toBe(true);
    expect(classifyPreviewFile({ name: 'pom.xml', type: 'application/octet-stream' })).toBe('xml');
    expect(classifyPreviewFile({ name: 'movie.srt', type: 'application/octet-stream' })).toBe('subtitle');
    expect(classifyPreviewFile({ name: 'lyrics.vtt', type: 'text/vtt' })).toBe('subtitle');
    expect(classifyPreviewFile({ name: 'style.ass', type: 'application/octet-stream' })).toBe('subtitle');
    expect(classifyPreviewFile({ name: 'archive.zip', type: 'application/zip' })).toBe('zip');
    expect(classifyPreviewFile({ name: 'font.ttf', type: 'application/octet-stream' })).toBe('font');
    expect(classifyPreviewFile({ name: 'font.woff2', type: 'font/woff2' })).toBe('font');
    expect(classifyPreviewFile({ name: 'plan.dxf', type: 'application/octet-stream' })).toBe('cad');
    expect(classifyPreviewFile({ name: 'part.stl', type: 'model/stl' })).toBe('cad');
    expect(classifyPreviewFile({ name: 'scene.glb', type: 'model/gltf-binary' })).toBe('cad');

    expect(classifyPreviewFile({ name: 'app.ts', type: 'application/octet-stream' })).toBe('text');
    expect(classifyPreviewFile({ name: '.gitignore', type: 'application/octet-stream' })).toBe('text');
    expect(classifyPreviewFile({ name: 'Dockerfile', type: 'application/octet-stream' })).toBe('text');
    expect(classifyPreviewFile({ name: 'installer.exe', type: 'application/octet-stream' })).toBe('unsupported');
    expect(classifyPreviewFile({ name: 'dump.bin', type: 'application/octet-stream' })).toBe('unsupported');
  });

  it('routes specialized images and document types to the DOM renderer', () => {
    expect(usesDomImageRenderer({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);
    expect(usesDomImageRenderer({ name: 'photo.heic', type: 'image/heic' })).toBe(false);
    expect(usesDomImageRenderer({ name: 'vector.svg', type: 'image/svg+xml' })).toBe(true);
    expect(usesDomImageRenderer({ name: 'layer.psd', type: 'application/octet-stream' })).toBe(true);
    expect(usesDomImageRenderer({ name: 'scan.tiff', type: 'image/tiff' })).toBe(true);
    expect(usesDomImageRenderer({ name: 'shot.dng', type: 'application/octet-stream' })).toBe(true);

    expect(usesDomDocumentRenderer('image', { name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);
    expect(usesDomDocumentRenderer('image', { name: 'layer.psd', type: 'application/octet-stream' })).toBe(true);
    expect(usesDomDocumentRenderer('docx', { name: 'a.docx', type: 'application/octet-stream' })).toBe(true);
    expect(usesDomDocumentRenderer('xlsx', { name: 'a.xlsx', type: 'application/octet-stream' })).toBe(true);
    expect(usesDomDocumentRenderer('pptx', { name: 'a.pptx', type: 'application/octet-stream' })).toBe(true);
    expect(usesDomDocumentRenderer('zip', { name: 'a.zip', type: 'application/zip' })).toBe(true);
    expect(usesDomDocumentRenderer('cad', { name: 'a.glb', type: 'model/gltf-binary' })).toBe(true);
    expect(usesDomDocumentRenderer('markdown', { name: 'a.md', type: 'text/markdown' })).toBe(true);
    expect(usesDomDocumentRenderer('pdf', { name: 'a.pdf', type: 'application/pdf' })).toBe(false);
    expect(usesDomDocumentRenderer('html', { name: 'a.html', type: 'text/html' })).toBe(false);
    expect(usesDomDocumentRenderer('audio', { name: 'a.mp3', type: 'audio/mpeg' })).toBe(false);

    expect(isHorizontalInteractiveKind('pdf', { name: 'a.pdf', type: 'application/pdf' })).toBe(true);
    expect(isHorizontalInteractiveKind('html', { name: 'a.html', type: 'text/html' })).toBe(true);
    expect(isHorizontalInteractiveKind('xlsx', { name: 'a.xlsx', type: 'application/octet-stream' })).toBe(true);
    expect(isHorizontalInteractiveKind('image', { name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);
    expect(isHorizontalInteractiveKind('audio', { name: 'song.mp3', type: 'audio/mpeg' })).toBe(false);
  });

  it('uses dark chrome for image, video, and cad stages and consistent theme colors', () => {
    expect(isDarkPreviewKind('image')).toBe(true);
    expect(isDarkPreviewKind('video')).toBe(true);
    expect(isDarkPreviewKind('cad')).toBe(true);
    expect(isDarkPreviewKind('pdf')).toBe(false);
    expect(isDarkPreviewKind('markdown')).toBe(false);
    expect(isDarkPreviewKind('text')).toBe(false);

    expect(previewStageColor('moss', true)).toBe('#111412');
    expect(previewStageColor('moss', false)).toBe('#EAE8E0');
    expect(previewStageColor('sand', false)).toBe('#E9E1D4');
    expect(previewStageColor('midnight', false)).toBe('#0E1310');

    expect(previewKindTitle('docx')).toBe('Word 文档信息');
    expect(previewKindTitle('xlsx')).toBe('表格信息');
    expect(previewKindTitle('cad')).toBe('模型 / CAD 信息');
  });

  it('formats readable file format labels', () => {
    expect(previewFormatLabel({ name: 'photo.jpg', type: 'image/jpeg' })).toBe('JPEG');
    expect(previewFormatLabel({ name: 'doc.pdf', type: 'application/octet-stream' })).toBe('PDF');
    expect(previewFormatLabel({ name: 'raw', type: 'application/octet-stream' })).toBe('文件');
  });

  it('sanitizes dangerous tags, event handlers, and script URLs', () => {
    const dirty = [
      '<h1>Hello</h1>',
      '<script>alert(1)</script>',
      '<iframe src="https://evil.test"></iframe>',
      '<object data="x"></object>',
      '<embed src="y">',
      '<form action="javascript:alert(2)"><input></form>',
      '<img src="ok.png" onerror="alert(3)" onclick=steal()>',
      '<a href="javascript:alert(4)">bad</a>',
      '<a href="data:text/html,<script>1</script>">bad2</a>',
      '<a href="https://example.com">ok</a>',
    ].join('');
    const clean = sanitizePreviewHtml(dirty);
    expect(clean).toContain('<h1>Hello</h1>');
    expect(clean).toContain('href="https://example.com"');
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<object/i);
    expect(clean).not.toMatch(/<embed/i);
    expect(clean).not.toMatch(/<form/i);
    expect(clean).not.toMatch(/onerror=/i);
    expect(clean).not.toMatch(/onclick=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/data:text\/html/i);
  });

  it('parses CSV/TSV rows with quotes and truncation', () => {
    const csv = 'name,note\r\n"Alice, A.","said ""hi"""\nBob,ok\nCharlie,third\n';
    const parsed = parseCsvPreviewRows(csv, 3, ',');
    expect(parsed.truncated).toBe(true);
    expect(parsed.rows).toEqual([
      ['name', 'note'],
      ['Alice, A.', 'said "hi"'],
      ['Bob', 'ok'],
    ]);

    const tsv = 'a\tb\n1\t2';
    expect(parseCsvPreviewRows(tsv, 10, '\t')).toEqual({
      rows: [['a', 'b'], ['1', '2']],
      truncated: false,
    });
  });

  it('formats valid JSON and preserves invalid JSON', () => {
    expect(formatJsonPreview('{"a":1,"b":[2,3]}')).toEqual({
      formatted: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}',
      valid: true,
    });
    expect(formatJsonPreview('{broken')).toEqual({
      formatted: '{broken',
      valid: false,
    });
  });
});
