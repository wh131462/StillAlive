import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { ensureAppPermission } from './app-permissions';
import { getDesktopBridge, isDesktopShell } from './desktop/desktop-bridge';

const canceledResult: ImagePicker.ImagePickerCanceledResult = { canceled: true, assets: null };
type MediaLibraryPickerHandler = (options: ImagePicker.ImagePickerOptions) => Promise<ImagePicker.ImagePickerResult>;
let mediaLibraryPickerHandler: MediaLibraryPickerHandler | null = null;

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp'];
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'];

function extensionOf(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() ?? '';
}

function mimeTypeForExtension(extension: string): string | undefined {
  if (extension === 'png') return 'image/png';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'heic' || extension === 'heif') return 'image/heic';
  if (extension === 'avif') return 'image/avif';
  if (extension === 'bmp') return 'image/bmp';
  if (extension === 'mp4') return 'video/mp4';
  if (extension === 'mov') return 'video/quicktime';
  if (extension === 'm4v') return 'video/x-m4v';
  if (extension === 'webm') return 'video/webm';
  if (extension === 'mkv') return 'video/x-matroska';
  if (extension === 'avi') return 'video/x-msvideo';
  return undefined;
}

async function pickDesktopMedia(options: ImagePicker.ImagePickerOptions): Promise<ImagePicker.ImagePickerResult> {
  const bridge = getDesktopBridge();
  if (!bridge) return canceledResult;
  const requested = (Array.isArray(options.mediaTypes) ? options.mediaTypes : options.mediaTypes ? [options.mediaTypes] : ['images', 'videos']).map(String);
  const wantsImages = requested.some((type) => type === 'images' || type === 'All');
  const wantsVideos = requested.some((type) => type === 'videos' || type === 'All');
  const filters = [];
  if (wantsImages) filters.push({ name: '图片', extensions: IMAGE_EXTENSIONS });
  if (wantsVideos) filters.push({ name: '视频', extensions: VIDEO_EXTENSIONS });
  if (filters.length === 0) return canceledResult;

  const result = await bridge.dialog.pickFiles({
    title: '选择图片或视频',
    filters,
    multiple: Boolean(options.allowsMultipleSelection)
  });
  if (result.canceled) return canceledResult;
  const assets = result.files.map((file) => {
    const extension = extensionOf(file.name);
    const isVideo = VIDEO_EXTENSIONS.includes(extension) && !IMAGE_EXTENSIONS.includes(extension);
    const asset: ImagePicker.ImagePickerAsset = {
      uri: file.uri,
      width: 0,
      height: 0,
      type: isVideo ? 'video' : 'image',
      fileName: file.name,
      fileSize: file.size,
      mimeType: mimeTypeForExtension(extension)
    };
    return asset;
  });
  return { canceled: false, assets };
}

export function registerMediaLibraryPicker(handler: MediaLibraryPickerHandler | null): () => void {
  mediaLibraryPickerHandler = handler;
  return () => {
    if (mediaLibraryPickerHandler === handler) mediaLibraryPickerHandler = null;
  };
}

export async function pickMediaFromCamera(options: ImagePicker.ImagePickerOptions = {}): Promise<ImagePicker.ImagePickerResult> {
  if (isDesktopShell()) return pickDesktopMedia(options);
  if (Platform.OS !== 'web' && !await ensureAppPermission('camera')) return canceledResult;
  return ImagePicker.launchCameraAsync(options);
}

export async function pickMediaFromLibrary(options: ImagePicker.ImagePickerOptions = {}): Promise<ImagePicker.ImagePickerResult> {
  if (isDesktopShell()) return pickDesktopMedia(options);
  // The native picker remains the crop editor for cover flows.
  if (options.allowsEditing) {
    if (Platform.OS !== 'web' && !await ensureAppPermission('photos')) return canceledResult;
    return ImagePicker.launchImageLibraryAsync(options);
  }
  if (Platform.OS !== 'web' && mediaLibraryPickerHandler) return mediaLibraryPickerHandler(options);
  if (Platform.OS !== 'web' && !await ensureAppPermission('photos')) return canceledResult;
  return ImagePicker.launchImageLibraryAsync(options);
}
