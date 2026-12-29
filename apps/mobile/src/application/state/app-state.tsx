import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH } from '@still-alive/types';
import { useSerializedSQLiteDatabase } from '../../infrastructure/database/use-serialized-sqlite';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState as NativeAppState, Linking } from 'react-native';
import type { AlbumMedia, Book, BookExcerpt, BookList, BookListEntry, Birthday, CheckIn, DayKey, Draft, LedgerTransaction, Media, MusicCollectionEntry, MusicPlaylist, MusicPlaylistEntry, MusicTrack, Person, PersonAlbum, PersonBook, PersonEvent, PersonRelationship, PersonRelationshipKind, PersonRelationshipNode, PersonTagAssignment, Post, ProfileCollectionRequest, ReadingNoteSource, TagDefinition, TagGroup, TagSystemSetting } from '@still-alive/types';
import { toDayKey } from '../../shared/core/day-key';
import { SQLiteStillAliveRepository } from '../../infrastructure/database/sqlite-repository';
import type { StillAliveRepository } from '../../infrastructure/database/repository-contract';
import type { AppPreferences, BackupSnapshot, HomeMemory } from '../../infrastructure/database/database-models';
import { cleanupOrphanedAlbumFiles, deletePersonAlbumDirectory } from '../../infrastructure/files/local-media';
import { readEmbeddedMusicMetadata } from '../../infrastructure/files/music-cover-metadata';
import { inferMusicQuality, readAudioFileMetadata } from '../../infrastructure/files/audio-file-metadata';
import { MBTI_TYPES, validateBirthday } from '../../features/people/person-profile';
import { cancelBirthdayNotifications } from '../../features/people/birthday-notifications';
import { cancelMemoryNotifications } from '../../features/home/memory-notifications';
import { expoBirthdayNotificationAdapter, expoMemoryNotificationAdapter, initializeBirthdayNotificationChannel, initializeMemoryNotificationChannel, requestNotificationPermission } from '../../infrastructure/notifications/expo-notifications';
import { addPersistentCheckInListener, getPersistentNotificationStatus, persistentNotificationSupported, refreshPersistentNotification, setPersistentNotificationEnabled } from '../../infrastructure/notifications/android-persistent-notification';
import { extractEmbeddedMediaIds } from '../../features/journal/embedded-media';
import { importEncryptedMusicTrack, isEncryptedMusicName } from '../../features/music/music-import-coordinator';
import { deletePasswordVaultStorage } from '../../features/vault/password-vault-storage';
import { deleteProfileCollectionPrivateKey, deleteProfileCollectionPrivateKeys, saveProfileCollectionPrivateKey } from '../../features/profile-collection/profile-collection-key-storage';
import type { AppStateValue } from './app-state.types';
import { DEFAULT_PREFERENCES } from './default-preferences';
import { normalizeTagName, validatePost } from './app-state-validation';
import { useNotificationSync } from './use-notification-sync';
import { writePersistentError, writePersistentLog } from '../../infrastructure/platform/persistent-log';
import { deleteAiKeys } from '../../infrastructure/ai/ai-key-store';

const AppStateContext = createContext<AppStateValue | null>(null);

interface MusicCoverBackfillResult {
  candidates: number;
  durationMs: number;
  failed: number;
  noCover: number;
  recovered: number;
  skipped: number;
}

async function backfillMissingMusicCovers(tracks: MusicTrack[], media: Media[], repository: Pick<StillAliveRepository, 'attachMusicTrackCover' | 'isMediaReferenced' | 'deleteMedia'>): Promise<MusicCoverBackfillResult> {
  const startedAt = Date.now();
  const mediaById = new Map(media.map((item) => [item.id, item]));
  const candidates = tracks.filter((track) => {
    if (!mediaById.has(track.mediaId)) return false;
    if (!track.coverMediaId) return true;
    const cover = mediaById.get(track.coverMediaId);
    if (!cover || (cover.kind && cover.kind !== 'image') || !cover.localPath) return true;
    try {
      const file = new File(cover.localPath);
      return !file.exists || file.size <= 0;
    } catch {
      return true;
    }
  });
  let recovered = 0;
  let noCover = 0;
  let skipped = 0;
  let failed = 0;
  for (const track of candidates) {
    const audio = mediaById.get(track.mediaId);
    if (!audio) continue;
    let cover: Media | null = null;
    try {
      cover = (await readEmbeddedMusicMetadata(audio)).cover;
      if (!cover) {
        noCover += 1;
        continue;
      }
      if (await repository.attachMusicTrackCover(track.id, cover, track.coverMediaId)) {
        recovered += 1;
        if (track.coverMediaId && track.coverMediaId !== cover.id && !(await repository.isMediaReferenced(track.coverMediaId))) {
          const previous = mediaById.get(track.coverMediaId);
          if (previous) {
            try {
              const file = new File(previous.localPath);
              if (file.exists) file.delete();
            } catch (cause) {
              writePersistentError('music.cover.backfill.previous-file.cleanup.failed', cause, { trackId: track.id, mediaId: track.coverMediaId });
            }
          }
          await repository.deleteMedia(track.coverMediaId).catch((cause) => writePersistentError('music.cover.backfill.previous-record.cleanup.failed', cause, { trackId: track.id, mediaId: track.coverMediaId }));
        }
        continue;
      }
      skipped += 1;
    } catch (cause) {
      failed += 1;
      writePersistentError('music.cover.backfill.failed', cause, { trackId: track.id, mediaId: audio.id });
    }
    if (cover) {
      try {
        const file = new File(cover.localPath);
        if (file.exists) file.delete();
      } catch (cause) {
        writePersistentError('music.cover.backfill.cleanup.failed', cause, { trackId: track.id, mediaId: cover.id });
      }
    }
  }
  return { candidates: candidates.length, durationMs: Date.now() - startedAt, failed, noCover, recovered, skipped };
}

export function AppStateProvider({ children }: PropsWithChildren) {
  const database = useSerializedSQLiteDatabase();
  const repository = useMemo(() => new SQLiteStillAliveRepository(database), [database]);
  const databaseReadyRef = useRef(false);
  const musicCoverBackfillInFlightRef = useRef<Promise<void> | null>(null);
  const providerMountedRef = useRef(false);
  const [today, setToday] = useState<DayKey>(() => toDayKey(new Date()));
  const [todayCheckIn, setTodayCheckIn] = useState<CheckIn | null>(null);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [ledgerTransactions, setLedgerTransactions] = useState<LedgerTransaction[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [personRelationships, setPersonRelationships] = useState<PersonRelationship[]>([]);
  const [personEvents, setPersonEvents] = useState<PersonEvent[]>([]);
  const [personRelationshipNodes, setPersonRelationshipNodes] = useState<PersonRelationshipNode[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [tagDefinitions, setTagDefinitions] = useState<TagDefinition[]>([]);
  const [tagGroups, setTagGroups] = useState<TagGroup[]>([]);
  const [tagSystemSettings, setTagSystemSettings] = useState<TagSystemSetting[]>([]);
  const [personTags, setPersonTagsState] = useState<PersonTagAssignment[]>([]);
  const [albums, setAlbums] = useState<PersonAlbum[]>([]);
  const [albumMedia, setAlbumMedia] = useState<AlbumMedia[]>([]);
  const [personBooks, setPersonBooksState] = useState<PersonBook[]>([]);
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);
  const [musicCollectionEntries, setMusicCollectionEntries] = useState<MusicCollectionEntry[]>([]);
  const [musicPlaylists, setMusicPlaylists] = useState<MusicPlaylist[]>([]);
  const [musicPlaylistEntries, setMusicPlaylistEntries] = useState<MusicPlaylistEntry[]>([]);
  const [bookLists, setBookLists] = useState<BookList[]>([]);
  const [bookListEntries, setBookListEntries] = useState<BookListEntry[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [bookExcerpts, setBookExcerpts] = useState<BookExcerpt[]>([]);
  const [readingNoteSources, setReadingNoteSources] = useState<ReadingNoteSource[]>([]);
  const [homeMemory, setHomeMemory] = useState<HomeMemory | null>(null);
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [notificationPermission, setNotificationPermission] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [persistentNotificationRunning, setPersistentNotificationRunning] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { syncBirthdayNotifications, syncMemoryNotifications } = useNotificationSync(repository, setPreferences, setNotificationPermission);

  const cleanupExpiredProfileCollectionRequests = useCallback(async () => {
    const requestIds = await repository.deleteExpiredProfileCollectionRequests(new Date().toISOString());
    await deleteProfileCollectionPrivateKeys(requestIds);
  }, [repository]);

  const runMusicCoverBackfill = useCallback((reason: 'resume' | 'startup', initial?: { media: Media[]; tracks: MusicTrack[] }): Promise<void> => {
    if (musicCoverBackfillInFlightRef.current) {
      writePersistentLog('INFO', 'music.cover.backfill.skipped', { reason, cause: 'in-flight' });
      return musicCoverBackfillInFlightRef.current;
    }
    const operation = (async () => {
      const startedAt = Date.now();
      const [tracks, storedMedia] = initial
        ? [initial.tracks, initial.media]
        : await Promise.all([repository.listMusicTracks(), repository.listMedia()]);
      writePersistentLog('INFO', 'music.cover.backfill.started', { reason, trackCount: tracks.length, mediaCount: storedMedia.length });
      const result = await backfillMissingMusicCovers(tracks, storedMedia, repository);
      if (result.recovered > 0 && providerMountedRef.current) {
        const [refreshedMedia, refreshedTracks] = await Promise.all([repository.listMedia(), repository.listMusicTracks()]);
        if (providerMountedRef.current) {
          setMedia(refreshedMedia);
          setMusicTracks(refreshedTracks);
        }
      }
      writePersistentLog('INFO', 'music.cover.backfill.finished', {
        ...result,
        elapsedMs: Date.now() - startedAt,
        reason,
      });
    })().catch((cause) => {
      writePersistentError('music.cover.backfill.failed', cause, { reason });
    }).finally(() => {
      musicCoverBackfillInFlightRef.current = null;
    });
    musicCoverBackfillInFlightRef.current = operation;
    return operation;
  }, [repository]);

  useEffect(() => {
    providerMountedRef.current = true;
    return () => { providerMountedRef.current = false; };
  }, []);

  useEffect(() => {
    void Promise.all([initializeBirthdayNotificationChannel(), initializeMemoryNotificationChannel()]).catch((cause) => writePersistentError('notifications.channels.initialize.failed', cause));
    const subscription = NativeAppState.addEventListener('change', (state) => {
      writePersistentLog('INFO', 'app.state.changed', { state, databaseReady: databaseReadyRef.current });
      if (state === 'active' && databaseReadyRef.current) {
        void runMusicCoverBackfill('resume');
        const activeToday = toDayKey(new Date());
        setToday(activeToday);
        void (async () => {
          await cleanupExpiredProfileCollectionRequests().catch((cause) => writePersistentError('profile-collection.expired.cleanup.failed', cause));
          const [checkIn, storedCheckIns, storedLedgerTransactions, storedPeople, storedPosts, storedPreferences, storedEvents] = await Promise.all([
            repository.getCheckIn(activeToday),
            repository.listCheckIns(),
            repository.listLedgerTransactions(),
            repository.listPeople(),
            repository.listPosts(),
            repository.getPreferences(),
            repository.listPersonEvents(),
          ]);
          setTodayCheckIn(checkIn);
          setCheckIns(storedCheckIns);
          setLedgerTransactions(storedLedgerTransactions);
          setPosts(storedPosts);
          setPersonEvents(storedEvents);
          await syncBirthdayNotifications(storedPeople, storedPreferences).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
          await syncMemoryNotifications(storedPosts, storedPreferences).catch((cause) => writePersistentError('notifications.memory.sync.background-failed', cause));
          if (storedPreferences.persistentNotificationEnabled) await refreshPersistentNotification().catch((cause) => writePersistentError('notifications.persistent.refresh.background-failed', cause));
          setPersistentNotificationRunning((await getPersistentNotificationStatus()).running);
        })().catch((cause) => writePersistentError('app.resume.refresh.failed', cause));
      }
    });
    return () => subscription.remove();
  }, [cleanupExpiredProfileCollectionRequests, repository, runMusicCoverBackfill, syncBirthdayNotifications, syncMemoryNotifications]);

  useEffect(() => {
    let active = true;
    databaseReadyRef.current = false;
    setReady(false);
    void (async () => {
      await cleanupExpiredProfileCollectionRequests().catch((cause) => writePersistentError('profile-collection.expired.cleanup.failed', cause));
      const checkIn = await repository.getCheckIn(today);
      const storedCheckIns = await repository.listCheckIns();
      const storedLedgerTransactions = await repository.listLedgerTransactions();
      const storedPosts = await repository.listPosts();
      const storedPeople = await repository.listPeople();
      const storedPersonRelationships = await repository.listPersonRelationships();
      const storedPersonEvents = await repository.listPersonEvents();
      const storedPersonRelationshipNodes = await repository.listPersonRelationshipNodes();
      const storedMedia = await repository.listMedia();
      const memory = await repository.getHomeMemory(today);
      const storedPreferences = await repository.getPreferences();
      const storedTags = await repository.listTagDefinitions();
      const storedTagGroups = await repository.listTagGroups();
      const storedTagSystems = await repository.listTagSystemSettings();
      const storedPersonTags = await repository.listPersonTagAssignments();
      const storedAlbums = await repository.listAlbums();
      const storedAlbumMedia = await repository.listAlbumMedia();
      const storedPersonBooks = await repository.listPersonBooks();
      const storedMusicTracks = await repository.listMusicTracks();
      const storedMusicCollectionEntries = await repository.listMusicCollectionEntries();
      const storedMusicPlaylists = await repository.listMusicPlaylists();
      const storedMusicPlaylistEntries = await repository.listMusicPlaylistEntries();
      const storedBookLists = await repository.listBookLists();
      const storedBookListEntries = await repository.listBookListEntries();
      const storedBooks = await repository.listBooks();
      const storedBookExcerpts = await repository.listBookExcerpts();
      const storedReadingNoteSources = await repository.listReadingNoteSources();
      if (active) {
        setError(null);
        setTodayCheckIn(checkIn);
        setCheckIns(storedCheckIns);
        setLedgerTransactions(storedLedgerTransactions);
        setPosts(storedPosts);
        setPeople(storedPeople);
        setPersonRelationships(storedPersonRelationships);
        setPersonEvents(storedPersonEvents);
        setPersonRelationshipNodes(storedPersonRelationshipNodes);
        setMedia(storedMedia);
        setTagDefinitions(storedTags);
        setTagGroups(storedTagGroups);
        setTagSystemSettings(storedTagSystems);
        setPersonTagsState(storedPersonTags);
        setAlbums(storedAlbums);
        setAlbumMedia(storedAlbumMedia);
        setPersonBooksState(storedPersonBooks);
        setMusicTracks(storedMusicTracks);
        setMusicCollectionEntries(storedMusicCollectionEntries);
        setMusicPlaylists(storedMusicPlaylists);
        setMusicPlaylistEntries(storedMusicPlaylistEntries);
        setBookLists(storedBookLists);
        setBookListEntries(storedBookListEntries);
        setBooks(storedBooks);
        setBookExcerpts(storedBookExcerpts);
        setReadingNoteSources(storedReadingNoteSources);
        try { cleanupOrphanedAlbumFiles(storedMedia); } catch (cause) { writePersistentError('media.orphan.cleanup.failed', cause); }
        setHomeMemory(memory);
        const hasExistingContent = storedCheckIns.length > 0 || storedPosts.length > 0;
        const effectivePreferences = hasExistingContent && !storedPreferences.onboardingCompleted
          ? { ...storedPreferences, onboardingCompleted: true }
          : storedPreferences;
        setPreferences(effectivePreferences);
        setReady(true);
        databaseReadyRef.current = true;
        void runMusicCoverBackfill('startup', { media: storedMedia, tracks: storedMusicTracks });
        void (async () => {
          await syncBirthdayNotifications(storedPeople, effectivePreferences).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
          await syncMemoryNotifications(storedPosts, effectivePreferences).catch((cause) => writePersistentError('notifications.memory.sync.background-failed', cause));
          if (memory) await repository.markMemoryShown(memory).catch((cause) => writePersistentError('memory.mark-shown.failed', cause, { postId: memory.post.id }));
          if (effectivePreferences.onboardingCompleted !== storedPreferences.onboardingCompleted) await repository.updatePreferences({ onboardingCompleted: true }).catch((cause) => writePersistentError('preferences.onboarding.migrate.failed', cause));
        })().catch((cause) => {
          writePersistentError('app.data.post-load.failed', cause);
          setReady(true);
          databaseReadyRef.current = true;
        });
      }
    })().catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : '本地数据加载失败');
        databaseReadyRef.current = true;
        setReady(true);
      });
    return () => { active = false; };
  }, [cleanupExpiredProfileCollectionRequests, repository, runMusicCoverBackfill, syncBirthdayNotifications, syncMemoryNotifications, today]);

  useEffect(() => {
    if (!ready || !persistentNotificationSupported) return;
    void setPersistentNotificationEnabled(preferences.persistentNotificationEnabled)
      .then(() => getPersistentNotificationStatus())
      .then((status) => setPersistentNotificationRunning(status.running))
      .catch((cause) => {
        writePersistentError('notifications.persistent.enable.failed', cause, { enabled: preferences.persistentNotificationEnabled });
        setPersistentNotificationRunning(false);
      });
  }, [preferences.persistentNotificationEnabled, ready]);

  useEffect(() => {
    if (!ready || !preferences.persistentNotificationEnabled) return;
    void refreshPersistentNotification().catch((cause) => writePersistentError('notifications.persistent.refresh.background-failed', cause));
  }, [checkIns, posts, preferences.persistentNotificationEnabled, ready, today]);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      timer = setTimeout(() => {
        setToday(toDayKey(new Date()));
        arm();
      }, millisecondsUntilNextLocalDay(Date.now()));
    };
    arm();
    return () => { if (timer) clearTimeout(timer); };
  }, [ready]);

  useEffect(() => {
    if (!persistentNotificationSupported) return;
    const subscription = addPersistentCheckInListener((event) => {
      const dayKey = (event.dayKey || toDayKey(new Date())) as DayKey;
      void (async () => {
        setToday((current) => (current === dayKey ? current : dayKey));
        const [checkIn, storedCheckIns] = await Promise.all([repository.getCheckIn(dayKey), repository.listCheckIns()]);
        setTodayCheckIn(checkIn);
        setCheckIns(storedCheckIns);
      })().catch((cause) => writePersistentError('notifications.persistent.check-in.sync.failed', cause, { dayKey }));
    });
    return () => subscription.remove();
  }, [repository]);

  const checkInToday = useCallback(async () => {
    const checkIn = await repository.checkIn(today);
    setTodayCheckIn(checkIn);
    setCheckIns(await repository.listCheckIns());
    return checkIn;
  }, [repository, today]);

  const updateCheckInCity = useCallback(async (checkInId: string, city: string) => {
    if (!city || city.length > 40) throw new Error('城市名称必须为 1–40 字');
    await repository.updateCheckInCity(checkInId, city);
    setTodayCheckIn((current) => current?.id === checkInId ? { ...current, city } : current);
    setCheckIns((current) => current.map((item) => item.id === checkInId ? { ...item, city } : item));
  }, [repository]);

  const createLedgerTransaction = useCallback(async (transaction: LedgerTransaction) => {
    validateLedgerTransaction(transaction);
    await repository.createLedgerTransaction(transaction);
    setLedgerTransactions(await repository.listLedgerTransactions());
  }, [repository]);

  const updateLedgerTransaction = useCallback(async (transaction: LedgerTransaction) => {
    validateLedgerTransaction(transaction);
    if (!ledgerTransactions.some((item) => item.id === transaction.id)) throw new Error('要编辑的账单不存在');
    await repository.updateLedgerTransaction(transaction);
    setLedgerTransactions(await repository.listLedgerTransactions());
  }, [ledgerTransactions, repository]);

  const deleteLedgerTransaction = useCallback(async (transactionId: string) => {
    await repository.deleteLedgerTransaction(transactionId);
    setLedgerTransactions((current) => current.filter((item) => item.id !== transactionId));
  }, [repository]);

  const savePost = useCallback(async (bodyMarkdown: string, personIds: string[] = [], dayKey: DayKey = today, locationName: string | null = null): Promise<Post> => {
    validatePost(bodyMarkdown, personIds, locationName);
    const now = new Date().toISOString();
    const post: Post = {
      id: `post_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      dayKey,
      bodyMarkdown,
      comments: [],
      locationName,
      pinned: false,
      liked: false,
      likedUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await repository.createPost(post, personIds);
    const storedPosts = await repository.listPosts();
    setPosts(storedPosts);
    const memory = await repository.getHomeMemory(today);
    setHomeMemory(memory);
    if (memory) void repository.markMemoryShown(memory).catch((cause) => writePersistentError('memory.mark-shown.failed', cause, { postId: memory.post.id }));
    void syncMemoryNotifications(storedPosts, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.memory.sync.background-failed', cause));
    return post;
  }, [repository, syncMemoryNotifications, today]);

  const cleanupUnreferencedMedia = useCallback(async (mediaIds: string[], fallbackMedia: Media[] = []) => {
    const removable: string[] = [];
    for (const mediaId of new Set(mediaIds)) {
      if (await repository.isMediaReferenced(mediaId)) continue;
      const item = media.find((candidate) => candidate.id === mediaId) ?? fallbackMedia.find((candidate) => candidate.id === mediaId);
      if (item) {
        try {
          const file = new File(item.localPath);
          if (file.exists) file.delete();
        } catch {
          // 数据引用仍会被清理；系统不可访问的孤立文件不影响记录操作。
        }
      }
      await repository.deleteMedia(mediaId);
      removable.push(mediaId);
    }
    if (removable.length) setMedia((current) => current.filter((item) => !removable.includes(item.id)));
  }, [media, repository]);

  const updatePost = useCallback(async (postId: string, bodyMarkdown: string, personIds: string[] = [], locationName: string | null = null) => {
    validatePost(bodyMarkdown, personIds, locationName);
    const existing = posts.find((post) => post.id === postId);
    if (!existing) throw new Error('要编辑的记录不存在');
    const nextPost = { ...existing, bodyMarkdown, locationName, updatedAt: new Date().toISOString() };
    await repository.updatePost(nextPost, personIds);
    const storedPosts = await repository.listPosts();
    setPosts(storedPosts);
    const nextMediaIds = new Set(extractEmbeddedMediaIds(bodyMarkdown));
    const removedMediaIds = extractEmbeddedMediaIds(existing.bodyMarkdown).filter((id) => !nextMediaIds.has(id));
    await cleanupUnreferencedMedia(removedMediaIds);
  }, [cleanupUnreferencedMedia, posts, repository]);

  const setPostPinned = useCallback(async (postId: string, pinned: boolean) => {
    await repository.setPostPinned(postId, pinned);
    setPosts((current) => current.map((post) => post.id === postId ? { ...post, pinned } : post));
    setHomeMemory((current) => current?.post.id === postId ? { ...current, post: { ...current.post, pinned } } : current);
  }, [repository]);

  const setPostLiked = useCallback(async (postId: string, liked: boolean) => {
    const likedUpdatedAt = new Date().toISOString();
    await repository.setPostLiked(postId, liked, likedUpdatedAt);
    setPosts((current) => current.map((post) => post.id === postId ? { ...post, liked, likedUpdatedAt } : post));
    setHomeMemory((current) => current?.post.id === postId ? { ...current, post: { ...current.post, liked, likedUpdatedAt } } : current);
  }, [repository]);

  const savePostComment = useCallback(async (postId: string, body: string | null, commentId?: string, mediaIds?: string[]) => {
    const previousMediaIds = posts.find((post) => post.id === postId)?.comments.find((comment) => comment.id === commentId)?.mediaIds ?? [];
    await repository.savePostComment(postId, body, commentId, mediaIds);
    const storedPosts = await repository.listPosts();
    setPosts(storedPosts);
    setHomeMemory((current) => {
      const post = storedPosts.find((item) => item.id === current?.post.id);
      return current && post ? { ...current, post } : current;
    });
    await cleanupUnreferencedMedia(previousMediaIds);
  }, [cleanupUnreferencedMedia, posts, repository]);

  const deletePost = useCallback(async (postId: string) => {
    const existing = posts.find((post) => post.id === postId);
    if (!existing) return;
    await cancelMemoryNotifications(repository, expoMemoryNotificationAdapter, postId);
    await repository.deletePost(postId);
    const storedPosts = await repository.listPosts();
    setPosts(storedPosts);
    setReadingNoteSources((current) => current.filter((source) => source.postId !== postId));
    setHomeMemory((current) => current?.post.id === postId ? null : current);
    await cleanupUnreferencedMedia([...extractEmbeddedMediaIds(existing.bodyMarkdown), ...existing.comments.flatMap((comment) => comment.mediaIds ?? [])]);
    void syncMemoryNotifications(storedPosts, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.memory.sync.background-failed', cause));
  }, [cleanupUnreferencedMedia, posts, repository, syncMemoryNotifications]);

  const refreshHomeMemory = useCallback(async () => {
    const memory = await repository.getHomeMemory(today);
    setHomeMemory(memory);
    if (memory) void repository.markMemoryShown(memory).catch((cause) => writePersistentError('memory.mark-shown.failed', cause, { postId: memory.post.id }));
  }, [repository, today]);

  const getPersonIdsByPost = useCallback((postId: string) => repository.listPersonIdsByPost(postId), [repository]);

  const createPerson = useCallback(async (name: string) => {
    if (!name.trim()) throw new Error('人物名字不能为空');
    const now = new Date().toISOString();
    const person: Person = {
      id: `person_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      name: name.trim(),
      nickname: '',
      bio: null,
      avatarMediaId: null,
      gender: null,
      relationToMe: null,
      impression: null,
      birthday: null,
      contacts: [],
      customFields: {},
      importantDates: [],
      privacyMode: 'normal',
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await repository.createPerson(person);
    setPeople(await repository.listPeople());
    return person;
  }, [repository]);

  const setPersonMemoryEnabled = useCallback(async (personId: string, enabled: boolean) => {
    await repository.setPersonMemoryEnabled(personId, enabled);
    setPeople(await repository.listPeople());
    if (!enabled) setHomeMemory((current) => current?.kind === 'person' && current.person.id === personId ? null : current);
  }, [repository]);

  const setPersonBooks = useCallback(async (personId: string, bookIds: string[]) => {
    if (!people.some((person) => person.id === personId)) throw new Error('人物不存在或已删除');
    const availableBookIds = new Set(books.map((book) => book.id));
    const nextBookIds = [...new Set(bookIds)].filter((bookId) => availableBookIds.has(bookId));
    await repository.setPersonBooks(personId, nextBookIds);
    setPersonBooksState(await repository.listPersonBooks());
  }, [books, people, repository]);

  const updatePerson = useCallback(async (personId: string, changes: Pick<Person, 'name' | 'nickname' | 'bio' | 'avatarMediaId' | 'gender' | 'relationToMe' | 'impression' | 'birthday' | 'contacts'> & Partial<Pick<Person, 'customFields' | 'importantDates' | 'privacyMode'>>, mbti?: string | null, customTagIds?: string[]) => {
    if (!changes.name.trim()) throw new Error('人物名字不能为空');
    if ((changes.impression?.length ?? 0) > 100) throw new Error('一句话印象最多 100 字');
    if ((changes.bio?.length ?? 0) > 500) throw new Error('个人简介最多 500 字');
    if (changes.contacts.some((contact) => {
      const hasType = Boolean(contact.type.trim());
      const hasValue = Boolean(contact.value.trim());
      return hasType !== hasValue;
    })) throw new Error('联系方式类型和内容不能为空');
    const existing = (await repository.listPeople()).find((person) => person.id === personId);
    if (!existing) throw new Error('要编辑的人物不存在');
    const customFields = changes.customFields ?? existing.customFields;
    const importantDates = changes.importantDates ?? existing.importantDates;
    for (const [key, value] of Object.entries(customFields)) {
      if (!key.trim() || !value.trim()) throw new Error('自定义资料的名称和值不能为空');
      if (key.trim().length > 20 || value.trim().length > PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH) throw new Error(`自定义资料名称最多 20 字，值最多 ${PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH} 字`);
    }
    if (new Set(Object.keys(customFields).map((key) => key.trim())).size !== Object.keys(customFields).length) throw new Error('自定义资料名称不能重复');
    const normalizedCustomFields = Object.fromEntries(Object.entries(customFields).map(([key, value]) => [key.trim(), value.trim()]));
    for (const item of importantDates) {
      if (!item.name.trim() || !/^(?:\d{4}-)?\d{2}-\d{2}$/.test(item.date)) throw new Error('重要日期格式无效');
      const normalized = item.date.length === 5 ? `2000-${item.date}` : item.date;
      const date = new Date(`${normalized}T12:00:00`);
      const [year, month, day] = normalized.split('-').map(Number);
      if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) throw new Error('重要日期不存在');
    }
    if (changes.birthday) validateBirthday(changes.birthday);
    if (mbti && !MBTI_TYPES.includes(mbti as typeof MBTI_TYPES[number])) throw new Error('MBTI 类型无效');
    const previousAvatarId = existing.avatarMediaId;
    await repository.updatePerson({ ...existing, ...changes, customFields: normalizedCustomFields, importantDates, privacyMode: changes.privacyMode ?? existing.privacyMode, name: changes.name.trim(), nickname: changes.nickname.trim(), bio: changes.bio?.trim() || null, updatedAt: new Date().toISOString() });
    if (mbti !== undefined || customTagIds !== undefined) await repository.setPersonTags(personId, mbti ?? null, customTagIds ?? []);
    const storedPeople = await repository.listPeople();
    setPeople(storedPeople);
    setPersonTagsState(await repository.listPersonTagAssignments());
    void syncBirthdayNotifications(storedPeople, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
    if (previousAvatarId && previousAvatarId !== changes.avatarMediaId) await cleanupUnreferencedMedia([previousAvatarId]);
  }, [cleanupUnreferencedMedia, repository, syncBirthdayNotifications]);

  const savePersonEvent = useCallback(async (event: PersonEvent) => {
    if (!event.title.trim()) throw new Error('事件标题不能为空');
    if (event.title.trim().length > 80 || (event.description?.length ?? 0) > 1000 || (event.timeText?.length ?? 0) > 40) throw new Error('事件内容超出长度限制');
    if (!people.some((person) => person.id === event.personId)) throw new Error('人物不存在或已删除');
    await repository.savePersonEvent({ ...event, title: event.title.trim(), description: event.description?.trim() || null, timeText: event.timeText?.trim() || null, participantIds: [...new Set(event.participantIds)] });
    setPersonEvents(await repository.listPersonEvents());
  }, [people, repository]);

  const deletePersonEvent = useCallback(async (eventId: string) => {
    await repository.deletePersonEvent(eventId);
    setPersonEvents(await repository.listPersonEvents());
  }, [repository]);

  const mergePersons = useCallback(async (targetPersonId: string, sourcePersonIds: string[]) => {
    await repository.mergePersons(targetPersonId, sourcePersonIds);
    const [storedPeople, storedPosts, storedEvents, storedAlbums, storedAlbumMedia, storedPersonBooks, storedPersonTags, storedMusicTracks, storedMusicCollections, storedRelationships, storedNodes] = await Promise.all([repository.listPeople(), repository.listPosts(), repository.listPersonEvents(), repository.listAlbums(), repository.listAlbumMedia(), repository.listPersonBooks(), repository.listPersonTagAssignments(), repository.listMusicTracks(), repository.listMusicCollectionEntries(), repository.listPersonRelationships(), repository.listPersonRelationshipNodes()]);
    setPeople(storedPeople); setPosts(storedPosts); setPersonEvents(storedEvents); setAlbums(storedAlbums); setAlbumMedia(storedAlbumMedia); setPersonBooksState(storedPersonBooks); setPersonTagsState(storedPersonTags); setMusicTracks(storedMusicTracks); setMusicCollectionEntries(storedMusicCollections); setPersonRelationships(storedRelationships); setPersonRelationshipNodes(storedNodes);
    void syncBirthdayNotifications(storedPeople, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
  }, [repository, syncBirthdayNotifications]);

  const createProfileCollectionRequest = useCallback(async (request: ProfileCollectionRequest, privateKeyJwk: string) => {
    await saveProfileCollectionPrivateKey(request.id, privateKeyJwk);
    try {
      await repository.createProfileCollectionRequest(request);
    } catch (cause) {
    await deleteProfileCollectionPrivateKey(request.id).catch((cleanupCause) => writePersistentError('profile-collection.private-key.cleanup.failed', cleanupCause, { requestId: request.id }));
      throw cause;
    }
  }, [repository]);

  const getProfileCollectionRequest = useCallback((requestId: string) => repository.getProfileCollectionRequest(requestId), [repository]);
  const listProfileCollectionRequests = useCallback(() => repository.listProfileCollectionRequests(), [repository]);

  const deleteProfileCollectionRequest = useCallback(async (requestId: string) => {
    await repository.deleteProfileCollectionRequest(requestId);
    await deleteProfileCollectionPrivateKey(requestId).catch((cause) => writePersistentError('profile-collection.private-key.delete.failed', cause, { requestId }));
  }, [repository]);

  const applyProfileCollectionImport = useCallback(async (requestId: string, person: Person, mbti: string | null, customTagIds: string[], newTagNames: string[]) => {
    if (!person.name.trim()) throw new Error('人物名字不能为空');
    if (person.birthday) validateBirthday(person.birthday);
    if (mbti && !MBTI_TYPES.includes(mbti as typeof MBTI_TYPES[number])) throw new Error('MBTI 类型无效');
    const knownTagIds = new Set(tagDefinitions.map((tag) => tag.id));
    if (customTagIds.some((tagId) => !knownTagIds.has(tagId))) throw new Error('人物标签已经发生变化，请重新创建邀请');
    const normalizedNames = [...new Set(newTagNames.map(normalizeTagName))];
    const existingTags = new Map(tagDefinitions.filter((tag) => !tag.groupId).map((tag) => [tag.normalizedName, tag]));
    const now = new Date().toISOString();
    const newTags = normalizedNames.filter((name) => !existingTags.has(name)).map((normalizedName, index) => ({
      id: `tag_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 10)}`,
      name: newTagNames.find((name) => normalizeTagName(name) === normalizedName)!.trim(),
      normalizedName,
      groupId: null,
      createdAt: now,
      updatedAt: now,
    } satisfies TagDefinition));
    const importedTagIds = normalizedNames.map((name) => existingTags.get(name)?.id ?? newTags.find((tag) => tag.normalizedName === name)!.id);
    const nextPerson = { ...person, name: person.name.trim(), nickname: person.nickname.trim(), bio: person.bio?.trim() || null, updatedAt: new Date().toISOString() };
    await repository.applyProfileCollectionUpdate(requestId, nextPerson, mbti, [...new Set([...customTagIds, ...importedTagIds])], newTags, new Date().toISOString());
    const storedPeople = await repository.listPeople();
    setPeople(storedPeople);
    setPersonTagsState(await repository.listPersonTagAssignments());
    setTagDefinitions(await repository.listTagDefinitions());
    await deleteProfileCollectionPrivateKey(requestId).catch((cause) => writePersistentError('profile-collection.private-key.delete.failed', cause, { requestId }));
    void syncBirthdayNotifications(storedPeople, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
  }, [repository, syncBirthdayNotifications, tagDefinitions]);

  const deletePerson = useCallback(async (personId: string) => {
    const existing = people.find((person) => person.id === personId);
    if (!existing) return;
    const albumPhotoIds = albumMedia.filter((relation) => albums.some((album) => album.id === relation.albumId && album.personId === personId)).map((relation) => relation.mediaId);
    const albumPhotos = media.filter((item) => albumPhotoIds.includes(item.id));
    await cancelBirthdayNotifications(repository, expoBirthdayNotificationAdapter, personId);
    const deletedTrackIds = await repository.deletePerson(personId);
    const storedPeople = await repository.listPeople();
    setPeople(storedPeople);
    setPersonEvents(await repository.listPersonEvents());
    setPersonRelationships(await repository.listPersonRelationships());
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
    const deletedMusicAssets = deletedTrackIds
      .map((trackId) => musicTracks.find((track) => track.id === trackId))
      .filter((track): track is MusicTrack => Boolean(track))
      .map((track) => media.find((item) => item.id === track.mediaId))
      .filter((item): item is Media => Boolean(item));
    if (deletedMusicAssets.length) await cleanupUnreferencedMedia(deletedMusicAssets.map((item) => item.id), deletedMusicAssets);
    if (existing.avatarMediaId) await cleanupUnreferencedMedia([existing.avatarMediaId]);
    for (const item of albumPhotos) {
      await repository.deleteMedia(item.id);
      try { const file = new File(item.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('person.delete.media-file.cleanup.failed', cause, { personId, mediaId: item.id, localPath: item.localPath }); }
    }
    try { deletePersonAlbumDirectory(personId); } catch (cause) { writePersistentError('person.delete.album-directory.cleanup.failed', cause, { personId }); }
    setAlbums(await repository.listAlbums());
    setAlbumMedia(await repository.listAlbumMedia());
    setPersonBooksState(await repository.listPersonBooks());
    setPersonTagsState(await repository.listPersonTagAssignments());
    setMedia(await repository.listMedia());
    setHomeMemory((current) => current?.kind === 'person' && current.person.id === personId ? null : current);
    void syncBirthdayNotifications(storedPeople, await repository.getPreferences()).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
    setMusicCollectionEntries(await repository.listMusicCollectionEntries());
    setMusicTracks(await repository.listMusicTracks());
  }, [albumMedia, albums, cleanupUnreferencedMedia, media, musicTracks, people, repository, syncBirthdayNotifications]);

  const createPersonRelationshipNode = useCallback(async (personId: string | null = null, label: string | null = null) => {
    const storedPeople = personId ? await repository.listPeople() : people;
    if (personId && !storedPeople.some((person) => person.id === personId)) throw new Error('人物不存在或已删除');
    const storedNodes = await repository.listPersonRelationshipNodes();
    const existing = personId ? storedNodes.find((node) => node.personId === personId) : null;
    if (existing) return existing;
    const now = new Date().toISOString();
    const node: PersonRelationshipNode = {
      id: `relationship_node_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      kind: personId ? 'person' : 'placeholder',
      personId,
      label: label?.trim() || null,
      createdAt: now,
      updatedAt: now,
    };
    await repository.savePersonRelationshipNode(node);
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
    return node;
  }, [people, repository]);

  const bindPersonRelationshipNode = useCallback(async (nodeId: string, personId: string | null) => {
    const storedNodes = await repository.listPersonRelationshipNodes();
    const storedPeople = personId ? await repository.listPeople() : people;
    const node = storedNodes.find((item) => item.id === nodeId);
    if (!node || node.kind === 'self') throw new Error('关系节点不存在或无法绑定');
    if (personId && !storedPeople.some((person) => person.id === personId)) throw new Error('人物不存在或已删除');
    if (personId && storedNodes.some((item) => item.id !== nodeId && item.personId === personId)) throw new Error('该人物已经绑定到关系树');
    const previousPerson = node.personId ? storedPeople.find((person) => person.id === node.personId) : null;
    await repository.savePersonRelationshipNode({
      ...node,
      kind: personId ? 'person' : 'placeholder',
      personId,
      label: personId ? null : node.label ?? previousPerson?.name ?? null,
      updatedAt: new Date().toISOString(),
    });
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
  }, [people, repository]);

  const deletePersonRelationshipNode = useCallback(async (nodeId: string) => {
    await repository.deletePersonRelationshipNode(nodeId);
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
    setPersonRelationships(await repository.listPersonRelationships());
  }, [repository]);

  const savePersonRelationship = useCallback(async (sourceNodeId: string, targetNodeId: string, kind: PersonRelationshipKind, relationshipId: string | null = null) => {
    const storedNodes = await repository.listPersonRelationshipNodes();
    const nodeIds = new Set(storedNodes.map((node) => node.id));
    if (!nodeIds.has(sourceNodeId)) throw new Error('起点关系节点不存在');
    if (!nodeIds.has(targetNodeId)) throw new Error('目标关系节点不存在');
    if (sourceNodeId === targetNodeId) throw new Error('不能把节点关联到自己');
    if (!['parent', 'child', 'partner', 'sibling', 'other'].includes(kind)) throw new Error('关系类型无效');
    const storedRelationships = await repository.listPersonRelationships();
    const existing = storedRelationships.find((item) => item.id === relationshipId) ?? storedRelationships.find((item) => (item.sourceNodeId === sourceNodeId && item.targetNodeId === targetNodeId) || (item.sourceNodeId === targetNodeId && item.targetNodeId === sourceNodeId));
    const now = new Date().toISOString();
    const relationship: PersonRelationship = {
      id: existing?.id ?? `relationship_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      sourceNodeId,
      targetNodeId,
      kind,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await repository.savePersonRelationship(relationship);
    const effectiveRelationships = storedRelationships.filter((item) => item.id !== existing?.id).concat(relationship);
    const implicitParentRelationships = deriveImplicitParentRelationships(effectiveRelationships);
    for (const implicitRelationship of implicitParentRelationships) await repository.savePersonRelationship(implicitRelationship);
    const updatedRelationships = await repository.listPersonRelationships();
    setPersonRelationships(updatedRelationships);
    return relationship;
  }, [repository]);

  const deletePersonRelationship = useCallback(async (relationshipId: string) => {
    await repository.deletePersonRelationship(relationshipId);
    setPersonRelationships(await repository.listPersonRelationships());
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
  }, [repository]);

  const createTag = useCallback(async (name: string, groupId: string | null = null) => {
    const normalizedName = normalizeTagName(name);
    if (groupId && !tagGroups.some((group) => group.id === groupId)) throw new Error('标签组不存在');
    const now = new Date().toISOString();
    const tag: TagDefinition = { id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, name: name.trim(), normalizedName: groupId ? `${groupId}:${normalizedName}` : normalizedName, groupId, createdAt: now, updatedAt: now };
    await repository.createTagDefinition(tag);
    setTagDefinitions(await repository.listTagDefinitions());
    return tag;
  }, [repository, tagGroups]);

  const renameTag = useCallback(async (tagId: string, name: string) => {
    const tag = tagDefinitions.find((item) => item.id === tagId);
    if (!tag) throw new Error('标签不存在');
    const normalizedName = normalizeTagName(name);
    await repository.updateTagDefinition({ ...tag, name: name.trim(), normalizedName: tag.groupId ? `${tag.groupId}:${normalizedName}` : normalizedName, updatedAt: new Date().toISOString() });
    setTagDefinitions(await repository.listTagDefinitions());
  }, [repository, tagDefinitions]);

  const deleteTag = useCallback(async (tagId: string) => {
    await repository.deleteTagDefinition(tagId);
    const storedPreferences = await repository.getPreferences();
    if (storedPreferences.profileCustomTagIds.includes(tagId)) await repository.updatePreferences({ profileCustomTagIds: storedPreferences.profileCustomTagIds.filter((id) => id !== tagId) });
    setPreferences(await repository.getPreferences());
    setTagDefinitions(await repository.listTagDefinitions());
    setPersonTagsState(await repository.listPersonTagAssignments());
  }, [repository]);

  const createTagGroup = useCallback(async (name: string) => {
    const normalizedName = normalizeTagName(name);
    if (tagGroups.some((group) => group.name.toLocaleLowerCase() === normalizedName)) throw new Error('标签组名称已存在');
    const now = new Date().toISOString();
    const group: TagGroup = { id: `tag_group_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, name: name.trim(), kind: 'group', createdAt: now, updatedAt: now };
    await repository.createTagGroup(group);
    setTagGroups(await repository.listTagGroups());
    return group;
  }, [repository, tagGroups]);

  const renameTagGroup = useCallback(async (groupId: string, name: string) => {
    const group = tagGroups.find((item) => item.id === groupId);
    if (!group) throw new Error('标签组不存在');
    normalizeTagName(name);
    await repository.updateTagGroup({ ...group, name: name.trim(), updatedAt: new Date().toISOString() });
    setTagGroups(await repository.listTagGroups());
  }, [repository, tagGroups]);

  const deleteTagGroup = useCallback(async (groupId: string) => {
    const optionIds = tagDefinitions.filter((tag) => tag.groupId === groupId).map((tag) => tag.id);
    await repository.deleteTagGroup(groupId);
    const storedPreferences = await repository.getPreferences();
    if (storedPreferences.profileCustomTagIds.some((id) => optionIds.includes(id))) await repository.updatePreferences({ profileCustomTagIds: storedPreferences.profileCustomTagIds.filter((id) => !optionIds.includes(id)) });
    setPreferences(await repository.getPreferences());
    setTagGroups(await repository.listTagGroups());
    setTagDefinitions(await repository.listTagDefinitions());
    setPersonTagsState(await repository.listPersonTagAssignments());
  }, [repository, tagDefinitions]);

  const countPeopleByTag = useCallback((tagId: string) => repository.countPeopleByTag(tagId), [repository]);

  const updateTagSystems = useCallback(async (settings: TagSystemSetting[]) => {
    await repository.updateTagSystemSettings(settings);
    setTagSystemSettings(await repository.listTagSystemSettings());
  }, [repository]);

  const createAlbum = useCallback(async (personId: string | null, name: string) => {
    const normalized = name.trim();
    if (!normalized || normalized.length > 40) throw new Error('相册名称需为 1—40 字');
    const now = new Date().toISOString();
    const album: PersonAlbum = { id: `album_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, personId, name: normalized, coverMediaId: null, sortOrder: albums.filter((item) => item.personId === personId).length, createdAt: now, updatedAt: now };
    await repository.createAlbum(album);
    try {
      const directory = personId
        ? new Directory(Paths.document, 'people', personId, 'albums', album.id)
        : new Directory(Paths.document, 'self', 'albums', album.id);
      directory.create({ idempotent: true, intermediates: true });
    } catch (cause) {
      await repository.deleteAlbum(album.id);
      throw cause;
    }
    setAlbums(await repository.listAlbums());
    return album;
  }, [albums, repository]);

  const updateAlbum = useCallback(async (albumId: string, changes: Partial<Pick<PersonAlbum, 'name' | 'coverMediaId' | 'sortOrder'>>) => {
    const album = albums.find((item) => item.id === albumId);
    if (!album) throw new Error('相册不存在');
    const name = changes.name?.trim() ?? album.name;
    if (!name || name.length > 40) throw new Error('相册名称需为 1—40 字');
    await repository.updateAlbum({ ...album, ...changes, name, updatedAt: new Date().toISOString() });
    setAlbums(await repository.listAlbums());
  }, [albums, repository]);

  const deleteAlbum = useCallback(async (albumId: string) => {
    const album = albums.find((item) => item.id === albumId);
    if (!album) return;
    const ids = albumMedia.filter((item) => item.albumId === albumId).map((item) => item.mediaId);
    const files = media.filter((item) => ids.includes(item.id));
    await repository.deleteAlbum(albumId);
    for (const item of files) try { const file = new File(item.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('album.delete.media-file.cleanup.failed', cause, { albumId: album.id, mediaId: item.id, localPath: item.localPath }); }
    try { deletePersonAlbumDirectory(album.personId, album.id); } catch (cause) { writePersistentError('album.delete.directory.cleanup.failed', cause, { albumId: album.id, personId: album.personId }); }
    setAlbums(await repository.listAlbums());
    setAlbumMedia(await repository.listAlbumMedia());
    setMedia(await repository.listMedia());
  }, [albumMedia, albums, media, repository]);

  const addPhotoToAlbum = useCallback(async (albumId: string, item: Media) => {
    const sortOrder = albumMedia.filter((relation) => relation.albumId === albumId).length;
    await repository.addAlbumMedia({ albumId, mediaId: item.id, sortOrder, addedAt: new Date().toISOString() }, item);
    setMedia(await repository.listMedia());
    setAlbumMedia(await repository.listAlbumMedia());
  }, [albumMedia, repository]);

  const reorderAlbumPhotos = useCallback(async (albumId: string, orderedMediaIds: string[]) => {
    const current = albumMedia.filter((item) => item.albumId === albumId);
    if (new Set(orderedMediaIds).size !== current.length || current.some((item) => !orderedMediaIds.includes(item.mediaId))) throw new Error('照片排序数据无效');
    await repository.updateAlbumMedia(albumId, orderedMediaIds.map((mediaId, sortOrder) => ({ albumId, mediaId, sortOrder, addedAt: current.find((item) => item.mediaId === mediaId)?.addedAt ?? new Date().toISOString() })));
    setAlbumMedia(await repository.listAlbumMedia());
  }, [albumMedia, repository]);

  const removePhotoFromAlbum = useCallback(async (albumId: string, mediaId: string) => {
    const item = media.find((candidate) => candidate.id === mediaId);
    await repository.removeAlbumMedia(albumId, mediaId);
    if (item) try { const file = new File(item.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('media.delete.file.cleanup.failed', cause, { mediaId, localPath: item.localPath }); }
    const storedAlbumMedia = await repository.listAlbumMedia();
    const album = albums.find((candidate) => candidate.id === albumId);
    if (album?.coverMediaId === mediaId) await repository.updateAlbum({ ...album, coverMediaId: storedAlbumMedia.find((relation) => relation.albumId === albumId)?.mediaId ?? null, updatedAt: new Date().toISOString() });
    setAlbums(await repository.listAlbums());
    setAlbumMedia(storedAlbumMedia);
    setMedia(await repository.listMedia());
  }, [albums, media, repository]);

  const getPostsByPerson = useCallback((personId: string) => repository.listPostsByPerson(personId), [repository]);

  const saveMedia = useCallback(async (item: Media) => {
    await repository.createMedia(item);
    setMedia((current) => [item, ...current]);
  }, [repository]);

  const replaceMedia = useCallback(async (mediaId: string, replacement: Media) => {
    const existing = media.find((item) => item.id === mediaId);
    if (!existing) {
      try { const file = new File(replacement.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('media.replace.new-file.cleanup.failed', cause, { mediaId: replacement.id, localPath: replacement.localPath }); }
      throw new Error('要替换的图片不存在');
    }
    const next = { ...replacement, id: mediaId };
    try {
      await repository.updateMedia(next);
    } catch (cause) {
      try { const file = new File(replacement.localPath); if (file.exists) file.delete(); } catch (cleanupCause) { writePersistentError('media.replace.replacement.cleanup.failed', cleanupCause, { mediaId: replacement.id, localPath: replacement.localPath }); }
      throw cause;
    }
    setMedia((current) => current.map((item) => item.id === mediaId ? next : item));
    if (existing.localPath !== next.localPath) {
      try { const file = new File(existing.localPath); if (file.exists) file.delete(); } catch (cleanupCause) { writePersistentError('media.replace.previous-file.cleanup.failed', cleanupCause, { mediaId: existing.id, localPath: existing.localPath }); }
    }
  }, [media, repository]);

  const discardMedia = useCallback((item: Media) => cleanupUnreferencedMedia([item.id], [item]), [cleanupUnreferencedMedia]);

  const saveDraft = useCallback(async (bodyMarkdown: string, dayKey: DayKey = today) => {
    const existing = await repository.getDraft(dayKey);
    const draft: Draft = {
      id: `draft_${dayKey}`,
      dayKey,
      bodyMarkdown,
      updatedAt: new Date().toISOString(),
    };
    await repository.saveDraft(draft);
    if (existing) {
      const nextMediaIds = new Set(extractEmbeddedMediaIds(bodyMarkdown));
      const removedMediaIds = extractEmbeddedMediaIds(existing.bodyMarkdown).filter((id) => !nextMediaIds.has(id));
      await cleanupUnreferencedMedia(removedMediaIds);
    }
  }, [cleanupUnreferencedMedia, repository, today]);


  const loadDraft = useCallback(async (dayKey: DayKey = today) => {
    return repository.getDraft(dayKey);
  }, [repository, today]);

  const importMusicTrack = useCallback(async (item: Media, personId: string | null = null) => {
    if (isEncryptedMusicName(item.originalName ?? '')) {
      const unlocked = await importEncryptedMusicTrack(item, repository, personId);
      const [storedMedia, storedTracks, storedEntries] = await Promise.all([repository.listMedia(), repository.listMusicTracks(), repository.listMusicCollectionEntries()]);
      setMedia(storedMedia);
      setMusicTracks(storedTracks);
      setMusicCollectionEntries(storedEntries);
      return unlocked.track;
    }
    if (personId && !people.some((person) => person.id === personId)) throw new Error('人物不存在或已删除');
    const now = new Date().toISOString();
    const metadata = await readEmbeddedMusicMetadata(item, item.importSourceUri).catch(() => ({ album: null, artist: null, cover: null, title: null }));
    const technicalMetadata = await readAudioFileMetadata(item.localPath).catch(() => null);
    const track: MusicTrack = {
      id: `track_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      mediaId: item.id,
      coverMediaId: metadata.cover?.id ?? null,
      title: metadata.title || item.originalName?.replace(/\.[^.]+$/, '') || '未命名音乐',
      artist: metadata.artist,
      album: metadata.album,
      durationMs: technicalMetadata?.durationMs ?? null,
      quality: technicalMetadata ? inferMusicQuality(technicalMetadata.format, technicalMetadata.bitrateKbps) : null,
      playCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    const collections: MusicCollectionEntry[] = [
      { trackId: track.id, targetType: 'self', targetId: null, createdAt: now },
      ...(personId ? [{ trackId: track.id, targetType: 'person' as const, targetId: personId, createdAt: now }] : []),
    ];
    const coverMedia = metadata.cover;
    try {
      await repository.importMusicTrack(item, track, collections, coverMedia);
    } catch (cause) {
      try { const file = new File(item.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('person.delete.music-file.cleanup.failed', cause, { mediaId: item.id, localPath: item.localPath }); }
      if (coverMedia) {
        try { const file = new File(coverMedia.localPath); if (file.exists) file.delete(); } catch (cause) { writePersistentError('person.delete.cover-file.cleanup.failed', cause, { mediaId: coverMedia.id, localPath: coverMedia.localPath }); }
      }
      throw cause;
    }
    const [storedMedia, storedTracks, storedEntries] = await Promise.all([repository.listMedia(), repository.listMusicTracks(), repository.listMusicCollectionEntries()]);
    setMedia(storedMedia);
    setMusicTracks(storedTracks);
    setMusicCollectionEntries(storedEntries);
    return track;
  }, [people, repository]);

  const createMusicTrack = useCallback(async (track: MusicTrack, collection?: MusicCollectionEntry) => {
    await repository.createMusicTrack(track, collection);
    setMusicTracks(await repository.listMusicTracks());
    setMusicCollectionEntries(await repository.listMusicCollectionEntries());
  }, [repository]);

  const updateMusicTrack = useCallback(async (track: MusicTrack, cover?: Media | null) => {
    const previousCoverId = musicTracks.find((item) => item.id === track.id)?.coverMediaId ?? null;
    const nextTrack = cover === undefined ? track : { ...track, coverMediaId: cover?.id ?? null };
    if (cover) await repository.createMedia(cover);
    try {
      await repository.updateMusicTrack(nextTrack);
    } catch (cause) {
      if (cover) await repository.deleteMedia(cover.id).catch((cleanupCause) => writePersistentError('music.track.metadata-cover.cleanup.failed', cleanupCause, { trackId: track.id, mediaId: cover.id }));
      throw cause;
    }
    setMusicTracks(await repository.listMusicTracks());
    if (cover) setMedia((current) => [cover, ...current]);
    if (cover !== undefined && previousCoverId && previousCoverId !== nextTrack.coverMediaId) await cleanupUnreferencedMedia([previousCoverId]);
  }, [cleanupUnreferencedMedia, musicTracks, repository]);

  const incrementMusicTrackPlayCount = useCallback(async (trackId: string) => {
    await repository.incrementMusicTrackPlayCount(trackId);
    setMusicTracks((current) => current.map((track) => track.id === trackId ? { ...track, playCount: track.playCount + 1 } : track));
  }, [repository]);

  const setMusicTrackCover = useCallback(async (trackId: string, cover: Media | null) => {
    const track = musicTracks.find((item) => item.id === trackId);
    if (!track) throw new Error('歌曲不存在或已删除');
    const previousCoverId = track.coverMediaId;
    if (cover) await repository.createMedia(cover);
    try {
      await repository.updateMusicTrack({ ...track, coverMediaId: cover?.id ?? null, updatedAt: new Date().toISOString() });
    } catch (cause) {
      if (cover) await repository.deleteMedia(cover.id).catch((cleanupCause) => writePersistentError('music.track.cover.cleanup.failed', cleanupCause, { trackId, mediaId: cover.id }));
      throw cause;
    }
    setMusicTracks(await repository.listMusicTracks());
    if (cover) setMedia((current) => [...current, cover]);
    if (previousCoverId) await cleanupUnreferencedMedia([previousCoverId]);
  }, [cleanupUnreferencedMedia, musicTracks, repository]);

  const deleteMusicTrack = useCallback(async (trackId: string) => {
    const track = musicTracks.find((item) => item.id === trackId);
    await repository.deleteMusicTrack(trackId);
    const [storedTracks, storedCollections, storedPlaylistEntries] = await Promise.all([
      repository.listMusicTracks(),
      repository.listMusicCollectionEntries(),
      repository.listMusicPlaylistEntries(),
    ]);
    setMusicTracks(storedTracks);
    setMusicCollectionEntries(storedCollections);
    setMusicPlaylistEntries(storedPlaylistEntries);
    if (track) {
      const assets = [media.find((item) => item.id === track.mediaId), track.coverMediaId ? media.find((item) => item.id === track.coverMediaId) : null].filter((item): item is Media => Boolean(item));
      if (assets.length) await cleanupUnreferencedMedia(assets.map((item) => item.id), assets);
      setMedia(await repository.listMedia());
    }
  }, [cleanupUnreferencedMedia, media, musicTracks, repository]);

  const addMusicCollectionEntry = useCallback(async (entry: MusicCollectionEntry) => {
    await repository.addMusicCollectionEntry(entry);
    setMusicCollectionEntries(await repository.listMusicCollectionEntries());
  }, [repository]);

  const removeMusicCollectionEntry = useCallback(async (trackId: string, targetType: MusicCollectionEntry['targetType'], targetId: string | null) => {
    const track = musicTracks.find((item) => item.id === trackId);
    const assets = track ? [media.find((item) => item.id === track.mediaId), track.coverMediaId ? media.find((item) => item.id === track.coverMediaId) : null].filter((item): item is Media => Boolean(item)) : [];
    const deletedTrack = await repository.removeMusicCollectionEntry(trackId, targetType, targetId);
    const [storedTracks, storedEntries] = await Promise.all([repository.listMusicTracks(), repository.listMusicCollectionEntries()]);
    setMusicTracks(storedTracks);
    setMusicCollectionEntries(storedEntries);
    if (deletedTrack && assets.length) await cleanupUnreferencedMedia(assets.map((item) => item.id), assets);
  }, [cleanupUnreferencedMedia, media, musicTracks, repository]);

  const createMusicPlaylist = useCallback(async (name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 40) throw new Error('歌单名称必须为 1–40 字');
    const now = new Date().toISOString();
    const playlist: MusicPlaylist = {
      id: `playlist_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      name: normalizedName,
      coverMediaId: null,
      createdAt: now,
      updatedAt: now,
    };
    await repository.createMusicPlaylist(playlist);
    setMusicPlaylists(await repository.listMusicPlaylists());
    return playlist;
  }, [repository]);

  const renameMusicPlaylist = useCallback(async (playlistId: string, name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 40) throw new Error('歌单名称必须为 1–40 字');
    const playlist = musicPlaylists.find((item) => item.id === playlistId);
    if (!playlist) throw new Error('歌单不存在或已删除');
    await repository.updateMusicPlaylist({ ...playlist, name: normalizedName, updatedAt: new Date().toISOString() });
    setMusicPlaylists(await repository.listMusicPlaylists());
  }, [musicPlaylists, repository]);

  const setMusicPlaylistCover = useCallback(async (playlistId: string, cover: Media | null) => {
    const playlist = musicPlaylists.find((item) => item.id === playlistId);
    if (!playlist) throw new Error('歌单不存在或已删除');
    const previousCoverId = playlist.coverMediaId;
    if (cover) await repository.createMedia(cover);
    try {
      await repository.updateMusicPlaylist({ ...playlist, coverMediaId: cover?.id ?? null, updatedAt: new Date().toISOString() });
    } catch (cause) {
      if (cover) await repository.deleteMedia(cover.id).catch((cleanupCause) => writePersistentError('music.playlist.cover.cleanup.failed', cleanupCause, { playlistId, mediaId: cover.id }));
      throw cause;
    }
    setMusicPlaylists(await repository.listMusicPlaylists());
    if (cover) setMedia((current) => [...current, cover]);
    if (previousCoverId) await cleanupUnreferencedMedia([previousCoverId]);
  }, [cleanupUnreferencedMedia, musicPlaylists, repository]);

  const deleteMusicPlaylist = useCallback(async (playlistId: string) => {
    const playlist = musicPlaylists.find((item) => item.id === playlistId);
    await repository.deleteMusicPlaylist(playlistId);
    const [storedPlaylists, storedEntries] = await Promise.all([repository.listMusicPlaylists(), repository.listMusicPlaylistEntries()]);
    setMusicPlaylists(storedPlaylists);
    setMusicPlaylistEntries(storedEntries);
    if (playlist?.coverMediaId) {
      await cleanupUnreferencedMedia([playlist.coverMediaId]);
      setMedia(await repository.listMedia());
    }
  }, [cleanupUnreferencedMedia, musicPlaylists, repository]);

  const addMusicTracksToPlaylist = useCallback(async (playlistId: string, trackIds: string[]) => {
    const [currentPlaylists, currentEntries, storedTracks] = await Promise.all([
      repository.listMusicPlaylists(),
      repository.listMusicPlaylistEntries(),
      repository.listMusicTracks(),
    ]);
    const playlist = currentPlaylists.find((item) => item.id === playlistId);
    if (!playlist) throw new Error('歌单不存在或已删除');
    const validTrackIds = new Set(storedTracks.map((track) => track.id));
    const existingTrackIds = new Set(currentEntries.filter((entry) => entry.playlistId === playlistId).map((entry) => entry.trackId));
    const addedAt = Date.now();
    const entries = [...new Set(trackIds)]
      .filter((trackId) => validTrackIds.has(trackId) && !existingTrackIds.has(trackId))
      .map((trackId, index): MusicPlaylistEntry => ({ playlistId, trackId, addedAt: new Date(addedAt + index).toISOString() }));
    if (!entries.length) return;
    await repository.addMusicPlaylistEntries(entries);
    await repository.updateMusicPlaylist({ ...playlist, updatedAt: new Date().toISOString() });
    const [storedPlaylists, storedEntries] = await Promise.all([repository.listMusicPlaylists(), repository.listMusicPlaylistEntries()]);
    setMusicPlaylists(storedPlaylists);
    setMusicPlaylistEntries(storedEntries);
  }, [repository]);

  const removeMusicTrackFromPlaylist = useCallback(async (playlistId: string, trackId: string) => {
    const playlist = musicPlaylists.find((item) => item.id === playlistId);
    if (!playlist) return;
    await repository.removeMusicPlaylistEntry(playlistId, trackId);
    await repository.updateMusicPlaylist({ ...playlist, updatedAt: new Date().toISOString() });
    const [storedPlaylists, storedEntries] = await Promise.all([repository.listMusicPlaylists(), repository.listMusicPlaylistEntries()]);
    setMusicPlaylists(storedPlaylists);
    setMusicPlaylistEntries(storedEntries);
  }, [musicPlaylists, repository]);

  const createBookList = useCallback(async (name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 40) throw new Error('书单名称必须为 1-40 字');
    const now = new Date().toISOString();
    const list: BookList = {
      id: `book_list_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      name: normalizedName,
      createdAt: now,
      updatedAt: now,
    };
    await repository.createBookList(list);
    setBookLists(await repository.listBookLists());
    return list;
  }, [repository]);

  const renameBookList = useCallback(async (listId: string, name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 40) throw new Error('书单名称必须为 1-40 字');
    const list = bookLists.find((item) => item.id === listId);
    if (!list) throw new Error('书单不存在或已删除');
    await repository.updateBookList({ ...list, name: normalizedName, updatedAt: new Date().toISOString() });
    setBookLists(await repository.listBookLists());
  }, [bookLists, repository]);

  const deleteBookList = useCallback(async (listId: string) => {
    await repository.deleteBookList(listId);
    const [storedLists, storedEntries] = await Promise.all([repository.listBookLists(), repository.listBookListEntries()]);
    setBookLists(storedLists);
    setBookListEntries(storedEntries);
  }, [repository]);

  const addBooksToList = useCallback(async (listId: string, bookIds: string[]) => {
    const list = bookLists.find((item) => item.id === listId);
    if (!list) throw new Error('书单不存在或已删除');
    const validBookIds = new Set((await repository.listBooks()).map((book) => book.id));
    const existingBookIds = new Set(bookListEntries.filter((entry) => entry.listId === listId).map((entry) => entry.bookId));
    const addedAt = Date.now();
    const entries = [...new Set(bookIds)]
      .filter((bookId) => validBookIds.has(bookId) && !existingBookIds.has(bookId))
      .map((bookId, index): BookListEntry => ({ listId, bookId, addedAt: new Date(addedAt + index).toISOString() }));
    if (!entries.length) return;
    await repository.addBookListEntries(entries);
    await repository.updateBookList({ ...list, updatedAt: new Date().toISOString() });
    const [storedLists, storedEntries] = await Promise.all([repository.listBookLists(), repository.listBookListEntries()]);
    setBookLists(storedLists);
    setBookListEntries(storedEntries);
  }, [bookListEntries, bookLists, repository]);

  const removeBookFromList = useCallback(async (listId: string, bookId: string) => {
    const list = bookLists.find((item) => item.id === listId);
    if (!list) return;
    await repository.removeBookListEntry(listId, bookId);
    await repository.updateBookList({ ...list, updatedAt: new Date().toISOString() });
    const [storedLists, storedEntries] = await Promise.all([repository.listBookLists(), repository.listBookListEntries()]);
    setBookLists(storedLists);
    setBookListEntries(storedEntries);
  }, [bookLists, repository]);

  const createBook = useCallback(async (book: Book) => {
    await repository.createBook(book);
    setBooks(await repository.listBooks());
  }, [repository]);

  const updateBook = useCallback(async (book: Book) => {
    await repository.updateBook(book);
    setBooks(await repository.listBooks());
  }, [repository]);

  const deleteBook = useCallback(async (bookId: string) => {
    const book = books.find((item) => item.id === bookId);
    const assets = book ? [book.fileMediaId, book.coverMediaId].filter((id): id is string => Boolean(id)) : [];
    await repository.deleteBook(bookId);
    setBooks(await repository.listBooks());
    setPersonBooksState(await repository.listPersonBooks());
    setBookListEntries(await repository.listBookListEntries());
    setBookExcerpts(await repository.listBookExcerpts());
    if (assets.length) {
      await cleanupUnreferencedMedia(assets);
      setMedia(await repository.listMedia());
    }
  }, [books, cleanupUnreferencedMedia, repository]);

  const createBookExcerpt = useCallback(async (excerpt: BookExcerpt) => {
    await repository.createBookExcerpt(excerpt);
    setBookExcerpts(await repository.listBookExcerpts());
  }, [repository]);

  const updateBookExcerpt = useCallback(async (excerpt: BookExcerpt) => {
    await repository.updateBookExcerpt(excerpt);
    setBookExcerpts(await repository.listBookExcerpts());
  }, [repository]);

  const deleteBookExcerpt = useCallback(async (excerptId: string) => {
    await repository.deleteBookExcerpt(excerptId);
    setBookExcerpts(await repository.listBookExcerpts());
  }, [repository]);

  const getReadingNoteSource = useCallback((postId: string) => repository.getReadingNoteSource(postId), [repository]);
  const saveReadingNoteSource = useCallback(async (source: ReadingNoteSource) => {
    await repository.saveReadingNoteSource(source);
    setReadingNoteSources((current) => [...current.filter((item) => item.postId !== source.postId), source]);
  }, [repository]);

  const deleteReadingNoteSource = useCallback(async (postId: string) => {
    await repository.deleteReadingNoteSource(postId);
    setReadingNoteSources((current) => current.filter((item) => item.postId !== postId));
  }, [repository]);

  const createBackupSnapshot = useCallback(() => repository.exportBackupSnapshot(), [repository]);

  const updatePreferences = useCallback(async (changes: Partial<AppPreferences>) => {
    await repository.updatePreferences(changes);
    const stored = await repository.getPreferences();
    setPreferences(stored);
    if ('birthdayNotificationsEnabled' in changes || 'birthdayReminderHour' in changes || 'birthdayReminderMinute' in changes) await syncBirthdayNotifications(people, stored, changes.birthdayNotificationsEnabled === true);
    if ('memoryNotificationsEnabled' in changes) await syncMemoryNotifications(posts, stored, changes.memoryNotificationsEnabled === true);
    if ('globalMemoryEnabled' in changes) {
      const memory = await repository.getHomeMemory(today);
      setHomeMemory(memory);
      if (memory) void repository.markMemoryShown(memory).catch((cause) => writePersistentError('memory.mark-shown.failed', cause, { postId: memory.post.id }));
    }
  }, [people, posts, repository, syncBirthdayNotifications, syncMemoryNotifications, today]);

  const setBirthdayNotificationsEnabled = useCallback(async (enabled: boolean) => {
    await repository.updatePreferences({ birthdayNotificationsEnabled: enabled });
    const stored = await repository.getPreferences();
    setPreferences(stored);
    await syncBirthdayNotifications(people, stored, enabled);
  }, [people, repository, syncBirthdayNotifications]);

  const retryBirthdayNotifications = useCallback(async () => {
    const stored = await repository.getPreferences();
    await syncBirthdayNotifications(await repository.listPeople(), stored, false);
  }, [repository, syncBirthdayNotifications]);

  const setMemoryNotificationsEnabled = useCallback(async (enabled: boolean) => {
    await repository.updatePreferences({ memoryNotificationsEnabled: enabled });
    const stored = await repository.getPreferences();
    setPreferences(stored);
    await syncMemoryNotifications(posts, stored, enabled);
  }, [posts, repository, syncMemoryNotifications]);

  const retryMemoryNotifications = useCallback(async () => {
    const stored = await repository.getPreferences();
    await syncMemoryNotifications(await repository.listPosts(), stored, false);
  }, [repository, syncMemoryNotifications]);

  const setPersistentNotificationsEnabled = useCallback(async (enabled: boolean) => {
    if (!persistentNotificationSupported) throw new Error('当前环境不支持常驻快捷栏');
    if (enabled) {
      const permission = await requestNotificationPermission();
      setNotificationPermission(permission);
      if (permission !== 'granted') throw new Error('系统通知权限未开启');
    }
    try {
      await setPersistentNotificationEnabled(enabled);
      await repository.updatePreferences({ persistentNotificationEnabled: enabled });
    } catch (cause) {
      await setPersistentNotificationEnabled(!enabled).catch((rollbackCause) => writePersistentError('notifications.persistent.rollback.failed', rollbackCause, { enabled: !enabled }));
      throw cause;
    }
    setPreferences(await repository.getPreferences());
    setPersistentNotificationRunning((await getPersistentNotificationStatus()).running);
  }, [repository]);

  const openNotificationSettings = useCallback(() => Linking.openSettings(), []);

  const recordBackupExport = useCallback(async () => {
    await updatePreferences({ lastExportAt: new Date().toISOString(), lastExportPostCount: posts.length, backupReminderShownAt: null });
  }, [posts.length, updatePreferences]);

  const dismissBackupReminder = useCallback(async () => {
    await updatePreferences({ backupReminderShownAt: new Date().toISOString() });
  }, [updatePreferences]);

  const restoreBackupSnapshot = useCallback(async (snapshot: BackupSnapshot) => {
    const oldMedia = media;
    const oldPeople = people;
    const oldPosts = posts;
    const oldPreferences = preferences;
    const profileCollectionRequestIds = await repository.listProfileCollectionRequestIds().catch(() => []);
    await cancelBirthdayNotifications(repository, expoBirthdayNotificationAdapter);
    await cancelMemoryNotifications(repository, expoMemoryNotificationAdapter);
    try {
      await repository.replaceFromBackup(snapshot);
    } catch (cause) {
      writePersistentError('backup.restore.database.failed', cause, { posts: snapshot.posts.length, people: snapshot.people.length, media: snapshot.media.length });
      void syncBirthdayNotifications(oldPeople, oldPreferences).catch((syncCause) => writePersistentError('notifications.birthday.restore-rollback.failed', syncCause));
      void syncMemoryNotifications(oldPosts, oldPreferences).catch((syncCause) => writePersistentError('notifications.memory.restore-rollback.failed', syncCause));
      throw cause;
    }
    await deleteProfileCollectionPrivateKeys(profileCollectionRequestIds);
    const [checkIn, storedCheckIns, storedLedgerTransactions, storedPosts, storedPeople, storedPersonRelationshipNodes, storedPersonRelationships, storedPersonEvents, storedMedia, memory, storedPreferences, storedTags, storedTagGroups, storedTagSystems, storedPersonTags, storedAlbums, storedAlbumMedia, storedPersonBooks, storedMusicTracks, storedMusicCollectionEntries, storedMusicPlaylists, storedMusicPlaylistEntries, storedBookLists, storedBookListEntries, storedBooks, storedBookExcerpts, storedReadingNoteSources] = await Promise.all([
      repository.getCheckIn(today),
      repository.listCheckIns(),
      repository.listLedgerTransactions(),
      repository.listPosts(),
      repository.listPeople(),
      repository.listPersonRelationshipNodes(),
      repository.listPersonRelationships(),
      repository.listPersonEvents(),
      repository.listMedia(),
      repository.getHomeMemory(today),
      repository.getPreferences(),
      repository.listTagDefinitions(),
      repository.listTagGroups(),
      repository.listTagSystemSettings(),
      repository.listPersonTagAssignments(),
      repository.listAlbums(),
      repository.listAlbumMedia(),
      repository.listPersonBooks(),
      repository.listMusicTracks(),
      repository.listMusicCollectionEntries(),
      repository.listMusicPlaylists(),
      repository.listMusicPlaylistEntries(),
      repository.listBookLists(),
      repository.listBookListEntries(),
      repository.listBooks(),
      repository.listBookExcerpts(),
      repository.listReadingNoteSources(),
    ]);
    setTodayCheckIn(checkIn);
    setCheckIns(storedCheckIns);
    setLedgerTransactions(storedLedgerTransactions);
    setPosts(storedPosts);
    setPeople(storedPeople);
    setPersonRelationshipNodes(storedPersonRelationshipNodes);
    setPersonRelationships(storedPersonRelationships);
    setPersonEvents(storedPersonEvents);
    setMedia(storedMedia);
    setHomeMemory(memory);
    setPreferences(storedPreferences);
    setTagDefinitions(storedTags);
    setTagGroups(storedTagGroups);
    setTagSystemSettings(storedTagSystems);
    setPersonTagsState(storedPersonTags);
    setAlbums(storedAlbums);
    setAlbumMedia(storedAlbumMedia);
    setPersonBooksState(storedPersonBooks);
    setMusicTracks(storedMusicTracks);
    setMusicCollectionEntries(storedMusicCollectionEntries);
    setMusicPlaylists(storedMusicPlaylists);
    setMusicPlaylistEntries(storedMusicPlaylistEntries);
    setBookLists(storedBookLists);
    setBookListEntries(storedBookListEntries);
    setBooks(storedBooks);
    setBookExcerpts(storedBookExcerpts);
    setReadingNoteSources(storedReadingNoteSources);
    if (memory) void repository.markMemoryShown(memory).catch((cause) => writePersistentError('memory.mark-shown.failed', cause, { postId: memory.post.id }));
    void syncBirthdayNotifications(storedPeople, storedPreferences).catch((cause) => writePersistentError('notifications.birthday.sync.background-failed', cause));
    void syncMemoryNotifications(storedPosts, storedPreferences).catch((cause) => writePersistentError('notifications.memory.sync.background-failed', cause));

    const restoredPaths = new Set(storedMedia.map((item) => item.localPath));
    for (const item of oldMedia) {
      if (restoredPaths.has(item.localPath)) continue;
      try {
        const file = new File(item.localPath);
        if (file.exists) file.delete();
      } catch (cause) {
        writePersistentError('backup.restore.old-media.cleanup.failed', cause, { localPath: item.localPath });
        // 数据已经成功恢复；旧的孤立文件可在后续维护时再次清理。
      }
    }
  }, [media, people, posts, preferences, repository, syncBirthdayNotifications, syncMemoryNotifications, today]);

  const deleteAllLocalData = useCallback(async () => {
    const storedMedia = media;
    const profileCollectionRequestIds = await repository.listProfileCollectionRequestIds();
    const aiProviderIds = await repository.listAiProviders().then((items) => items.map((item) => item.id)).catch(() => []);
    await cancelBirthdayNotifications(repository, expoBirthdayNotificationAdapter);
    await cancelMemoryNotifications(repository, expoMemoryNotificationAdapter);
    await setPersistentNotificationEnabled(false).catch((cause) => writePersistentError('notifications.persistent.disable.failed', cause));
    setPersistentNotificationRunning(false);
    const failures: unknown[] = [];
    let vaultDeleted = false;
    try {
      await deletePasswordVaultStorage();
      await deleteProfileCollectionPrivateKeys(profileCollectionRequestIds);
      vaultDeleted = true;
    } catch (cause) {
      failures.push(cause);
    }
    let dataDeleted = false;
    try {
      await repository.deleteAllData();
      dataDeleted = true;
    } catch (cause) {
      failures.push(cause);
    }
    if (!dataDeleted) throw new Error(vaultDeleted ? '密码本已删除，但记录数据删除失败，请重试' : '密码本和记录数据删除失败，请重试');
    try {
      const lanDir = new Directory(Paths.document, 'lan-received');
      if (lanDir.exists) lanDir.delete();
    } catch (cause) {
      writePersistentError('lan.received.delete-all.failed', cause);
    }
    await deleteAiKeys(aiProviderIds).catch((cause) => writePersistentError('ai.keys.delete-all.failed', cause));
    setTodayCheckIn(null);
    setCheckIns([]);
    setLedgerTransactions([]);
    setPosts([]);
    setPeople([]);
    setPersonRelationships([]);
    setPersonEvents([]);
    setPersonRelationshipNodes(await repository.listPersonRelationshipNodes());
    setMedia([]);
    setMusicTracks([]);
    setMusicCollectionEntries([]);
    setMusicPlaylists([]);
    setMusicPlaylistEntries([]);
    setBookLists([]);
    setBookListEntries([]);
    setBooks([]);
    setBookExcerpts([]);
    setReadingNoteSources([]);
    setPersonBooksState([]);
    setTagDefinitions([]);
    setTagGroups([]);
    setTagSystemSettings([]);
    setPersonTagsState([]);
    setAlbums([]);
    setAlbumMedia([]);
    setHomeMemory(null);
    setPreferences(DEFAULT_PREFERENCES);
    for (const item of storedMedia) {
      try {
        const file = new File(item.localPath);
        if (file.exists) file.delete();
      } catch {
        // 数据记录已经清除；无法访问的孤立文件不再被应用引用。
      }
    }
    try {
      for (const item of Paths.cache.list()) {
        if (item instanceof Directory && item.name === 'voice-input-models') item.delete();
        else if (item instanceof File && item.name.startsWith('still-alive-') && item.name.endsWith('.zip')) item.delete();
      }
      for (const item of Paths.document.list()) {
        if (item instanceof Directory && (item.name === 'media' || item.name === 'people' || item.name === 'self' || item.name === 'voice-input-models' || item.name.startsWith('media-restored-'))) item.delete();
      }
    } catch {
      // 已删除数据库引用；系统暂时占用的缓存目录可由系统后续回收。
    }
    if (failures.length) throw new Error('记录数据已删除，但密码本清理失败，请重试删除全部本地数据');
  }, [media, repository]);

  const shouldShowBackupReminder = useMemo(() => {
    if (posts.length < 7) return false;
    if (!preferences.lastExportAt) return !preferences.backupReminderShownAt;
    if (preferences.backupReminderShownAt && preferences.backupReminderShownAt > preferences.lastExportAt) return false;
    const olderThanThirtyDays = Date.now() - new Date(preferences.lastExportAt).getTime() > 30 * 24 * 60 * 60 * 1000;
    return olderThanThirtyDays && posts.length > preferences.lastExportPostCount;
  }, [posts.length, preferences]);

  const value = useMemo<AppStateValue>(() => ({
    today,
    todayCheckIn,
    checkIns,
    ledgerTransactions,
    posts,
    people,
    personRelationships,
    personEvents,
    personRelationshipNodes,
    media,
    tagDefinitions,
    tagGroups,
    tagSystemSettings,
    personTags,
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
    homeMemory,
    refreshHomeMemory,
    preferences,
    notificationPermission,
    persistentNotificationRunning,
    persistentNotificationSupported,
    shouldShowBackupReminder,
    ready,
    error,
    checkInToday,
    updateCheckInCity,
    createLedgerTransaction,
    updateLedgerTransaction,
    deleteLedgerTransaction,
    savePost,
    savePostComment,
    updatePost,
    setPostPinned,
    setPostLiked,
    deletePost,
    getPersonIdsByPost,
    getPostsByPerson,
    saveMedia,
    replaceMedia,
    discardMedia,
    createPerson,
    updatePerson,
    savePersonEvent,
    deletePersonEvent,
    mergePersons,
    deletePerson,
    createPersonRelationshipNode,
    deletePersonRelationshipNode,
    bindPersonRelationshipNode,
    savePersonRelationship,
    deletePersonRelationship,
    setPersonMemoryEnabled,
    setPersonBooks,
    createTag,
    renameTag,
    deleteTag,
    createTagGroup,
    renameTagGroup,
    deleteTagGroup,
    countPeopleByTag,
    updateTagSystems,
    createAlbum,
    updateAlbum,
    deleteAlbum,
    addPhotoToAlbum,
    reorderAlbumPhotos,
    removePhotoFromAlbum,
    saveDraft,
    loadDraft,
    createBackupSnapshot,
    restoreBackupSnapshot,
    updatePreferences,
    setBirthdayNotificationsEnabled,
    retryBirthdayNotifications,
    setMemoryNotificationsEnabled,
    retryMemoryNotifications,
    setPersistentNotificationsEnabled,
    openNotificationSettings,
    recordBackupExport,
    dismissBackupReminder,
    deleteAllLocalData,
    createProfileCollectionRequest,
    getProfileCollectionRequest,
    listProfileCollectionRequests,
    deleteProfileCollectionRequest,
    applyProfileCollectionImport,
    importMusicTrack,
    createMusicTrack,
    updateMusicTrack,
    incrementMusicTrackPlayCount,
    setMusicTrackCover,
    deleteMusicTrack,
    addMusicCollectionEntry,
    removeMusicCollectionEntry,
    createMusicPlaylist,
    renameMusicPlaylist,
    setMusicPlaylistCover,
    deleteMusicPlaylist,
    addMusicTracksToPlaylist,
    removeMusicTrackFromPlaylist,
    createBookList,
    renameBookList,
    deleteBookList,
    addBooksToList,
    removeBookFromList,
    createBook,
    updateBook,
    deleteBook,
    createBookExcerpt,
    updateBookExcerpt,
    deleteBookExcerpt,
    getReadingNoteSource,
    saveReadingNoteSource,
    deleteReadingNoteSource,
  }), [addBooksToList, addMusicCollectionEntry, addMusicTracksToPlaylist, addPhotoToAlbum, albumMedia, albums, applyProfileCollectionImport, bindPersonRelationshipNode, bookExcerpts, bookListEntries, bookLists, books, checkInToday, checkIns, countPeopleByTag, createAlbum, createBackupSnapshot, createBook, createBookExcerpt, createBookList, createLedgerTransaction, createMusicPlaylist, createMusicTrack, createPerson, createPersonRelationshipNode, createProfileCollectionRequest, createTag, createTagGroup, deleteAlbum, deleteAllLocalData, deleteBook, deleteBookExcerpt, deleteBookList, deleteLedgerTransaction, deleteMusicPlaylist, deleteMusicTrack, deletePerson, deletePersonEvent, deletePersonRelationship, deletePersonRelationshipNode, deletePost, deleteProfileCollectionRequest, deleteReadingNoteSource, deleteTag, deleteTagGroup, discardMedia, dismissBackupReminder, error, getPersonIdsByPost, getPostsByPerson, getProfileCollectionRequest, listProfileCollectionRequests, getReadingNoteSource, homeMemory, refreshHomeMemory, importMusicTrack, incrementMusicTrackPlayCount, ledgerTransactions, loadDraft, media, mergePersons, musicCollectionEntries, musicPlaylistEntries, musicPlaylists, musicTracks, notificationPermission, openNotificationSettings, people, personBooks, personEvents, personRelationshipNodes, personRelationships, persistentNotificationRunning, personTags, posts, preferences, readingNoteSources, ready, recordBackupExport, removeBookFromList, removeMusicCollectionEntry, removeMusicTrackFromPlaylist, removePhotoFromAlbum, renameBookList, renameMusicPlaylist, renameTag, renameTagGroup, reorderAlbumPhotos, replaceMedia, restoreBackupSnapshot, retryBirthdayNotifications, retryMemoryNotifications, saveDraft, saveMedia, savePersonEvent, savePersonRelationship, savePost, savePostComment, saveReadingNoteSource, setBirthdayNotificationsEnabled, setMemoryNotificationsEnabled, setMusicPlaylistCover, setMusicTrackCover, setPersistentNotificationsEnabled, setPersonBooks, setPersonMemoryEnabled, setPostLiked, setPostPinned, shouldShowBackupReminder, tagDefinitions, tagGroups, tagSystemSettings, today, todayCheckIn, updateAlbum, updateBook, updateBookExcerpt, updateCheckInCity, updateLedgerTransaction, updateMusicTrack, updatePerson, updatePreferences, updateTagSystems]);

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

function validateLedgerTransaction(transaction: LedgerTransaction): void {
  if (!transaction.id || !['expense', 'income'].includes(transaction.type)) throw new Error('账单类型无效');
  if (!Number.isSafeInteger(transaction.amountCents) || transaction.amountCents <= 0) throw new Error('金额必须大于 0');
  if (!transaction.category.trim() || transaction.category.length > 40) throw new Error('账单分类无效');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transaction.dayKey)) throw new Error('账单日期无效');
  if (transaction.note !== null && transaction.note.length > 200) throw new Error('备注不能超过 200 字');
}

function deriveImplicitParentRelationships(relationships: PersonRelationship[]): PersonRelationship[] {
  const existingPairs = new Set(relationships.map((relationship) => relationshipPairKey(relationship.sourceNodeId, relationship.targetNodeId)));
  const parentChildPairs = relationships.flatMap((relationship) => relationship.kind === 'parent'
    ? [{ parentId: relationship.targetNodeId, childId: relationship.sourceNodeId }]
    : relationship.kind === 'child'
      ? [{ parentId: relationship.sourceNodeId, childId: relationship.targetNodeId }]
      : []);
  const result: PersonRelationship[] = [];
  for (const partnerRelationship of relationships.filter((relationship) => relationship.kind === 'partner')) {
    for (const { childId, parentId } of parentChildPairs) {
      const partnerId = partnerRelationship.sourceNodeId === parentId
        ? partnerRelationship.targetNodeId
        : partnerRelationship.targetNodeId === parentId
          ? partnerRelationship.sourceNodeId
          : null;
      if (!partnerId || partnerId === childId) continue;
      const pairKey = relationshipPairKey(childId, partnerId);
      if (existingPairs.has(pairKey)) continue;
      const now = new Date().toISOString();
      result.push({
        id: `relationship_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
        sourceNodeId: childId,
        targetNodeId: partnerId,
        kind: 'parent',
        createdAt: now,
        updatedAt: now,
      });
      existingPairs.add(pairKey);
    }
  }
  return result;
}

function relationshipPairKey(leftNodeId: string, rightNodeId: string): string {
  return [leftNodeId, rightNodeId].sort().join(':');
}

function millisecondsUntilNextLocalDay(timestamp: number): number {
  const now = new Date(timestamp);
  const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
  return Math.max(1000, nextDay.getTime() - timestamp);
}

export function useAppState(): AppStateValue {
  const value = useContext(AppStateContext);
  if (!value) throw new Error('useAppState must be used inside AppStateProvider');
  return value;
}
