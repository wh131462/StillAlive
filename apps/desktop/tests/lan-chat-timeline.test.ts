import { describe, expect, it } from 'vitest';
import type { LanMessageRecord } from '@still-alive/types';
import {
  buildChatTimelineItems,
  formatChatTimeCompact,
  formatChatTimeFull,
} from '../../mobile/src/features/lan-sync/lan-chat-timeline';

function makeMsg(
  id: string,
  createdAt: Date,
  overrides: Partial<LanMessageRecord> = {},
): LanMessageRecord {
  const iso = createdAt.toISOString();
  return {
    id,
    peerDeviceId: 'peer_1',
    direction: 'incoming',
    kind: 'text',
    status: 'received',
    textContent: id,
    payloadJson: null,
    fileName: null,
    fileUri: null,
    fileMimeType: null,
    fileSizeBytes: null,
    fileSha256: null,
    createdAt: iso,
    updatedAt: iso,
    ...overrides,
  };
}

describe('lan-chat-timeline', () => {
  it('formats compact times for today, yesterday, weekday, same year, and previous year', () => {
    const now = new Date(2026, 11, 28, 15, 30, 0); // 2026-12-28 Mon 15:30:00

    expect(formatChatTimeCompact(new Date(2026, 11, 28, 9, 5, 0).toISOString(), now)).toBe('09:05');
    expect(formatChatTimeCompact(new Date(2026, 11, 27, 21, 18, 0).toISOString(), now)).toBe('昨天 21:18');
    // 3 days earlier: 2026-12-25 Fri
    expect(formatChatTimeCompact(new Date(2026, 11, 25, 14, 2, 0).toISOString(), now)).toBe('周五 14:02');
    // Same year, >6 days earlier
    expect(formatChatTimeCompact(new Date(2026, 10, 10, 8, 0, 0).toISOString(), now)).toBe('11月10日 08:00');
    // Previous year
    expect(formatChatTimeCompact(new Date(2025, 0, 5, 23, 59, 0).toISOString(), now)).toBe('2025年1月5日 23:59');
    // Invalid
    expect(formatChatTimeCompact('invalid-date', now)).toBe('');
  });

  it('formats full timestamps with weekday and seconds', () => {
    const sample = new Date(2026, 11, 28, 9, 5, 7); // Mon
    expect(formatChatTimeFull(sample.toISOString())).toBe('2026年12月28日 周一 09:05:07');
    expect(formatChatTimeFull('not-a-date')).toBe('');
  });

  it('inserts time dividers for first message, >=5min gap, midnight change, and >=15min span', () => {
    const messages = [
      makeMsg('m1', new Date(2026, 11, 27, 23, 50, 0)),
      makeMsg('m2', new Date(2026, 11, 27, 23, 52, 0)), // same cluster
      makeMsg('m3', new Date(2026, 11, 27, 23, 58, 0)), // +6m gap -> divider
      makeMsg('m4', new Date(2026, 11, 28, 0, 0, 30)), // day change -> divider
      makeMsg('m5', new Date(2026, 11, 28, 0, 4, 30)),
      makeMsg('m6', new Date(2026, 11, 28, 0, 8, 30)),
      makeMsg('m7', new Date(2026, 11, 28, 0, 12, 30)),
      makeMsg('m8', new Date(2026, 11, 28, 0, 16, 0)), // +15.5m since m4 divider -> divider
    ];

    const items = buildChatTimelineItems(messages);
    const timeIds = items.filter((item) => item.type === 'time').map((item) => item.id);
    expect(timeIds).toEqual(['time_m1', 'time_m3', 'time_m4', 'time_m8']);

    const m1 = items.find((i) => i.id === 'm1');
    const m2 = items.find((i) => i.id === 'm2');
    expect(m1?.type === 'message' && [m1.isGroupStart, m1.isGroupEnd, m1.compactTop, m1.afterTimeDivider]).toEqual([true, false, false, true]);
    expect(m2?.type === 'message' && [m2.isGroupStart, m2.isGroupEnd, m2.compactTop, m2.afterTimeDivider]).toEqual([false, true, true, false]);
  });

  it('breaks sender clusters on direction change and sync notices', () => {
    const base = new Date(2026, 11, 28, 10, 0, 0);
    const messages = [
      makeMsg('a1', base, { direction: 'outgoing' }),
      makeMsg('a2', new Date(base.getTime() + 30_000), { direction: 'outgoing' }),
      makeMsg('s1', new Date(base.getTime() + 60_000), { direction: 'outgoing', kind: 'sync' }),
      makeMsg('a3', new Date(base.getTime() + 90_000), { direction: 'outgoing' }),
      makeMsg('b1', new Date(base.getTime() + 120_000), { direction: 'incoming' }),
    ];

    const msgItems = buildChatTimelineItems(messages).filter((i) => i.type === 'message');
    expect(msgItems.map((m) => [m.id, m.isGroupStart, m.isGroupEnd, m.compactTop])).toEqual([
      ['a1', true, false, false],
      ['a2', false, true, true],
      ['s1', true, true, false],
      ['a3', true, true, false],
      ['b1', true, true, false],
    ]);
  });
});
