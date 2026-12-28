import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import type { AppThemeId } from '@still-alive/types';
import { configurePdfjs, FilePreviewEmbed, type PreviewFile } from '@eternalheart/react-file-preview';
import '@eternalheart/react-file-preview/style.css';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { feedback } from '../../shared/feedback';
import { applyColorTheme } from '../../shared/theme/app-theme';
import { previewStageColor } from './file-preview-kind';
import { PREVIEW_THEME_VARS_CSS } from './file-preview-theme-css';
import type { SelectedPreviewFile } from './file-preview.types';

configurePdfjs({
  workerSrc: '/pdfjs/pdf.worker.min.mjs',
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/'
});

const PREVIEW_STYLE_ID = 'still-preview-window-style';

const PREVIEW_WINDOW_CSS = `
html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  overflow: hidden;
}

${PREVIEW_THEME_VARS_CSS}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar {
  -webkit-app-region: drag;
  user-select: none;
  -webkit-user-select: none;
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  box-shadow: 0 1px 0 var(--fp-line), 0 4px 16px rgba(0, 0, 0, 0.04);
}

.still-preview-window[data-app-theme="midnight"] .rfp-root .rfp-bg-surface-toolbar,
.still-preview-window[data-media="true"] .rfp-root .rfp-bg-surface-toolbar {
  box-shadow: 0 1px 0 var(--fp-line), 0 4px 18px rgba(0, 0, 0, 0.24);
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar button,
.still-preview-window .rfp-root .rfp-bg-surface-toolbar a,
.still-preview-window .rfp-root .rfp-bg-surface-toolbar input,
.still-preview-window .rfp-root .rfp-bg-surface-toolbar select,
.still-preview-window .rfp-root .rfp-bg-surface-toolbar [role="button"] {
  -webkit-app-region: no-drag;
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar > div:first-child {
  min-height: 48px;
  padding: 0 16px;
  gap: 12px;
}

:root:not([data-preview-fullscreen]) .still-preview-window[data-platform="darwin"] .rfp-root .rfp-bg-surface-toolbar > div:first-child {
  padding-left: 84px;
}

.still-preview-window[data-platform="win32"] .rfp-root .rfp-bg-surface-toolbar > div:first-child,
.still-preview-window[data-platform="linux"] .rfp-root .rfp-bg-surface-toolbar > div:first-child {
  padding-right: 148px;
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar h2 {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.005em;
  line-height: 1.35;
}

.still-preview-window[data-single-file="true"] .rfp-root .rfp-bg-surface-toolbar [aria-live="polite"] {
  display: none;
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar button {
  min-width: 30px;
  min-height: 30px;
  border-radius: 7px;
  transition: background-color 140ms ease, color 140ms ease, transform 120ms ease;
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar button:active:not(:disabled) {
  transform: scale(0.95);
}

.still-preview-window .rfp-root .rfp-bg-surface-nav {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14), 0 0 0 1px var(--fp-line);
  transition: background-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
}

.still-preview-window .rfp-root .rfp-bg-surface-nav:hover {
  transform: scale(1.04);
}

.still-preview-window-controls {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 40;
  display: flex;
  height: 48px;
  -webkit-app-region: no-drag;
}

.still-preview-window-control {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 48px;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--still-preview-ctrl-fg);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.still-preview-window-control:hover {
  background-color: var(--still-preview-ctrl-hover);
}

.still-preview-window-control[data-kind="close"]:hover {
  background-color: var(--still-preview-danger);
  color: #FAF9F5;
}

.still-preview-window-control:focus-visible {
  outline: 2px solid var(--fp-accent, #1E5C45);
  outline-offset: -2px;
}

.still-preview-empty-bar {
  display: flex;
  align-items: center;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid var(--fp-line, rgba(29, 36, 32, 0.1));
  background: var(--still-preview-drawer-bg);
  color: var(--still-preview-ctrl-fg);
  font-size: 13px;
  font-weight: 600;
  -webkit-app-region: drag;
  user-select: none;
  -webkit-user-select: none;
}

:root:not([data-preview-fullscreen]) .still-preview-window[data-platform="darwin"] .still-preview-empty-bar {
  padding-left: 84px;
}

.still-preview-window[data-platform="win32"] .still-preview-empty-bar,
.still-preview-window[data-platform="linux"] .still-preview-empty-bar {
  padding-right: 148px;
}

.still-preview-empty-body {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--still-preview-ctrl-fg);
  opacity: 0.65;
  font-size: 13px;
}

@media (prefers-reduced-motion: reduce) {
  .still-preview-window-control {
    transition: none;
  }
}
`;

function parseTheme(value: string | string[] | undefined): AppThemeId {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === 'sand' || raw === 'midnight') return raw;
  return 'moss';
}

function stageBackgroundColor(appTheme: AppThemeId, isMedia: boolean): string {
  return previewStageColor(appTheme, isMedia);
}

function parsePreviewFiles(value: string | string[] | undefined): SelectedPreviewFile[] {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SelectedPreviewFile => Boolean(item) && typeof item === 'object'
      && typeof (item as SelectedPreviewFile).name === 'string'
      && typeof (item as SelectedPreviewFile).type === 'string'
      && typeof (item as SelectedPreviewFile).url === 'string');
  } catch {
    return [];
  }
}

function clampIndex(value: string | string[] | undefined, length: number): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? '0', 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(length - 1, parsed));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function triggerBrowserDownload(url: string, name: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function WindowControls() {
  const bridge = getDesktopBridge();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.window.isMaximized().then((value) => {
      if (active) setMaximized(value);
    }).catch(() => undefined);
    const dispose = bridge.window.onMaximizedChange(setMaximized);
    return () => {
      active = false;
      dispose();
    };
  }, [bridge]);

  if (!bridge) return null;

  return (
    <div className="still-preview-window-controls">
      <button
        aria-label="最小化窗口"
        className="still-preview-window-control"
        onClick={() => void bridge.window.minimize()}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
          <path d="M2 6h8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.3" />
        </svg>
      </button>
      <button
        aria-label={maximized ? '还原窗口' : '最大化窗口'}
        className="still-preview-window-control"
        onClick={() => void bridge.window.toggleMaximize()}
        type="button"
      >
        {maximized ? (
          <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
            <rect height="6.5" rx="0.8" stroke="currentColor" strokeWidth="1.2" width="6.5" x="2" y="3.5" />
            <path d="M3.8 3.5V2.6a.6.6 0 0 1 .6-.6h4.9a.6.6 0 0 1 .6.6v4.9a.6.6 0 0 1-.6.6h-.8" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        ) : (
          <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
            <rect height="8" rx="1" stroke="currentColor" strokeWidth="1.2" width="8" x="2" y="2" />
          </svg>
        )}
      </button>
      <button
        aria-label="关闭窗口"
        className="still-preview-window-control"
        data-kind="close"
        onClick={() => void bridge.window.close()}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeLinecap="round" strokeWidth="1.3" />
        </svg>
      </button>
    </div>
  );
}

export default function FilePreviewWindowScreen() {
  const params = useLocalSearchParams<{ files?: string; index?: string; theme?: string }>();
  const appTheme = useMemo(() => parseTheme(params.theme), [params.theme]);
  const files = useMemo(() => parsePreviewFiles(params.files), [params.files]);
  const [currentIndex, setCurrentIndex] = useState(() => clampIndex(params.index, files.length));

  const bridge = getDesktopBridge();
  const desktopPlatform = bridge?.app.platform ?? '';
  const usesCustomWindowControls = desktopPlatform === 'win32' || desktopPlatform === 'linux';

  useEffect(() => {
    setCurrentIndex(clampIndex(params.index, files.length));
  }, [files.length, params.index]);

  const current = files.length ? files[clampIndex(String(currentIndex), files.length)] : null;
  const isMedia = Boolean(current && (current.type.startsWith('image/') || current.type.startsWith('video/')));
  const stageColor = stageBackgroundColor(appTheme, isMedia);
  const embedTheme = isMedia || appTheme === 'midnight' ? 'dark' : 'light';

  useEffect(() => {
    applyColorTheme(appTheme);
  }, [appTheme]);

  useEffect(() => {
    let styleEl = document.getElementById(PREVIEW_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = PREVIEW_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = PREVIEW_WINDOW_CSS;
    return () => {
      styleEl?.remove();
    };
  }, []);

  useEffect(() => {
    document.body.style.backgroundColor = stageColor;
    document.documentElement.style.backgroundColor = stageColor;
  }, [stageColor]);

  useEffect(() => {
    if (!current?.name) return;
    document.title = current.name;
    const applyHeadingTitle = () => {
      const heading = document.querySelector<HTMLElement>('.still-preview-window .rfp-root .rfp-bg-surface-toolbar h2');
      if (heading) heading.title = current.name;
    };
    applyHeadingTitle();
    const timer = window.setTimeout(applyHeadingTitle, 50);
    return () => window.clearTimeout(timer);
  }, [current?.name]);

  const handleDownload = useCallback(async (file: { name: string; url: string }) => {
    try {
      if (bridge && file.url.startsWith('stillalive-data://')) {
        const dotIndex = file.name.lastIndexOf('.');
        const ext = dotIndex >= 0 && dotIndex < file.name.length - 1 ? file.name.slice(dotIndex + 1) : '';
        const result = await bridge.dialog.saveFile({
          title: '另存为',
          defaultName: file.name,
          sourceUri: file.url,
          filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined
        });
        if (!result.canceled) {
          feedback.notice('已保存文件');
        }
        return;
      }
      triggerBrowserDownload(file.url, file.name);
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试');
    }
  }, [bridge]);

  const handleEmbedDownload = useCallback((file: PreviewFile) => {
    void handleDownload({ name: file.name, url: file.url });
  }, [handleDownload]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === 's') {
        if (!current) return;
        event.preventDefault();
        void handleDownload(current);
        return;
      }

      if (desktopPlatform !== 'darwin' && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === 'w') {
        if (!bridge) return;
        event.preventDefault();
        void bridge.window.close();
        return;
      }

      if (event.key === 'Escape') {
        const drawer = document.querySelector<HTMLElement>('.still-preview-window .rfp-w-72');
        const overlay = drawer?.parentElement;
        if (overlay && overlay.style.pointerEvents === 'auto') {
          const closeButton = drawer.querySelector<HTMLButtonElement>('button');
          if (closeButton) {
            event.preventDefault();
            closeButton.click();
            return;
          }
        }
        if (bridge) {
          event.preventDefault();
          void bridge.window.close();
        }
        return;
      }

      if (files.length > 1 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setCurrentIndex((prev) => Math.max(0, prev - 1));
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          setCurrentIndex((prev) => Math.min(files.length - 1, prev + 1));
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bridge, current, desktopPlatform, files.length, handleDownload]);

  const containerProps = {
    className: 'still-preview-window',
    'data-app-theme': appTheme,
    'data-media': isMedia ? 'true' : 'false',
    'data-platform': desktopPlatform,
    'data-single-file': files.length <= 1 ? 'true' : 'false',
    style: { backgroundColor: stageColor }
  };

  if (!files.length) {
    return (
      <div {...containerProps}>
        <div className="still-preview-empty-bar">文件预览</div>
        <div className="still-preview-empty-body">没有可预览的文件</div>
        {usesCustomWindowControls ? <WindowControls /> : null}
      </div>
    );
  }

  return (
    <div {...containerProps}>
      <FilePreviewEmbed
        currentIndex={currentIndex}
        files={files.map((file) => ({ name: file.name, type: file.type, url: file.url, size: file.size }))}
        height="100%"
        locale="zh-CN"
        onDownload={handleEmbedDownload}
        onNavigate={setCurrentIndex}
        showClose={false}
        theme={embedTheme}
        width="100%"
      />
      {usesCustomWindowControls ? <WindowControls /> : null}
    </div>
  );
}
