/**
 * 桌面端独立预览窗口与移动端 DOM 预览组件共用的主题变量与容器样式。
 * 保持与 StillAlive 的 moss / sand / midnight 三套主题及深色媒体舞台一致。
 */
export const PREVIEW_THEME_VARS_CSS = `
.still-preview-window {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  --still-preview-bg: #EAE8E0;
  --still-preview-drawer-bg: rgba(250, 249, 245, 0.96);
  --still-preview-ctrl-fg: #1D2420;
  --still-preview-ctrl-hover: rgba(29, 36, 32, 0.08);
  --still-preview-danger: #A84A3F;
  background-color: var(--still-preview-bg);
}

.still-preview-window[data-app-theme="moss"] {
  --still-preview-bg: #EAE8E0;
  --still-preview-drawer-bg: rgba(250, 249, 245, 0.96);
  --still-preview-ctrl-fg: #1D2420;
  --still-preview-ctrl-hover: rgba(29, 36, 32, 0.08);
  --still-preview-danger: #A84A3F;
}

.still-preview-window[data-app-theme="sand"] {
  --still-preview-bg: #E9E1D4;
  --still-preview-drawer-bg: rgba(251, 247, 240, 0.96);
  --still-preview-ctrl-fg: #2E261F;
  --still-preview-ctrl-hover: rgba(46, 38, 31, 0.08);
  --still-preview-danger: #A84A3F;
}

.still-preview-window[data-app-theme="midnight"] {
  --still-preview-bg: #0E1310;
  --still-preview-drawer-bg: rgba(24, 31, 27, 0.96);
  --still-preview-ctrl-fg: #F0F2EB;
  --still-preview-ctrl-hover: rgba(240, 242, 235, 0.12);
  --still-preview-danger: #E0877C;
}

.still-preview-window[data-media="true"] {
  --still-preview-bg: #111412;
  --still-preview-drawer-bg: rgba(22, 26, 23, 0.96);
  --still-preview-ctrl-fg: #F2F4EE;
  --still-preview-ctrl-hover: rgba(255, 255, 255, 0.12);
  --still-preview-danger: #E0877C;
}

.still-preview-window[data-app-theme="moss"] .rfp-root,
.still-preview-window[data-app-theme="moss"] .rfp-root[data-theme="light"] {
  --fp-surface-overlay: #EAE8E0;
  --fp-surface-toolbar: rgba(250, 249, 245, 0.92);
  --fp-surface-nav: rgba(250, 249, 245, 0.9);
  --fp-surface-nav-hover: #FAF9F5;
  --fp-fg-primary: #1D2420;
  --fp-fg-secondary: #435048;
  --fp-fg-tertiary: #55635A;
  --fp-fg-muted: #6C7A71;
  --fp-line: #DFDDD3;
  --fp-line-weak: rgba(29, 36, 32, 0.08);
  --fp-line-strong: rgba(29, 36, 32, 0.18);
  --fp-divide: rgba(29, 36, 32, 0.12);
  --fp-surface-1: rgba(29, 36, 32, 0.04);
  --fp-surface-2: rgba(29, 36, 32, 0.07);
  --fp-surface-3: rgba(29, 36, 32, 0.11);
  --fp-accent: #1E5C45;
  --fp-accent-hover: #174936;
  --fp-accent-soft: rgba(30, 92, 69, 0.12);
  --fp-scrollbar-track: transparent;
  --fp-scrollbar-thumb: rgba(29, 36, 32, 0.22);
  --fp-scrollbar-thumb-hover: rgba(29, 36, 32, 0.38);
  --fp-scrollbar-thumb-active: rgba(29, 36, 32, 0.5);
  --fp-spinner-track: rgba(29, 36, 32, 0.12);
  --fp-spinner-head: #1E5C45;
}

.still-preview-window[data-app-theme="sand"] .rfp-root,
.still-preview-window[data-app-theme="sand"] .rfp-root[data-theme="light"] {
  --fp-surface-overlay: #E9E1D4;
  --fp-surface-toolbar: rgba(251, 247, 240, 0.92);
  --fp-surface-nav: rgba(251, 247, 240, 0.9);
  --fp-surface-nav-hover: #FBF7F0;
  --fp-fg-primary: #2E261F;
  --fp-fg-secondary: #52453A;
  --fp-fg-tertiary: #5F5246;
  --fp-fg-muted: #766759;
  --fp-line: #DFD4C4;
  --fp-line-weak: rgba(46, 38, 31, 0.08);
  --fp-line-strong: rgba(46, 38, 31, 0.18);
  --fp-divide: rgba(46, 38, 31, 0.12);
  --fp-surface-1: rgba(46, 38, 31, 0.04);
  --fp-surface-2: rgba(46, 38, 31, 0.07);
  --fp-surface-3: rgba(46, 38, 31, 0.11);
  --fp-accent: #9A5A3A;
  --fp-accent-hover: #7D472E;
  --fp-accent-soft: rgba(154, 90, 58, 0.12);
  --fp-scrollbar-track: transparent;
  --fp-scrollbar-thumb: rgba(46, 38, 31, 0.22);
  --fp-scrollbar-thumb-hover: rgba(46, 38, 31, 0.38);
  --fp-scrollbar-thumb-active: rgba(46, 38, 31, 0.5);
  --fp-spinner-track: rgba(46, 38, 31, 0.12);
  --fp-spinner-head: #9A5A3A;
}

.still-preview-window[data-app-theme="midnight"] .rfp-root,
.still-preview-window[data-app-theme="midnight"] .rfp-root[data-theme="dark"] {
  --fp-surface-overlay: #0E1310;
  --fp-surface-toolbar: rgba(24, 31, 27, 0.92);
  --fp-surface-nav: rgba(24, 31, 27, 0.88);
  --fp-surface-nav-hover: rgba(34, 43, 38, 0.96);
  --fp-fg-primary: #F0F2EB;
  --fp-fg-secondary: #C4CEC4;
  --fp-fg-tertiary: #A4B0A7;
  --fp-fg-muted: #7D8B81;
  --fp-line: #28332C;
  --fp-line-weak: rgba(240, 242, 235, 0.08);
  --fp-line-strong: rgba(240, 242, 235, 0.18);
  --fp-divide: rgba(240, 242, 235, 0.12);
  --fp-surface-1: rgba(240, 242, 235, 0.05);
  --fp-surface-2: rgba(240, 242, 235, 0.09);
  --fp-surface-3: rgba(240, 242, 235, 0.14);
  --fp-accent: #78C99A;
  --fp-accent-hover: #5EB081;
  --fp-accent-soft: rgba(120, 201, 154, 0.16);
  --fp-scrollbar-track: transparent;
  --fp-scrollbar-thumb: rgba(240, 242, 235, 0.24);
  --fp-scrollbar-thumb-hover: rgba(240, 242, 235, 0.42);
  --fp-scrollbar-thumb-active: rgba(240, 242, 235, 0.56);
  --fp-spinner-track: rgba(240, 242, 235, 0.14);
  --fp-spinner-head: #78C99A;
}

.still-preview-window[data-media="true"] .rfp-root,
.still-preview-window[data-media="true"] .rfp-root[data-theme="dark"],
.still-preview-window[data-media="true"] .rfp-root[data-theme="light"] {
  --fp-surface-overlay: #111412;
  --fp-surface-toolbar: rgba(22, 26, 23, 0.88);
  --fp-surface-nav: rgba(22, 26, 23, 0.84);
  --fp-surface-nav-hover: rgba(34, 40, 36, 0.96);
  --fp-fg-primary: #F2F4EE;
  --fp-fg-secondary: rgba(242, 244, 238, 0.8);
  --fp-fg-tertiary: #A6B0A8;
  --fp-fg-muted: #7C877F;
  --fp-line: rgba(255, 255, 255, 0.09);
  --fp-line-weak: rgba(255, 255, 255, 0.06);
  --fp-line-strong: rgba(255, 255, 255, 0.18);
  --fp-divide: rgba(255, 255, 255, 0.12);
  --fp-surface-1: rgba(255, 255, 255, 0.06);
  --fp-surface-2: rgba(255, 255, 255, 0.1);
  --fp-surface-3: rgba(255, 255, 255, 0.16);
  --fp-media-bg: #111412;
  --fp-accent: #78C99A;
  --fp-accent-hover: #5EB081;
  --fp-accent-soft: rgba(120, 201, 154, 0.16);
  --fp-scrollbar-track: transparent;
  --fp-scrollbar-thumb: rgba(242, 244, 238, 0.24);
  --fp-scrollbar-thumb-hover: rgba(242, 244, 238, 0.42);
  --fp-scrollbar-thumb-active: rgba(242, 244, 238, 0.56);
  --fp-spinner-track: rgba(242, 244, 238, 0.14);
  --fp-spinner-head: #78C99A;
}

.still-preview-window .rfp-root .rfp-bg-surface-toolbar button:focus-visible,
.still-preview-window .rfp-root button:focus-visible {
  outline: 2px solid var(--fp-accent);
  outline-offset: 2px;
}

.still-preview-window .rfp-root .rfp-pdf-container {
  padding: 24px 28px 40px;
}

@media (max-width: 720px) {
  .still-preview-window .rfp-root .rfp-pdf-container {
    padding: 16px 14px 28px;
  }
}

.still-preview-window .rfp-root .rfp-pdf-container .pdf-pages {
  gap: 20px;
}

.still-preview-window .rfp-root .rfp-pdf-page-placeholder canvas {
  border-radius: 3px;
  background: #FFFFFF;
  box-shadow:
    0 1px 2px rgba(29, 36, 32, 0.06),
    0 6px 20px rgba(29, 36, 32, 0.08),
    0 0 0 1px rgba(29, 36, 32, 0.06);
}

.still-preview-window[data-app-theme="midnight"] .rfp-root .rfp-pdf-page-placeholder canvas,
.still-preview-window[data-media="true"] .rfp-root .rfp-pdf-page-placeholder canvas {
  box-shadow:
    0 8px 28px rgba(0, 0, 0, 0.45),
    0 0 0 1px rgba(255, 255, 255, 0.08);
}

.still-preview-window .rfp-root .rfp-w-72.rfp-bg-surface-overlay {
  background-color: var(--still-preview-drawer-bg);
}

@media (prefers-reduced-motion: reduce) {
  .still-preview-window .rfp-root .rfp-bg-surface-toolbar button,
  .still-preview-window .rfp-root .rfp-bg-surface-nav {
    transition: none;
  }
  .still-preview-window .rfp-root .rfp-bg-surface-toolbar button:active:not(:disabled),
  .still-preview-window .rfp-root .rfp-bg-surface-nav:hover {
    transform: none;
  }
}
`;
