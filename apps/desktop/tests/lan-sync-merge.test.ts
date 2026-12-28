import { describe, expect, it, vi } from 'vitest';
import type { BackupSnapshot } from '../../mobile/src/infrastructure/database/database-models';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => null,
}));
vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  FileMode: {},
  Paths: { document: 'file:///doc', cache: 'file:///cache' },
}));
vi.mock('expo-crypto', () => ({}));
vi.mock('fflate', () => ({
  Unzip: class {},
  UnzipInflate: class {},
  Zip: class {},
  ZipDeflate: class {},
  ZipPassThrough: class {},
  strFromU8: () => '',
  strToU8: () => new Uint8Array(),
}));
vi.mock('@noble/hashes/utils.js', () => ({ bytesToHex: () => '' }));
vi.mock('@noble/hashes/sha2.js', () => ({ sha256: () => new Uint8Array() }));
vi.mock('../../mobile/src/features/vault/password-vault-crypto', () => ({}));
vi.mock('../../mobile/src/features/vault/password-vault-storage', () => ({}));
vi.mock('../../mobile/src/features/vault/password-vault-logging', () => ({}));
vi.mock('../../mobile/src/features/backup/native-backup-archive', () => ({
  nativeBackupArchive: null,
  toBase64: () => '',
}));
vi.mock('../../mobile/src/features/backup/backup-files', () => ({
  pruneBackupFiles: () => undefined,
}));
vi.mock('../../mobile/src/features/journal/embedded-media', () => ({
  createAudioEmbed: () => '',
  extractAudioEmbeds: () => [],
  formatAudioDuration: () => '0:00',
}));
vi.mock('../../mobile/src/infrastructure/platform/persistent-log', () => ({
  writePersistentLog: () => undefined,
  writePersistentError: () => undefined,
}));

const sampleSnapshot: BackupSnapshot = {
  checkIns: [{ id: 'c1', dayKey: '2026-12-01', city: '上海', createdAt: '2026-12-01T08:00:00.000Z' }],
  posts: [{
    id: 'p1',
    dayKey: '2026-12-01',
    bodyMarkdown: '今天拍了照片 ![图](media://m1)',
    locationName: '上海',
    pinned: false,
    liked: false,
    likedUpdatedAt: null,
    comments: [],
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  }],
  drafts: [],
  people: [{
    id: 'per1',
    name: '张三',
    nickname: '小张',
    bio: '',
    avatarMediaId: 'm2',
    gender: null,
    relationToMe: '朋友',
    impression: '',
    birthday: null,
    contacts: [],
    customFields: {},
    importantDates: [],
    privacyMode: 'normal',
    memoryEnabled: true,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
  }],
  media: [
    { id: 'm1', localPath: 'file:///doc/media/m1.jpg', mimeType: 'image/jpeg', width: 100, height: 100, checksum: 'chk1', createdAt: '2026-12-01T08:00:00.000Z', kind: 'image', originalName: 'p.jpg', sizeBytes: 123 },
    { id: 'm2', localPath: 'file:///doc/media/m2.jpg', mimeType: 'image/jpeg', width: 100, height: 100, checksum: 'chk2', createdAt: '2026-12-01T08:00:00.000Z', kind: 'image', originalName: 'avatar.jpg', sizeBytes: 456 },
  ],
  postPersons: [{ postId: 'p1', personId: 'per1' }],
  settings: { localOnly: 'true' },
  ledgerTransactions: [{ id: 'l1', type: 'expense', amountCents: 2500, category: '餐饮', dayKey: '2026-12-01', note: '午饭', createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-01T12:00:00.000Z' }],
};

describe('lan-sync-merge', () => {
  it('filters snapshot strictly by selected scopes and strips dangling cross-scope links', async () => {
    const { filterSnapshotByScopes } = await import('../../mobile/src/features/lan-sync/lan-sync-merge');
    const filtered = filterSnapshotByScopes(sampleSnapshot, ['journal']);
    expect(filtered.snapshot.posts).toHaveLength(1);
    expect(filtered.snapshot.checkIns).toHaveLength(1);
    expect(filtered.snapshot.people).toHaveLength(0);
    expect(filtered.snapshot.ledgerTransactions).toHaveLength(0);
    expect(filtered.snapshot.postPersons).toHaveLength(0);
    expect(filtered.snapshot.media.map((m) => m.id)).toEqual(['m1']);
    expect(filtered.mediaManifest).toHaveLength(1);
    expect(filtered.snapshot.settings).toEqual({});
  });

  it('merges scoped snapshots while preserving unselected local modules and settings', async () => {
    const { filterSnapshotByScopes, findMissingMediaIds, mergeScopedBackupSnapshot } = await import('../../mobile/src/features/lan-sync/lan-sync-merge');
    const current: BackupSnapshot = {
      ...sampleSnapshot,
      posts: [],
      checkIns: [],
      media: [sampleSnapshot.media[1]],
      settings: { keepMe: 'yes' },
    };
    const filtered = filterSnapshotByScopes(sampleSnapshot, ['journal']);
    expect(findMissingMediaIds(current.media, filtered.mediaManifest)).toEqual(['m1']);

    const merged = mergeScopedBackupSnapshot(
      current,
      filtered.snapshot,
      ['journal'],
      new Map([['m1', 'file:///doc/lan-received/m1.jpg']]),
    );
    expect(merged.settings).toEqual({ keepMe: 'yes' });
    expect(merged.posts).toHaveLength(1);
    expect(merged.people).toHaveLength(1);
    expect(merged.ledgerTransactions).toHaveLength(1);
    expect(merged.media.find((m) => m.id === 'm1')?.localPath).toBe('file:///doc/lan-received/m1.jpg');
  });

  it('remaps IDs and embedded media references when preparing single-item share import', async () => {
    const { buildSinglePostShareBundle, prepareSingleItemImport } = await import('../../mobile/src/features/lan-sync/lan-sync-merge');
    const { bundle } = buildSinglePostShareBundle(sampleSnapshot.posts[0], sampleSnapshot.media);
    let seq = 0;
    const prepared = prepareSingleItemImport(
      bundle,
      new Map([['m1', 'file:///doc/lan-received/copy.jpg']]),
      (prefix) => `${prefix}_new_${++seq}`,
    );
    expect(prepared.media).toHaveLength(1);
    expect(prepared.media[0].localPath).toBe('file:///doc/lan-received/copy.jpg');
    expect(prepared.posts[0].id).not.toBe('p1');
    expect(prepared.posts[0].bodyMarkdown).toContain(`media://${prepared.media[0].id}`);
  });

  it('converges symmetrically across a two-phase bidirectional merge', async () => {
    const { filterSnapshotByScopes, mergeScopedBackupSnapshot } = await import('../../mobile/src/features/lan-sync/lan-sync-merge');
    const nodeA: BackupSnapshot = {
      ...sampleSnapshot,
      posts: [sampleSnapshot.posts[0]],
      checkIns: [sampleSnapshot.checkIns[0]],
      people: [],
      postPersons: [],
      media: [sampleSnapshot.media[0]],
      settings: { side: 'A' },
    };
    const nodeB: BackupSnapshot = {
      ...sampleSnapshot,
      posts: [{
        ...sampleSnapshot.posts[0],
        id: 'p2',
        dayKey: '2026-12-02',
        bodyMarkdown: 'B 的记录',
      }],
      checkIns: [{ id: 'c2', dayKey: '2026-12-02', city: '北京', createdAt: '2026-12-02T08:00:00.000Z' }],
      people: [],
      postPersons: [],
      media: [],
      settings: { side: 'B' },
    };

    // Phase 1: A -> B
    const p1 = filterSnapshotByScopes(nodeA, ['journal']);
    const bAfter = mergeScopedBackupSnapshot(nodeB, p1.snapshot, ['journal'], new Map([['m1', 'file:///doc/media/m1.jpg']]));
    expect(bAfter.posts.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(bAfter.settings).toEqual({ side: 'B' });

    // Phase 2: B_after -> A
    const p2 = filterSnapshotByScopes(bAfter, ['journal']);
    const aAfter = mergeScopedBackupSnapshot(nodeA, p2.snapshot, ['journal'], new Map());
    expect(aAfter.posts.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(aAfter.checkIns.map((c) => c.dayKey).sort()).toEqual(['2026-12-01', '2026-12-02']);
    expect(aAfter.settings).toEqual({ side: 'A' });
  });
});
