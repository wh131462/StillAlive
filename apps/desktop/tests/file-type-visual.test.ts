import { describe, expect, it } from 'vitest';
import { classifyFileTypeVisual } from '../../mobile/src/shared/core/file-type-visual';

describe('classifyFileTypeVisual', () => {
  it('classifies all 16 file visual categories by extension', () => {
    expect(classifyFileTypeVisual('report.pdf').category).toBe('pdf');
    expect(classifyFileTypeVisual('spec.docx').category).toBe('word');
    expect(classifyFileTypeVisual('sheet.xlsx').category).toBe('excel');
    expect(classifyFileTypeVisual('deck.pptx').category).toBe('ppt');
    expect(classifyFileTypeVisual('photo.HEIC').category).toBe('image');
    expect(classifyFileTypeVisual('clip.mov').category).toBe('video');
    expect(classifyFileTypeVisual('song.flac').category).toBe('audio');
    expect(classifyFileTypeVisual('notes.md').category).toBe('markdown');
    expect(classifyFileTypeVisual('index.html').category).toBe('html');
    expect(classifyFileTypeVisual('config.json').category).toBe('json');
    expect(classifyFileTypeVisual('main.ts').category).toBe('code');
    expect(classifyFileTypeVisual('bundle.7z').category).toBe('archive');
    expect(classifyFileTypeVisual('novel.epub').category).toBe('book');
    expect(classifyFileTypeVisual('still-alive-2026.zip').category).toBe('backup');
    expect(classifyFileTypeVisual('readme.txt').category).toBe('text');
    expect(classifyFileTypeVisual('blob.unknownext').category).toBe('generic');
  });

  it('falls back to MIME type when extension is missing or octet-stream is given', () => {
    expect(classifyFileTypeVisual('doc', 'application/pdf')).toMatchObject({ category: 'pdf', badge: 'PDF' });
    expect(classifyFileTypeVisual('photo', 'image/jpeg')).toMatchObject({ category: 'image', badge: 'IMG' });
    expect(classifyFileTypeVisual('data.csv', 'application/octet-stream')).toMatchObject({ category: 'excel', badge: 'CSV' });
    expect(classifyFileTypeVisual('voice', 'audio/mpeg')).toMatchObject({ category: 'audio', badge: 'AUD' });
    expect(classifyFileTypeVisual('movie', 'video/mp4')).toMatchObject({ category: 'video', badge: 'VID' });
    expect(classifyFileTypeVisual('cfg', 'application/x-yaml')).toMatchObject({ category: 'json', badge: 'JSON' });
    expect(classifyFileTypeVisual('xml', 'application/xml')).toMatchObject({ category: 'json', badge: 'XML' });
    expect(classifyFileTypeVisual('doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toMatchObject({ category: 'word', badge: 'DOC' });
  });

  it('formats badges cleanly for long, uppercase, and backup filenames', () => {
    expect(classifyFileTypeVisual('still-alive-backup-1.zip', 'application/zip')).toMatchObject({
      category: 'backup',
      badge: 'BAK',
      badgeText: '#F5D68A',
    });
    expect(classifyFileTypeVisual('photo.JPEG').badge).toBe('JPG');
    expect(classifyFileTypeVisual('App.SWIFT').badge).toBe('CODE');
    expect(classifyFileTypeVisual('data.bin').badge).toBe('BIN');
    expect(classifyFileTypeVisual('file.superlongext').badge).toBe('FILE');
    expect(classifyFileTypeVisual('noext', 'application/octet-stream').badge).toBe('FILE');
    expect(classifyFileTypeVisual(null, null)).toMatchObject({ category: 'generic', badge: 'FILE' });
  });
});
