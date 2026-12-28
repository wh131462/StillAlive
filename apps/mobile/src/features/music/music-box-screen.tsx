import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { feedback } from '../../shared/feedback';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { Media, MusicPlaylist, MusicQuality, MusicTrack } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';
import { inferMusicQuality, readAudioFileMetadata } from '../../infrastructure/files/audio-file-metadata';
import type { AudioFileFormat, AudioFileMetadata } from '../../infrastructure/files/audio-file-metadata';
import { readEmbeddedMusicMetadata } from '../../infrastructure/files/music-cover-metadata';
import { pickLocalAudioAssetsWithFailures } from '../../infrastructure/files/local-assets';
import { persistPickedImage } from '../../infrastructure/files/local-media';
import { pickMediaFromLibrary } from '../../infrastructure/platform/media-picker';
import { useMusicPlayer } from './music-player-state';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction, ToolPageOverview } from '../../shared/components/tool-page-header';
import { orderMusicTracksByCollectionEntries } from './music-library';
import { MusicCover } from './music-cover';
import { MusicPlayCount } from './music-play-count';
import { saveMusicCopy } from './music-downloads';
import { reportMusicImportFailure, reportMusicImportFailures, type MusicImportFailure } from './music-import-coordinator';
import { QUALITY_OPTIONS, MusicQualityBadge } from './music-quality';
import { MusicPlaylistDetail } from './music-playlist-screen';

type MusicBoxListItem = { kind: 'search' } | { kind: 'track'; track: MusicTrack };

export default function MusicBoxScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const desktop = isDesktopShell();
  const { addMusicTracksToPlaylist, createMusicPlaylist, deleteMusicTrack, discardMedia, importMusicTrack, media, musicCollectionEntries, musicPlaylistEntries, musicPlaylists, musicTracks, removeMusicCollectionEntry, setMusicTrackCover, updateMusicTrack } = useAppState();
  const player = useMusicPlayer();
  const [search, setSearch] = useState('');
  const [actionTrack, setActionTrack] = useState<MusicTrack | null>(null);
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<MusicTrack | null>(null);
  const [editingTrack, setEditingTrack] = useState<MusicTrack | null>(null);
  const [infoTrack, setInfoTrack] = useState<MusicTrack | null>(null);
  const [audioMetadata, setAudioMetadata] = useState<AudioFileMetadata | null>(null);
  const [loadingMetadata, setLoadingMetadata] = useState(false);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingArtist, setEditingArtist] = useState('');
  const [editingAlbum, setEditingAlbum] = useState('');
  const [editingDurationMs, setEditingDurationMs] = useState<number | null>(null);
  const [editingQuality, setEditingQuality] = useState<MusicQuality | null>(null);
  const [pendingMetadataCover, setPendingMetadataCover] = useState<Media | null>(null);
  const [readingEditMetadata, setReadingEditMetadata] = useState(false);
  const [editMetadataStatus, setEditMetadataStatus] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [createPlaylistVisible, setCreatePlaylistVisible] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [showNowPlayingJump, setShowNowPlayingJump] = useState(false);
  const [pendingNowPlayingJump, setPendingNowPlayingJump] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(new Set());
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [hiddenBatchTrackIds, setHiddenBatchTrackIds] = useState<Set<string>>(new Set());
  const [desktopPlaylistId, setDesktopPlaylistId] = useState<string | null>(null);
  useEffect(() => {
    if (!desktopPlaylistId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      setDesktopPlaylistId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktopPlaylistId]);
  const importingRef = useRef(false);
  const openingPlayerRef = useRef(false);
  const listRef = useRef<FlatList<MusicBoxListItem>>(null);
  const metadataRequestRef = useRef(0);
  const editMetadataRequestRef = useRef(0);
  const pendingMetadataCoverRef = useRef<Media | null>(null);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const discardMediaRef = useRef(discardMedia);
  discardMediaRef.current = discardMedia;

  useFocusEffect(useCallback(() => {
    openingPlayerRef.current = false;
  }, []));

  useEffect(() => () => {
    editMetadataRequestRef.current += 1;
    const cover = pendingMetadataCoverRef.current;
    pendingMetadataCoverRef.current = null;
    if (cover) void discardMediaRef.current(cover).catch(() => undefined);
    if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
  }, []);
  const selfTracks = useMemo(() => orderMusicTracksByCollectionEntries(musicTracks, musicCollectionEntries.filter((entry) => entry.targetType === 'self')), [musicCollectionEntries, musicTracks]);
  const displayTracks = useMemo(() => selfTracks.filter((track) => !hiddenBatchTrackIds.has(track.id)), [hiddenBatchTrackIds, selfTracks]);
  const visibleTracks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return displayTracks;
    return displayTracks.filter((track) => `${track.title} ${track.artist ?? ''} ${track.album ?? ''}`.toLocaleLowerCase().includes(query));
  }, [displayTracks, search]);
  const listItems = useMemo<MusicBoxListItem[]>(() => [
    { kind: 'search' },
    ...visibleTracks.map((track) => ({ kind: 'track' as const, track })),
  ], [visibleTracks]);
  const miniPlayerClearance = Math.max(84, insets.bottom + spacing.md) + 44 + spacing.md;
  const listBottomPadding = Math.max(player.currentTrack ? miniPlayerClearance : 0, batchMode ? 92 + insets.bottom : 0);

  useEffect(() => {
    if (!pendingNowPlayingJump || !player.currentTrack) return;
    const index = visibleTracks.findIndex((track) => track.id === player.currentTrack?.id);
    if (index < 0) return;
    requestAnimationFrame(() => listRef.current?.scrollToIndex({ animated: true, index: index + 1, viewPosition: 0.45 }));
    setPendingNowPlayingJump(false);
    setShowNowPlayingJump(false);
  }, [pendingNowPlayingJump, player.currentTrack, visibleTracks]);

  const importMusic = async () => {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const picked = await pickLocalAudioAssetsWithFailures();
      const failures: MusicImportFailure[] = picked.failures.map(({ cause, name }) => ({ cause, sourceName: name }));
      let importedCount = 0;
      for (const asset of picked.assets) {
        try {
          await importMusicTrack(asset);
          importedCount += 1;
        } catch (cause) {
          failures.push({ cause, sourceName: asset.originalName });
          await discardMedia(asset).catch(() => undefined);
        }
      }
      if (failures.length) {
        const failure = reportMusicImportFailures(failures, { importedCount });
        feedback.alert(failure.title, failure.message);
      }
    } catch (cause) {
      const failure = reportMusicImportFailure(cause);
      feedback.alert(failure.title, failure.message);
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const edit = (track: MusicTrack) => {
    editMetadataRequestRef.current += 1;
    const previousCover = pendingMetadataCoverRef.current;
    pendingMetadataCoverRef.current = null;
    if (previousCover) void discardMedia(previousCover).catch(() => undefined);
    setActionTrack(null);
    setEditingTitle(track.title);
    setEditingArtist(track.artist ?? '');
    setEditingAlbum(track.album ?? '');
    setEditingDurationMs(track.durationMs);
    setEditingQuality(track.quality);
    setPendingMetadataCover(null);
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
    setEditingTrack(track);
  };

  const closeEditor = () => {
    editMetadataRequestRef.current += 1;
    const cover = pendingMetadataCoverRef.current;
    pendingMetadataCoverRef.current = null;
    if (cover) void discardMedia(cover).catch(() => undefined);
    setPendingMetadataCover(null);
    setReadingEditMetadata(false);
    setEditMetadataStatus(null);
    setEditingTrack(null);
  };

  const readTrackMetadata = async () => {
    if (!editingTrack || readingEditMetadata) return;
    const source = media.find((item) => item.id === editingTrack.mediaId);
    if (!source) {
      feedback.alert('无法读取元数据', '找不到歌曲原始文件，请重新导入后再试。');
      return;
    }
    const requestId = ++editMetadataRequestRef.current;
    const previousCover = pendingMetadataCoverRef.current;
    pendingMetadataCoverRef.current = null;
    setPendingMetadataCover(null);
    setReadingEditMetadata(true);
    setEditMetadataStatus(null);
    if (previousCover) await discardMedia(previousCover).catch(() => undefined);
    if (editMetadataRequestRef.current !== requestId) return;
    let extractedCover: Media | null = null;
    try {
      const embedded = await readEmbeddedMusicMetadata(source);
      extractedCover = embedded.cover;
      const fileMetadata = await readAudioFileMetadata(source.localPath).catch(() => null);
      if (editMetadataRequestRef.current !== requestId) {
        if (extractedCover) await discardMedia(extractedCover).catch(() => undefined);
        return;
      }
      if (embedded.title) setEditingTitle(embedded.title);
      if (embedded.artist) setEditingArtist(embedded.artist);
      if (embedded.album) setEditingAlbum(embedded.album);
      if (fileMetadata?.durationMs !== null && fileMetadata?.durationMs !== undefined) setEditingDurationMs(fileMetadata.durationMs);
      const inferredQuality = fileMetadata ? inferMusicQuality(fileMetadata.format, fileMetadata.bitrateKbps) : null;
      if (inferredQuality) setEditingQuality(inferredQuality);
      if (extractedCover) {
        pendingMetadataCoverRef.current = extractedCover;
        setPendingMetadataCover(extractedCover);
        extractedCover = null;
      }
      const fields = [
        embedded.title ? '标题' : null,
        embedded.artist ? '艺术家' : null,
        embedded.album ? '专辑' : null,
        fileMetadata?.durationMs ? '时长' : null,
        inferredQuality ? '音质' : null,
        pendingMetadataCoverRef.current ? '封面' : null,
      ].filter((item): item is string => Boolean(item));
      if (!fields.length) {
        feedback.alert('未读取到元数据', '文件中没有可用于校正的歌曲信息，当前内容已保留。');
      } else {
        setEditMetadataStatus(`已读取${fields.join('、')}，保存后生效。`);
      }
    } catch (cause) {
      if (extractedCover) await discardMedia(extractedCover).catch(() => undefined);
      if (editMetadataRequestRef.current === requestId) feedback.alert('元数据读取失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      if (editMetadataRequestRef.current === requestId) setReadingEditMetadata(false);
    }
  };

  const saveEdit = async () => {
    const title = editingTitle.trim();
    if (!editingTrack || !title || readingEditMetadata) return;
    try {
      await updateMusicTrack({ ...editingTrack, title, artist: editingArtist.trim() || null, album: editingAlbum.trim() || null, durationMs: editingDurationMs, quality: editingQuality, updatedAt: new Date().toISOString() }, pendingMetadataCover ?? undefined);
      pendingMetadataCoverRef.current = null;
      setPendingMetadataCover(null);
      setEditingTrack(null);
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const closeTrackInfo = () => {
    metadataRequestRef.current += 1;
    setInfoTrack(null);
    setAudioMetadata(null);
    setLoadingMetadata(false);
  };

  const showTrackInfo = (track: MusicTrack) => {
    const requestId = ++metadataRequestRef.current;
    const sourceMedia = media.find((item) => item.id === track.mediaId);
    setActionTrack(null);
    setInfoTrack(track);
    setAudioMetadata(null);
    setLoadingMetadata(Boolean(sourceMedia));
    if (!sourceMedia) return;
    void readAudioFileMetadata(sourceMedia.localPath)
      .then((result) => {
        if (metadataRequestRef.current === requestId) setAudioMetadata(result);
      })
      .catch(() => undefined)
      .finally(() => {
        if (metadataRequestRef.current === requestId) setLoadingMetadata(false);
      });
  };

  const chooseTrackCover = async (track: MusicTrack) => {
    setActionTrack(null);
    const result = await pickMediaFromLibrary({ allowsEditing: true, aspect: [1, 1], mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    const item = await persistPickedImage(result.assets[0]);
    try {
      await setMusicTrackCover(track.id, item);
    } catch (cause) {
      await discardMedia(item).catch(() => undefined);
      feedback.alert('封面保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const resetTrackCover = async (track: MusicTrack) => {
    setActionTrack(null);
    try {
      await setMusicTrackCover(track.id, null);
    } catch (cause) {
      feedback.alert('封面保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const showTrackCoverActions = (track: MusicTrack) => {
    setActionTrack(null);
    feedback.alert('歌曲封面', undefined, [
      { text: '更换封面', onPress: () => void chooseTrackCover(track) },
      ...(track.coverMediaId ? [{ text: '恢复默认封面', style: 'destructive' as const, onPress: () => void resetTrackCover(track) }] : []),
      { text: '取消', style: 'cancel' },
    ]);
  };

  const downloadTrack = async (track: MusicTrack) => {
    setActionTrack(null);
    const sourceMedia = media.find((item) => item.id === track.mediaId);
    if (!sourceMedia) {
      feedback.alert('下载失败', '找不到歌曲文件，请重新导入后再试。');
      return;
    }
    try {
      const result = await saveMusicCopy(sourceMedia, track.title);
      if (result) feedback.alert('下载完成', `已另存为“${result.fileName}”。`);
    } catch (cause) {
      feedback.alert('下载失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const removeFromBox = (track: MusicTrack) => {
    setActionTrack(null);
    feedback.alert('移出音乐盒？', '人物收藏不会受到影响；若没有人物收藏，本地文件和歌单记录也会一并删除。', [
      { text: '取消', style: 'cancel' },
      { text: '移出', style: 'destructive', onPress: () => void removeMusicCollectionEntry(track.id, 'self', null) },
    ]);
  };

  const deleteEverywhere = (track: MusicTrack) => {
    setActionTrack(null);
    feedback.alert('永久删除曲目？', '本地文件、全部人物收藏和歌单记录都会被删除，此操作不可撤销。', [
      { text: '取消', style: 'cancel' },
      { text: '永久删除', style: 'destructive', onPress: () => void deleteMusicTrack(track.id) },
    ]);
  };

  const playTrack = (track: MusicTrack) => {
    if (player.currentTrack?.id === track.id) {
      if (!player.playing) player.toggle();
    } else {
      void player.playTrack(track.id, visibleTracks.map((item) => item.id), 'self');
    }
    if (openingPlayerRef.current) return;
    openingPlayerRef.current = true;
    router.push('/music-player' as never);
  };

  const playAll = () => {
    const first = visibleTracks[0];
    if (!first) return;
    void player.setMode('list').then(() => player.playTrack(first.id, visibleTracks.map((track) => track.id), 'self'));
  };

  const shuffleAll = () => {
    if (!visibleTracks.length) return;
    const shuffled = [...visibleTracks];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const target = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
    }
    void player.setMode('shuffle').then(() => player.playTrack(shuffled[0].id, shuffled.map((track) => track.id), 'self'));
  };

  const toggleBatchMode = () => {
    setBatchMode((current) => !current);
    setSelectedTrackIds(new Set());
  };

  const toggleTrackSelection = (trackId: string) => {
    setSelectedTrackIds((current) => {
      const next = new Set(current);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const selectAllVisibleTracks = () => {
    setSelectedTrackIds((current) => current.size === visibleTracks.length ? new Set() : new Set(visibleTracks.map((track) => track.id)));
  };

  const batchReadMetadata = async () => {
    const tracks = visibleTracks.filter((track) => selectedTrackIds.has(track.id));
    if (!tracks.length || batchProcessing) return;
    setBatchProcessing(true);
    let updatedCount = 0;
    const failures: string[] = [];
    try {
      for (const track of tracks) {
        const source = media.find((item) => item.id === track.mediaId);
        if (!source) {
          failures.push(track.title);
          continue;
        }
        try {
          const embedded = await readEmbeddedMusicMetadata(source);
          const fileMetadata = await readAudioFileMetadata(source.localPath).catch(() => null);
          await updateMusicTrack({
            ...track,
            title: embedded.title || track.title,
            artist: embedded.artist || track.artist,
            album: embedded.album || track.album,
            durationMs: fileMetadata?.durationMs ?? track.durationMs,
            quality: fileMetadata ? inferMusicQuality(fileMetadata.format, fileMetadata.bitrateKbps) ?? track.quality : track.quality,
            updatedAt: new Date().toISOString(),
          }, embedded.cover ?? undefined);
          updatedCount += 1;
        } catch {
          failures.push(track.title);
        }
      }
      setBatchMode(false);
      setSelectedTrackIds(new Set());
      if (failures.length) {
        feedback.alert('批量处理完成', `已更新 ${updatedCount} 首，${failures.length} 首失败：\n${failures.map((title, index) => `${index + 1}. ${title}`).join('\n')}`);
      } else {
        feedback.alert('批量处理完成', `已更新 ${updatedCount} 首歌曲的文件元数据。`);
      }
    } finally {
      setBatchProcessing(false);
    }
  };

  const batchDelete = async () => {
    const tracks = visibleTracks.filter((track) => selectedTrackIds.has(track.id));
    if (!tracks.length || batchProcessing) return;
    const deletingIds = new Set(tracks.map((track) => track.id));
    setHiddenBatchTrackIds((current) => new Set([...current, ...deletingIds]));
    setBatchMode(false);
    setSelectedTrackIds(new Set());
    setBatchProcessing(true);
    let deletedCount = 0;
    const failures: string[] = [];
    try {
      for (const track of tracks) {
        try {
          await deleteMusicTrack(track.id);
          deletedCount += 1;
        } catch {
          failures.push(track.title);
        }
      }
      setHiddenBatchTrackIds((current) => {
        const next = new Set(current);
        for (const trackId of deletingIds) next.delete(trackId);
        return next;
      });
      if (failures.length) {
        feedback.alert('批量删除完成', `已删除 ${deletedCount} 首，${failures.length} 首失败：\n${failures.map((title, index) => `${index + 1}. ${title}`).join('\n')}`);
      } else {
        feedback.alert('批量删除完成', `已永久删除 ${deletedCount} 首歌曲。`);
      }
    } finally {
      setBatchProcessing(false);
    }
  };

  const confirmBatchDelete = () => {
    const count = selectedTrackIds.size;
    if (!count || batchProcessing) return;
    feedback.alert('永久删除所选歌曲？', `将删除 ${count} 首歌曲的本地文件、人物收藏和歌单记录，此操作不可撤销。`, [
      { text: '取消', style: 'cancel' },
      { text: '永久删除', style: 'destructive', onPress: () => void batchDelete() },
    ]);
  };

  const createPlaylist = async () => {
    if (!playlistName.trim()) return;
    try {
      const playlist = await createMusicPlaylist(playlistName);
      setPlaylistName('');
      setCreatePlaylistVisible(false);
      if (desktop) setDesktopPlaylistId(playlist.id);
    } catch (cause) {
      feedback.alert('创建失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const createPlaylistWithTrack = (track: MusicTrack) => {
    setActionTrack(null);
    setPlaylistPickerTrack(null);
    feedback.prompt('新建歌单', '输入歌单名称。', (value) => {
      const name = value.trim();
      if (!name) return;
      void createMusicPlaylist(name).then(async (playlist) => {
        await addMusicTracksToPlaylist(playlist.id, [track.id]);
        feedback.alert('已添加到歌单', `已将“${track.title}”添加到“${playlist.name}”。`);
      }).catch((cause: unknown) => feedback.alert('添加失败', cause instanceof Error ? cause.message : '请稍后重试。'));
    });
  };

  const addTrackToPlaylist = (track: MusicTrack) => {
    setActionTrack(null);
    setPlaylistPickerTrack(track);
  };

  const addTrackToExistingPlaylist = async (playlist: MusicPlaylist) => {
    if (!playlistPickerTrack) return;
    try {
      await addMusicTracksToPlaylist(playlist.id, [playlistPickerTrack.id]);
      setPlaylistPickerTrack(null);
    } catch (cause) {
      feedback.alert('添加失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const handleListScroll = (offsetY: number) => {
    if (!player.currentTrack || offsetY < 180) {
      setShowNowPlayingJump(false);
      return;
    }
    setShowNowPlayingJump(true);
    if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = setTimeout(() => setShowNowPlayingJump(false), 2_800);
  };

  const jumpToNowPlaying = () => {
    if (!player.currentTrack) return;
    const index = visibleTracks.findIndex((track) => track.id === player.currentTrack?.id);
    if (index >= 0) {
      listRef.current?.scrollToIndex({ animated: true, index: index + 1, viewPosition: 0.45 });
      setShowNowPlayingJump(false);
      return;
    }
    setPendingNowPlayingJump(true);
    setSearch('');
  };

  const openPlaylist = (playlist: MusicPlaylist) => {
    if (desktop) {
      setDesktopPlaylistId(playlist.id);
      return;
    }
    router.push({ pathname: '/music-playlist', params: { id: playlist.id } } as never);
  };

  const desktopPlaylist = desktopPlaylistId ? musicPlaylists.find((playlist) => playlist.id === desktopPlaylistId) ?? null : null;

  return (
    <SafeAreaView style={styles.safe}>
      <ToolPageHeader
        onBack={() => router.back()}
        right={desktop ? (
          <View style={styles.headerActions}>
            <ToolPageHeaderTextAction accessibilityLabel={importing ? '正在导入音乐' : '导入音乐'} disabled={importing} label={importing ? '正在导入…' : '导入音乐'} onPress={() => void importMusic()} />
          </View>
        ) : <ToolPageHeaderAction accessibilityLabel={importing ? '正在导入音乐' : '导入音乐'} disabled={importing} onPress={() => void importMusic()}>{importing ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.life} type="hierarchical" />}</ToolPageHeaderAction>}
        title="音乐"
      />

      {desktop ? (
        <View style={styles.desktopFrame}>
          <View style={styles.desktopRail}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: !desktopPlaylist }} onPress={() => setDesktopPlaylistId(null)} style={({ pressed }) => [styles.desktopRailItem, !desktopPlaylist && styles.desktopRailItemActive, pressed && styles.pressed]}>
              <View style={styles.desktopRailIcon}><SymbolView name={{ android: 'graphic_eq', ios: 'music.note.list', web: 'graphic_eq' }} size={17} tintColor={!desktopPlaylist ? colors.life : colors.inkFaint} type="hierarchical" /></View>
              <Text style={!desktopPlaylist ? styles.desktopRailLabel : styles.desktopRailLabelMuted}>全部歌曲</Text>
              <Text style={styles.desktopRailCount}>{displayTracks.length}</Text>
            </Pressable>
            <View style={styles.desktopRailHead}>
              <Text style={styles.desktopRailCap}>歌单</Text>
              <Pressable accessibilityLabel="创建歌单" accessibilityRole="button" onPress={() => setCreatePlaylistVisible(true)} style={({ pressed }) => [styles.desktopRailAdd, pressed && styles.pressed]}>
                <SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={17} tintColor={colors.life} type="hierarchical" />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.desktopRailList} showsVerticalScrollIndicator={false} style={styles.desktopRailScroll}>
              {musicPlaylists.length ? musicPlaylists.map((playlist) => {
                const trackCount = musicPlaylistEntries.filter((entry) => entry.playlistId === playlist.id).length;
                return <Pressable accessibilityRole="button" accessibilityState={{ selected: desktopPlaylistId === playlist.id }} key={playlist.id} onPress={() => openPlaylist(playlist)} style={({ pressed }) => [styles.desktopRailPlaylist, desktopPlaylistId === playlist.id && styles.desktopRailPlaylistActive, pressed && styles.pressed]}>
                  <MusicCover media={media.find((item) => item.id === playlist.coverMediaId)} size={34} style={styles.desktopRailCover} />
                  <View style={styles.desktopRailPlaylistCopy}><Text numberOfLines={1} style={styles.desktopRailPlaylistName}>{playlist.name}</Text><Text style={styles.desktopRailPlaylistMeta}>{trackCount} 首歌曲</Text></View>
                </Pressable>;
              }) : <Text style={styles.desktopRailEmpty}>还没有歌单</Text>}
            </ScrollView>
            <Pressable accessibilityRole="button" accessibilityLabel="创建歌单" onPress={() => setCreatePlaylistVisible(true)} style={({ pressed }) => [styles.desktopRailCreate, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={15} tintColor={colors.life} type="hierarchical" />
              <Text style={styles.desktopRailCreateText}>新建歌单</Text>
            </Pressable>
          </View>

          <View style={styles.desktopMain}>
            {desktopPlaylist ? (
              <MusicPlaylistDetail embedded playlistId={desktopPlaylist.id} onClose={() => setDesktopPlaylistId(null)} />
            ) : <>
            <View style={styles.desktopMainHead}>
              <View style={styles.desktopMainCopy}>
                <Text style={styles.desktopMainTitle}>全部歌曲</Text>
                <Text style={styles.desktopMainCount}>{displayTracks.length} 首音乐</Text>
              </View>
              <View style={styles.desktopMainActions}>
                <Pressable accessibilityLabel="随机播放" accessibilityRole="button" disabled={!selfTracks.length} onPress={() => void shuffleAll()} style={({ pressed }) => [styles.desktopSecondaryAction, !selfTracks.length && styles.disabled, pressed && styles.pressed]}>
                  <SymbolView name={{ android: 'shuffle', ios: 'shuffle', web: 'shuffle' }} size={16} tintColor={colors.life} type="hierarchical" />
                  <Text style={styles.desktopSecondaryActionText}>随机播放</Text>
                </Pressable>
                <Pressable accessibilityLabel="播放全部" accessibilityRole="button" disabled={!selfTracks.length} onPress={playAll} style={({ pressed }) => [styles.desktopPrimaryAction, !selfTracks.length && styles.disabled, pressed && styles.pressed]}>
                  <SymbolView name={{ android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' }} size={18} tintColor={colors.onLife} type="hierarchical" />
                  <Text style={styles.desktopPrimaryActionText}>播放全部</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.desktopToolbar}>
              {batchMode ? <>
                <View style={styles.desktopSelectionSummary}>
                  <View style={styles.desktopSelectionBadge}><SymbolView name={{ android: 'checklist', ios: 'checklist', web: 'checklist' }} size={14} tintColor={colors.life} type="hierarchical" /></View>
                  <Text numberOfLines={1} style={styles.desktopSelectionText}>已选 {selectedTrackIds.size} 首</Text>
                </View>
                <Pressable accessibilityRole="button" onPress={selectAllVisibleTracks} style={({ pressed }) => [styles.desktopSelectionAll, pressed && styles.pressed]}><Text numberOfLines={1} style={styles.desktopSelectionAllText}>{selectedTrackIds.size === visibleTracks.length && visibleTracks.length ? '取消全选' : '全选'}</Text></Pressable>
                <View style={styles.desktopToolbarSpacer} />
                <Pressable accessibilityRole="button" disabled={!selectedTrackIds.size || batchProcessing} onPress={() => void batchReadMetadata()} style={({ pressed }) => [styles.desktopBatchButton, (!selectedTrackIds.size || batchProcessing) && styles.disabled, pressed && styles.pressed]}>{batchProcessing ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'auto_fix_high', ios: 'wand.and.stars', web: 'auto_fix_high' }} size={14} tintColor={colors.life} type="hierarchical" />}<Text numberOfLines={1} style={styles.desktopBatchButtonText}>获取元数据</Text></Pressable>
                <Pressable accessibilityRole="button" disabled={!selectedTrackIds.size || batchProcessing} onPress={confirmBatchDelete} style={({ pressed }) => [styles.desktopBatchButton, styles.desktopBatchButtonDanger, (!selectedTrackIds.size || batchProcessing) && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={14} tintColor={colors.danger} type="hierarchical" /><Text numberOfLines={1} style={styles.desktopBatchButtonDangerText}>删除</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={toggleBatchMode} style={({ pressed }) => [styles.desktopBatchDone, pressed && styles.pressed]}><Text numberOfLines={1} style={styles.desktopBatchDoneText}>完成</Text></Pressable>
              </> : <>
                <View accessibilityRole="search" style={styles.desktopSearch}>
                  <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
                  <TextInput onChangeText={setSearch} placeholder="搜索歌曲、艺术家或专辑" placeholderTextColor={colors.inkFaint} style={styles.desktopSearchInput} value={search} />
                  {search ? <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" onPress={() => setSearch('')} style={styles.desktopSearchClear}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={15} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
                </View>
                <View style={styles.desktopToolbarSpacer} />
                <Pressable accessibilityLabel="批量处理" accessibilityRole="button" disabled={!visibleTracks.length} onPress={toggleBatchMode} style={({ pressed }) => [styles.desktopSelectButton, !visibleTracks.length && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'checklist', ios: 'checklist', web: 'checklist' }} size={15} tintColor={colors.life} type="hierarchical" /><Text numberOfLines={1} style={styles.desktopSelectButtonText}>选择</Text></Pressable>
              </>}
            </View>

            <View style={styles.desktopTable}>
              {visibleTracks.length ? <View style={styles.desktopTableHead}>
                {batchMode ? <View style={styles.desktopCheckCol} /> : <Text style={[styles.desktopColHead, styles.desktopIndexCol]}>#</Text>}
                <Text style={[styles.desktopColHead, styles.desktopTitleCol]}>标题</Text>
                <Text style={[styles.desktopColHead, styles.desktopAlbumCol]}>专辑</Text>
                <Text style={[styles.desktopColHead, styles.desktopQualityCol]}>音质</Text>
                <Text style={[styles.desktopColHead, styles.desktopPlayCol]}>播放</Text>
                <Text style={[styles.desktopColHead, styles.desktopDurationCol]}>时长</Text>
                <View style={styles.desktopMoreCol} />
              </View> : null}
              <FlatList
                contentContainerStyle={styles.desktopTrackList}
                data={visibleTracks}
                initialNumToRender={16}
                keyExtractor={(track) => track.id}
                ListEmptyComponent={<View style={styles.empty}><MusicCover size={88} style={styles.emptyCover} /><Text style={styles.emptyTitle}>{displayTracks.length ? '没有找到匹配歌曲' : '音乐盒还是空的'}</Text>{displayTracks.length ? <Text style={styles.emptyText}>换一个关键词再试试。</Text> : null}{!displayTracks.length ? <Pressable disabled={importing} onPress={() => void importMusic()} style={[styles.emptyAction, importing && styles.disabled]}><Text style={styles.emptyActionText}>{importing ? '正在导入' : '导入音乐'}</Text></Pressable> : null}</View>}
                renderItem={({ item, index }) => <DesktopTrackRow batchMode={batchMode} index={index} media={media} selected={player.currentTrack?.id === item.id} selectionSelected={selectedTrackIds.has(item.id)} track={item} onMore={() => setActionTrack(item)} onPlay={() => void playTrack(item)} onSelect={() => toggleTrackSelection(item.id)} />}
                showsVerticalScrollIndicator={false}
               style={styles.desktopTrackScroll}
                windowSize={7}
              />
            </View>
            </>}
          </View>
        </View>
      ) : (
      <AppKeyboardAvoidingView style={styles.flex}>
      <FlatList
        ref={listRef}
        contentContainerStyle={[styles.content, listBottomPadding > 0 && { paddingBottom: listBottomPadding }]}
        data={listItems}
        extraData={player.currentTrack?.id}
        initialNumToRender={12}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.kind === 'search' ? 'search' : item.track.id}
        ListFooterComponent={visibleTracks.length ? null : (
          <View style={styles.empty}>
            <MusicCover size={88} style={styles.emptyCover} />
            <Text style={styles.emptyTitle}>{displayTracks.length ? '没有找到匹配歌曲' : '音乐盒还是空的'}</Text>
            {displayTracks.length ? <Text style={styles.emptyText}>换一个关键词再试试。</Text> : null}
            {!displayTracks.length ? <Pressable disabled={importing} onPress={() => void importMusic()} style={[styles.emptyAction, importing && styles.disabled]}><Text style={styles.emptyActionText}>{importing ? '正在导入' : '导入音乐'}</Text></Pressable> : null}
          </View>
        )}
        ListHeaderComponent={(
          <View>
            <View style={styles.libraryArea}>
              <ToolPageOverview
                eyebrow="本地曲库"
                icon={<MusicCover size={56} />}
                subtitle={musicPlaylists.length ? `${musicPlaylists.length} 个歌单` : undefined}
                title={`${displayTracks.length} 首音乐`}
                trailing={<View style={styles.libraryActions}>
                  <Pressable accessibilityLabel="随机播放" accessibilityRole="button" disabled={!selfTracks.length} onPress={() => void shuffleAll()} style={({ pressed }) => [styles.shuffleAction, !selfTracks.length && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'shuffle', ios: 'shuffle', web: 'shuffle' }} size={19} tintColor={colors.life} type="hierarchical" /></Pressable>
                  <Pressable accessibilityLabel="播放全部" accessibilityRole="button" disabled={!selfTracks.length} onPress={playAll} style={({ pressed }) => [styles.playAction, !selfTracks.length && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' }} size={24} tintColor={colors.onLife} type="hierarchical" /></Pressable>
                </View>}
              />
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}><Text style={styles.sectionTitle}>歌单</Text><Text style={styles.sectionCount}>{musicPlaylists.length}</Text></View>
                <Pressable accessibilityLabel="创建歌单" onPress={() => setCreatePlaylistVisible(true)} style={styles.sectionAction}><SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={21} tintColor={colors.life} type="hierarchical" /></Pressable>
              </View>
            </View>
            {musicPlaylists.length ? (
              <ScrollView horizontal contentContainerStyle={styles.playlistContent} showsHorizontalScrollIndicator={false}>
                {musicPlaylists.map((playlist) => {
                  const trackCount = musicPlaylistEntries.filter((entry) => entry.playlistId === playlist.id).length;
                  return <Pressable key={playlist.id} accessibilityRole="button" onPress={() => openPlaylist(playlist)} style={({ pressed }) => [styles.playlistCard, pressed && styles.pressed]}><MusicCover media={media.find((item) => item.id === playlist.coverMediaId)} size={88} style={styles.playlistCover} /><Text numberOfLines={1} style={styles.playlistName}>{playlist.name}</Text><Text style={styles.playlistMeta}>{trackCount} 首歌曲</Text></Pressable>;
                })}
              </ScrollView>
            ) : (
              <View style={styles.playlistEmptyArea}><Pressable onPress={() => setCreatePlaylistVisible(true)} style={({ pressed }) => [styles.playlistEmpty, pressed && styles.pressed]}><View><Text style={styles.playlistEmptyTitle}>创建第一张歌单</Text></View><Text style={styles.playlistEmptyAction}>创建</Text></Pressable></View>
            )}
          </View>
        )}
        renderItem={({ item }) => item.kind === 'search' ? (
          <View style={styles.searchDock}>
            <View accessibilityRole="search" style={styles.searchBar}><SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /><TextInput onChangeText={setSearch} placeholder="搜索歌曲、艺术家或专辑" placeholderTextColor={colors.inkFaint} style={styles.searchInput} value={search} />{search ? <Pressable accessibilityLabel="清除搜索" onPress={() => setSearch('')} style={styles.clearSearch}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={17} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}</View>
            <View style={styles.listHeader}>
              {batchMode ? <>
                <View style={styles.listHeaderTitle}><Text style={styles.listTitle}>已选 {selectedTrackIds.size} 首</Text></View>
                <Pressable accessibilityLabel={selectedTrackIds.size === visibleTracks.length && visibleTracks.length ? '取消全选' : '全选当前列表'} accessibilityRole="button" onPress={selectAllVisibleTracks} style={({ pressed }) => [styles.batchHeaderAction, pressed && styles.pressed]}><Text style={styles.batchHeaderActionText}>{selectedTrackIds.size === visibleTracks.length && visibleTracks.length ? '取消全选' : '全选'}</Text></Pressable>
                <Pressable accessibilityLabel="退出批量处理" accessibilityRole="button" onPress={toggleBatchMode} style={({ pressed }) => [styles.batchHeaderDone, pressed && styles.pressed]}><Text style={styles.batchHeaderDoneText}>完成</Text></Pressable>
              </> : <>
                <View style={styles.listHeaderTitle}><Text style={styles.listTitle}>{search ? '搜索结果' : '全部歌曲'}</Text><Text style={styles.listCount}>{visibleTracks.length} 首</Text></View>
                <Pressable accessibilityLabel="批量处理" accessibilityRole="button" disabled={!visibleTracks.length} onPress={toggleBatchMode} style={({ pressed }) => [styles.batchSelectButton, !visibleTracks.length && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'checklist', ios: 'checklist', web: 'checklist' }} size={15} tintColor={colors.life} type="hierarchical" /><Text style={styles.batchSelectButtonText}>选择</Text></Pressable>
              </>}
            </View>
          </View>
        ) : <TrackRow batchMode={batchMode} media={media} selected={player.currentTrack?.id === item.track.id} selectionSelected={selectedTrackIds.has(item.track.id)} track={item.track} onMore={() => setActionTrack(item.track)} onPlay={() => void playTrack(item.track)} onSelect={() => toggleTrackSelection(item.track.id)} />}
        onScroll={(event) => handleListScroll(event.nativeEvent.contentOffset.y)}
        onScrollToIndexFailed={({ averageItemLength, index }) => {
          listRef.current?.scrollToOffset({ animated: true, offset: Math.max(0, averageItemLength * index) });
          requestAnimationFrame(() => listRef.current?.scrollToIndex({ animated: true, index, viewPosition: 0.45 }));
        }}
        scrollEventThrottle={100}
        showsVerticalScrollIndicator={false}
        stickyHeaderIndices={[1]}
        windowSize={7}
      />
      </AppKeyboardAvoidingView>
      )}

      {!desktop && batchMode ? <View style={[styles.batchActionBar, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        <Pressable accessibilityRole="button" disabled={!selectedTrackIds.size || batchProcessing} onPress={() => void batchReadMetadata()} style={({ pressed }) => [styles.batchActionButton, (!selectedTrackIds.size || batchProcessing) && styles.disabled, pressed && styles.pressed]}>{batchProcessing ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'auto_fix_high', ios: 'wand.and.stars', web: 'auto_fix_high' }} size={17} tintColor={colors.life} type="hierarchical" />}<Text style={styles.batchActionButtonText}>获取元数据</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={!selectedTrackIds.size || batchProcessing} onPress={confirmBatchDelete} style={({ pressed }) => [styles.batchActionButton, styles.batchActionButtonDanger, (!selectedTrackIds.size || batchProcessing) && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={17} tintColor={colors.danger} type="hierarchical" /><Text style={styles.batchActionButtonDangerText}>删除</Text></Pressable>
      </View> : null}

      {showNowPlayingJump && player.currentTrack && !batchMode ? <Pressable accessibilityHint="跳转到当前正在播放的歌曲" accessibilityLabel="定位正在播放的歌曲" accessibilityRole="button" onPress={jumpToNowPlaying} style={({ pressed }) => [styles.nowPlayingJump, { bottom: Math.max(96, insets.bottom + 68) }, pressed && styles.pressed]}><SymbolView name={{ android: 'my_location', ios: 'location.fill', web: 'my_location' }} size={17} tintColor={colors.onLife} type="hierarchical" /></Pressable> : null}

      <DraggableBottomSheet accessibilityLabel="向下拖动关闭菜单" accessibilityRole="menu" backdropStyle={styles.backdrop} onClose={() => setActionTrack(null)} open={Boolean(actionTrack)} sheetStyle={styles.actionSheet}>
              <View style={styles.actionPreview}><Pressable accessibilityHint="打开封面选项" accessibilityLabel="管理歌曲封面" accessibilityRole="button" onPress={() => actionTrack && showTrackCoverActions(actionTrack)} style={({ pressed }) => [styles.previewCoverButton, pressed && styles.previewCoverPressed]}><MusicCover media={media.find((item) => item.id === actionTrack?.coverMediaId)} size={56} style={styles.previewCover} /><View style={[styles.previewCoverEdit, { pointerEvents: 'none' }]}><SymbolView name={{ android: 'image', ios: 'photo', web: 'image' }} size={12} tintColor={colors.life} type="hierarchical" /></View></Pressable><View style={styles.previewCopy}><Text numberOfLines={1} style={styles.previewTitle}>{actionTrack?.title}</Text><Text numberOfLines={1} style={styles.previewMeta}>{actionTrack?.artist || '未知艺术家'}{actionTrack?.album ? ` / ${actionTrack.album}` : ''}</Text></View></View>
              <ActionOption icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="编辑歌曲信息" onPress={() => actionTrack && edit(actionTrack)} />
              <ActionOption icon={{ android: 'info', ios: 'info.circle', web: 'info' }} label="文件信息" onPress={() => actionTrack && showTrackInfo(actionTrack)} />
              <ActionOption icon={{ android: 'download', ios: 'arrow.down.to.line', web: 'download' }} label="下载" onPress={() => actionTrack && void downloadTrack(actionTrack)} />
              <ActionOption icon={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} label="添加到歌单" onPress={() => actionTrack && addTrackToPlaylist(actionTrack)} />
              <ActionOption icon={{ android: 'remove_circle_outline', ios: 'minus.circle', web: 'remove_circle_outline' }} label="移出音乐盒" onPress={() => actionTrack && removeFromBox(actionTrack)} />
              <ActionOption destructive icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="永久删除曲目" onPress={() => actionTrack && deleteEverywhere(actionTrack)} />
              <Pressable onPress={() => setActionTrack(null)} style={styles.cancelAction}><Text style={styles.cancelText}>取消</Text></Pressable>
      </DraggableBottomSheet>

      <TrackFileInfoSheet
        cover={media.find((item) => item.id === infoTrack?.coverMediaId)}
        file={media.find((item) => item.id === infoTrack?.mediaId)}
        loading={loadingMetadata}
        metadata={audioMetadata}
        onClose={closeTrackInfo}
        open={Boolean(infoTrack)}
        track={infoTrack}
      />

      <DraggableBottomSheet accessibilityLabel="选择歌单" backdropStyle={styles.backdrop} onClose={() => setPlaylistPickerTrack(null)} open={Boolean(playlistPickerTrack)} sheetStyle={styles.playlistPickerSheet}>
        <Text style={styles.editTitle}>添加到歌单</Text>
        <Text numberOfLines={1} style={styles.playlistPickerTrack}>{playlistPickerTrack?.title}</Text>
        <ScrollView contentContainerStyle={styles.playlistPickerContent} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.playlistPickerList}>
          {musicPlaylists.map((playlist) => <Pressable key={playlist.id} accessibilityRole="button" onPress={() => void addTrackToExistingPlaylist(playlist)} style={({ pressed }) => [styles.playlistPickerRow, pressed && styles.pressed]}><MusicCover media={media.find((item) => item.id === playlist.coverMediaId)} size={42} /><View style={styles.playlistPickerCopy}><Text numberOfLines={1} style={styles.playlistPickerName}>{playlist.name}</Text><Text style={styles.playlistPickerMeta}>{musicPlaylistEntries.filter((entry) => entry.playlistId === playlist.id).length} 首歌曲</Text></View><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={17} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => playlistPickerTrack && createPlaylistWithTrack(playlistPickerTrack)} style={({ pressed }) => [styles.playlistPickerRow, pressed && styles.pressed]}><View style={styles.newPlaylistIcon}><SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={21} tintColor={colors.life} type="hierarchical" /></View><Text style={styles.newPlaylistText}>新建歌单</Text></Pressable>
        </ScrollView>
      </DraggableBottomSheet>

      <DraggableBottomSheet backdropStyle={styles.backdrop} keyboardAvoiding onClose={closeEditor} open={Boolean(editingTrack)} sheetStyle={[styles.editSheet, styles.editTrackSheet]}>
              <Text style={styles.editTitle}>编辑歌曲信息</Text>
              <ScrollView contentContainerStyle={styles.editContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.editScroll}>
                <Pressable accessibilityRole="button" disabled={readingEditMetadata} onPress={() => void readTrackMetadata()} style={({ pressed }) => [styles.metadataButton, readingEditMetadata && styles.disabled, pressed && styles.pressed]}>{readingEditMetadata ? <ActivityIndicator color={colors.life} size="small" /> : <SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={17} tintColor={colors.life} type="hierarchical" />}<Text style={styles.metadataButtonText}>{readingEditMetadata ? '正在读取文件元数据' : '从文件读取元数据'}</Text></Pressable>
                {editMetadataStatus ? <Text style={styles.metadataStatus}>{editMetadataStatus}</Text> : null}
                <Text style={styles.inputLabel}>歌曲名称</Text>
                <TextInput autoFocus maxLength={80} onChangeText={setEditingTitle} placeholder="未命名歌曲" placeholderTextColor={colors.inkFaint} returnKeyType="next" selectTextOnFocus style={styles.editInput} value={editingTitle} />
                <Text style={styles.inputLabel}>艺术家</Text>
                <TextInput maxLength={80} onChangeText={setEditingArtist} placeholder="未知艺术家" placeholderTextColor={colors.inkFaint} returnKeyType="next" style={styles.editInput} value={editingArtist} />
                <Text style={styles.inputLabel}>专辑</Text>
                <TextInput maxLength={80} onChangeText={setEditingAlbum} onSubmitEditing={() => void saveEdit()} placeholder="未收录专辑" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.editInput} value={editingAlbum} />
                <Text style={styles.inputLabel}>音质标记</Text>
                <View style={styles.qualityPicker}>{QUALITY_OPTIONS.map((option) => <Pressable key={option.value ?? 'none'} accessibilityRole="radio" accessibilityState={{ selected: editingQuality === option.value }} onPress={() => setEditingQuality(option.value)} style={[styles.qualityOption, editingQuality === option.value && styles.qualityOptionActive]}><Text style={[styles.qualityOptionText, editingQuality === option.value && styles.qualityOptionTextActive]}>{option.label}</Text></Pressable>)}</View>
                <Pressable accessibilityRole="button" disabled={!editingTitle.trim() || readingEditMetadata} onPress={() => void saveEdit()} style={({ pressed }) => [styles.saveEdit, (!editingTitle.trim() || readingEditMetadata) && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveEditText}>保存</Text></Pressable>
              </ScrollView>
      </DraggableBottomSheet>

      <DraggableBottomSheet backdropStyle={styles.backdrop} keyboardAvoiding onClose={() => setCreatePlaylistVisible(false)} open={createPlaylistVisible} sheetStyle={styles.editSheet}>
              <Text style={styles.editTitle}>创建歌单</Text>
              <Text style={styles.inputLabel}>歌单名称</Text>
              <TextInput autoFocus maxLength={40} onChangeText={setPlaylistName} onSubmitEditing={() => void createPlaylist()} placeholder="例如：雨天散步" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.editInput} value={playlistName} />
              <Pressable accessibilityRole="button" disabled={!playlistName.trim()} onPress={() => void createPlaylist()} style={({ pressed }) => [styles.saveEdit, !playlistName.trim() && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveEditText}>创建</Text></Pressable>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function TrackRow({ batchMode = false, media, selected, selectionSelected, track, onMore, onPlay, onSelect }: { batchMode?: boolean; media: Media[]; selected: boolean; selectionSelected?: boolean; track: MusicTrack; onMore(): void; onPlay(): void; onSelect?(): void }) {
  return <View style={[styles.trackRow, selected && styles.trackRowActive, batchMode && selectionSelected && styles.trackRowSelected]}>{selected ? <View style={styles.playingRail} /> : null}{batchMode ? <Pressable accessibilityLabel={`${selectionSelected ? '取消选择' : '选择'} ${track.title}`} accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(selectionSelected) }} onPress={onSelect} style={({ pressed }) => [styles.selectionButton, pressed && styles.pressed]}><View style={[styles.selectionBox, selectionSelected && styles.selectionBoxActive]}>{selectionSelected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={14} tintColor={colors.onLife} type="hierarchical" /> : null}</View></Pressable> : null}<Pressable accessibilityRole="button" disabled={batchMode} onPress={onPlay} style={({ pressed }) => [styles.trackMain, batchMode && styles.trackMainBatch, pressed && styles.pressed]}><MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={40} style={styles.trackCover} /><View style={styles.trackCopy}><View style={styles.trackTitleRow}><Text numberOfLines={1} style={[styles.trackTitle, selected && styles.trackTitleActive]}>{track.title}</Text><MusicQualityBadge quality={track.quality} /></View><View style={styles.trackMetaRow}><Text numberOfLines={1} style={styles.trackMeta}>{track.artist || '未知艺术家'}{track.album ? ` / ${track.album}` : ''}</Text><MusicPlayCount count={track.playCount} /></View></View></Pressable>{batchMode ? null : <Pressable accessibilityLabel={`管理 ${track.title}`} onPress={onMore} style={styles.moreButton}><VerticalMoreIcon /></Pressable>}</View>;
}

function DesktopTrackRow({ batchMode = false, index, media, selectionSelected, selected, track, onMore, onPlay, onSelect }: { batchMode?: boolean; index: number; media: Media[]; selectionSelected?: boolean; selected: boolean; track: MusicTrack; onMore(): void; onPlay(): void; onSelect?(): void }) {
  const [hovered, setHovered] = useState(false);
  return (
    <View onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)} style={[styles.desktopTrackRow, selected && styles.trackRowActive, batchMode && selectionSelected && styles.desktopTrackRowSelected, hovered && styles.desktopTrackRowHover]}>
      {selected ? <View style={styles.playingRail} /> : null}
      {batchMode ? (
        <Pressable accessibilityLabel={`${selectionSelected ? '取消选择' : '选择'} ${track.title}`} accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(selectionSelected) }} onPress={onSelect} style={styles.desktopCheckCol}>
          <View style={[styles.selectionBox, selectionSelected && styles.selectionBoxActive]}>{selectionSelected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={14} tintColor={colors.onLife} type="hierarchical" /> : null}</View>
        </Pressable>
      ) : <Text style={[styles.desktopIndexCol, styles.desktopTrackIndex]}>{String(index + 1).padStart(2, '0')}</Text>}
      <Pressable accessibilityRole="button" disabled={batchMode} onPress={onPlay} style={({ pressed }) => [styles.desktopTrackMain, pressed && styles.pressed]}>
        <View style={[styles.desktopTitleCol, styles.desktopTitleCell]}>
          <MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={34} style={styles.desktopTrackCover} />
          <View style={styles.desktopTrackCopy}>
            <Text numberOfLines={1} style={[styles.desktopTrackTitle, selected && styles.trackTitleActive]}>{track.title}</Text>
            <Text numberOfLines={1} style={styles.desktopTrackArtist}>{track.artist || '未知艺术家'}</Text>
          </View>
        </View>
        <Text numberOfLines={1} style={[styles.desktopAlbumCol, styles.desktopTrackAlbum]}>{track.album || '—'}</Text>
        <View style={styles.desktopQualityCol}>{track.quality ? <MusicQualityBadge quality={track.quality} /> : <Text style={styles.desktopTrackMuted}>—</Text>}</View>
        <View style={styles.desktopPlayCol}>{track.playCount ? <MusicPlayCount count={track.playCount} /> : <Text style={styles.desktopTrackMuted}>—</Text>}</View>
        <Text style={[styles.desktopDurationCol, styles.desktopTrackMuted]}>{formatTrackDuration(track.durationMs)}</Text>
      </Pressable>
      <View style={styles.desktopMoreCol}>{batchMode ? null : <Pressable accessibilityLabel={`管理 ${track.title}`} accessibilityRole="button" onPress={onMore} style={styles.desktopRowMore}><VerticalMoreIcon /></Pressable>}</View>
    </View>
  );
}

function TrackFileInfoSheet({ cover, file, loading, metadata, onClose, open, track }: { cover: Media | undefined; file: Media | undefined; loading: boolean; metadata: AudioFileMetadata | null; onClose(): void; open: boolean; track: MusicTrack | null }) {
  const insets = useSafeAreaInsets();
  if (!track) return null;
  const dynamicValue = (value: string) => loading && value === '未知' ? '读取中' : value;
  const duration = metadata?.durationMs ?? track.durationMs;
  return (
    <DraggableBottomSheet accessibilityLabel="歌曲文件信息，向下拖动关闭" backdropStyle={styles.backdrop} onClose={onClose} open={open} sheetStyle={[styles.infoSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
      <View style={styles.infoHeader}>
        <MusicCover media={cover} size={52} style={styles.infoCover} />
        <View style={styles.infoHeaderCopy}><View style={styles.infoTitleRow}><Text style={styles.infoTitle}>文件信息</Text>{loading ? <ActivityIndicator color={colors.life} size="small" /> : null}</View><Text numberOfLines={1} style={styles.infoTrackTitle}>{track.title}</Text><Text numberOfLines={1} style={styles.infoTrackMeta}>{track.artist || '未知艺术家'}</Text></View>
      </View>
      <ScrollView contentContainerStyle={styles.infoContent} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.infoScroll}>
        <Text style={styles.infoSectionLabel}>音频参数</Text>
        <View style={styles.infoAudioCard}>
          <View style={styles.infoPrimaryMetrics}>
            <InfoMetric label="音频格式" value={formatAudioType(file, metadata?.format ?? null)} />
            <InfoMetric label="时长" value={dynamicValue(formatTrackDuration(duration))} />
            <InfoMetric label="码率" value={dynamicValue(formatBitrate(metadata?.bitrateKbps ?? null))} />
          </View>
          <View style={styles.infoMetricDivider} />
          <View style={styles.infoSecondaryMetrics}>
            <InfoMetric label="采样率" value={dynamicValue(formatSampleRate(metadata?.sampleRateHz ?? null))} />
            <InfoMetric label="声道数" value={dynamicValue(formatChannels(metadata?.channels ?? null))} />
          </View>
        </View>
        <Text style={styles.infoSectionLabel}>文件</Text>
        <View style={styles.infoFileCard}>
          <FileInfoRow label="原始文件名" value={originalFileName(file)} />
          <FileInfoRow label="文件大小" value={formatFileSize(file?.sizeBytes ?? metadata?.fileSizeBytes ?? null)} />
          <FileInfoRow label="导入时间" value={formatImportedAt(file?.createdAt)} />
          <FileInfoRow last label="应用内保存位置" lines={4} value={formatLocalPath(file?.localPath)} />
        </View>
      </ScrollView>
    </DraggableBottomSheet>
  );
}

function InfoMetric({ label, value }: { label: string; value: string }) {
  return <View style={styles.infoMetric}><Text style={styles.infoMetricLabel}>{label}</Text><Text numberOfLines={1} style={styles.infoMetricValue}>{value}</Text></View>;
}

function FileInfoRow({ label, last = false, lines = 2, value }: { label: string; last?: boolean; lines?: number; value: string }) {
  return <View style={[styles.infoFileRow, last && styles.infoFileRowLast]}><Text style={styles.infoFileLabel}>{label}</Text><Text numberOfLines={lines} style={styles.infoFileValue}>{value}</Text></View>;
}

function VerticalMoreIcon() {
  return <SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} style={{ pointerEvents: 'none' }} size={20} tintColor={colors.inkSoft} type="hierarchical" />;
}

function ActionOption({ destructive = false, icon, label, onPress }: { destructive?: boolean; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  const tint = destructive ? colors.danger : colors.ink;
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.actionOption, pressed && styles.pressed]}><SymbolView name={icon} size={20} tintColor={tint} type="hierarchical" /><Text style={[styles.actionLabel, destructive && styles.actionLabelDanger]}>{label}</Text></Pressable>;
}

function formatAudioType(file: Media | undefined, detected: AudioFileFormat | null): string {
  if (detected) return detected;
  const types: Record<string, AudioFileFormat> = {
    'audio/aac': 'AAC',
    'audio/flac': 'FLAC',
    'audio/mp4': 'M4A',
    'audio/mpeg': 'MP3',
    'audio/ogg': 'OGG',
    'audio/wav': 'WAV',
  };
  const fromMime = file ? types[file.mimeType.toLowerCase()] : undefined;
  if (fromMime) return fromMime;
  const extension = file?.originalName?.match(/\.([a-z0-9]+)$/i)?.[1]
    ?? file?.localPath.match(/\.([a-z0-9]+)(?:\?|$)/i)?.[1];
  return extension?.toUpperCase() || '未知';
}

function formatTrackDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return '未知';
  const totalSeconds = Math.round(durationMs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor(totalSeconds % 3_600 / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatBitrate(value: number | null): string {
  return value !== null && Number.isFinite(value) && value > 0 ? `${Math.round(value)} kbps` : '未知';
}

function formatSampleRate(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return '未知';
  const kilohertz = value / 1_000;
  return `${Number.isInteger(kilohertz) ? kilohertz.toFixed(0) : kilohertz.toFixed(1)} kHz`;
}

function formatChannels(value: number | null): string {
  if (value === 1) return '单声道';
  if (value === 2) return '立体声';
  return value !== null && Number.isFinite(value) && value > 0 ? `${Math.round(value)} 声道` : '未知';
}

function originalFileName(file: Media | undefined): string {
  if (file?.originalName) return file.originalName;
  if (!file?.localPath) return '未知';
  const value = file.localPath.split('/').pop()?.split('?')[0];
  if (!value) return '未知';
  try { return decodeURIComponent(value); } catch { return value; }
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1_024) return `${Math.round(bytes)} B`;
  if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
  if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
}

function formatImportedAt(value: string | undefined): string {
  if (!value) return '未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatLocalPath(value: string | undefined): string {
  if (!value) return '未知';
  const path = value.startsWith('file://') ? value.slice('file://'.length) : value;
  try { return decodeURI(path); } catch { return path; }
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingBottom: spacing.xxl },
  libraryArea: { paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  libraryActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  shuffleAction: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lifeLine, borderRadius: 21, backgroundColor: colors.paper },
  playAction: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: colors.life },
  sectionHeader: { minHeight: 54, marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'baseline' },
  sectionTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  sectionCount: { marginLeft: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  sectionAction: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  playlistContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.sm },
  playlistCard: { width: 96 },
  playlistCover: { borderRadius: 10 },
  playlistName: { marginTop: spacing.sm, color: colors.ink, fontSize: 12, fontWeight: '600' },
  playlistMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 10, ...TABULAR_NUMS },
  playlistEmptyArea: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  playlistEmpty: { minHeight: 62, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  playlistEmptyTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  playlistEmptyAction: { color: colors.life, fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.62 },
  nowPlayingJump: { position: 'absolute', right: spacing.lg, zIndex: 4, width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: colors.life, boxShadow: `0px 0px 8px ${withAlpha(colors.ink, 0.2)}`, elevation: 5 },
  playlistPickerSheet: { maxHeight: '72%', paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  playlistPickerTrack: { marginTop: spacing.xs, color: colors.inkFaint, fontSize: 11 },
  playlistPickerList: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: spacing.md },
  playlistPickerContent: { paddingBottom: spacing.sm },
  playlistPickerRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  playlistPickerCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md },
  playlistPickerName: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  playlistPickerMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 10, ...TABULAR_NUMS },
  newPlaylistIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.lifeLight },
  newPlaylistText: { marginLeft: spacing.md, color: colors.life, fontSize: 13, fontWeight: '700' },
  searchDock: { paddingTop: spacing.sm, paddingHorizontal: spacing.lg, backgroundColor: colors.paper },
  searchBar: { minHeight: 46, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  searchInput: { flex: 1, minHeight: 46, paddingHorizontal: spacing.sm, color: colors.ink, fontSize: 13 },
  clearSearch: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' },
  listHeader: { minHeight: 50, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  listHeaderTitle: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline' },
  listTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  listCount: { marginLeft: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  batchSelectButton: { minHeight: 36, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  batchSelectButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  batchHeaderAction: { minHeight: 36, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  batchHeaderActionText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  batchHeaderDone: { minHeight: 36, marginLeft: spacing.xs, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.life },
  batchHeaderDoneText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  batchActionBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 6, paddingTop: spacing.md, paddingHorizontal: spacing.lg, flexDirection: 'row', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.sheet, boxShadow: `0px 0px 14px ${withAlpha(colors.ink, 0.08)}`, elevation: 8 },
  batchActionButton: { flex: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  batchActionButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  batchActionButtonDanger: { borderColor: colors.dangerLine, backgroundColor: colors.dangerLight },
  batchActionButtonDangerText: { color: colors.danger, fontSize: typography.size.caption, fontWeight: '700' },
  trackRow: { minHeight: 70, paddingLeft: spacing.lg, paddingRight: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  trackRowActive: { backgroundColor: colors.lifeLight },
  trackRowSelected: { backgroundColor: colors.lifeLight },
  playingRail: { position: 'absolute', top: spacing.md, bottom: spacing.md, left: spacing.sm, width: 3, borderRadius: 2, backgroundColor: colors.life },
  selectionButton: { width: 36, height: 52, alignItems: 'center', justifyContent: 'center' },
  selectionBox: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.line, borderRadius: 7, backgroundColor: colors.paper },
  selectionBoxActive: { borderColor: colors.life, backgroundColor: colors.life },
  trackMain: { flex: 1, minWidth: 0, minHeight: 66, flexDirection: 'row', alignItems: 'center' },
  trackMainBatch: { opacity: 0.98 },
  trackCover: { borderRadius: 8 },
  trackCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  trackTitle: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  trackTitleRow: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  trackTitleActive: { color: colors.life },
  trackMetaRow: { marginTop: 5, flexDirection: 'row', alignItems: 'center' },
  trackMeta: { flex: 1, minWidth: 0, color: colors.inkFaint, fontSize: 11 },
  moreButton: { width: 44, height: 52, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingHorizontal: spacing.lg, paddingVertical: spacing.xl, alignItems: 'center' },
  emptyCover: { marginBottom: spacing.md, borderRadius: 44 },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17 },
  emptyText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, textAlign: 'center' },
  emptyAction: { minHeight: 44, marginTop: spacing.lg, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  emptyActionText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdropStrong },
  actionSheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.sheet },
  actionSheetGrabber: { minHeight: 32, marginTop: -spacing.sm, alignItems: 'center', justifyContent: 'flex-start' },
  actionSheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line },
  handle: { width: 36, height: 4, marginBottom: spacing.lg, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line },
  actionPreview: { minHeight: 72, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  previewCoverButton: { width: 58, height: 58 },
  previewCoverPressed: { opacity: 0.68 },
  previewCover: { borderRadius: 10 },
  previewCoverEdit: { position: 'absolute', right: 0, bottom: 0, width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.sheet, borderRadius: 11, backgroundColor: colors.paper },
  previewCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  previewTitle: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  previewMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11 },
  actionOption: { minHeight: 54, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  actionLabel: { color: colors.ink, fontSize: 13 },
  actionLabelDanger: { color: colors.danger },
  cancelAction: { minHeight: 48, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  infoSheet: { maxHeight: '88%', paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  infoHeader: { minHeight: 78, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  infoCover: { borderRadius: 8 },
  infoHeaderCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  infoTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  infoTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 19 },
  infoTrackTitle: { marginTop: 4, color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  infoTrackMeta: { marginTop: 2, color: colors.inkFaint, fontSize: 11 },
  infoScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  infoContent: { paddingTop: spacing.md },
  infoSectionLabel: { marginBottom: spacing.sm, color: colors.inkFaint, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  infoAudioCard: { marginBottom: spacing.lg, padding: spacing.md, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  infoPrimaryMetrics: { flexDirection: 'row', gap: spacing.sm },
  infoSecondaryMetrics: { flexDirection: 'row', gap: spacing.sm },
  infoMetricDivider: { height: StyleSheet.hairlineWidth, marginVertical: spacing.md, backgroundColor: colors.lifeLine },
  infoMetric: { flex: 1, minWidth: 0 },
  infoMetricLabel: { color: colors.inkFaint, fontSize: 11 },
  infoMetricValue: { marginTop: 5, color: colors.ink, fontFamily: typography.mono, fontSize: 12, fontWeight: '600', ...TABULAR_NUMS },
  infoFileCard: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  infoFileRow: { minHeight: 60, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  infoFileRowLast: { minHeight: 78, borderBottomWidth: 0 },
  infoFileLabel: { color: colors.inkFaint, fontSize: 11 },
  infoFileValue: { marginTop: 5, color: colors.ink, fontSize: 11, lineHeight: 17, ...TABULAR_NUMS },
  editSheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.sheet },
  editTrackSheet: { maxHeight: '88%' },
  editScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  editContent: { paddingBottom: spacing.xs },
  editTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20 },
  metadataButton: { minHeight: 44, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  metadataButtonText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  metadataStatus: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 11, lineHeight: 16, textAlign: 'center' },
  inputLabel: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.meta },
  qualityPicker: { marginTop: spacing.sm, flexDirection: 'row', gap: spacing.sm },
  qualityOption: { minWidth: 72, minHeight: 40, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.paper },
  qualityOptionActive: { borderColor: colors.lifeLine, backgroundColor: colors.lifeLight },
  qualityOptionText: { color: colors.inkFaint, fontSize: 11, fontWeight: '700' },
  qualityOptionTextActive: { color: colors.life },
  editInput: { minHeight: 50, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper, color: colors.ink, fontSize: 14 },
  saveEdit: { minHeight: 50, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  saveEditText: { color: colors.onLife, fontSize: 13, fontWeight: '700' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopFrame: { flex: 1, minHeight: 0, flexDirection: 'row' },
  desktopRail: { width: 216, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line, backgroundColor: colors.paper },
  desktopRailItem: { minHeight: 36, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 8 },
  desktopRailItemActive: { backgroundColor: colors.lifeLight },
  desktopRailIcon: { width: 20, alignItems: 'center' },
  desktopRailLabel: { flex: 1, color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '700' },
  desktopRailLabelMuted: { flex: 1, color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '600' },
  desktopRailCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopRailHead: { marginTop: spacing.lg, paddingHorizontal: spacing.sm, height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopRailCap: { color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '700', letterSpacing: 1 },
  desktopRailAdd: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopRailScroll: { flex: 1, minHeight: 0 },
  desktopRailList: { paddingBottom: spacing.sm },
  desktopRailPlaylist: { minHeight: 46, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 8 },
  desktopRailPlaylistActive: { backgroundColor: colors.lifeLight },
  desktopRailCover: { borderRadius: 5 },
  desktopRailPlaylistCopy: { flex: 1, minWidth: 0 },
  desktopRailPlaylistName: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '600' },
  desktopRailPlaylistMeta: { marginTop: 2, color: colors.inkFaint, fontSize: 10 },
  desktopRailEmpty: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopRailCreate: { minHeight: 34, marginTop: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopRailCreateText: { color: colors.life, fontSize: typography.size.meta, fontWeight: '700' },
  desktopMain: { flex: 1, minWidth: 0, minHeight: 0 },
  desktopMainHead: { paddingHorizontal: 24, paddingTop: spacing.lg, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md },
  desktopMainCopy: { minWidth: 0 },
  desktopMainTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 26 },
  desktopMainCount: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopMainActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopSecondaryAction: { minHeight: 34, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSecondaryActionText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  desktopPrimaryAction: { minHeight: 34, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, backgroundColor: colors.life },
  desktopPrimaryActionText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  desktopToolbar: { minHeight: 32, marginHorizontal: 24, marginTop: spacing.md, marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopSearch: { width: 300, height: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSearchInput: { flex: 1, minWidth: 0, height: 30, padding: 0, color: colors.ink, fontSize: typography.size.caption },
  desktopSearchClear: { padding: 2 },
  desktopToolbarSpacer: { flex: 1 },
  desktopSelectionSummary: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  desktopSelectionBadge: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  desktopSelectionText: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '700', ...TABULAR_NUMS },
  desktopSelectionAll: { height: 28, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopSelectionAllText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  desktopSelectButton: { height: 32, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSelectButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  desktopBatchButton: { height: 32, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopBatchButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  desktopBatchButtonDanger: { borderColor: colors.dangerLine, backgroundColor: colors.dangerLight },
  desktopBatchButtonDangerText: { color: colors.danger, fontSize: typography.size.caption, fontWeight: '700' },
  desktopBatchDone: { height: 32, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.life },
  desktopBatchDoneText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  desktopTable: { flex: 1, minHeight: 0, marginHorizontal: 24, marginBottom: 16, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  desktopTableHead: { minHeight: 34, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.sheetSubtle, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  desktopColHead: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 10, letterSpacing: 1 },
  desktopIndexCol: { width: 24, textAlign: 'right' },
  desktopCheckCol: { width: 24, alignItems: 'center', justifyContent: 'center' },
  desktopTitleCol: { flex: 2, minWidth: 0 },
  desktopAlbumCol: { flex: 1, minWidth: 0 },
  desktopQualityCol: { width: 44, alignItems: 'flex-start' },
  desktopPlayCol: { width: 54, alignItems: 'flex-start' },
  desktopDurationCol: { width: 44, textAlign: 'right' },
  desktopMoreCol: { width: 28, alignItems: 'center', justifyContent: 'center' },
  desktopTrackScroll: { flex: 1, minHeight: 0 },
  desktopTrackList: { paddingBottom: 24 },
  desktopTrackRow: { minHeight: 54, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopTrackRowHover: { backgroundColor: colors.sheetSubtle },
  desktopTrackRowSelected: { backgroundColor: colors.lifeLight },
  desktopTrackIndex: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopTrackMain: { flex: 1, minWidth: 0, minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  desktopTitleCell: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopTrackCover: { borderRadius: 6 },
  desktopTrackCopy: { flex: 1, minWidth: 0 },
  desktopTrackTitle: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '600' },
  desktopTrackArtist: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopTrackAlbum: { color: colors.inkSoft, fontSize: typography.size.caption },
  desktopTrackMuted: { color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopRowMore: { width: 28, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
}));
