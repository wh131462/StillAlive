import { requireDesktopBridge } from './desktop-bridge';

interface DocumentPickerOptions {
  type?: string | string[];
  copyToCacheDirectory?: boolean;
  multiple?: boolean;
  base64?: boolean;
}

function mimeTypeForName(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'application/pdf';
  if (extension === 'epub') return 'application/epub+zip';
  if (extension === 'txt') return 'text/plain';
  if (extension === 'html' || extension === 'htm') return 'text/html';
  if (extension === 'xml' || extension === 'xhtml') return 'application/xml';
  if (extension === 'zip') return 'application/zip';
  if (extension === 'mp3') return 'audio/mpeg';
  if (extension === 'm4a' || extension === 'mp4') return 'audio/mp4';
  if (extension === 'flac') return 'audio/flac';
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'ogg' || extension === 'oga' || extension === 'opus') return 'audio/ogg';
  return 'application/octet-stream';
}

/**
 * Electron 中的 expo-document-picker 替代实现。文件先由对话服务复制到应用缓存，
 * 之后沿用现有 copyLocalAssets 的校验与沙盒复制流程。
 */
export async function getDocumentAsync(options: DocumentPickerOptions = {}) {
  const result = await requireDesktopBridge().dialog.pickFiles({
    title: '选择文件',
    multiple: Boolean(options.multiple)
  });
  if (result.canceled) return { canceled: true as const, assets: null };
  return {
    canceled: false as const,
    assets: result.files.map((file) => ({
      uri: file.uri,
      name: file.name,
      size: file.size,
      mimeType: mimeTypeForName(file.name),
      lastModified: Date.now()
    }))
  };
}
