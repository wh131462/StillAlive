import type { LanMessageRecord } from '@still-alive/types';

export const TIME_DIVIDER_GAP_MS = 5 * 60 * 1000;
export const TIME_DIVIDER_MAX_SPAN_MS = 15 * 60 * 1000;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export type ChatTimelineItem =
  | {
      type: 'time';
      id: string;
      iso: string;
    }
  | {
      type: 'message';
      id: string;
      message: LanMessageRecord;
      isGroupStart: boolean;
      isGroupEnd: boolean;
      compactTop: boolean;
      afterTimeDivider: boolean;
    };

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatChatTimeCompact(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const diffDays = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86_400_000);

  if (diffDays === 0) return hm;
  if (diffDays === 1) return `昨天 ${hm}`;
  if (diffDays >= 2 && diffDays <= 6) {
    const weekday = WEEKDAYS[date.getDay()] ?? '';
    return `${weekday} ${hm}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
}

export function formatChatTimeFull(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const weekday = WEEKDAYS[date.getDay()] ?? '';
  const hms = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${weekday} ${hms}`;
}

export function buildChatTimelineItems(messages: readonly LanMessageRecord[]): ChatTimelineItem[] {
  const items: ChatTimelineItem[] = [];
  let prevMsg: LanMessageRecord | null = null;
  let prevDate: Date | null = null;
  let prevMs: number | null = null;
  let lastDividerMs: number | null = null;
  let prevMessageItem: Extract<ChatTimelineItem, { type: 'message' }> | null = null;

  for (let index = 0; index < messages.length; index += 1) {
    const msg = messages[index]!;
    const msgDate = new Date(msg.createdAt);
    const msgValid = !Number.isNaN(msgDate.getTime());
    const msgMs = msgValid ? msgDate.getTime() : null;

    let shouldInsertDivider = index === 0;
    if (!shouldInsertDivider && msgValid && msgMs !== null) {
      if (prevDate && !Number.isNaN(prevDate.getTime()) && !isSameLocalDay(prevDate, msgDate)) {
        shouldInsertDivider = true;
      } else if (prevMs !== null && msgMs - prevMs >= TIME_DIVIDER_GAP_MS) {
        shouldInsertDivider = true;
      } else if (lastDividerMs !== null && msgMs - lastDividerMs >= TIME_DIVIDER_MAX_SPAN_MS) {
        shouldInsertDivider = true;
      }
    }

    if (shouldInsertDivider) {
      items.push({
        type: 'time',
        id: `time_${msg.id}`,
        iso: msg.createdAt,
      });
      if (msgMs !== null) lastDividerMs = msgMs;
    }

    const sameClusterAsPrev = Boolean(
      !shouldInsertDivider &&
      prevMsg &&
      prevMsg.kind !== 'sync' &&
      msg.kind !== 'sync' &&
      prevMsg.direction === msg.direction,
    );

    if (sameClusterAsPrev && prevMessageItem) {
      prevMessageItem.isGroupEnd = false;
    }

    const item: Extract<ChatTimelineItem, { type: 'message' }> = {
      type: 'message',
      id: msg.id,
      message: msg,
      isGroupStart: !sameClusterAsPrev,
      isGroupEnd: true,
      compactTop: sameClusterAsPrev,
      afterTimeDivider: shouldInsertDivider,
    };

    items.push(item);
    prevMessageItem = item;
    prevMsg = msg;
    prevDate = msgValid ? msgDate : prevDate;
    prevMs = msgMs ?? prevMs;
  }

  return items;
}
