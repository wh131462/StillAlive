import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { Media, MusicTrack } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { pickLocalAsset } from '../../infrastructure/files/local-assets';
import { useMusicPlayer } from './music-player-state';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { desktopContentStyle } from '../../shared/theme/desktop-layout';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { orderMusicTracksByCollectionEntries } from './music-library';
import { MusicCover } from './music-cover';
import { AmbientCoverBackdrop, AudioEqualizer, VinylSleeveArt } from './music-visuals';
import { MusicPlayCount } from './music-play-count';
import { MusicQualityBadge } from './music-quality';
import { reportMusicImportFailure } from './music-import-coordinator';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { personDisplayName } from '../people/person-profile';

export default function PersonMusicScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const player = useMusicPlayer();
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  const { addMusicCollectionEntry, importMusicTrack, media, musicCollectionEntries, musicTracks, people, removeMusicCollectionEntry } = useAppState();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [importing, setImporting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ track: MusicTrack; x: number; y: number } | null>(null);
  const importingRef = useRef(false);
  const person = people.find((item) => item.id === personId);
  const displayName = person ? personDisplayName(person) : '';
  const personEntries = useMemo(() => musicCollectionEntries.filter((entry) => entry.targetType === 'person' && entry.targetId === personId), [musicCollectionEntries, personId]);
  const tracks = useMemo(() => orderMusicTracksByCollectionEntries(musicTracks, personEntries), [musicTracks, personEntries]);
  const trackIds = useMemo(() => new Set(tracks.map((track) => track.id)), [tracks]);
  const libraryTracks = useMemo(() => orderMusicTracksByCollectionEntries(musicTracks, musicCollectionEntries.filter((entry) => entry.targetType === 'self')), [musicCollectionEntries, musicTracks]);
  const availableTracks = useMemo(() => libraryTracks.filter((track) => !trackIds.has(track.id)), [libraryTracks, trackIds]);
  const heroMedia = useMemo(() => {
    const firstCoverId = tracks.find((track) => track.coverMediaId)?.coverMediaId;
    return firstCoverId ? media.find((item) => item.id === firstCoverId) ?? null : null;
  }, [media, tracks]);
  const isPlayingPerson = Boolean(player.playing && player.queueSource === 'person' && player.queuePersonId === personId);

  const importMusic = async () => {
    if (!person || importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    let sourceName: string | null = null;
    try {
      const asset = await pickLocalAsset('audio');
      if (!asset) return;
      sourceName = asset.originalName ?? null;
      await importMusicTrack(asset, person.id);
      setPickerVisible(false);
    } catch (cause) {
      const failure = reportMusicImportFailure(cause, { sourceName });
      feedback.alert(failure.title, failure.message);
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const addExistingMusic = async (trackId: string) => {
    if (!person) return;
    try {
      await addMusicCollectionEntry({ trackId, targetType: 'person', targetId: person.id, createdAt: new Date().toISOString() });
    } catch (cause) {
      feedback.alert('添加音乐失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const playTrack = async (trackId: string) => {
    if (player.currentTrack?.id !== trackId) {
      await player.playTrack(trackId, tracks.map((track) => track.id), 'person', person?.id);
    } else if (desktop) {
      player.toggle();
      return;
    }
    if (!desktop) {
      router.push('/music-player' as never);
    }
  };

  const toggleOrPlay = (track: MusicTrack) => {
    if (player.currentTrack?.id === track.id) {
      player.toggle();
      return;
    }
    void player.playTrack(track.id, tracks.map((item) => item.id), 'person', person?.id);
  };

  const playAll = () => {
    if (!tracks.length) return;
    void player.setMode('list').then(() => player.playTrack(tracks[0].id, tracks.map((track) => track.id), 'person', person?.id));
  };

  const shuffleAll = () => {
    if (!tracks.length) return;
    const picked = tracks[Math.floor(Math.random() * tracks.length)];
    void player.setMode('shuffle').then(() => player.playTrack(picked.id, tracks.map((track) => track.id), 'person', person?.id));
  };

  const openDetail = async (track: MusicTrack) => {
    if (player.currentTrack?.id !== track.id) {
      await player.playTrack(track.id, tracks.map((item) => item.id), 'person', person?.id);
    }
    router.push('/music-player' as never);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader onBack={() => router.back()} right={desktop ? undefined : <ToolPageHeaderAction accessibilityLabel="添加音乐" disabled={!person} onPress={() => setPickerVisible(true)}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction>} title={person ? `${displayName}喜欢的音乐` : '喜欢的音乐'} />

      <ScrollView contentContainerStyle={[styles.container, desktop && desktopContentStyle]} showsVerticalScrollIndicator={false}>
        {desktop ? (
          <View style={styles.desktopHero}>
            <AmbientCoverBackdrop media={heroMedia} variant="hero" />
            <View style={styles.desktopHeroInner}>
              <VinylSleeveArt media={heroMedia} playing={isPlayingPerson} size={76} />
              <View style={styles.desktopHeroCopy}>
                <Text numberOfLines={1} style={styles.desktopHeroTitle}>{person ? `${displayName}` : '喜欢的音乐'}</Text>
                <Text style={styles.desktopHeroMeta}>{tracks.length} 首音乐</Text>
                <View style={styles.desktopHeroActions}>
                  <Pressable accessibilityLabel="播放全部" accessibilityRole="button" disabled={!tracks.length} onPress={playAll} style={({ pressed }) => [styles.desktopPrimaryBtn, !tracks.length && styles.disabled, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' }} size={16} tintColor={colors.onLife} type="hierarchical" />
                    <Text style={styles.desktopPrimaryBtnText}>播放全部</Text>
                  </Pressable>
                  <Pressable accessibilityLabel="随机播放" accessibilityRole="button" disabled={!tracks.length} onPress={shuffleAll} style={({ pressed }) => [styles.desktopIconRound, !tracks.length && styles.disabled, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'shuffle', ios: 'shuffle', web: 'shuffle' }} size={15} tintColor={colors.life} type="hierarchical" />
                  </Pressable>
                  <Pressable accessibilityLabel="添加音乐" accessibilityRole="button" disabled={!person} onPress={() => setPickerVisible(true)} style={({ pressed }) => [styles.desktopIconRound, !person && styles.disabled, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'playlist_add', ios: 'text.badge.plus', web: 'playlist_add' }} size={16} tintColor={colors.life} type="hierarchical" />
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.summary}><Text style={styles.summaryText}>{tracks.length} 首音乐</Text></View>
        )}

        {tracks.length ? (
          desktop ? (
            <View style={styles.desktopTable}>
              {tracks.map((track, index) => (
                <DesktopPersonTrackRow
                  key={track.id}
                  index={index}
                  media={media}
                  onContextMenu={(x, y) => setContextMenu({ track, x, y })}
                  onOpenDetail={() => void openDetail(track)}
                  onPlay={() => void playTrack(track.id)}
                  onRemove={() => person && void removeMusicCollectionEntry(track.id, 'person', person.id)}
                  onTogglePlay={() => toggleOrPlay(track)}
                  playing={player.currentTrack?.id === track.id && player.playing}
                  selected={player.currentTrack?.id === track.id}
                  track={track}
                />
              ))}
            </View>
          ) : tracks.map((track) => {
            const active = player.currentTrack?.id === track.id;
            return (
              <View key={track.id} style={[styles.trackRow, active && styles.trackRowActive]}>
                <Pressable accessibilityRole="button" onPress={() => void playTrack(track.id)} style={({ pressed }) => [styles.trackMain, pressed && styles.pressed]}>
                  <MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={44} style={styles.trackCover} />
                  <View style={styles.trackCopy}>
                    <View style={styles.trackTitleRow}>
                      {active && player.playing ? <AudioEqualizer playing size="sm" /> : null}
                      <Text numberOfLines={1} style={[styles.trackTitle, active && styles.trackTitleActive]}>{track.title}</Text>
                      <MusicQualityBadge quality={track.quality} />
                    </View>
                    <View style={styles.trackMetaRow}>
                      <Text numberOfLines={1} style={styles.trackMeta}>{track.artist || '未知艺术家'}{track.album ? ` / ${track.album}` : ''}</Text>
                      <MusicPlayCount count={track.playCount} />
                    </View>
                  </View>
                </Pressable>
                <Pressable accessibilityLabel={`从喜欢的音乐中移除 ${track.title}`} onPress={() => person && void removeMusicCollectionEntry(track.id, 'person', person.id)} style={styles.removeButton}><SymbolView name={{ android: 'remove_circle_outline', ios: 'minus.circle', web: 'remove_circle_outline' }} size={19} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
              </View>
            );
          })
        ) : <Pressable disabled={!person} onPress={() => setPickerVisible(true)} style={({ pressed }) => [styles.empty, pressed && styles.pressed]}><MusicCover size={96} style={styles.emptyCover} /><Text style={styles.emptyTitle}>还没有喜欢的音乐</Text><Text style={styles.emptyAction}>添加音乐</Text></Pressable>}
      </ScrollView>

      {contextMenu ? (
        <DesktopContextMenu
          items={[
            { id: 'toggle', label: player.currentTrack?.id === contextMenu.track.id && player.playing ? '暂停' : '播放', onPress: () => toggleOrPlay(contextMenu.track) },
            { id: 'detail', label: '打开播放详情', onPress: () => void openDetail(contextMenu.track) },
            { id: 'remove', label: '移出喜欢', destructive: true, separatorBefore: true, onPress: () => person && void removeMusicCollectionEntry(contextMenu.track.id, 'person', person.id) },
          ]}
          onClose={() => setContextMenu(null)}
          x={contextMenu.x}
          y={contextMenu.y}
        />
      ) : null}

      <DraggableBottomSheet backdropStyle={styles.backdrop} onClose={() => setPickerVisible(false)} open={pickerVisible} sheetStyle={styles.sheet}>
            <Text style={styles.sheetTitle}>添加喜欢的音乐</Text>
            <Pressable disabled={importing} onPress={() => void importMusic()} style={({ pressed }) => [styles.importButton, importing && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'upload_file', ios: 'square.and.arrow.down', web: 'upload_file' }} size={18} tintColor={colors.life} type="hierarchical" /><Text style={styles.importText}>{importing ? '正在导入' : '导入新音乐'}</Text></Pressable>
            <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.musicList}>{availableTracks.map((track) => <Pressable key={track.id} accessibilityRole="button" onPress={() => void addExistingMusic(track.id)} style={({ pressed }) => [styles.musicChoice, pressed && styles.pressed]}><MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={46} style={styles.musicChoiceCover} /><View style={styles.musicChoiceCopy}><View style={styles.trackTitleRow}><Text numberOfLines={1} style={styles.trackTitle}>{track.title}</Text><MusicQualityBadge quality={track.quality} /></View><View style={styles.trackMetaRow}><Text numberOfLines={1} style={styles.trackMeta}>{track.artist || '未知艺术家'}{track.album ? ` / ${track.album}` : ''}</Text><MusicPlayCount count={track.playCount} /></View></View><View style={styles.musicChoiceAction}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={18} tintColor={colors.life} type="hierarchical" /></View></Pressable>)}{availableTracks.length === 0 ? <Text style={styles.musicEmpty}>音乐盒中没有可添加的其他音乐</Text> : null}</ScrollView>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function DesktopPersonTrackRow({ index, media, onContextMenu, onOpenDetail, onPlay, onRemove, onTogglePlay, playing, selected, track }: { index: number; media: Media[]; onContextMenu(x: number, y: number): void; onOpenDetail(): void; onPlay(): void; onRemove(): void; onTogglePlay(): void; playing: boolean; selected: boolean; track: MusicTrack }) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[styles.desktopRow, selected && styles.trackRowActive, hovered && !selected && styles.desktopRowHover]}
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      {selected ? <View style={styles.desktopPlayingRail} /> : null}
      {hovered || selected ? (
        <Pressable accessibilityLabel={playing ? `暂停 ${track.title}` : `播放 ${track.title}`} accessibilityRole="button" onPress={onTogglePlay} style={styles.desktopIdxBtn}>
          {playing && !hovered ? (
            <AudioEqualizer playing size="sm" />
          ) : (
            <SymbolView
              name={playing ? { android: 'pause', ios: 'pause.fill', web: 'pause' } : { android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' }}
              size={15}
              tintColor={selected ? colors.life : colors.inkSoft}
              type="hierarchical"
            />
          )}
        </Pressable>
      ) : <Text style={styles.desktopIdxText}>{String(index + 1).padStart(2, '0')}</Text>}
      <Pressable accessibilityRole="button" onPress={onPlay} style={({ pressed }) => [styles.desktopRowMain, pressed && styles.pressed]}>
        <View style={styles.desktopCoverWrap}>
          <MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={36} style={styles.desktopCover} />
          {hovered || playing ? (
            <View style={[styles.desktopCoverOverlay, { pointerEvents: 'none' }]}>
              <SymbolView name={{ android: playing ? 'pause' : 'play_arrow', ios: playing ? 'pause.fill' : 'play.fill', web: playing ? 'pause' : 'play_arrow' }} size={14} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
            </View>
          ) : null}
        </View>
        <View style={styles.desktopRowCopy}>
          <View style={styles.trackTitleRow}>
            <Text numberOfLines={1} style={[styles.trackTitle, selected && styles.trackTitleActive]}>{track.title}</Text>
            <MusicQualityBadge quality={track.quality} />
          </View>
          <Text numberOfLines={1} style={styles.desktopRowMeta}>{track.artist || '未知艺术家'}{track.album ? ` / ${track.album}` : ''}</Text>
        </View>
        {track.playCount ? <MusicPlayCount count={track.playCount} /> : null}
      </Pressable>
      <View style={[styles.desktopRowActions, !hovered && styles.desktopRowActionsHidden]}>
        <Pressable accessibilityLabel="打开播放详情" accessibilityRole="button" onPress={onOpenDetail} style={styles.desktopActionBtn}>
          <SymbolView name={{ android: 'open_in_full', ios: 'arrow.up.left.and.arrow.down.right', web: 'open_in_full' }} size={14} tintColor={colors.inkSoft} type="hierarchical" />
        </Pressable>
        <Pressable accessibilityLabel={`从喜欢的音乐中移除 ${track.title}`} accessibilityRole="button" onPress={onRemove} style={styles.desktopActionBtn}>
          <SymbolView name={{ android: 'remove_circle_outline', ios: 'minus.circle', web: 'remove_circle_outline' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  desktopHero: { position: 'relative', overflow: 'hidden', marginTop: spacing.md, marginBottom: spacing.md, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet },
  desktopHeroInner: { paddingHorizontal: 22, paddingVertical: 18, flexDirection: 'row', alignItems: 'center', gap: 22 },
  desktopHeroCopy: { flex: 1, minWidth: 0 },
  desktopHeroTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22, lineHeight: 28 },
  desktopHeroMeta: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopHeroActions: { marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopPrimaryBtn: { minHeight: 32, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 16, backgroundColor: colors.life },
  desktopPrimaryBtnText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  desktopIconRound: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: withAlpha(colors.sheet, 0.88) },
  desktopTable: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  desktopRow: { position: 'relative', minHeight: 56, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopRowHover: { backgroundColor: colors.sheetSubtle },
  desktopPlayingRail: { position: 'absolute', top: 10, bottom: 10, left: 4, width: 3, borderRadius: 2, backgroundColor: colors.life },
  desktopIdxBtn: { width: 26, height: 28, alignItems: 'center', justifyContent: 'center' },
  desktopIdxText: { width: 26, color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, textAlign: 'center', ...TABULAR_NUMS },
  desktopRowMain: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopCoverWrap: { position: 'relative', width: 36, height: 36, borderRadius: 6, overflow: 'hidden' },
  desktopCover: { borderRadius: 6 },
  desktopCoverOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(12, 16, 14, 0.44)' },
  desktopRowCopy: { flex: 1, minWidth: 0 },
  desktopRowMeta: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopRowActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  desktopRowActionsHidden: { opacity: 0 },
  desktopActionBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  summary: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  summaryText: { color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  trackRow: { minHeight: 66, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  trackRowActive: { backgroundColor: colors.lifeLight },
  trackMain: { flex: 1, minWidth: 0, minHeight: 66, flexDirection: 'row', alignItems: 'center' },
  trackCover: { borderRadius: 8 },
  trackCopy: { flex: 1, minWidth: 0, marginLeft: spacing.sm },
  trackTitle: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  trackTitleRow: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  trackTitleActive: { color: colors.life },
  trackMetaRow: { marginTop: 5, flexDirection: 'row', alignItems: 'center' },
  trackMeta: { flex: 1, minWidth: 0, color: colors.inkFaint, fontSize: 11 },
  removeButton: { width: 44, height: 52, alignItems: 'center', justifyContent: 'center' },
  empty: { marginTop: spacing.xl, paddingVertical: spacing.xxl, alignItems: 'center' },
  emptyCover: { marginBottom: spacing.sm, borderRadius: 48 },
  emptyTitle: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 17 },
  emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdropStrong },
  sheet: { maxHeight: '72%', padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.sheet },
  handle: { width: 36, height: 4, marginBottom: spacing.lg, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  importButton: { minHeight: 50, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  importText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  musicList: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: spacing.sm },
  musicChoice: { minHeight: 70, paddingRight: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  musicChoiceCover: { borderRadius: 8 },
  musicChoiceCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  musicChoiceAction: { width: 44, height: 52, alignItems: 'center', justifyContent: 'center' },
  musicEmpty: { paddingVertical: spacing.xl, color: colors.inkFaint, fontSize: 10, textAlign: 'center' },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.62 },
}));
