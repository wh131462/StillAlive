import type { LanSyncScope } from '@still-alive/types';
import type { BackupSnapshot } from '../../infrastructure/database/database-models';

export type LanShareItemKind = 'post' | 'person' | 'book' | 'music' | 'photo';
export type LanSyncMode = 'bidirectional' | 'push' | 'pull';

export interface LanMediaManifestItem {
  mediaId: string;
  portablePath: string;
  fileName: string;
  mimeType: string;
  checksum: string;
  sizeBytes: number | null;
}

export interface LanShareItemBundle {
  kind: LanShareItemKind;
  title: string;
  summary: string;
  snapshot: Partial<BackupSnapshot>;
  mediaManifest: LanMediaManifestItem[];
}

export type LanAppMessage =
  | { type: 'chat_text'; id: string; text: string; createdAt: string }
  | { type: 'chat_ack'; id: string }
  | { type: 'share_item'; id: string; createdAt: string; bundle: LanShareItemBundle }
  | { type: 'sync_offer'; syncId: string; scopes: LanSyncScope[]; mode: LanSyncMode; counts: Record<string, number>; createdAt: string }
  | { type: 'sync_accept'; syncId: string; accepted: boolean; reason?: string }
  | { type: 'sync_snapshot_meta'; syncId: string; scopes: LanSyncScope[]; mode: LanSyncMode; phase: 1 | 2; transferId: string; mediaCount: number }
  | { type: 'sync_media_request'; syncId: string; mediaIds: string[] }
  | { type: 'sync_complete'; syncId: string; summary: string }
  | { type: 'sync_error'; syncId: string; reason: string };

const VALID_TYPES = new Set([
  'chat_text',
  'chat_ack',
  'share_item',
  'sync_offer',
  'sync_accept',
  'sync_snapshot_meta',
  'sync_media_request',
  'sync_complete',
  'sync_error',
]);

export function parseLanAppMessage(raw: string): LanAppMessage | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.type !== 'string' || !VALID_TYPES.has(obj.type)) return null;
    return obj as unknown as LanAppMessage;
  } catch {
    return null;
  }
}

export function serializeLanAppMessage(message: LanAppMessage): string {
  return JSON.stringify(message);
}
