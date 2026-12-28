import type { useRouter } from 'expo-router';
import { getActiveColorTheme } from '@still-alive/tokens';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { previewRouteParams, type SelectedPreviewFile } from './file-preview.types';

type AppRouter = ReturnType<typeof useRouter>;

/** 桌面端在独立窗口中使用 react-file-preview 预览，移动端仍使用应用内预览页。 */
export function openFilePreview(router: AppRouter, files: SelectedPreviewFile[], index = 0): void {
  if (!files.length) return;
  const bridge = getDesktopBridge();
  if (bridge) {
    void bridge.preview.open(files, index, { theme: getActiveColorTheme() }).catch((cause: unknown) => {
      console.error('[desktop:preview] 打开文件预览窗口失败', cause);
    });
    return;
  }
  router.push({ pathname: '/file-preview', params: previewRouteParams(files, index) });
}
