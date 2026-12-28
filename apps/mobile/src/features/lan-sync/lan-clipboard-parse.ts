export interface ExtractedMediaRefs {
  mediaIds: string[];
  stillAliveDataUris: string[];
  dataImages: Array<{ mimeType: string; base64: string }>;
  remainingText: string;
}

const MARKDOWN_TOKEN_RE = /!\[[^\]]*\]\((media|audio):\/\/([A-Za-z0-9_-]+)(?:\?[^)]*)?\)/g;
const BARE_TOKEN_RE = /(?:media|audio):\/\/([A-Za-z0-9_-]+)(?:\?[^\s)]*)?/g;
const INLINE_DATA_IMAGE_RE = /data:(image\/[a-z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)/gi;
const HTML_DATA_MEDIA_ID_RE = /data-media-id\s*=\s*["']([A-Za-z0-9_-]+)["']/gi;
const HTML_DATA_URI_SRC_RE = /src\s*=\s*["'](stillalive-data:\/\/[^"']+)["']/gi;
const HTML_DATA_IMAGE_SRC_RE = /src\s*=\s*["']data:(image\/[a-z0-9+.-]+);base64,([^"']+)["']/gi;

export function hasExtractableMediaText(text: string, html?: string): boolean {
  const combined = html ? `${text}\n${html}` : text;
  if (!combined) return false;
  return (
    combined.includes('media://') ||
    combined.includes('audio://') ||
    combined.includes('stillalive-data://') ||
    /data:image\/[a-z0-9+.-]+;base64,/i.test(combined) ||
    /data-media-id\s*=/i.test(combined)
  );
}

export function extractStillAliveMediaRefs(text: string, html?: string): ExtractedMediaRefs {
  const mediaIds: string[] = [];
  const mediaIdSet = new Set<string>();
  const stillAliveDataUris: string[] = [];
  const dataUriSet = new Set<string>();
  const dataImages: Array<{ mimeType: string; base64: string }> = [];
  const dataImageKeySet = new Set<string>();

  const pushMediaId = (id: string | undefined) => {
    if (!id || mediaIdSet.has(id)) return;
    mediaIdSet.add(id);
    mediaIds.push(id);
  };

  const pushDataUri = (uri: string | undefined) => {
    if (!uri || dataUriSet.has(uri)) return;
    dataUriSet.add(uri);
    stillAliveDataUris.push(uri);
  };

  const pushDataImage = (mimeType: string | undefined, base64: string | undefined) => {
    const cleanBase64 = (base64 ?? '').replace(/\s+/g, '');
    if (!cleanBase64) return;
    const cleanMime = (mimeType ?? 'image/png').toLowerCase();
    const key = `${cleanMime}:${cleanBase64.slice(0, 64)}:${cleanBase64.length}`;
    if (dataImageKeySet.has(key)) return;
    dataImageKeySet.add(key);
    dataImages.push({ mimeType: cleanMime, base64: cleanBase64 });
  };

  let remaining = text ?? '';

  remaining = remaining.replace(MARKDOWN_TOKEN_RE, (_match, _scheme: string, id: string) => {
    pushMediaId(id);
    return '';
  });

  remaining = remaining.replace(BARE_TOKEN_RE, (_match, id: string) => {
    pushMediaId(id);
    return '';
  });

  remaining = remaining.replace(INLINE_DATA_IMAGE_RE, (_match, mimeType: string, base64: string) => {
    pushDataImage(mimeType, base64);
    return '';
  });

  if (html) {
    let match: RegExpExecArray | null;

    HTML_DATA_MEDIA_ID_RE.lastIndex = 0;
    while ((match = HTML_DATA_MEDIA_ID_RE.exec(html)) !== null) {
      pushMediaId(match[1]);
    }

    HTML_DATA_URI_SRC_RE.lastIndex = 0;
    while ((match = HTML_DATA_URI_SRC_RE.exec(html)) !== null) {
      pushDataUri(match[1]);
    }

    HTML_DATA_IMAGE_SRC_RE.lastIndex = 0;
    while ((match = HTML_DATA_IMAGE_SRC_RE.exec(html)) !== null) {
      pushDataImage(match[1], match[2]);
    }
  }

  remaining = remaining.replace(/\n{3,}/g, '\n\n').trim();

  return {
    mediaIds,
    stillAliveDataUris,
    dataImages,
    remainingText: remaining,
  };
}
