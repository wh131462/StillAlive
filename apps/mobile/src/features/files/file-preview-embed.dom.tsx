'use dom';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DOMProps } from 'expo/dom';
import type { AppThemeId } from '@still-alive/types';
import {
  FilePreviewEmbed,
  type PreviewErrorPayload,
  type PreviewFile,
} from '@eternalheart/react-file-preview';
import '@eternalheart/react-file-preview/style.css';
import { previewStageColor } from './file-preview-kind';
import { PREVIEW_THEME_VARS_CSS } from './file-preview-theme-css';

export interface FilePreviewEmbedDomProps {
  fileName: string;
  fileType: string;
  fileUrl: string;
  fileSize?: number;
  appTheme: AppThemeId;
  isDarkMedia?: boolean;
  onCopyText?(text: string): Promise<void> | void;
  onOpenExternalUrl?(url: string): Promise<void> | void;
  onPreviewError?(message: string): Promise<void> | void;
  onPreviewReady?(): Promise<void> | void;
  dom?: DOMProps;
}

const MOBILE_DOM_CSS = `
html, body, #root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  -webkit-overflow-scrolling: touch;
}

${PREVIEW_THEME_VARS_CSS}

.still-preview-window.still-preview-mobile .rfp-root .rfp-bg-surface-toolbar {
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 1px 0 var(--fp-line);
}

/* 移动端已有原生顶部栏，隐藏库内第一行重复文件名 */
.still-preview-window.still-preview-mobile .rfp-root .rfp-bg-surface-toolbar > div:first-child {
  display: none !important;
}

/* 当当前渲染器提供工具组时，将第二行显示为紧凑的水平可滚动操作条 */
.still-preview-window.still-preview-mobile .rfp-root .rfp-bg-surface-toolbar > div:nth-child(2) {
  display: flex !important;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 5px 12px !important;
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}

.still-preview-window.still-preview-mobile .rfp-root .rfp-bg-surface-toolbar > div:nth-child(2)::-webkit-scrollbar {
  display: none;
}

.still-preview-window.still-preview-mobile .rfp-root .rfp-bg-surface-toolbar button {
  min-width: 34px;
  min-height: 34px;
  border-radius: 8px;
  flex-shrink: 0;
  touch-action: manipulation;
}

.still-preview-window.still-preview-mobile .rfp-root .rfp-overflow-auto,
.still-preview-window.still-preview-mobile .rfp-root .rfp-overflow-y-auto,
.still-preview-window.still-preview-mobile .rfp-root .rfp-overflow-x-auto {
  -webkit-overflow-scrolling: touch;
}

.still-preview-window.still-preview-mobile .rfp-root .markdown-body,
.still-preview-window.still-preview-mobile .rfp-root .rfp-docx-container {
  padding-left: 14px !important;
  padding-right: 14px !important;
}
`;

export default function FilePreviewEmbedDom({
  fileName,
  fileType,
  fileUrl,
  fileSize,
  appTheme,
  isDarkMedia = false,
  onCopyText,
  onOpenExternalUrl,
  onPreviewError,
  onPreviewReady,
}: FilePreviewEmbedDomProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCopyTextRef = useRef(onCopyText);
  const onOpenExternalUrlRef = useRef(onOpenExternalUrl);

  onCopyTextRef.current = onCopyText;
  onOpenExternalUrlRef.current = onOpenExternalUrl;

  const stageColor = previewStageColor(appTheme, isDarkMedia);
  const embedTheme = isDarkMedia || appTheme === 'midnight' ? 'dark' : 'light';

  const files = useMemo<PreviewFile[]>(
    () => [
      {
        id: `mobile-preview-${fileName}`,
        name: fileName,
        type: fileType,
        url: fileUrl,
        ...(typeof fileSize === 'number' ? { size: fileSize } : {}),
      },
    ],
    [fileName, fileSize, fileType, fileUrl],
  );

  useEffect(() => {
    document.body.style.backgroundColor = stageColor;
    document.documentElement.style.backgroundColor = stageColor;
  }, [stageColor]);

  // 接管 WebView 内 clipboard.writeText，使库内代码/Markdown/JSON 复制按钮稳定写入原生剪贴板
  useEffect(() => {
    const clipboard = navigator.clipboard;
    const originalWrite = clipboard?.writeText?.bind(clipboard);
    if (!clipboard) return;
    try {
      clipboard.writeText = async (text: string) => {
        if (onCopyTextRef.current) {
          await onCopyTextRef.current(text);
          return;
        }
        if (originalWrite) await originalWrite(text);
      };
    } catch {
      // 某些 WebView 环境禁止覆写只读 clipboard 属性
    }
    return () => {
      if (!originalWrite) return;
      try {
        clipboard.writeText = originalWrite;
      } catch {
        // 忽略只读属性还原错误
      }
    };
  }, []);

  // 拦截 http(s) 外部链接点击，交由系统浏览器打开，避免 WebView 跳离预览页
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const handleClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(target instanceof HTMLAnchorElement)) return;
      const href = target.getAttribute('href') ?? '';
      if (!/^https?:\/\//iu.test(href)) return;
      event.preventDefault();
      event.stopPropagation();
      void onOpenExternalUrlRef.current?.(href);
    };
    root.addEventListener('click', handleClick, true);
    return () => root.removeEventListener('click', handleClick, true);
  }, []);

  const handleRendered = useCallback(() => {
    void onPreviewReady?.();
  }, [onPreviewReady]);

  const handleError = useCallback(
    (payload: PreviewErrorPayload | Error) => {
      const message =
        payload instanceof Error
          ? payload.message
          : payload?.error instanceof Error
            ? payload.error.message
            : '预览加载失败';
      void onPreviewError?.(message);
    },
    [onPreviewError],
  );

  return (
    <div
      className="still-preview-window still-preview-mobile"
      data-app-theme={appTheme}
      data-media={isDarkMedia ? 'true' : 'false'}
      data-single-file="true"
      ref={containerRef}
      style={{ backgroundColor: stageColor }}
    >
      <style>{MOBILE_DOM_CSS}</style>
      <FilePreviewEmbed
        currentIndex={0}
        files={files}
        height="100%"
        locale="zh-CN"
        onError={handleError}
        onRendered={handleRendered}
        showClose={false}
        showDownload={false}
        showNavigation={false}
        theme={embedTheme}
        width="100%"
      />
    </div>
  );
}
