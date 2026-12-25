export type EditorCommandType =
  | 'undo'
  | 'redo'
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'inlineCode'
  | 'quote'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'codeBlock'
  | 'link'
  | 'unlink'
  | 'horizontalRule'
  | 'table'
  | 'tableAddRow'
  | 'tableDeleteRow'
  | 'tableAddColumn'
  | 'tableDeleteColumn'
  | 'tableDelete'
  | 'images'
  | 'replaceImage'
  | 'mention'
  | 'audio'
  | 'insertDate'
  | 'insertDateTime'
  | 'insertMarkdown'
  | 'replaceBodyMarkdown'
  | 'appendMarkdown'
  | 'updateDateCard'
  | 'recordingStart'
  | 'recordingCancel'
  | 'dictationPreview'
  | 'dictationCommit'
  | 'dictationCancel';

export interface EditorImage {
  id: string;
  uri: string;
  alt: string;
  mimeType?: string;
}

export interface EditorAudio {
  durationMs: number;
  id: string;
  uri: string;
}

export interface EditorPastePayload {
  files: File[];
  html: string;
  markdown: string;
  text: string;
  uriList: string;
}

export type EditorPasteOperation =
  | { type: 'images'; images: EditorImage[] }
  | { type: 'audio'; audio: EditorAudio }
  | { type: 'markdown'; markdown: string }
  | { type: 'text'; text: string }
  | { type: 'html'; html: string; images?: EditorImage[] };

export interface EditorDateCardUpdate { from: string; to: string; kind: 'date' | 'datetime'; index: number; }

export interface EditorImageReplacement extends EditorImage {
  previousId: string;
}

export interface EditorCommand {
  id: number;
  type: EditorCommandType;
  value?: string | EditorAudio | EditorImage[] | EditorImageReplacement | EditorDateCardUpdate;
}

export interface EditorMediaSource {
  id: string;
  mimeType?: string;
  uri: string;
}

export type { EditorTheme } from '../../shared/theme/app-theme';
