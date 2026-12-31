'use dom';

import { useEffect, useMemo, useRef } from 'react';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import type { DOMProps } from 'expo/dom';
import type { EditorAudio, EditorCommand, EditorDateCardUpdate, EditorImage, EditorImageReplacement, EditorMediaSource, EditorPasteOperation, EditorPastePayload, EditorTheme } from './rich-text-editor.types';
import { richTextSurfaceCss } from './rich-text-content-css';
import { decodeRichTextUriPart, decorateRichTextContent, renderRichTextMarkdown, RICH_TEXT_AUDIO_ORIGIN, RICH_TEXT_MEDIA_ORIGIN, sanitizeRichTextHtml } from './rich-text-markdown';
import { createAudioEmbed, formatAudioDuration } from './embedded-media';
import { clipboardFiles } from './editor-clipboard';

const VIDEO_CONTROLS_HIDE_DELAY_MS = 2200;
const videoControlsHideTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

interface RichTextEditorProps {
  initialMarkdown: string;
  placeholder: string;
  command: EditorCommand | null;
  audioSaving: boolean;
  disabled: boolean;
  media: EditorMediaSource[];
  recordingDurationMs: number | null;
  theme: EditorTheme;
  onChange(markdown: string): void;
  onFormatsChange(formats: string[]): void;
  onMention(): void;
  onReplaceImage(mediaId: string): void;
  onStopRecording(): void;
  onDateCardPress(value: string, kind: 'date' | 'datetime', index: number): void;
  onPasteContent?(payload: EditorPastePayload): Promise<EditorPasteOperation[] | null> | EditorPasteOperation[] | null;
  onPasteDiscard?(operations: EditorPasteOperation[]): void | Promise<void>;
  desktop?: boolean;
  dom?: DOMProps;
}

export default function RichTextEditor({
  initialMarkdown,
  placeholder,
  command,
  audioSaving,
  disabled,
  media,
  recordingDurationMs,
  theme,
  onChange,
  onFormatsChange,
  onMention,
  onReplaceImage,
  onStopRecording,
  onDateCardPress,
  onPasteContent,
  onPasteDiscard,
  desktop = false,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const pendingEmptyBlockRef = useRef<HTMLElement | null>(null);
  const lastCommandRef = useRef(0);
  const pasteProcessingRef = useRef(false);
  const mediaRef = useRef<EditorMediaSource[]>([]);
  const historyRef = useRef({ current: initialMarkdown, redo: [] as string[], undo: [] as string[] });

  const initialHtml = useMemo(() => renderRichTextMarkdown(initialMarkdown), [initialMarkdown]);

  const commitEditorChange = (editor: HTMLDivElement) => {
    const markdown = serializeMarkdown(editor);
    const history = historyRef.current;
    if (markdown !== history.current) {
      history.undo.push(history.current);
      if (history.undo.length > 100) history.undo.shift();
      history.current = markdown;
      history.redo = [];
    }
    onChange(markdown);
  };

  const restoreHistory = (editor: HTMLDivElement, direction: 'redo' | 'undo') => {
    const history = historyRef.current;
    const source = direction === 'undo' ? history.undo : history.redo;
    const target = source.pop();
    if (target === undefined) return;
    const destination = direction === 'undo' ? history.redo : history.undo;
    destination.push(history.current);
    history.current = target;
    editor.innerHTML = renderRichTextMarkdown(target);
    decorateEditor(editor, mediaRef.current);
    placeCursorAtEnd(editor);
    onChange(target);
  };

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.innerHTML = initialHtml;
    historyRef.current = { current: initialMarkdown, redo: [], undo: [] };
    decorateEditor(editor, mediaRef.current);
    editor.focus();
    if (initialHtml) placeCursorAtEnd(editor);
    else placeCursorAtStart(editor);
  }, [initialHtml]);

  useEffect(() => {
    mediaRef.current = media;
    const editor = editorRef.current;
    if (editor) decorateEditor(editor, media);
  }, [media]);

  useEffect(() => {
    if (!command || command.id === lastCommandRef.current) return;
    lastCommandRef.current = command.id;
    const editor = editorRef.current;
    if (!editor) return;
    restoreSelection(editor, savedRangeRef.current);
    if (command.type === 'undo' || command.type === 'redo') restoreHistory(editor, command.type);
    else runCommand(editor, command);
    decorateEditor(editor, mediaRef.current);
    saveSelection(editor, savedRangeRef);
    if (command.type !== 'undo' && command.type !== 'redo' && command.type !== 'dictationPreview' && command.type !== 'dictationCancel') commitEditorChange(editor);
    emitFormats(editor, onFormatsChange);
  }, [command, onChange, onFormatsChange]);

  useEffect(() => {
    const frame = editorRef.current?.querySelector<HTMLElement>('.audio-recording-frame');
    if (!frame) return;
    frame.classList.toggle('is-saving', audioSaving);
    const title = frame.querySelector<HTMLElement>('.audio-recording-title');
    const meta = frame.querySelector<HTMLElement>('.audio-recording-meta');
    if (title) title.textContent = audioSaving ? '正在保存语音' : '正在录音';
    if (meta) meta.textContent = audioSaving ? '完成后会插入当前位置' : `${formatAudioDuration(recordingDurationMs)} / 轻声说下此刻`;
  }, [audioSaving, recordingDurationMs]);

  useEffect(() => {
    const handleSelectionChange = () => {
      const editor = editorRef.current;
      if (!editor) return;
      const anchor = window.getSelection()?.anchorNode;
      if (pendingEmptyBlockRef.current && (!anchor || !pendingEmptyBlockRef.current.contains(anchor))) pendingEmptyBlockRef.current = null;
      saveSelection(editor, savedRangeRef);
      emitFormats(editor, onFormatsChange);
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [onFormatsChange]);

  const handleInput = (event: React.FormEvent<HTMLDivElement>) => {
    const editor = editorRef.current;
    if (!editor) return;
    const nativeEvent = event.nativeEvent as InputEvent;
    if (nativeEvent.inputType !== 'insertParagraph' && nativeEvent.inputType !== 'insertLineBreak') pendingEmptyBlockRef.current = null;
    if (isEditorVisuallyEmpty(editor) && !editor.querySelector('br')) {
      editor.innerHTML = '';
      placeCursorAtStart(editor);
    }
    decorateEditor(editor, mediaRef.current);
    saveSelection(editor, savedRangeRef);
    commitEditorChange(editor);
    if (nativeEvent.inputType === 'insertText' && nativeEvent.data === '@') onMention();
    if (nativeEvent.inputType === 'insertParagraph' || nativeEvent.inputType === 'insertLineBreak') requestAnimationFrame(scrollSelectionIntoView);
  };

  const handleCheckboxChange = () => {
    const editor = editorRef.current;
    if (editor) commitEditorChange(editor);
    pendingEmptyBlockRef.current = null;
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    const target = event.target instanceof Element ? event.target : null;
    const audioFrame = target?.closest<HTMLElement>('.audio-frame');
    if (audioFrame && target?.closest('.audio-remove')) {
      event.preventDefault();
      audioFrame.remove();
      ensureTrailingParagraph(event.currentTarget);
      commitEditorChange(event.currentTarget);
      return;
    }
    if (audioFrame && target?.closest('.audio-play')) {
      event.preventDefault();
      const audio = audioFrame.querySelector('audio');
      if (!audio) return;
      if (audio.paused) void audio.play().catch(() => audioFrame.classList.add('is-audio-error'));
      else audio.pause();
      return;
    }
    if (target?.closest('.audio-recording-stop')) {
      event.preventDefault();
      onStopRecording();
      return;
    }
    const dateCard = target?.closest<HTMLElement>('.date-card');
    if (dateCard) {
      event.preventDefault();
      placeCursorAfterInlineCard(dateCard);
      saveSelection(event.currentTarget, savedRangeRef);
      const value = dateCard.dataset.dateValue;
      const kind = dateCard.dataset.dateKind;
      if (value && (kind === 'date' || kind === 'datetime')) {
        const index = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.date-card'))
          .filter((card) => card.dataset.dateKind === kind && card.dataset.dateValue === value)
          .indexOf(dateCard);
        if (index >= 0) onDateCardPress(value, kind, index);
      }
      return;
    }
    const videoControl = target?.closest<HTMLElement>('.video-controls');
    const videoFrame = target?.closest<HTMLElement>('.media-frame');
    const video = videoFrame?.querySelector<HTMLVideoElement>('video');
    if (video && videoFrame && (videoControl || target?.closest('video'))) {
      event.preventDefault();
      if (videoControl?.querySelector('.video-progress') && target?.closest('.video-progress')) {
        const progress = target.closest<HTMLElement>('.video-progress');
        if (progress) seekVideoAtClientX(video, progress, event.clientX);
        revealVideoControls(videoFrame, video);
      } else if (videoControl?.querySelector('.video-play')) {
        if (video.paused) void video.play().catch(() => markVideoPlaybackFailure(video, videoFrame));
        else video.pause();
      } else if (target?.closest('video')) {
        revealVideoControls(videoFrame, video, !video.paused && !video.ended);
      }
      return;
    }
    const mediaFrame = target?.closest<HTMLElement>('.media-frame');
    if (mediaFrame && target?.closest('.media-remove')) {
      event.preventDefault();
      mediaFrame.remove();
      ensureTrailingParagraph(event.currentTarget);
      commitEditorChange(event.currentTarget);
      return;
    }
    const mediaId = mediaFrame?.dataset.mediaId;
    if (mediaId && target?.closest('.media-replace')) {
      onReplaceImage(mediaId);
      return;
    }
    if (mediaFrame?.classList.contains('is-media-error') && mediaId) {
      event.preventDefault();
      onReplaceImage(mediaId);
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const editor = editorRef.current;
    if (!editor) return;
    const clipboard = event.clipboardData;
    if (desktop && clipboard && onPasteContent) {
      event.preventDefault();
      if (pasteProcessingRef.current) return;
      saveSelection(editor, savedRangeRef);
      const savedRange = savedRangeRef.current?.cloneRange() ?? null;
      const payload: EditorPastePayload = {
        files: clipboardFiles(clipboard),
        html: clipboard.getData('text/html'),
        markdown: clipboard.getData('text/markdown'),
        text: clipboard.getData('text/plain'),
        uriList: clipboard.getData('text/uri-list'),
      };
      if (!payload.files.length && !payload.html && !payload.markdown && !payload.text && !payload.uriList) return;
      pasteProcessingRef.current = true;
      void (async () => {
        try {
          const operations = await onPasteContent(payload);
          if (!operations?.length) return;
          if (!editor.isConnected) {
            await onPasteDiscard?.(operations);
            return;
          }
          if (!await waitForEditable(editor) || !editor.isConnected) {
            await onPasteDiscard?.(operations);
            return;
          }
          editor.focus({ preventScroll: true });
          restoreSelection(editor, savedRange ?? savedRangeRef.current);
          applyPasteOperations(editor, operations);
          pendingEmptyBlockRef.current = null;
          decorateEditor(editor, mediaRef.current);
          saveSelection(editor, savedRangeRef);
          commitEditorChange(editor);
          emitFormats(editor, onFormatsChange);
          requestAnimationFrame(scrollSelectionIntoView);
        } catch (cause) {
          console.error('桌面端粘贴处理失败', cause);
        } finally {
          pasteProcessingRef.current = false;
        }
      })();
      return;
    }
    event.preventDefault();
    const html = clipboard.getData('text/html');
    const text = clipboard.getData('text/plain');
    if (html) insertHtml(sanitizeRichTextHtml(html));
    else document.execCommand('insertText', false, text);
    pendingEmptyBlockRef.current = null;
    decorateEditor(editor, mediaRef.current);
    saveSelection(editor, savedRangeRef);
    commitEditorChange(editor);
  };

  const handleKeyDown = (event: Pick<React.KeyboardEvent<HTMLDivElement>, 'key' | 'shiftKey' | 'preventDefault'> & { nativeEvent: { isComposing: boolean } }) => {
    if (event.nativeEvent.isComposing) return;
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount || !selection.isCollapsed) return;
    const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
    if (!anchor || !editor.contains(anchor)) return;

    if (event.key === 'Backspace' || event.key === 'Delete') {
      const previousInlineCard = elementImmediatelyBeforeCaret(selection);
      const nextInlineCard = elementImmediatelyAfterCaret(selection);
      const adjacentCard = event.key === 'Backspace' ? previousInlineCard : nextInlineCard;
      if (adjacentCard?.classList.contains('date-card')) {
        event.preventDefault();
        adjacentCard.remove();
        decorateEditor(editor, mediaRef.current);
        saveSelection(editor, savedRangeRef);
        commitEditorChange(editor);
        return;
      }
      if (event.key === 'Delete') return;
      const listItem = anchor.closest('li') as HTMLLIElement | null;
      if (listItem) {
        if (!caretAtStart(listItem, selection)) return;
        event.preventDefault();
        const previousItem = listItem.previousElementSibling as HTMLLIElement | null;
        if (previousItem) mergeBlockIntoPrevious(listItem, previousItem);
        else convertListItemToParagraph(listItem);
      } else {
        const block = anchor.closest<HTMLElement>('p, div, h1, h2, h3, h4, h5, h6');
        if (!block || block === editor || !caretAtStart(block, selection)) return;
        const previousDateCard = block.previousElementSibling?.matches('.date-card') ? block.previousElementSibling : null;
        if (previousDateCard) {
          event.preventDefault();
          previousDateCard.remove();
          commitEditorChange(editor);
          return;
        }
        const previous = block.previousElementSibling;
        const target = previous?.matches('ul, ol') ? previous.lastElementChild : previous;
        if (!(target instanceof HTMLElement) || !target.matches('p, div, h1, h2, h3, h4, h5, h6, li') || target.contentEditable === 'false') return;
        event.preventDefault();
        mergeBlockIntoPrevious(block, target);
      }
      decorateEditor(editor, mediaRef.current);
      saveSelection(editor, savedRangeRef);
      commitEditorChange(editor);
      requestAnimationFrame(scrollSelectionIntoView);
      return;
    }

    if (event.key !== 'Enter' || event.shiftKey) return;

    const taskItem = anchor.closest('li.task-list-item') as HTMLLIElement | null;
    if (taskItem) {
      event.preventDefault();
      if (!taskItem.textContent?.trim()) {
        convertListItemToParagraph(taskItem);
      } else {
        insertTaskListItem(taskItem, selection);
      }
      decorateEditor(editor, mediaRef.current);
      saveSelection(editor, savedRangeRef);
      commitEditorChange(editor);
      requestAnimationFrame(scrollSelectionIntoView);
      return;
    }

    const tableCell = anchor.closest('td, th') as HTMLTableCellElement | null;
    const table = tableCell?.closest('table') as HTMLTableElement | null;
    const lastRow = table?.rows[table.rows.length - 1];
    const lastCell = lastRow?.cells[lastRow.cells.length - 1];
    if (table && tableCell === lastCell && !tableCell.textContent?.trim()) {
      if (pendingEmptyBlockRef.current === tableCell) {
        event.preventDefault();
        pendingEmptyBlockRef.current = null;
        tableCell.innerHTML = '';
        exitBlock(table, null, true);
        commitEditorChange(editor);
      } else {
        pendingEmptyBlockRef.current = tableCell;
      }
      return;
    }

    const quote = anchor.closest('blockquote');
    const quoteLine = anchor.closest('p, div') as HTMLElement | null;
    const quoteLineIsEmpty = quote && quoteLine && quoteLine !== editor
      ? !quoteLine.textContent?.trim()
      : Boolean(quote && (!quote.textContent?.trim() || textBeforeCaret(quote, selection).endsWith('\n')));
    if (quote && quoteLineIsEmpty) {
      event.preventDefault();
      exitBlock(quote, quoteLine && quoteLine !== editor ? quoteLine : null);
      commitEditorChange(editor);
      requestAnimationFrame(scrollSelectionIntoView);
      return;
    }

    const listItem = anchor.closest('li');
    const list = listItem?.closest('ul, ol') as HTMLElement | null;
    if (listItem && list && listItem === list.lastElementChild && !listItem.textContent?.trim()) {
      event.preventDefault();
      exitBlock(list, listItem);
      commitEditorChange(editor);
      return;
    }

    const pre = anchor.closest('pre');
    if (pre && textBeforeCaret(pre, selection).endsWith('\n')) {
      event.preventDefault();
      pre.textContent = pre.textContent?.replace(/\n+$/, '') ?? '';
      exitBlock(pre);
      commitEditorChange(editor);
      requestAnimationFrame(scrollSelectionIntoView);
    }
  };

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || disabled) return;
    const handleBeforeInput = (event: InputEvent) => {
      if (!event.cancelable || event.isComposing) return;
      const key = event.inputType === 'deleteContentBackward' ? 'Backspace' : event.inputType === 'deleteContentForward' ? 'Delete' : event.inputType === 'insertParagraph' ? 'Enter' : null;
      if (key === 'Enter') {
        const node = window.getSelection()?.anchorNode;
        const anchor = node instanceof Element ? node : node?.parentElement;
        if (!anchor?.closest('li')) return;
      }
      if (key) handleKeyDown({ key, shiftKey: false, nativeEvent: event, preventDefault: () => event.preventDefault() });
    };
    editor.addEventListener('beforeinput', handleBeforeInput);
    return () => editor.removeEventListener('beforeinput', handleBeforeInput);
  });

  return (
    <>
      <style>{editorCss(theme, desktop)}</style>
      <main className="editor-shell">
        <div
          ref={editorRef}
          aria-label="正文编辑器"
          className="editor rich-text-surface"
          aria-disabled={disabled}
          aria-multiline="true"
          contentEditable={!disabled}
          data-placeholder={placeholder}
          onChange={disabled ? undefined : handleCheckboxChange}
          onClick={handleClick}
          onInput={disabled ? undefined : handleInput}
          onKeyDown={disabled ? undefined : handleKeyDown}
          onPaste={disabled ? undefined : handlePaste}
          role="textbox"
          suppressContentEditableWarning
        />
      </main>
    </>
  );
}

const WAVE_HEIGHTS = [10, 16, 24, 15, 30, 19, 12, 27, 17, 32, 21, 14, 25, 18, 11, 22, 29, 16];

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
    strongDelimiter: '**',
  });
  service.use(gfm);
  service.addRule('taskCheckbox', {
    filter: (node) => node.nodeName === 'INPUT' && (node as HTMLInputElement).type === 'checkbox' && node.parentElement?.nodeName === 'LI',
    replacement: (_content, node) => {
      const marker = (node as HTMLInputElement).checked ? '[x]' : '[ ]';
      return node.parentElement?.textContent?.trim() ? `${marker} ` : `${marker} <!-- -->`;
    },
  });
  service.addRule('emptyTaskBreak', {
    filter: (node) => node.nodeName === 'BR' && Boolean(node.parentElement?.matches('li.task-list-item')) && !node.parentElement?.textContent?.trim(),
    replacement: () => '',
  });
  service.addRule('tableCellBreak', {
    filter: (node) => node.nodeName === 'BR' && Boolean(node.parentElement?.matches('td, th')),
    replacement: () => '',
  });
  service.addRule('editorControls', {
    filter: (node) => node.nodeName === 'SPAN' && node.classList.contains('media-actions'),
    replacement: () => '',
  });
  service.addRule('videoControls', {
    filter: (node) => node.nodeName === 'SPAN' && node.classList.contains('video-controls'),
    replacement: () => '',
  });
  service.addRule('localAudio', {
    filter: (node) => node.nodeName === 'FIGURE' && Boolean(node.getAttribute('data-audio-id')),
    replacement: (_content, node) => createAudioEmbed(node.getAttribute('data-audio-id') ?? '', Number(node.getAttribute('data-duration-ms') ?? 0)),
  });
  service.addRule('pendingAudio', {
    filter: (node) => node.nodeName === 'FIGURE' && node.classList.contains('audio-recording-frame'),
    replacement: () => '',
  });
  service.addRule('localMedia', {
    filter: (node) => (node.nodeName === 'IMG' || node.nodeName === 'VIDEO') && Boolean(node.getAttribute('data-media-id')),
    replacement: (_content, node) => {
      const id = node.getAttribute('data-media-id') ?? '';
      const alt = (node.getAttribute('alt') ?? (node.nodeName === 'VIDEO' ? '视频' : '照片')).replaceAll('[', '\\[').replaceAll(']', '\\]');
      return `\n\n![${alt}](media://${id})\n\n`;
    },
  });
  service.addRule('dateCard', {
    filter: (node) => node.nodeName === 'SPAN' && node.classList.contains('date-card'),
    replacement: (_content, node) => {
      const value = node.getAttribute('data-date-value');
      const kind = node.getAttribute('data-date-kind');
      return value && (kind === 'date' || kind === 'datetime') ? `[[${kind}:${value}]]` : '';
    },
  });
  return service;
}

const turndownService = createTurndownService();

function serializeMarkdown(editor: HTMLDivElement): string {
  return turndownService.turndown(editor).replace(/\n{3,}/g, '\n\n').trim();
}

function decorateEditor(editor: HTMLDivElement, media: EditorMediaSource[]) {
  const mediaById = new Map(media.map((item) => [item.id, item]));
  const mediaUris = new Map(media.map((item) => [item.id, item.uri]));
  decorateRichTextContent(editor, true);
  // HTML sanitization strips contenteditable when saved content is restored.
  editor.querySelectorAll<HTMLElement>('.date-card').forEach((card) => {
    card.contentEditable = 'false';
  });
  editor.querySelectorAll<HTMLLIElement>('li.task-list-item').forEach(ensureEmptyTaskItemAnchor);
  editor.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    if (image.src.startsWith(RICH_TEXT_AUDIO_ORIGIN)) {
      const url = new URL(image.src);
      const id = decodeRichTextUriPart(url.pathname.slice(url.pathname.lastIndexOf('/') + 1));
      if (!id) return;
      const frame = createAudioFrame({ durationMs: Number(url.searchParams.get('duration') ?? 0), id, uri: mediaUris.get(id) ?? '' });
      const paragraph = image.parentElement?.tagName === 'P' && image.parentElement.childNodes.length === 1 ? image.parentElement : null;
      if (paragraph) paragraph.replaceWith(frame);
      else image.replaceWith(frame);
      return;
    }
    const encodedId = image.src.startsWith(RICH_TEXT_MEDIA_ORIGIN) ? image.src.slice(RICH_TEXT_MEDIA_ORIGIN.length) : null;
    const id = image.dataset.mediaId ?? (encodedId ? decodeRichTextUriPart(encodedId) : null);
    if (!id) return;
    const mediaItem = mediaById.get(id);
    if (mediaItem?.mimeType?.startsWith('video/')) {
      const video = document.createElement('video');
      video.controls = false;
      video.playsInline = true;
      video.preload = 'metadata';
      video.dataset.mediaId = id;
      video.setAttribute('alt', image.alt || '视频');
      image.replaceWith(video);
      decorateVisualMedia(video, id, mediaItem.uri);
      return;
    }
    image.dataset.mediaId = id;
    decorateVisualMedia(image, id, mediaItem?.uri);
  });
  editor.querySelectorAll<HTMLVideoElement>('video[data-media-id]').forEach((video) => decorateVisualMedia(video, video.dataset.mediaId ?? '', mediaById.get(video.dataset.mediaId ?? '')?.uri));
  editor.querySelectorAll<HTMLElement>('.audio-frame').forEach((frame) => decorateAudioFrame(frame, mediaUris));
  ensureTrailingParagraph(editor);
}

function decorateVisualMedia(element: HTMLImageElement | HTMLVideoElement, id: string, uri?: string) {
  if (!id) return;
  let frame = element.closest<HTMLElement>('.media-frame');
  if (!frame) {
    if (element.parentElement?.tagName === 'FIGURE') frame = element.parentElement;
    else {
      frame = document.createElement('span');
      element.before(frame);
      frame.append(element);
    }
    frame.classList.add('media-frame');
  }
  frame.dataset.mediaId = id;
  if (!frame.querySelector('.media-actions')) {
    const actions = document.createElement('span');
    actions.className = 'media-actions';
    actions.contentEditable = 'false';
    actions.innerHTML = '<button aria-label="替换媒体" class="media-replace" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4.5 6.5h10v9h-10zM6 13l2.3-2.5 2.1 2 1.5-1.5 2.1 2.2M17 8h3l-1.5-1.5M20 8l-1.5 1.5M20 16h-3l1.5 1.5M17 16l1.5-1.5" /></svg><span>替换</span></button><button aria-label="删除媒体" class="media-remove" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13M10 11v5M14 11v5" /></svg><span>删除</span></button>';
    frame.append(actions);
  }
  const source = element.getAttribute('src') ?? '';
  const loaded = () => {
    if (element instanceof HTMLVideoElement) element.dataset.mediaHasFrame = 'true';
    frame?.classList.remove('is-media-error');
  };
  const failed = () => {
    if (element instanceof HTMLVideoElement && hasUsableVideoFrame(element)) {
      frame?.classList.remove('is-media-error');
      return;
    }
    if (retryLocalFileSource(element)) return;
    frame?.classList.add('is-media-error');
  };
  if (element instanceof HTMLImageElement) {
    element.onload = loaded;
    element.onerror = failed;
  } else {
    element.controls = false;
    element.playsInline = true;
    element.preload = 'metadata';
    element.oncanplay = loaded;
    element.onloadeddata = loaded;
    element.onerror = failed;
    ensureVideoControls(frame, element);
  }
  if (uri) {
    const shouldRetry = element instanceof HTMLImageElement && element.complete && element.naturalWidth === 0;
    const shouldLoadVideo = element instanceof HTMLVideoElement && element.dataset.mediaLoadRequested !== uri;
    frame.classList.remove('is-media-error');
    if (source !== uri || shouldRetry || shouldLoadVideo) {
      if (source !== uri || shouldRetry) {
        delete element.dataset.localFileFallback;
        if (element instanceof HTMLVideoElement) delete element.dataset.mediaHasFrame;
        element.setAttribute('src', uri);
      }
      if (element instanceof HTMLVideoElement) {
        element.dataset.mediaLoadRequested = uri;
        element.load();
      }
    }
  } else if (source.startsWith(RICH_TEXT_MEDIA_ORIGIN) || !source) frame.classList.add('is-media-error');
}

function hasUsableVideoFrame(video: HTMLVideoElement): boolean {
  return video.dataset.mediaHasFrame === 'true'
    || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    || video.currentTime > 0
    || video.ended;
}

function markVideoPlaybackFailure(video: HTMLVideoElement, frame: HTMLElement): void {
  if (!hasUsableVideoFrame(video)) frame.classList.add('is-media-error');
}

function retryLocalFileSource(element: HTMLImageElement | HTMLMediaElement): boolean {
  if (element.dataset.localFileFallback === 'true') return false;
  const source = element.getAttribute('src') ?? '';
  let fallback = '';
  try {
    const url = new URL(source);
    const isLocalTransport = url.protocol === 'stillalive-media:' || (url.protocol === 'https:' && url.hostname === 'media.stillalive.local');
    if (isLocalTransport) fallback = url.searchParams.get('uri') ?? '';
  } catch {
    return false;
  }
  if (!fallback || fallback === source) return false;
  element.dataset.localFileFallback = 'true';
  element.setAttribute('src', fallback);
  if (element instanceof HTMLMediaElement) {
    element.dataset.mediaLoadRequested = fallback;
    element.load();
  }
  return true;
}

function ensureVideoControls(frame: HTMLElement, video: HTMLVideoElement) {
  let controls = frame.querySelector<HTMLElement>('.video-controls');
  if (!controls) {
    controls = document.createElement('span');
    controls.className = 'video-controls';
    controls.contentEditable = 'false';
    controls.innerHTML = '<button aria-label="播放视频" class="video-play" type="button"><span class="video-play-icon"></span></button><span aria-label="调整视频进度" aria-valuemax="0" aria-valuemin="0" aria-valuenow="0" class="video-progress" role="slider" tabindex="0"><span class="video-progress-fill"></span></span><span class="video-time">0:00 / 0:00</span>';
    frame.append(controls);
  }
  if (controls.dataset.bound !== 'true') {
    const sync = () => syncVideoControls(video, controls!);
    const loadPreviewFrame = () => {
      if (video.duration > 0 && video.currentTime === 0) video.currentTime = Math.min(0.1, video.duration / 2);
      sync();
    };
    video.addEventListener('play', () => { sync(); revealVideoControls(frame, video, true); });
    video.addEventListener('pause', () => { sync(); revealVideoControls(frame, video); });
    video.addEventListener('timeupdate', sync);
    video.addEventListener('loadedmetadata', loadPreviewFrame);
    video.addEventListener('seeked', sync);
    video.addEventListener('ended', () => { sync(); revealVideoControls(frame, video); });
    let dragging = false;
    const progress = controls.querySelector<HTMLElement>('.video-progress');
    const handlePointerDown = (event: PointerEvent) => {
      if (!progress) return;
      const target = event.target instanceof Element ? event.target.closest('.video-progress') : null;
      if (!target) return;
      event.preventDefault();
      dragging = true;
      progress.setPointerCapture?.(event.pointerId);
      seekVideoAtClientX(video, progress, event.clientX);
      revealVideoControls(frame, video);
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (!dragging || !progress) return;
      event.preventDefault();
      seekVideoAtClientX(video, progress, event.clientX);
    };
    const handlePointerEnd = () => {
      if (!dragging) return;
      dragging = false;
      revealVideoControls(frame, video, !video.paused && !video.ended);
    };
    controls.addEventListener('pointerdown', handlePointerDown);
    controls.addEventListener('pointermove', handlePointerMove);
    controls.addEventListener('pointerup', handlePointerEnd);
    controls.addEventListener('pointercancel', handlePointerEnd);
    controls.dataset.bound = 'true';
  }
  revealVideoControls(frame, video);
  syncVideoControls(video, controls);
}

function seekVideoAtClientX(video: HTMLVideoElement, progress: HTMLElement, clientX: number): void {
  const bounds = progress.getBoundingClientRect();
  if (bounds.width <= 0 || video.duration <= 0) return;
  video.currentTime = Math.max(0, Math.min(video.duration, ((clientX - bounds.left) / bounds.width) * video.duration));
}

function revealVideoControls(frame: HTMLElement, video: HTMLVideoElement, scheduleHide = false): void {
  const previousTimer = videoControlsHideTimers.get(frame);
  if (previousTimer) clearTimeout(previousTimer);
  frame.classList.remove('is-controls-hidden');
  if (scheduleHide && !video.paused && !video.ended) {
    videoControlsHideTimers.set(frame, setTimeout(() => frame.classList.add('is-controls-hidden'), VIDEO_CONTROLS_HIDE_DELAY_MS));
  }
}

function syncVideoControls(video: HTMLVideoElement, controls: HTMLElement) {
  const playButton = controls.querySelector<HTMLButtonElement>('.video-play');
  const progressFill = controls.querySelector<HTMLElement>('.video-progress-fill');
  const time = controls.querySelector<HTMLElement>('.video-time');
  const progressControl = controls.querySelector<HTMLElement>('.video-progress');
  const progress = video.duration > 0 ? Math.min(100, (video.currentTime / video.duration) * 100) : 0;
  playButton?.classList.toggle('is-playing', !video.paused && !video.ended);
  playButton?.setAttribute('aria-label', !video.paused && !video.ended ? '暂停视频' : '播放视频');
  if (progressFill) progressFill.style.width = `${progress}%`;
  progressControl?.setAttribute('aria-valuemax', String(Number.isFinite(video.duration) ? video.duration : 0));
  progressControl?.setAttribute('aria-valuenow', String(Number.isFinite(video.currentTime) ? video.currentTime : 0));
  if (time) time.textContent = `${formatVideoTime(video.currentTime)} / ${formatVideoTime(video.duration)}`;
}

function formatVideoTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function createAudioFrame(audio: EditorAudio): HTMLElement {
  const frame = document.createElement('figure');
  frame.className = 'audio-frame';
  frame.contentEditable = 'false';
  frame.dataset.audioId = audio.id;
  frame.dataset.durationMs = String(Math.max(0, Math.round(audio.durationMs)));
  frame.innerHTML = `
    <button aria-label="播放语音" class="audio-play" type="button"><span aria-hidden="true" class="audio-play-icon"></span></button>
    <span class="audio-content">
      <span aria-hidden="true" class="audio-wave">${WAVE_HEIGHTS.map((height) => `<i style="height:${height}px"></i>`).join('')}</span>
      <span class="audio-meta"><small>语音记录</small><small class="audio-duration">${formatAudioDuration(audio.durationMs)}</small></span>
    </span>
    <button aria-label="删除语音" class="audio-remove" type="button">
      <svg aria-hidden="true" class="audio-trash" viewBox="0 0 20 20" fill="none">
        <path d="M5.5 6.5v8.1c0 .77.62 1.4 1.4 1.4h6.2c.78 0 1.4-.63 1.4-1.4V6.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.45" />
        <path d="M4 5.5h12M8 5.5V4.2c0-.39.31-.7.7-.7h2.6c.39 0 .7.31.7.7v1.3M8.2 8.5v4.8M11.8 8.5v4.8" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.45" />
      </svg>
    </button>
    <audio preload="metadata"></audio>
  `;
  if (audio.uri) frame.querySelector('audio')?.setAttribute('src', audio.uri);
  return frame;
}

function decorateAudioFrame(frame: HTMLElement, mediaById: Map<string, string>) {
  const id = frame.dataset.audioId ?? '';
  if (!frame.querySelector('audio')) {
    const replacement = createAudioFrame({ durationMs: Number(frame.dataset.durationMs ?? 0), id, uri: mediaById.get(id) ?? '' });
    frame.replaceChildren(...replacement.childNodes);
  }
  const audio = frame.querySelector('audio');
  if (!audio) return;
  const uri = mediaById.get(id) ?? audio.getAttribute('src') ?? '';
  if (uri && audio.getAttribute('src') !== uri) {
    delete audio.dataset.localFileFallback;
    audio.setAttribute('src', uri);
    audio.load();
  }
  frame.classList.toggle('is-audio-error', !uri);
  const update = () => updateAudioFrame(frame, audio);
  audio.onended = update;
  audio.onerror = () => {
    if (retryLocalFileSource(audio)) return;
    frame.classList.add('is-audio-error');
  };
  audio.onloadedmetadata = () => {
    if (Number.isFinite(audio.duration)) frame.dataset.durationMs = String(Math.round(audio.duration * 1000));
    update();
  };
  audio.onpause = update;
  audio.onplay = update;
  audio.ontimeupdate = update;
  update();
}

function updateAudioFrame(frame: HTMLElement, audio: HTMLAudioElement) {
  const fallbackDuration = Number(frame.dataset.durationMs ?? 0) / 1000;
  const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackDuration;
  const progress = duration > 0 ? Math.min(1, audio.currentTime / duration) : 0;
  frame.classList.toggle('is-playing', !audio.paused);
  const button = frame.querySelector<HTMLElement>('.audio-play');
  const label = frame.querySelector<HTMLElement>('.audio-meta small');
  const durationLabel = frame.querySelector<HTMLElement>('.audio-duration');
  if (button) {
    button.classList.toggle('is-playing', !audio.paused);
    button.setAttribute('aria-label', audio.paused ? '播放语音' : '暂停语音');
  }
  if (label) label.textContent = audio.paused ? '语音记录' : '正在播放';
  if (durationLabel) durationLabel.textContent = formatAudioDuration(duration * 1000);
  frame.querySelectorAll<HTMLElement>('.audio-wave i').forEach((bar, index) => bar.classList.toggle('played', index / WAVE_HEIGHTS.length <= progress));
}

function ensureTrailingParagraph(editor: HTMLDivElement) {
  const last = editor.lastElementChild;
  const isMediaOnlyParagraph = last?.tagName === 'P' && Boolean(last.querySelector('img, video')) && !last.textContent?.trim();
  if (!last || (!last.matches('table, blockquote, pre, figure, hr') && !isMediaOnlyParagraph)) return;
  const paragraph = document.createElement('p');
  paragraph.append(document.createElement('br'));
  editor.append(paragraph);
}

function runCommand(editor: HTMLDivElement, command: EditorCommand) {
  editor.focus();
  switch (command.type) {
    case 'undo': document.execCommand('undo'); break;
    case 'redo': document.execCommand('redo'); break;
    case 'paragraph': document.execCommand('formatBlock', false, 'p'); break;
    case 'heading1': document.execCommand('formatBlock', false, 'h1'); break;
    case 'heading2': document.execCommand('formatBlock', false, 'h2'); break;
    case 'heading3': document.execCommand('formatBlock', false, 'h3'); break;
    case 'heading4': document.execCommand('formatBlock', false, 'h4'); break;
    case 'heading5': document.execCommand('formatBlock', false, 'h5'); break;
    case 'heading6': document.execCommand('formatBlock', false, 'h6'); break;
    case 'bold': document.execCommand('bold'); break;
    case 'italic': document.execCommand('italic'); break;
    case 'strikethrough': document.execCommand('strikeThrough'); break;
    case 'inlineCode': toggleInlineCode(); break;
    case 'quote': toggleQuote(); break;
    case 'bulletList': toggleList(editor, 'bullet'); break;
    case 'orderedList': toggleList(editor, 'ordered'); break;
    case 'taskList': toggleList(editor, 'task'); break;
    case 'codeBlock': {
      const selection = window.getSelection();
      const anchor = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
      const pre = anchor?.closest('pre');
      if (pre) {
        const paragraph = document.createElement('p');
        paragraph.textContent = pre.textContent ?? '';
        pre.replaceWith(paragraph);
        placeCursorAtEnd(paragraph);
      } else document.execCommand('formatBlock', false, 'pre');
      break;
    }
    case 'link':
      if (typeof command.value === 'string') insertLink(command.value);
      break;
    case 'unlink': document.execCommand('unlink'); break;
    case 'horizontalRule': document.execCommand('insertHorizontalRule'); break;
    case 'table': insertTable(); break;
    case 'tableAddRow': addTableRow(editor); break;
    case 'tableDeleteRow': deleteTableRow(editor); break;
    case 'tableAddColumn': addTableColumn(editor); break;
    case 'tableDeleteColumn': deleteTableColumn(editor); break;
    case 'tableDelete': deleteSelectedTable(editor); break;
    case 'images':
      if (Array.isArray(command.value)) insertImages(command.value);
      break;
    case 'replaceImage':
      if (command.value && !Array.isArray(command.value) && typeof command.value === 'object' && 'previousId' in command.value) replaceImage(editor, command.value);
      break;
    case 'audio':
      if (command.value && !Array.isArray(command.value) && typeof command.value === 'object' && 'durationMs' in command.value) insertAudio(editor, command.value);
      break;
    case 'insertDate':
      if (typeof command.value === 'string') insertDateCard(command.value, 'date');
      break;
    case 'insertDateTime':
      if (typeof command.value === 'string') insertDateCard(command.value, 'datetime');
      break;
    case 'insertMarkdown':
      if (typeof command.value === 'string') insertMarkdownContent(command.value);
      break;
    case 'replaceBodyMarkdown':
      if (typeof command.value === 'string') replaceBodyWithMarkdown(editor, command.value);
      break;
    case 'appendMarkdown':
      if (typeof command.value === 'string') appendMarkdownContent(editor, command.value);
      break;
    case 'updateDateCard':
      if (command.value && !Array.isArray(command.value) && typeof command.value === 'object' && 'from' in command.value) updateDateCard(editor, command.value as EditorDateCardUpdate);
      break;
    case 'recordingStart': insertRecordingFrame(); break;
    case 'recordingCancel': editor.querySelector('.audio-recording-frame')?.remove(); break;
    case 'dictationPreview':
      if (typeof command.value === 'string') previewDictationText(editor, command.value);
      break;
    case 'dictationCommit':
      commitDictationPreview(editor, typeof command.value === 'string' ? command.value : undefined);
      break;
    case 'dictationCancel':
      cancelDictationPreview(editor);
      break;
    case 'mention':
      if (typeof command.value === 'string') insertMention(command.value);
      break;
  }
}

function toggleInlineCode() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const anchor = range.commonAncestorContainer instanceof Element
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement;
  const existing = anchor?.closest('code');
  if (existing) {
    const lastChild = existing.lastChild;
    existing.replaceWith(...existing.childNodes);
    if (lastChild) placeCursorAtEnd(lastChild);
    return;
  }
  const element = document.createElement('code');
  if (range.collapsed) element.textContent = '代码';
  else element.append(range.extractContents());
  range.insertNode(element);
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

function toggleQuote() {
  const selection = window.getSelection();
  const anchor = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
  const quote = anchor?.closest('blockquote');
  if (!quote) {
    document.execCommand('formatBlock', false, 'blockquote');
    return;
  }
  const lastChild = quote.lastChild;
  quote.replaceWith(...quote.childNodes);
  if (lastChild) placeCursorAtEnd(lastChild);
}

function toggleList(editor: HTMLDivElement, kind: 'bullet' | 'ordered' | 'task') {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
  const currentItem = anchor?.closest('li') as HTMLLIElement | null;
  if (currentItem && selection.isCollapsed) {
    const currentKind = currentItem.classList.contains('task-list-item') ? 'task' : currentItem.parentElement?.tagName === 'OL' ? 'ordered' : 'bullet';
    convertListItemToParagraph(currentItem);
    if (currentKind === kind) return;
  }

  document.execCommand(kind === 'ordered' ? 'insertOrderedList' : 'insertUnorderedList');
  const range = selection.getRangeAt(0);
  const selectedAnchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
  let items = Array.from(editor.querySelectorAll<HTMLLIElement>('li')).filter((item) => selection.isCollapsed ? item === selectedAnchor?.closest('li') : range.intersectsNode(item));
  if (!items.length) {
    const selectedNode = selection.anchorNode?.childNodes[selection.anchorOffset];
    if (selectedNode instanceof Element && selectedNode.matches('ul, ol') && !selectedNode.textContent?.trim()) {
      items = Array.from(selectedNode.querySelectorAll<HTMLLIElement>('li'));
    }
  }
  if (!items.length) {
    const block = selectedAnchor?.closest<HTMLElement>('p, div, h1, h2, h3, h4, h5, h6');
    if (!block || (block === editor && editor.hasChildNodes())) return;
    const list = document.createElement(kind === 'ordered' ? 'ol' : 'ul');
    const item = document.createElement('li');
    item.append(...block.childNodes);
    if (!item.hasChildNodes()) item.append(document.createElement('br'));
    list.append(item);
    if (block === editor) editor.append(list);
    else block.replaceWith(list);
    items = [item];
    placeCursorAtEnd(item);
  }
  for (const item of items) {
    item.querySelectorAll(':scope > input[type="checkbox"]').forEach((checkbox) => checkbox.remove());
    item.classList.toggle('task-list-item', kind === 'task');
    if (kind === 'task') {
      item.prepend(createTaskCheckbox());
      ensureEmptyTaskItemAnchor(item);
      item.parentElement?.classList.add('task-list');
    } else if (!item.parentElement?.querySelector('input[type="checkbox"]')) item.parentElement?.classList.remove('task-list');
  }
  const collapsed = selection.isCollapsed;
  normalizeListBlocks(items);
  if (collapsed) {
    if (kind === 'task') placeCursorInTaskItem(items[0], 'end');
    else placeCursorAtEnd(items[0]);
  }
}

function normalizeListBlocks(items: HTMLLIElement[]) {
  const lists = new Set(items.map((item) => item.parentElement).filter((list): list is HTMLElement => Boolean(list)));
  for (const list of lists) {
    const block = list.parentElement;
    if (!block?.matches('p, h1, h2, h3, h4, h5, h6')) continue;
    const before = block.cloneNode(false) as HTMLElement;
    const after = block.cloneNode(false) as HTMLElement;
    while (block.firstChild && block.firstChild !== list) before.append(block.firstChild);
    while (list.nextSibling) after.append(list.nextSibling);
    if (before.lastChild instanceof HTMLBRElement) before.lastChild.remove();
    if (after.firstChild instanceof HTMLBRElement) after.firstChild.remove();
    block.replaceWith(...(before.hasChildNodes() ? [before] : []), list, ...(after.hasChildNodes() ? [after] : []));
  }
}

function insertHtml(html: string) {
  document.execCommand('insertHTML', false, html);
}

function waitForEditable(editor: HTMLDivElement): Promise<boolean> {
  if (editor.isContentEditable) return Promise.resolve(editor.isConnected);
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const check = () => {
      if (editor.isContentEditable) {
        resolve(editor.isConnected);
        return;
      }
      if (!editor.isConnected || Date.now() - startedAt > 1500) {
        resolve(false);
        return;
      }
      setTimeout(check, 16);
    };
    setTimeout(check, 0);
  });
}

function applyPasteOperations(editor: HTMLDivElement, operations: EditorPasteOperation[]) {
  for (const [index, operation] of operations.entries()) {
    const nextType = operations[index + 1]?.type;
    switch (operation.type) {
      case 'images':
        insertImages(operation.images);
        break;
      case 'audio':
        insertAudio(editor, operation.audio);
        break;
      case 'markdown':
        insertHtml(sanitizeRichTextHtml(renderRichTextMarkdown(operation.markdown)));
        break;
      case 'text':
        document.execCommand('insertText', false, operation.text);
        break;
      case 'html':
        insertHtml(sanitizeRichTextHtml(operation.html));
        if (operation.images?.length) applyPastedHtmlImages(editor, operation.images);
        break;
    }
    if (nextType && (operation.type === 'markdown' || operation.type === 'html')) {
      leaveInlineFormatting(editor);
    }
  }
}

function leaveInlineFormatting(editor: HTMLDivElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const element = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  if (!element || !editor.contains(element)) return;
  const inlineSelector = 'strong, b, em, i, del, s, code, a, mark, sub, sup, span';
  let inline = element.closest<HTMLElement>(inlineSelector);
  if (!inline || !editor.contains(inline)) return;
  while (inline.parentElement && inline.parentElement !== editor && inline.parentElement.matches(inlineSelector)) inline = inline.parentElement;
  let topLevel: Node = inline;
  while (topLevel.parentElement && topLevel.parentElement !== editor) topLevel = topLevel.parentElement;
  const trailing = document.createRange();
  trailing.setStartAfter(inline);
  trailing.setEnd(topLevel, topLevel.childNodes.length);
  const trailingFragment = trailing.cloneContents();
  const hasTrailingContent = trailing.toString().trim().length > 0
    || Boolean(trailingFragment.querySelector('img, video, audio, figure, table, ul, ol, pre, blockquote'));
  const after = document.createRange();
  after.setStartAfter(hasTrailingContent ? inline : topLevel);
  after.collapse(true);
  selection.removeAllRanges();
  selection.addRange(after);
}

function applyPastedHtmlImages(editor: HTMLDivElement, images: EditorImage[]) {
  const imagesById = new Map(images.map((image) => [image.id, image]));
  editor.querySelectorAll<HTMLImageElement>('img[data-media-id]').forEach((image) => {
    const item = imagesById.get(image.dataset.mediaId ?? '');
    if (!item) return;
    image.setAttribute('src', item.uri);
    image.setAttribute('alt', image.getAttribute('alt') || item.alt || '照片');
  });
}

function insertMarkdownContent(markdown: string) {
  insertHtml(renderRichTextMarkdown(markdown));
}

function dictationPreviewElement(editor: HTMLDivElement): HTMLElement | null {
  return editor.querySelector<HTMLElement>('.dictation-preview');
}

/**
 * 在开始听写时的光标位置插入（或更新）未落字的预览文本。
 * 预览不触发 onChange，也不进入 undo 历史；Commit 时才提交一次。
 */
function previewDictationText(editor: HTMLDivElement, text: string) {
  let preview = dictationPreviewElement(editor);
  if (!preview) {
    if (!text) return;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    preview = document.createElement('span');
    preview.className = 'dictation-preview';
    const collapsed = range.cloneRange();
    collapsed.collapse(true);
    collapsed.insertNode(preview);
  }
  preview.textContent = text;
  placeCursorAtEnd(preview);
}

/** 结束听写：把预览 span 解包成普通文本节点，交给现有 change/undo 流程落库。 */
function commitDictationPreview(editor: HTMLDivElement, text?: string) {
  let preview = dictationPreviewElement(editor);
  if (!preview && text) {
    previewDictationText(editor, text);
    preview = dictationPreviewElement(editor);
  }
  if (!preview) return;
  if (typeof text === 'string') preview.textContent = text;
  const finalText = preview.textContent ?? '';
  const committedNode = document.createTextNode(finalText);
  preview.replaceWith(committedNode);
  placeCursorAfterNode(committedNode);
}

/** 取消听写：移除全部预览文字，不产生 change 事件。 */
function cancelDictationPreview(editor: HTMLDivElement) {
  const preview = dictationPreviewElement(editor);
  if (!preview) return;
  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.setStartBefore(preview);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  preview.remove();
}

function placeCursorAfterNode(node: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function replaceBodyWithMarkdown(editor: HTMLDivElement, markdown: string) {
  editor.innerHTML = renderRichTextMarkdown(markdown);
  ensureTrailingParagraph(editor);
  placeCursorAtEnd(editor);
}

function appendMarkdownContent(editor: HTMLDivElement, markdown: string) {
  editor.insertAdjacentHTML('beforeend', renderRichTextMarkdown(markdown));
  ensureTrailingParagraph(editor);
  placeCursorAtEnd(editor);
}

function convertListItemToParagraph(listItem: HTMLLIElement) {
  const list = listItem.closest('ul, ol');
  if (!list) return;
  const paragraph = document.createElement('p');
  removeTaskCheckbox(listItem);
  const content = listItem.childElementCount === 1 && listItem.firstElementChild?.tagName === 'P' ? listItem.firstElementChild : listItem;
  paragraph.append(...content.childNodes);
  if (!paragraph.hasChildNodes()) paragraph.append(document.createElement('br'));

  const items = Array.from(list.children);
  const itemIndex = items.indexOf(listItem);
  const nextItems = items.slice(itemIndex + 1);
  const trailingList = nextItems.length ? list.cloneNode(false) as HTMLOListElement | HTMLUListElement : null;
  trailingList?.append(...nextItems);
  if (itemIndex > 0) {
    listItem.remove();
    list.after(paragraph, ...(trailingList ? [trailingList] : []));
  } else {
    list.replaceWith(paragraph, ...(trailingList ? [trailingList] : []));
  }
  placeCursorAtStart(paragraph);
}

function caretAtStart(listItem: HTMLElement, selection: Selection): boolean {
  if (!selection.rangeCount) return false;
  const caret = selection.getRangeAt(0);
  const before = caret.cloneRange();
  before.selectNodeContents(listItem);
  before.setEnd(caret.startContainer, caret.startOffset);
  const text = before.toString();
  return !(listItem.classList.contains('task-list-item') ? text.trim() : text) && !before.cloneContents().querySelector('br, img, video, audio');
}

function removeTaskCheckbox(item: HTMLElement) {
  const checkbox = item.querySelector(':scope > input[type="checkbox"]');
  if (!checkbox) return;
  const spacer = checkbox.nextSibling;
  if (spacer?.nodeType === Node.TEXT_NODE) spacer.textContent = spacer.textContent?.replace(/^ /, '') ?? '';
  checkbox.remove();
}

function mergeBlockIntoPrevious(listItem: HTMLElement, previousItem: HTMLElement) {
  removeTaskCheckbox(listItem);
  if (previousItem.lastChild instanceof HTMLBRElement) previousItem.lastChild.remove();
  if (!listItem.textContent && !listItem.querySelector('img, video, audio')) listItem.querySelectorAll('br').forEach((br) => br.remove());
  const marker = document.createTextNode('');
  previousItem.append(marker, ...listItem.childNodes);
  listItem.remove();
  const selection = window.getSelection();
  const range = document.createRange();
  range.setStartAfter(marker);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function scrollSelectionIntoView() {
  const selection = window.getSelection();
  const element = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
  element?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
}

function insertTaskListItem(taskItem: HTMLLIElement, selection: Selection) {
  const range = selection.getRangeAt(0).cloneRange();
  const trailingContent = range.cloneRange();
  trailingContent.selectNodeContents(taskItem);
  const previousDateCard = elementImmediatelyBeforeCaret(selection);
  if (previousDateCard?.classList.contains('date-card') && taskItem.contains(previousDateCard)) trailingContent.setStartAfter(previousDateCard);
  else trailingContent.setStart(range.endContainer, range.endOffset);
  const tail = trailingContent.extractContents();

  const nextItem = document.createElement('li');
  nextItem.className = 'task-list-item';
  tail.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => checkbox.remove());
  nextItem.append(createTaskCheckbox(), tail);
  ensureEmptyTaskItemAnchor(nextItem);
  taskItem.parentElement?.insertBefore(nextItem, taskItem.nextSibling);
  placeCursorInTaskItem(nextItem, 'start');
}

function createTaskCheckbox(): HTMLInputElement {
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.contentEditable = 'false';
  return checkbox;
}

function ensureEmptyTaskItemAnchor(taskItem: HTMLLIElement) {
  const hasContent = Array.from(taskItem.childNodes).some((node) => {
    if (node.nodeType === Node.TEXT_NODE) return Boolean(node.textContent?.trim());
    return node instanceof Element && !node.matches('input[type="checkbox"], br');
  });
  if (hasContent) return;
  Array.from(taskItem.childNodes).forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) node.remove();
  });
  if (!taskItem.querySelector('br')) taskItem.append(document.createElement('br'));
}

function placeCursorInTaskItem(taskItem: HTMLLIElement, edge: 'end' | 'start') {
  const walker = document.createTreeWalker(taskItem, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    if (current.textContent?.trim()) textNodes.push(current as Text);
    current = walker.nextNode();
  }

  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const textNode = edge === 'start' ? textNodes[0] : textNodes[textNodes.length - 1];
  if (textNode) {
    const offset = edge === 'start'
      ? textNode.data.length - textNode.data.trimStart().length
      : textNode.data.length;
    range.setStart(textNode, offset);
  } else {
    ensureEmptyTaskItemAnchor(taskItem);
    const anchor = taskItem.querySelector('br');
    if (!anchor) return;
    range.setStartBefore(anchor);
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertLink(url: string) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const anchor = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  const existing = anchor?.closest('a') as HTMLAnchorElement | null;
  if (existing) {
    existing.href = url;
    placeCursorAtEnd(existing);
    return;
  }
  if (!range.collapsed) {
    document.execCommand('createLink', false, url);
    return;
  }
  const link = document.createElement('a');
  link.href = url;
  link.textContent = '链接文字';
  range.insertNode(link);
  range.setStartAfter(link);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function replaceImage(editor: HTMLDivElement, replacement: EditorImageReplacement) {
  const current = Array.from(editor.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img[data-media-id], video[data-media-id]'))
    .find((candidate) => candidate.dataset.mediaId === replacement.previousId);
  if (!current) return;
  const isVideo = replacement.mimeType?.startsWith('video/');
  const next = isVideo ? document.createElement('video') : document.createElement('img');
  next.dataset.mediaId = replacement.id;
  next.setAttribute('alt', replacement.alt);
  next.setAttribute('src', replacement.uri);
  if (next instanceof HTMLVideoElement) {
    next.controls = false;
    next.playsInline = true;
    next.preload = 'metadata';
  }
  current.replaceWith(next);
  const frame = next.closest<HTMLElement>('.media-frame');
  if (frame) frame.dataset.mediaId = replacement.id;
}

function insertTable() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const table = document.createElement('table');
  const headerRow = table.createTHead().insertRow();
  const body = table.createTBody();
  for (let column = 0; column < 3; column += 1) headerRow.append(createEmptyTableCell('th'));
  for (let row = 0; row < 2; row += 1) {
    const bodyRow = body.insertRow();
    for (let column = 0; column < 3; column += 1) bodyRow.append(createEmptyTableCell('td'));
  }
  const paragraph = document.createElement('p');
  paragraph.append(document.createElement('br'));
  const fragment = document.createDocumentFragment();
  fragment.append(table, paragraph);
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.insertNode(fragment);
  placeCursorAtStart(headerRow.cells[0]);
}

function addTableRow(editor: HTMLDivElement) {
  const cell = selectedTableCell(editor);
  const row = cell?.parentElement as HTMLTableRowElement | null;
  const table = row?.closest('table') as HTMLTableElement | null;
  if (!cell || !row || !table) return;
  const columnCount = Math.max(...Array.from(table.rows, (item) => item.cells.length));
  let nextRow: HTMLTableRowElement;
  if (row.parentElement?.tagName === 'THEAD') {
    nextRow = (table.tBodies[0] ?? table.createTBody()).insertRow(0);
  } else {
    const section = row.parentElement as HTMLTableSectionElement;
    nextRow = section.insertRow(Array.from(section.rows).indexOf(row) + 1);
  }
  for (let column = 0; column < columnCount; column += 1) nextRow.append(createEmptyTableCell('td'));
  placeCursorAtStart(nextRow.cells[Math.min(cell.cellIndex, columnCount - 1)]);
}

function deleteTableRow(editor: HTMLDivElement) {
  const cell = selectedTableCell(editor);
  const row = cell?.parentElement as HTMLTableRowElement | null;
  const table = row?.closest('table') as HTMLTableElement | null;
  if (!cell || !row || !table) return;
  if (table.rows.length === 1) {
    removeTable(table);
    return;
  }
  const rowIndex = row.rowIndex;
  const columnIndex = cell.cellIndex;
  const removedHeader = row.parentElement?.tagName === 'THEAD';
  row.remove();
  if (removedHeader) promoteFirstTableRow(table);
  const targetRow = table.rows[Math.min(rowIndex, table.rows.length - 1)];
  placeCursorAtStart(targetRow.cells[Math.min(columnIndex, targetRow.cells.length - 1)]);
}

function addTableColumn(editor: HTMLDivElement) {
  const cell = selectedTableCell(editor);
  const table = cell?.closest('table') as HTMLTableElement | null;
  if (!cell || !table) return;
  const columnIndex = cell.cellIndex + 1;
  let selectedCell: HTMLTableCellElement | null = null;
  for (const row of Array.from(table.rows)) {
    const nextCell = createEmptyTableCell(row.parentElement?.tagName === 'THEAD' ? 'th' : 'td');
    row.insertBefore(nextCell, row.cells[columnIndex] ?? null);
    if (row === cell.parentElement) selectedCell = nextCell;
  }
  if (selectedCell) placeCursorAtStart(selectedCell);
}

function deleteTableColumn(editor: HTMLDivElement) {
  const cell = selectedTableCell(editor);
  const table = cell?.closest('table') as HTMLTableElement | null;
  if (!cell || !table) return;
  const columnIndex = cell.cellIndex;
  if (Math.max(...Array.from(table.rows, (row) => row.cells.length)) === 1) {
    removeTable(table);
    return;
  }
  const rowIndex = (cell.parentElement as HTMLTableRowElement).rowIndex;
  for (const row of Array.from(table.rows)) if (row.cells[columnIndex]) row.deleteCell(columnIndex);
  const targetRow = table.rows[rowIndex];
  const targetCell = targetRow?.cells[Math.min(columnIndex, targetRow.cells.length - 1)]
    ?? Array.from(table.rows).find((row) => row.cells.length)?.cells[0];
  if (targetCell) placeCursorAtStart(targetCell);
}

function deleteSelectedTable(editor: HTMLDivElement) {
  const table = selectedTableCell(editor)?.closest('table') as HTMLTableElement | null;
  if (table) removeTable(table);
}

function selectedTableCell(editor: HTMLDivElement): HTMLTableCellElement | null {
  const selection = window.getSelection();
  const element = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
  const cell = element?.closest('td, th') as HTMLTableCellElement | null;
  return cell && editor.contains(cell) ? cell : null;
}

function createEmptyTableCell(tagName: 'td' | 'th'): HTMLTableCellElement {
  const cell = document.createElement(tagName);
  cell.append(document.createElement('br'));
  return cell;
}

function promoteFirstTableRow(table: HTMLTableElement) {
  const row = table.rows[0];
  if (!row) return;
  const head = table.tHead ?? table.createTHead();
  head.append(row);
  for (const cell of Array.from(row.cells)) {
    if (cell.tagName === 'TH') continue;
    const header = document.createElement('th');
    while (cell.firstChild) header.append(cell.firstChild);
    cell.replaceWith(header);
  }
}

function removeTable(table: HTMLTableElement) {
  const next = table.nextElementSibling;
  const paragraph = next?.tagName === 'P' ? next as HTMLElement : document.createElement('p');
  if (!paragraph.hasChildNodes()) paragraph.append(document.createElement('br'));
  if (!paragraph.parentElement) table.after(paragraph);
  table.remove();
  placeCursorAtStart(paragraph);
}

function insertImages(images: EditorImage[]) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const fragment = document.createDocumentFragment();
  images.forEach((item) => {
    const figure = document.createElement('figure');
    const mediaElement = item.mimeType?.startsWith('video/') ? document.createElement('video') : document.createElement('img');
    mediaElement.setAttribute('src', item.uri);
    mediaElement.setAttribute('alt', item.alt);
    mediaElement.dataset.mediaId = item.id;
    if (mediaElement instanceof HTMLVideoElement) {
      mediaElement.controls = false;
      mediaElement.playsInline = true;
      mediaElement.preload = 'metadata';
    }
    figure.append(mediaElement);
    fragment.append(figure);
  });
  const paragraph = document.createElement('p');
  paragraph.append(document.createElement('br'));
  fragment.append(paragraph);
  range.deleteContents();
  range.insertNode(fragment);
  placeCursorAtEnd(paragraph);
}

function insertAudio(editor: HTMLDivElement, audio: EditorAudio) {
  const frame = createAudioFrame(audio);
  const recordingFrame = editor.querySelector('.audio-recording-frame');
  if (recordingFrame) {
    recordingFrame.replaceWith(frame);
  } else {
    insertBlockAtSelection(frame);
  }
  placeCursorAfterBlock(editor, frame);
}

function insertRecordingFrame() {
  const frame = document.createElement('figure');
  frame.className = 'audio-recording-frame';
  frame.contentEditable = 'false';
  frame.innerHTML = `
    <span aria-hidden="true" class="recording-dot"></span>
    <span class="audio-recording-copy"><strong class="audio-recording-title">正在录音</strong><small class="audio-recording-meta">0:00 &middot; 轻声说下此刻</small></span>
    <button aria-label="停止录音" class="audio-recording-stop" type="button"><span></span></button>
  `;
  insertBlockAtSelection(frame);
}

function insertDateCard(value: string, kind: 'date' | 'datetime') {
  const card = createDateCard(value, kind);
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.insertNode(card);
  range.setStartAfter(card);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function createDateCard(value: string, kind: 'date' | 'datetime'): HTMLElement {
  const card = document.createElement('span');
  card.className = `date-card date-card-${kind}`;
  card.contentEditable = 'false';
  card.dataset.dateKind = kind;
  card.dataset.dateValue = value;
  card.textContent = formatDateCard(value, kind);
  return card;
}

function updateDateCard(editor: HTMLDivElement, update: EditorDateCardUpdate) {
  const card = Array.from(editor.querySelectorAll<HTMLElement>('.date-card')).filter((item) => item.dataset.dateValue === update.from && item.dataset.dateKind === update.kind)[update.index];
  if (!card) return;
  card.dataset.dateValue = update.to;
  card.textContent = formatDateCard(update.to, update.kind);
}

function parseDateCardValue(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(value);
  if (!match) return new Date(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0));
}

function formatDateCard(value: string, kind: 'date' | 'datetime'): string {
  const date = parseDateCardValue(value);
  if (Number.isNaN(date.getTime())) return value;
  const dateText = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
  if (kind === 'date') return dateText;
  return `${dateText} ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)}`;
}

function insertBlockAtSelection(element: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const paragraph = document.createElement('p');
  paragraph.append(document.createElement('br'));
  const fragment = document.createDocumentFragment();
  fragment.append(element, paragraph);
  range.deleteContents();
  range.insertNode(fragment);
  placeCursorAtEnd(paragraph);
}

function placeCursorAfterInlineCard(card: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStartAfter(card);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function elementImmediatelyBeforeCaret(selection: Selection): HTMLElement | null {
  if (!selection.isCollapsed) return null;
  const { anchorNode, anchorOffset } = selection;
  if (anchorNode instanceof Element && anchorOffset > 0) {
    const node = anchorNode.childNodes[anchorOffset - 1];
    return node instanceof HTMLElement ? node : null;
  }
  if (anchorNode?.nodeType === Node.TEXT_NODE && anchorOffset === 0) {
    const node = anchorNode.previousSibling;
    return node instanceof HTMLElement ? node : null;
  }
  return null;
}

function elementImmediatelyAfterCaret(selection: Selection): HTMLElement | null {
  if (!selection.isCollapsed) return null;
  const { anchorNode, anchorOffset } = selection;
  if (anchorNode instanceof Element) {
    const node = anchorNode.childNodes[anchorOffset];
    return node instanceof HTMLElement ? node : null;
  }
  if (anchorNode?.nodeType === Node.TEXT_NODE && anchorOffset === anchorNode.textContent?.length) {
    const node = anchorNode.nextSibling;
    return node instanceof HTMLElement ? node : null;
  }
  return null;
}

function placeCursorAfterBlock(editor: HTMLDivElement, block: HTMLElement) {
  let paragraph = block.nextElementSibling as HTMLElement | null;
  if (paragraph?.tagName !== 'P') {
    paragraph = document.createElement('p');
    paragraph.append(document.createElement('br'));
    block.after(paragraph);
  }
  ensureTrailingParagraph(editor);
  placeCursorAtEnd(paragraph);
}

function insertMention(name: string) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed && range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
    const text = range.startContainer.textContent ?? '';
    if (text[range.startOffset - 1] === '@') {
      range.startContainer.textContent = `${text.slice(0, range.startOffset - 1)}${text.slice(range.startOffset)}`;
      range.setStart(range.startContainer, range.startOffset - 1);
      range.collapse(true);
    }
  }
  const mention = document.createElement('span');
  mention.className = 'mention';
  mention.textContent = `@${name}`;
  mention.contentEditable = 'false';
  const spacer = document.createTextNode(' ');
  range.insertNode(spacer);
  range.insertNode(mention);
  range.setStartAfter(spacer);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function saveSelection(editor: HTMLDivElement, rangeRef: React.MutableRefObject<Range | null>) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) rangeRef.current = range.cloneRange();
}

function restoreSelection(editor: HTMLDivElement, range: Range | null) {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  if (range && editor.contains(range.commonAncestorContainer)) selection.addRange(range);
  else placeCursorAtEnd(editor);
}

function placeCursorAtEnd(element: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function placeCursorAtStart(element: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function isEditorVisuallyEmpty(editor: HTMLDivElement): boolean {
  return !editor.textContent?.trim() && !editor.querySelector('img, video, table, hr, input, .audio-frame');
}

function textBeforeCaret(container: HTMLElement, selection: Selection): string {
  const range = document.createRange();
  range.selectNodeContents(container);
  range.setEnd(selection.anchorNode!, selection.anchorOffset);
  return range.toString();
}

function exitBlock(container: HTMLElement, emptyLine: HTMLElement | null = null, keepContainer = false) {
  const parent = container.parentElement;
  if (!parent) return;
  const nextSibling = container.nextSibling;
  const existingParagraph = container.nextElementSibling as HTMLElement | null;
  const paragraph = existingParagraph?.tagName === 'P' && !existingParagraph.textContent?.trim()
    ? existingParagraph
    : document.createElement('p');
  if (!paragraph.hasChildNodes()) paragraph.append(document.createElement('br'));
  if (emptyLine && emptyLine !== container) emptyLine.remove();
  if (!keepContainer && !container.textContent?.trim()) container.remove();
  if (!paragraph.parentElement) parent.insertBefore(paragraph, nextSibling);
  placeCursorAtEnd(paragraph);
}

function emitFormats(editor: HTMLDivElement, onFormatsChange: (formats: string[]) => void) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return;
  const formats: string[] = [];
  const element = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
  const taskItem = element?.closest('li.task-list-item');
  if (document.queryCommandState('bold')) formats.push('bold');
  if (document.queryCommandState('italic')) formats.push('italic');
  if (document.queryCommandState('strikeThrough')) formats.push('strikethrough');
  if (document.queryCommandState('insertUnorderedList') && !taskItem) formats.push('bulletList');
  if (document.queryCommandState('insertOrderedList')) formats.push('orderedList');
  if (taskItem) formats.push('taskList');
  if (element?.closest('code')) formats.push('inlineCode');
  if (element?.closest('blockquote')) formats.push('quote');
  if (element?.closest('pre')) formats.push('codeBlock');
  if (element?.closest('a')) formats.push('link');
  if (element?.closest('table')) formats.push('table');
  const textBlock = element?.closest('p, h1, h2, h3');
  if (textBlock?.tagName === 'P') formats.push('paragraph');
  if (textBlock?.tagName === 'H1') formats.push('heading1');
  if (textBlock?.tagName === 'H2') formats.push('heading2');
  if (textBlock?.tagName === 'H3') formats.push('heading3');
  onFormatsChange(formats);
}

const editorCss = (theme: EditorTheme, desktop: boolean) => `
  :root { color-scheme: ${theme.colorScheme}; font-family: ui-serif, Georgia, "Noto Serif SC", serif; }
  * { box-sizing: border-box; }
  html, body, #root { min-height: 100%; margin: 0; background: transparent; }
  body { overflow-y: auto; color: ${theme.ink}; -webkit-font-smoothing: antialiased; }
  .editor-shell { width: 100%; min-height: 100%; padding: ${desktop ? '24px 32px 64px' : '10px 22px 44px'};${desktop ? ' height: 100%; overflow-y: auto; overscroll-behavior: contain;' : ''} }
  .editor { position: relative; min-height: ${desktop ? '100%' : 'calc(100vh - 54px)'};${desktop ? ' max-width: 740px; margin: 0 auto;' : ''} outline: none; caret-color: ${theme.life}; }
  .editor[aria-disabled="true"] { opacity: 0.72; }
  .editor:empty::before { position: absolute; inset: 0 auto auto 0; content: attr(data-placeholder); color: ${theme.inkFaint}; line-height: inherit; white-space: pre-line; pointer-events: none; }
  ${richTextSurfaceCss(theme)}
  figure { margin: 1.2em 0; }
  .media-frame { display: block; position: relative; overflow: hidden; margin: 1.2em 0; border-radius: 4px; cursor: pointer; }
  .media-actions { position: absolute; top: 10px; right: 10px; display: flex; gap: 6px; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; }
  .media-actions button { display: inline-flex; height: 44px; align-items: center; gap: 5px; padding: 0 10px; border: 1px solid ${theme.line}; border-radius: 22px; background: rgba(250, 249, 243, 0.92); box-shadow: 0 3px 10px rgba(16, 24, 20, 0.14); color: ${theme.ink}; font: inherit; font-size: 10px; cursor: pointer; }
  .media-actions button:active { transform: scale(0.96); }
  .media-actions button:hover { background: ${theme.paper}; }
  .media-actions .media-remove { border-color: ${theme.dangerLine}; background: rgba(255, 238, 234, 0.94); color: ${theme.danger}; }
  .media-actions .media-remove:hover { background: ${theme.dangerLight}; }
  .media-actions svg { display: block; width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.7; }
  .video-controls { position: absolute; right: 10px; bottom: 10px; left: 10px; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 10px; border-radius: 18px; background: ${theme.overlay}; color: ${theme.codeForeground}; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; opacity: 1; transform: translateY(0); transition: opacity 180ms ease, transform 180ms ease; }
  .media-frame.is-controls-hidden .video-controls { opacity: 0; pointer-events: none; transform: translateY(8px); }
  .video-play { display: grid; flex: 0 0 auto; place-items: center; width: 28px; height: 28px; padding: 0; border: 1px solid rgba(255, 255, 255, 0.55); border-radius: 50%; background: ${theme.life}; color: ${theme.onLife}; cursor: pointer; }
  .video-play-icon { display: block; width: 0; height: 0; margin-left: 2px; border-top: 6px solid transparent; border-bottom: 6px solid transparent; border-left: 8px solid currentColor; }
  .video-play.is-playing .video-play-icon { position: relative; width: 9px; height: 11px; margin-left: 0; border: 0; }
  .video-play.is-playing .video-play-icon::before, .video-play.is-playing .video-play-icon::after { position: absolute; top: 0; width: 3px; height: 11px; border-radius: 1px; background: currentColor; content: ""; }
  .video-play.is-playing .video-play-icon::before { left: 0; }
  .video-play.is-playing .video-play-icon::after { right: 0; }
  .video-progress { position: relative; display: flex; flex: 1; align-items: center; height: 20px; cursor: pointer; }
  .video-progress::before, .video-progress-fill { position: absolute; left: 0; height: 3px; border-radius: 2px; content: ""; }
  .video-progress::before { right: 0; background: rgba(255, 255, 255, 0.28); }
  .video-progress-fill { width: 0; background: ${theme.life}; }
  .video-time { flex: 0 0 auto; color: rgba(255, 255, 255, 0.82); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; letter-spacing: 0.02em; }
  .media-frame.is-media-error { min-height: 220px; border: 1px solid ${theme.line}; background: ${theme.paper}; }
  .media-frame.is-media-error::before { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; content: "媒体暂时无法显示 轻触替换"; color: ${theme.inkSoft}; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 13px; pointer-events: none; }
  .media-frame.is-media-error img, .media-frame.is-media-error video { visibility: hidden; }
  .mention { padding: 0.08em 0.22em; border-radius: 5px; background: ${theme.lifeLight}; color: ${theme.life}; }
  .dictation-preview { padding: 0 2px; border-radius: 3px; background: linear-gradient(180deg, transparent 55%, ${theme.sun}38 55%); box-shadow: inset 0 -1px 0 ${theme.sun}; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  .dictation-preview:empty::before { content: "\\200B"; }
  .date-card { display: inline-flex; align-items: center; vertical-align: baseline; margin: 0 0.32em; padding: 0.08em 0.65em; border: 1px solid ${theme.line}; border-radius: 8px; background: ${theme.paper}; color: ${theme.ink}; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 0.88em; line-height: 1.35; font-weight: 700; cursor: pointer; box-shadow: 0 2px 6px rgba(16, 24, 20, 0.08); }
  .date-card-datetime { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.02em; }
  .audio-frame, .audio-recording-frame { min-height: 72px; display: flex; align-items: center; margin: 1.25em 0; padding: 14px; border-radius: 4px 22px 4px 22px; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; }
  .audio-frame { background: ${theme.lifeLight}; }
  .audio-recording-frame { background: ${theme.dangerLight}; }
  .audio-recording-frame.is-saving { background: ${theme.paper}; }
  .audio-recording-copy { min-width: 0; display: flex; flex: 1; flex-direction: column; margin-left: 13px; }
  .audio-recording-copy strong { color: ${theme.danger}; font-family: ui-serif, Georgia, "Noto Serif SC", serif; font-size: 15px; }
  .audio-recording-copy small { margin-top: 4px; color: ${theme.danger}; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; }
  .recording-dot { width: 12px; height: 12px; border-radius: 50%; background: ${theme.danger}; box-shadow: 0 0 0 0 ${theme.dangerLine}; animation: recording-pulse 1.5s ease-out infinite; }
  .audio-recording-stop, .audio-play { flex: 0 0 auto; display: grid; place-items: center; width: 42px; height: 42px; padding: 0; border: 0; border-radius: 50%; cursor: pointer; transition: transform 160ms ease, box-shadow 160ms ease, background 160ms ease; }
  .audio-recording-stop { background: ${theme.danger}; }
  .audio-recording-stop span { width: 14px; height: 14px; border-radius: 2px; background: ${theme.codeForeground}; }
  .audio-play { background: ${theme.life}; color: ${theme.onLife}; box-shadow: 0 5px 12px ${theme.lifeLine}; }
  .audio-play:hover { background: ${theme.lifeDeep}; box-shadow: 0 7px 16px ${theme.lifeLine}; transform: translateY(-1px); }
  .audio-play:active { transform: translateY(0) scale(0.96); }
  .audio-play-icon { display: block; width: 0; height: 0; margin-left: 2px; border-top: 7px solid transparent; border-bottom: 7px solid transparent; border-left: 10px solid currentColor; }
  .audio-play.is-playing .audio-play-icon { position: relative; width: 12px; height: 14px; margin-left: 0; border: 0; }
  .audio-play.is-playing .audio-play-icon::before, .audio-play.is-playing .audio-play-icon::after { position: absolute; top: 0; width: 4px; height: 14px; border-radius: 2px; background: currentColor; content: ""; }
  .audio-play.is-playing .audio-play-icon::before { left: 0; }
  .audio-play.is-playing .audio-play-icon::after { right: 0; }
  .audio-content { min-width: 0; display: flex; flex: 1; flex-direction: column; margin-left: 13px; }
  .audio-wave { height: 32px; display: flex; align-items: center; gap: 3px; overflow: hidden; }
  .audio-wave i { flex: 0 0 3px; border-radius: 2px; background: ${theme.lifeLine}; }
  .audio-wave i.played { background: ${theme.life}; }
  .audio-meta { display: flex; justify-content: space-between; margin-top: 3px; color: ${theme.inkSoft}; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; letter-spacing: 0.04em; }
  .audio-meta small { font: inherit; }
  .audio-frame audio { display: none; }
  .audio-remove { display: grid; place-items: center; width: 34px; height: 34px; flex: 0 0 auto; margin-left: 8px; padding: 0; border: 1px solid ${theme.dangerLine}; border-radius: 50%; background: ${theme.dangerLight}; color: ${theme.danger}; cursor: pointer; transition: transform 160ms ease, border-color 160ms ease, background 160ms ease; }
  .audio-remove:hover { border-color: ${theme.danger}; background: ${theme.dangerLight}; transform: translateY(-1px); }
  .audio-remove:active { background: ${theme.dangerLight}; transform: scale(0.94); }
  .audio-trash { display: block; width: 18px; height: 18px; }
  .audio-frame.is-audio-error .audio-content { opacity: 0.45; }
  .audio-frame.is-audio-error .audio-play { pointer-events: none; opacity: 0.45; }
  @keyframes recording-pulse { 70% { box-shadow: 0 0 0 9px rgba(184, 77, 59, 0); } 100% { box-shadow: 0 0 0 0 rgba(184, 77, 59, 0); } }
`;
