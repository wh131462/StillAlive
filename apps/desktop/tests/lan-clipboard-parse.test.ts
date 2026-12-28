import { describe, expect, it } from 'vitest';
import {
  extractStillAliveMediaRefs,
  hasExtractableMediaText,
} from '../../mobile/src/features/lan-sync/lan-clipboard-parse';

describe('lan-clipboard-parse', () => {
  it('extracts the exact StillAlive photo markdown token from screenshot', () => {
    const raw = '![照片](media://media_1798436049974_2sgw94de)';
    expect(hasExtractableMediaText(raw)).toBe(true);
    expect(extractStillAliveMediaRefs(raw)).toEqual({
      mediaIds: ['media_1798436049974_2sgw94de'],
      stillAliveDataUris: [],
      dataImages: [],
      remainingText: '',
    });
  });

  it('extracts mixed text, photo, and audio tokens and preserves remaining text', () => {
    const raw = '你好\n\n![照片](media://media_1)\n\n看看这个\n![语音](audio://audio_2?duration=12)\n\n\n结尾';
    const result = extractStillAliveMediaRefs(raw);
    expect(result.mediaIds).toEqual(['media_1', 'audio_2']);
    expect(result.stillAliveDataUris).toEqual([]);
    expect(result.dataImages).toEqual([]);
    expect(result.remainingText).toBe('你好\n\n看看这个\n\n结尾');
  });

  it('extracts HTML data-media-id, stillalive-data URIs, and embedded data:image payloads', () => {
    const html = [
      '<img data-media-id="m_10" alt="a" />',
      '<img data-media-id="m_10" alt="dup" />',
      '<img src="stillalive-data://document/media/photo.png" />',
      '<img src="data:image/png;base64,iVBORw0KGgo=" />',
    ].join('');
    expect(hasExtractableMediaText('', html)).toBe(true);
    const result = extractStillAliveMediaRefs('', html);
    expect(result.mediaIds).toEqual(['m_10']);
    expect(result.stillAliveDataUris).toEqual(['stillalive-data://document/media/photo.png']);
    expect(result.dataImages).toEqual([{ mimeType: 'image/png', base64: 'iVBORw0KGgo=' }]);
  });

  it('leaves ordinary plain text untouched', () => {
    const text = '今天天气不错，192.168.1.10:42426';
    expect(hasExtractableMediaText(text)).toBe(false);
    expect(extractStillAliveMediaRefs(text)).toEqual({
      mediaIds: [],
      stillAliveDataUris: [],
      dataImages: [],
      remainingText: text,
    });
  });
});
