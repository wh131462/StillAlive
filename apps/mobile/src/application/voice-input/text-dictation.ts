export interface TextDictationSnapshot {
  value: string;
  start: number;
  end: number;
}

export interface TextDictationSelection {
  start: number;
  end: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

/** 在开始听写时固定 value 与选区，UI 层只读取它生成预览，听写过程中不改原输入。 */
export function createTextDictationSnapshot(value: string, selection: TextDictationSelection | null): TextDictationSnapshot {
  const start = clamp(selection?.start ?? value.length, 0, value.length);
  const end = clamp(selection?.end ?? start, start, value.length);
  return { value, start, end };
}

export interface ComposedTextDictation {
  before: string;
  dictation: string;
  after: string;
  value: string;
  caret: number;
}

export function composeTextDictation(snapshot: TextDictationSnapshot, dictation: string): ComposedTextDictation {
  const before = snapshot.value.slice(0, snapshot.start);
  const after = snapshot.value.slice(snapshot.end);
  return { before, dictation, after, value: `${before}${dictation}${after}`, caret: before.length + dictation.length };
}
