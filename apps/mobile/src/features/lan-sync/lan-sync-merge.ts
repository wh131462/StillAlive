import type { LanSyncScope, Media, Person, Post, Book, MusicTrack } from '@still-alive/types';
import type { BackupSnapshot } from '../../infrastructure/database/database-models';
import { mergeBackupSnapshots } from '../backup/local-backup';
import type { LanMediaManifestItem, LanShareItemBundle } from './lan-protocol';

export interface LanSyncScopeOption {
  id: LanSyncScope;
  label: string;
  description: string;
}

export const LAN_SYNC_SCOPES: ReadonlyArray<LanSyncScopeOption> = [
  { id: 'journal', label: '记录与打卡', description: '日记、评论、草稿、打卡' },
  { id: 'people', label: '人物与相册', description: '人物、关系、事件、标签、相册' },
  { id: 'bookshelf', label: '书架', description: '书籍、书单、摘抄、阅读笔记关联' },
  { id: 'music', label: '音乐盒', description: '曲目、收藏、歌单' },
  { id: 'ledger', label: '账本', description: '收支明细' },
  { id: 'memory', label: 'AI 记忆', description: '记忆条目与来源修订（不含 API Key）' },
];

export const ALL_LAN_SYNC_SCOPES: LanSyncScope[] = LAN_SYNC_SCOPES.map((item) => item.id);

export interface FilteredLanSnapshotResult {
  snapshot: BackupSnapshot;
  mediaManifest: LanMediaManifestItem[];
  sourceLocalPaths: Record<string, string>;
  counts: Record<string, number>;
}

function fileExtensionFromPath(localPath: string, mimeType: string): string {
  const clean = localPath.split('?')[0].split('#')[0];
  const base = clean.split('/').pop() ?? '';
  const match = base.match(/(\.[a-zA-Z0-9]{1,8})$/);
  if (match) return match[1].toLowerCase();
  const sub = mimeType.split('/')[1]?.split(';')[0]?.toLowerCase();
  if (sub === 'jpeg') return '.jpg';
  if (sub) return `.${sub.replace(/[^a-z0-9]/g, '') || 'bin'}`;
  return '.bin';
}

function portablePathForMedia(
  item: Media,
  albumByMedia: Map<string, { id: string; personId: string | null }>,
): string {
  const ext = fileExtensionFromPath(item.localPath, item.mimeType);
  const album = albumByMedia.get(item.id);
  if (album) {
    return album.personId
      ? `people/${album.personId}/albums/${album.id}/${item.id}${ext}`
      : `self/albums/${album.id}/${item.id}${ext}`;
  }
  if (item.kind === 'book') return `books/${item.id}${ext}`;
  if (item.kind === 'audio') return `music/${item.id}${ext}`;
  return `media/${item.id}${ext}`;
}

function collectEmbeddedMediaIds(markdown: string): string[] {
  const ids: string[] = [];
  const pattern = /(?:media|audio):\/\/([a-zA-Z0-9_-]+)/g;
  let match: RegExpExecArray | null = pattern.exec(markdown);
  while (match) {
    ids.push(match[1]);
    match = pattern.exec(markdown);
  }
  return ids;
}

function buildMediaManifest(
  mediaItems: Media[],
  albums: BackupSnapshot['albums'] = [],
  albumMedia: BackupSnapshot['albumMedia'] = [],
): { portableMedia: Media[]; mediaManifest: LanMediaManifestItem[]; sourceLocalPaths: Record<string, string> } {
  const albumById = new Map(albums.map((a) => [a.id, a]));
  const albumByMedia = new Map<string, { id: string; personId: string | null }>();
  for (const rel of albumMedia) {
    const album = albumById.get(rel.albumId);
    if (album) albumByMedia.set(rel.mediaId, { id: album.id, personId: album.personId });
  }

  const portableMedia: Media[] = [];
  const mediaManifest: LanMediaManifestItem[] = [];
  const sourceLocalPaths: Record<string, string> = {};

  for (const item of mediaItems) {
    const portablePath = portablePathForMedia(item, albumByMedia);
    const fileName = portablePath.split('/').pop() ?? `${item.id}.bin`;
    sourceLocalPaths[item.id] = item.localPath;
    portableMedia.push({ ...item, localPath: portablePath });
    mediaManifest.push({
      mediaId: item.id,
      portablePath,
      fileName,
      mimeType: item.mimeType || 'application/octet-stream',
      checksum: item.checksum,
      sizeBytes: item.sizeBytes ?? null,
    });
  }
  return { portableMedia, mediaManifest, sourceLocalPaths };
}

export function filterSnapshotByScopes(
  snapshot: BackupSnapshot,
  scopes: LanSyncScope[],
): FilteredLanSnapshotResult {
  const selected = new Set(scopes);
  const includeJournal = selected.has('journal');
  const includePeople = selected.has('people');
  const includeBookshelf = selected.has('bookshelf');
  const includeMusic = selected.has('music');
  const includeLedger = selected.has('ledger');
  const includeMemory = selected.has('memory');

  const checkIns = includeJournal ? snapshot.checkIns : [];
  const posts = includeJournal ? snapshot.posts : [];
  const drafts = includeJournal ? snapshot.drafts : [];
  const ledgerTransactions = includeLedger ? (snapshot.ledgerTransactions ?? []) : [];

  const people = includePeople ? snapshot.people : [];
  const personEvents = includePeople ? (snapshot.personEvents ?? []) : [];
  const tagDefinitions = includePeople ? (snapshot.tagDefinitions ?? []) : [];
  const tagGroups = includePeople ? (snapshot.tagGroups ?? []) : [];
  const tagSystemSettings = includePeople ? (snapshot.tagSystemSettings ?? []) : [];
  const personTags = includePeople ? (snapshot.personTags ?? []) : [];
  const personRelationshipNodes = includePeople ? (snapshot.personRelationshipNodes ?? []) : [];
  const personRelationships = includePeople ? (snapshot.personRelationships ?? []) : [];
  const albums = includePeople ? (snapshot.albums ?? []) : [];
  const albumMedia = includePeople ? (snapshot.albumMedia ?? []) : [];

  const books = includeBookshelf ? (snapshot.books ?? []) : [];
  const bookLists = includeBookshelf ? (snapshot.bookLists ?? []) : [];
  const bookListEntries = includeBookshelf ? (snapshot.bookListEntries ?? []) : [];
  const bookExcerpts = includeBookshelf ? (snapshot.bookExcerpts ?? []) : [];
  const readingNoteSources = (includeJournal && includeBookshelf) ? (snapshot.readingNoteSources ?? []) : [];
  const personBooks = (includePeople && includeBookshelf) ? (snapshot.personBooks ?? []) : [];

  const musicTracks = includeMusic ? (snapshot.musicTracks ?? []) : [];
  const musicPlaylists = includeMusic ? (snapshot.musicPlaylists ?? []) : [];
  const musicPlaylistEntries = includeMusic ? (snapshot.musicPlaylistEntries ?? []) : [];
  const musicCollectionEntries = includeMusic
    ? (snapshot.musicCollectionEntries ?? []).filter((e) => e.targetType === 'self' || includePeople)
    : [];

  const postPersons = (includeJournal && includePeople) ? snapshot.postPersons : [];

  const memoryItems = includeMemory ? (snapshot.memoryItems ?? []) : [];
  const memorySources = includeMemory ? (snapshot.memorySources ?? []) : [];
  const memoryRevisions = includeMemory ? (snapshot.memoryRevisions ?? []) : [];

  const referencedMediaIds = new Set<string>();
  for (const post of posts) {
    for (const id of collectEmbeddedMediaIds(post.bodyMarkdown)) referencedMediaIds.add(id);
    for (const comment of post.comments ?? []) {
      for (const id of comment.mediaIds ?? []) referencedMediaIds.add(id);
    }
  }
  for (const draft of drafts) {
    for (const id of collectEmbeddedMediaIds(draft.bodyMarkdown)) referencedMediaIds.add(id);
  }
  for (const person of people) {
    if (person.avatarMediaId) referencedMediaIds.add(person.avatarMediaId);
  }
  for (const album of albums) {
    if (album.coverMediaId) referencedMediaIds.add(album.coverMediaId);
  }
  for (const entry of albumMedia) {
    referencedMediaIds.add(entry.mediaId);
  }
  for (const book of books) {
    referencedMediaIds.add(book.fileMediaId);
    if (book.coverMediaId) referencedMediaIds.add(book.coverMediaId);
  }
  for (const track of musicTracks) {
    referencedMediaIds.add(track.mediaId);
    if (track.coverMediaId) referencedMediaIds.add(track.coverMediaId);
  }
  for (const playlist of musicPlaylists) {
    if (playlist.coverMediaId) referencedMediaIds.add(playlist.coverMediaId);
  }

  const selectedMedia = snapshot.media.filter((item) => referencedMediaIds.has(item.id));
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest(selectedMedia, albums, albumMedia);

  const filtered: BackupSnapshot = {
    checkIns,
    posts,
    drafts,
    people,
    media: portableMedia,
    postPersons,
    settings: {},
    ledgerTransactions,
    tagDefinitions,
    tagGroups,
    tagSystemSettings,
    personTags,
    personRelationshipNodes,
    personRelationships,
    personEvents,
    albums,
    albumMedia,
    personBooks,
    musicTracks,
    musicCollectionEntries,
    musicPlaylists,
    musicPlaylistEntries,
    bookLists,
    bookListEntries,
    books,
    bookExcerpts,
    readingNoteSources,
    memoryItems,
    memorySources,
    memoryRevisions,
  };

  const counts: Record<string, number> = {};
  if (includeJournal) counts.journal = posts.length + checkIns.length;
  if (includePeople) counts.people = people.length + albums.length;
  if (includeBookshelf) counts.bookshelf = books.length;
  if (includeMusic) counts.music = musicTracks.length;
  if (includeLedger) counts.ledger = ledgerTransactions.length;
  if (includeMemory) counts.memory = memoryItems.length;

  return { snapshot: filtered, mediaManifest, sourceLocalPaths, counts };
}

export function findMissingMediaIds(
  currentMedia: Media[],
  manifest: LanMediaManifestItem[],
): string[] {
  const existingByChecksum = new Map<string, Media>();
  const existingById = new Map<string, Media>();
  for (const item of currentMedia) {
    existingById.set(item.id, item);
    if (item.checksum) existingByChecksum.set(item.checksum, item);
  }
  const missing: string[] = [];
  for (const item of manifest) {
    const byId = existingById.get(item.mediaId);
    if (byId && (!item.checksum || byId.checksum === item.checksum)) continue;
    if (item.checksum && existingByChecksum.has(item.checksum)) continue;
    missing.push(item.mediaId);
  }
  return missing;
}

export function mergeScopedBackupSnapshot(
  current: BackupSnapshot,
  incoming: BackupSnapshot,
  scopes: LanSyncScope[],
  receivedMediaUriById: Map<string, string>,
): BackupSnapshot {
  const selected = new Set(scopes);
  const currentMediaById = new Map(current.media.map((m) => [m.id, m]));
  const currentMediaByChecksum = new Map(current.media.filter((m) => m.checksum).map((m) => [m.checksum, m]));

  // Normalize incoming media localPath: reuse local copy when same checksum/id exists, otherwise use newly received URI.
  const mediaIdRemap = new Map<string, string>();
  const normalizedIncomingMedia: Media[] = [];
  for (const item of incoming.media) {
    const existingById = currentMediaById.get(item.id);
    if (existingById && existingById.checksum === item.checksum) {
      normalizedIncomingMedia.push(existingById);
      continue;
    }
    if (existingById && existingById.checksum !== item.checksum) {
      // Conflict on same ID with different bytes: assign a deterministic-free suffix via checksum prefix.
      const newId = `${item.id}_${(item.checksum || 'dup').slice(0, 8)}`;
      mediaIdRemap.set(item.id, newId);
      const localPath = receivedMediaUriById.get(item.id) ?? item.localPath;
      normalizedIncomingMedia.push({ ...item, id: newId, localPath });
      continue;
    }
    const existingByChecksum = item.checksum ? currentMediaByChecksum.get(item.checksum) : undefined;
    if (existingByChecksum) {
      mediaIdRemap.set(item.id, existingByChecksum.id);
      normalizedIncomingMedia.push(existingByChecksum);
      continue;
    }
    const localPath = receivedMediaUriById.get(item.id);
    if (localPath) {
      normalizedIncomingMedia.push({ ...item, localPath });
    }
  }

  const remapMediaId = (id: string | null | undefined): string | null => {
    if (!id) return null;
    return mediaIdRemap.get(id) ?? id;
  };
  const remapMarkdown = (text: string): string =>
    text.replace(/((?:media|audio):\/\/)([a-zA-Z0-9_-]+)/g, (_full, prefix: string, id: string) => `${prefix}${mediaIdRemap.get(id) ?? id}`);

  const remappedIncoming: BackupSnapshot = {
    ...incoming,
    media: normalizedIncomingMedia,
    posts: selected.has('journal')
      ? incoming.posts.map((p) => ({
          ...p,
          bodyMarkdown: remapMarkdown(p.bodyMarkdown),
          comments: (p.comments ?? []).map((c) => ({
            ...c,
            mediaIds: (c.mediaIds ?? []).map((id) => mediaIdRemap.get(id) ?? id),
          })),
        }))
      : [],
    drafts: selected.has('journal')
      ? incoming.drafts.map((d) => ({ ...d, bodyMarkdown: remapMarkdown(d.bodyMarkdown) }))
      : [],
    checkIns: selected.has('journal') ? incoming.checkIns : [],
    people: selected.has('people')
      ? incoming.people.map((p) => ({ ...p, avatarMediaId: remapMediaId(p.avatarMediaId) }))
      : [],
    personEvents: selected.has('people') ? (incoming.personEvents ?? []) : [],
    tagDefinitions: selected.has('people') ? (incoming.tagDefinitions ?? []) : [],
    tagGroups: selected.has('people') ? (incoming.tagGroups ?? []) : [],
    tagSystemSettings: selected.has('people') ? (incoming.tagSystemSettings ?? []) : [],
    personTags: selected.has('people') ? (incoming.personTags ?? []) : [],
    personRelationshipNodes: selected.has('people') ? (incoming.personRelationshipNodes ?? []) : [],
    personRelationships: selected.has('people') ? (incoming.personRelationships ?? []) : [],
    albums: selected.has('people')
      ? (incoming.albums ?? []).map((a) => ({ ...a, coverMediaId: remapMediaId(a.coverMediaId) }))
      : [],
    albumMedia: selected.has('people')
      ? (incoming.albumMedia ?? []).map((m) => ({ ...m, mediaId: mediaIdRemap.get(m.mediaId) ?? m.mediaId }))
      : [],
    books: selected.has('bookshelf')
      ? (incoming.books ?? []).map((b) => ({
          ...b,
          fileMediaId: mediaIdRemap.get(b.fileMediaId) ?? b.fileMediaId,
          coverMediaId: remapMediaId(b.coverMediaId),
        }))
      : [],
    bookLists: selected.has('bookshelf') ? (incoming.bookLists ?? []) : [],
    bookListEntries: selected.has('bookshelf') ? (incoming.bookListEntries ?? []) : [],
    bookExcerpts: selected.has('bookshelf') ? (incoming.bookExcerpts ?? []) : [],
    readingNoteSources: (selected.has('journal') && selected.has('bookshelf')) ? (incoming.readingNoteSources ?? []) : [],
    personBooks: (selected.has('people') && selected.has('bookshelf')) ? (incoming.personBooks ?? []) : [],
    musicTracks: selected.has('music')
      ? (incoming.musicTracks ?? []).map((t) => ({
          ...t,
          mediaId: mediaIdRemap.get(t.mediaId) ?? t.mediaId,
          coverMediaId: remapMediaId(t.coverMediaId),
        }))
      : [],
    musicCollectionEntries: selected.has('music') ? (incoming.musicCollectionEntries ?? []) : [],
    musicPlaylists: selected.has('music')
      ? (incoming.musicPlaylists ?? []).map((pl) => ({ ...pl, coverMediaId: remapMediaId(pl.coverMediaId) }))
      : [],
    musicPlaylistEntries: selected.has('music') ? (incoming.musicPlaylistEntries ?? []) : [],
    ledgerTransactions: selected.has('ledger') ? (incoming.ledgerTransactions ?? []) : [],
    postPersons: (selected.has('journal') && selected.has('people')) ? incoming.postPersons : [],
    memoryItems: selected.has('memory') ? (incoming.memoryItems ?? []) : [],
    memorySources: selected.has('memory') ? (incoming.memorySources ?? []) : [],
    memoryRevisions: selected.has('memory') ? (incoming.memoryRevisions ?? []) : [],
    settings: {},
  };

  const merged = mergeBackupSnapshots(current, remappedIncoming);
  // Keep local unselected collections and settings untouched.
  return {
    ...merged,
    settings: current.settings,
    checkIns: selected.has('journal') ? merged.checkIns : current.checkIns,
    posts: selected.has('journal') ? merged.posts : current.posts,
    drafts: selected.has('journal') ? merged.drafts : current.drafts,
    people: selected.has('people') ? merged.people : current.people,
    personEvents: selected.has('people') ? merged.personEvents : current.personEvents,
    tagDefinitions: selected.has('people') ? merged.tagDefinitions : current.tagDefinitions,
    tagGroups: selected.has('people') ? merged.tagGroups : current.tagGroups,
    tagSystemSettings: selected.has('people') ? merged.tagSystemSettings : current.tagSystemSettings,
    personTags: selected.has('people') ? merged.personTags : current.personTags,
    personRelationshipNodes: selected.has('people') ? merged.personRelationshipNodes : current.personRelationshipNodes,
    personRelationships: selected.has('people') ? merged.personRelationships : current.personRelationships,
    albums: selected.has('people') ? merged.albums : current.albums,
    albumMedia: selected.has('people') ? merged.albumMedia : current.albumMedia,
    books: selected.has('bookshelf') ? merged.books : current.books,
    bookLists: selected.has('bookshelf') ? merged.bookLists : current.bookLists,
    bookListEntries: selected.has('bookshelf') ? merged.bookListEntries : current.bookListEntries,
    bookExcerpts: selected.has('bookshelf') ? merged.bookExcerpts : current.bookExcerpts,
    readingNoteSources: (selected.has('journal') && selected.has('bookshelf')) ? merged.readingNoteSources : current.readingNoteSources,
    personBooks: (selected.has('people') && selected.has('bookshelf')) ? merged.personBooks : current.personBooks,
    musicTracks: selected.has('music') ? merged.musicTracks : current.musicTracks,
    musicCollectionEntries: selected.has('music') ? merged.musicCollectionEntries : current.musicCollectionEntries,
    musicPlaylists: selected.has('music') ? merged.musicPlaylists : current.musicPlaylists,
    musicPlaylistEntries: selected.has('music') ? merged.musicPlaylistEntries : current.musicPlaylistEntries,
    ledgerTransactions: selected.has('ledger') ? merged.ledgerTransactions : current.ledgerTransactions,
    postPersons: (selected.has('journal') && selected.has('people')) ? merged.postPersons : current.postPersons,
    memoryItems: selected.has('memory') ? merged.memoryItems : current.memoryItems,
    memorySources: selected.has('memory') ? merged.memorySources : current.memorySources,
    memoryRevisions: selected.has('memory') ? merged.memoryRevisions : current.memoryRevisions,
  };
}

export function buildSinglePostShareBundle(post: Post, allMedia: Media[]): { bundle: LanShareItemBundle; sourceLocalPaths: Record<string, string> } {
  const ids = new Set<string>(collectEmbeddedMediaIds(post.bodyMarkdown));
  for (const comment of post.comments ?? []) {
    for (const id of comment.mediaIds ?? []) ids.add(id);
  }
  const referenced = allMedia.filter((m) => ids.has(m.id));
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest(referenced);
  return {
    bundle: {
      kind: 'post',
      title: `${post.dayKey} 的记录`,
      summary: post.bodyMarkdown.replace(/[#>*_`!\[\]()]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || '一条日记记录',
      snapshot: { posts: [post], media: portableMedia },
      mediaManifest,
    },
    sourceLocalPaths,
  };
}

export function buildSinglePersonShareBundle(person: Person, allMedia: Media[]): { bundle: LanShareItemBundle; sourceLocalPaths: Record<string, string> } {
  const referenced = person.avatarMediaId ? allMedia.filter((m) => m.id === person.avatarMediaId) : [];
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest(referenced);
  return {
    bundle: {
      kind: 'person',
      title: person.nickname || person.name,
      summary: person.relationToMe || person.bio || '人物卡片',
      snapshot: { people: [person], media: portableMedia },
      mediaManifest,
    },
    sourceLocalPaths,
  };
}

export function buildSingleBookShareBundle(book: Book, allMedia: Media[]): { bundle: LanShareItemBundle; sourceLocalPaths: Record<string, string> } {
  const ids = new Set([book.fileMediaId, ...(book.coverMediaId ? [book.coverMediaId] : [])]);
  const referenced = allMedia.filter((m) => ids.has(m.id));
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest(referenced);
  return {
    bundle: {
      kind: 'book',
      title: book.title,
      summary: [book.author, book.format.toUpperCase()].filter(Boolean).join(' · '),
      snapshot: { books: [book], media: portableMedia },
      mediaManifest,
    },
    sourceLocalPaths,
  };
}

export function buildSingleMusicShareBundle(track: MusicTrack, allMedia: Media[]): { bundle: LanShareItemBundle; sourceLocalPaths: Record<string, string> } {
  const ids = new Set([track.mediaId, ...(track.coverMediaId ? [track.coverMediaId] : [])]);
  const referenced = allMedia.filter((m) => ids.has(m.id));
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest(referenced);
  return {
    bundle: {
      kind: 'music',
      title: track.title,
      summary: [track.artist, track.album].filter(Boolean).join(' · ') || '音乐',
      snapshot: { musicTracks: [track], media: portableMedia },
      mediaManifest,
    },
    sourceLocalPaths,
  };
}

export function buildSinglePhotoShareBundle(mediaItem: Media): { bundle: LanShareItemBundle; sourceLocalPaths: Record<string, string> } {
  const { portableMedia, mediaManifest, sourceLocalPaths } = buildMediaManifest([mediaItem]);
  return {
    bundle: {
      kind: 'photo',
      title: mediaItem.originalName || '图片',
      summary: mediaItem.mimeType,
      snapshot: { media: portableMedia },
      mediaManifest,
    },
    sourceLocalPaths,
  };
}

export function prepareSingleItemImport(
  bundle: LanShareItemBundle,
  receivedMediaUriById: Map<string, string>,
  idFactory: (prefix: string) => string = (prefix) => `${prefix}_lan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
): {
  media: Media[];
  posts: Post[];
  people: Person[];
  books: Book[];
  musicTracks: MusicTrack[];
} {
  const mediaIdMap = new Map<string, string>();
  const media: Media[] = (bundle.snapshot.media ?? []).map((item) => {
    const newId = idFactory('media');
    mediaIdMap.set(item.id, newId);
    return {
      ...item,
      id: newId,
      localPath: receivedMediaUriById.get(item.id) ?? item.localPath,
    };
  });

  const remapText = (text: string): string =>
    text.replace(/((?:media|audio):\/\/)([a-zA-Z0-9_-]+)/g, (_full, prefix: string, oldId: string) => `${prefix}${mediaIdMap.get(oldId) ?? oldId}`);

  const now = new Date().toISOString();
  const posts: Post[] = (bundle.snapshot.posts ?? []).map((post) => ({
    ...post,
    id: idFactory('post'),
    bodyMarkdown: remapText(post.bodyMarkdown),
    comments: (post.comments ?? []).map((comment) => ({
      ...comment,
      id: idFactory('cmt'),
      mediaIds: (comment.mediaIds ?? []).map((id) => mediaIdMap.get(id) ?? id),
    })),
    createdAt: now,
    updatedAt: now,
  }));

  const people: Person[] = (bundle.snapshot.people ?? []).map((person) => ({
    ...person,
    id: idFactory('person'),
    avatarMediaId: person.avatarMediaId ? (mediaIdMap.get(person.avatarMediaId) ?? null) : null,
    createdAt: now,
    updatedAt: now,
  }));

  const books: Book[] = (bundle.snapshot.books ?? []).map((book) => ({
    ...book,
    id: idFactory('book'),
    fileMediaId: mediaIdMap.get(book.fileMediaId) ?? book.fileMediaId,
    coverMediaId: book.coverMediaId ? (mediaIdMap.get(book.coverMediaId) ?? null) : null,
    createdAt: now,
    updatedAt: now,
  }));

  const musicTracks: MusicTrack[] = (bundle.snapshot.musicTracks ?? []).map((track) => ({
    ...track,
    id: idFactory('track'),
    mediaId: mediaIdMap.get(track.mediaId) ?? track.mediaId,
    coverMediaId: track.coverMediaId ? (mediaIdMap.get(track.coverMediaId) ?? null) : null,
    createdAt: now,
    updatedAt: now,
  }));

  return { media, posts, people, books, musicTracks };
}
