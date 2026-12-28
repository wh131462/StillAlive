'use dom';

import { useEffect, useId, useRef } from 'react';
import type { DOMProps } from 'expo/dom';
import type { EditorMediaSource, EditorTheme } from './rich-text-editor.types';
import { richTextSurfaceCss } from './rich-text-content-css';
import { decodeRichTextUriPart, decorateRichTextContent, renderRichTextMarkdown, RICH_TEXT_MEDIA_ORIGIN } from './rich-text-markdown';

interface MarkdownViewProps {
  markdown: string;
  maxHeight?: number;
  media: EditorMediaSource[];
  onCitationPress?(citationId: string): void;
  onOverflowChange?(overflowed: boolean): void;
  onReady?(): void;
  preview?: boolean;
  theme: EditorTheme;
  /** chat：AI 回答，无衬线正文并压小标题层级；feed：空间动态无衬线；prose：日记正文，衬线。 */
  variant?: 'prose' | 'chat' | 'feed';
  /** 已知的引用编号（如 S1 / K2）；命中时把正文里的 [S1] 渲染成角标。 */
  citations?: string[];
  dom?: DOMProps;
}

export default function MarkdownView({ citations, markdown, maxHeight, media, onCitationPress, onOverflowChange, onReady, preview = false, theme, variant = 'prose' }: MarkdownViewProps) {
  const html = renderCitationMarkers(renderRichTextMarkdown(citations?.length ? normalizeCitationPunctuation(markdown) : markdown), citations);
  const scope = `still-md-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const contentRef = useRef<HTMLElement | null>(null);
  const overflowRef = useRef<boolean | null>(null);

  useEffect(() => {
    void onReady?.();
  }, [html, onReady]);

  useEffect(() => {
    const element = contentRef.current;
    if (!element || !onOverflowChange) return;
    overflowRef.current = null;
    const measure = () => {
      const overflowed = maxHeight !== undefined && element.scrollHeight > element.clientHeight + 1;
      if (overflowRef.current === overflowed) return;
      overflowRef.current = overflowed;
      onOverflowChange(overflowed);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [html, maxHeight, onOverflowChange]);

  return (
    <>
      <style>{viewCss(theme, maxHeight, preview, variant, scope)}</style>
      <div className={scope}>
        <article
          className="markdown rich-text-surface"
          onClick={(event) => {
            const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-citation]');
            const citationId = target?.dataset.citation;
            if (citationId) onCitationPress?.(citationId);
          }}
          ref={(element) => {
            if (!element) return;
            contentRef.current = element;
            decorateRichTextContent(element, false);
            const mediaById = new Map(media.map((item) => [item.id, item.uri]));
            element.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
              if (!image.src.startsWith(RICH_TEXT_MEDIA_ORIGIN)) return;
              const id = decodeRichTextUriPart(image.src.slice(RICH_TEXT_MEDIA_ORIGIN.length));
              const uri = id ? mediaById.get(id) : undefined;
              if (uri) image.setAttribute('src', uri);
            });
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </>
  );
}

/** 旧回答常把编号写在句号前；统一挪到标点后，避免标点单独换行。 */
function normalizeCitationPunctuation(markdown: string): string {
  return markdown.replace(/([\[［【（(][SKC]\d+(?:[、,，;；]\s*[SKC]\d+)*[\]］】）)])([。；，、！？：])/gu, '$2$1');
}

const CITATION_GROUP_PATTERN = /[\[［【（(]([SKC]\d+(?:[、,，;；\s]+[SKC]\d+)*)[\]］】）)]/gu;
const CITATION_GROUP_TEST = /[\[［【（(][SKC]\d+/u;

/**
 * 把正文里的 [S1]/[K2]（兼容全角括号、圆括号与括号内并列）替换成可辨识的角标；
 * 只处理传入的已知编号，代码块与链接内不动，未知编号保持原样。
 */
function renderCitationMarkers(html: string, citations?: string[]): string {
  if (!citations?.length || typeof DOMParser === 'undefined') return html;
  const known = new Set(citations);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!CITATION_GROUP_TEST.test(text.data)) continue;
    if (text.parentElement?.closest('pre, code, a')) continue;
    targets.push(text);
  }
  for (const text of targets) {
    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;
    let matched = false;
    CITATION_GROUP_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = CITATION_GROUP_PATTERN.exec(text.data)) !== null) {
      const ids = match[1].match(/[SKC]\d+/gu) ?? [];
      if (!ids.length || !ids.every((id) => known.has(id) || /^C\d+$/u.test(id))) continue;
      matched = true;
      fragment.append(text.data.slice(lastIndex, match.index));
      const wrapper = doc.createElement('span');
      wrapper.className = 'citation-wrap';
      ids.forEach((id, index) => {
        if (index > 0) wrapper.append('、');
        const marker = doc.createElement('sup');
        marker.className = /^C\d+$/u.test(id) ? 'citation citation-memory' : 'citation';
        marker.dataset.citation = id;
        marker.textContent = id;
        wrapper.append(marker);
      });
      fragment.append(wrapper);
      lastIndex = match.index + match[0].length;
    }
    if (!matched) continue;
    fragment.append(text.data.slice(lastIndex));
    text.replaceWith(fragment);
  }
  return doc.body.innerHTML;
}

// Web 上 DOM 组件与主应用共用同一个 document，样式必须按实例隔离，
// 否则首页预览的 max-height 会把详情页等其他 Markdown 的正文一起截断。
const isolatedDocument = typeof window !== 'undefined' && typeof (window as unknown as { $$EXPO_INITIAL_PROPS?: unknown }).$$EXPO_INITIAL_PROPS !== 'undefined';

function scopeCss(css: string, scope: string): string {
  return css.replace(/(^|})\s*([^{}@]+?)\s*\{/g, (_match, boundary: string, selectors: string) => {
    const scoped = selectors.split(',').map((selector) => {
      const value = selector.trim();
      return value ? `${scope} ${value}` : value;
    }).join(', ');
    return `${boundary}${scoped} {`;
  });
}

const viewCss = (theme: EditorTheme, maxHeight: number | undefined, preview: boolean, variant: 'prose' | 'chat' | 'feed', scope: string) => {
  const fontFamily = variant === 'prose' ? 'ui-serif, Georgia, "Noto Serif SC", serif' : 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Noto Sans SC", sans-serif';
  const scopedRules = [
    richTextSurfaceCss(theme),
    preview ? '.rich-text-surface { --rich-text-line-height: 1.65em; font-size: 15px; line-height: 1.65; } .rich-text-surface p { margin: 0 0 8px; } .rich-text-surface p:last-child { margin-bottom: 0; }' : '',
    variant === 'chat' ? `.rich-text-surface { --rich-text-line-height: 1.7em; font-size: 15.5px; line-height: 1.7; }
  .rich-text-surface p { margin: 0 0 10px; }
  .rich-text-surface h1 { font-size: 1.32em; } .rich-text-surface h2 { font-size: 1.18em; } .rich-text-surface h3 { font-size: 1.06em; }
  .rich-text-surface p:last-child, .rich-text-surface ul:last-child, .rich-text-surface ol:last-child, .rich-text-surface pre:last-child { margin-bottom: 0; }
` : '',
    `.markdown { text-align: left; ${maxHeight === undefined ? '' : `max-height: ${Math.max(0, maxHeight)}px; overflow: hidden;`} }`,
    '.markdown .task-list-item > input[type="checkbox"] { opacity: 1; pointer-events: none; }',
    `.markdown .date-card { display: inline-flex; align-items: center; vertical-align: baseline; margin: 0 0.32em; padding: 0.08em 0.65em; border: 1px solid ${theme.line}; border-radius: 8px; background: ${theme.paper}; color: ${theme.ink}; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 0.88em; line-height: 1.35; font-weight: 700; }`,
    '.markdown .date-card-datetime { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.02em; font-variant-numeric: tabular-nums; }',
    '.markdown img { margin: 1.2em 0; border-radius: 8px; }',
    '.markdown .citation-wrap { white-space: nowrap; overflow-wrap: normal; word-break: keep-all; }',
    `.markdown .citation { display: inline-flex; align-items: center; justify-content: center; height: 18px; margin: 0 2px; padding: 0 5px; border-radius: 4px; border: 0.5px solid ${theme.lifeLine}; background: ${theme.lifeLight}; color: ${theme.life}; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; font-size: 11px; font-weight: 600; line-height: 1; letter-spacing: 0.02em; vertical-align: 0.15em; cursor: pointer; font-variant-numeric: tabular-nums; }`,
    `.markdown .citation-memory { border-color: ${theme.line}; background: ${theme.sheetSubtle}; color: ${theme.inkSoft}; }`
  ].filter(Boolean).join('\n');

  return `
    ${isolatedDocument ? `:root { color-scheme: ${theme.colorScheme}; font-family: ${fontFamily}; }
    html, body, #root { width: 100%; margin: 0; background: transparent; }
    body { overflow: hidden; color: ${theme.ink}; -webkit-font-smoothing: antialiased; }` : ''}
    .${scope} { width: 100%; color-scheme: ${theme.colorScheme}; color: ${theme.ink}; font-family: ${fontFamily}; -webkit-font-smoothing: antialiased; }
    .${scope}, .${scope} * { box-sizing: border-box; }
    ${scopeCss(scopedRules, `.${scope}`)}
  `;
};
