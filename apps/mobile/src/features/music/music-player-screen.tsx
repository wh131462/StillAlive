import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { Animated, Easing, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { colors, getActiveColorTheme, radius, spacing, typography } from '@still-alive/tokens';
import type { Media, MusicPlaybackMode, MusicTrack } from '@still-alive/types';
import { useMusicPlayer } from './music-player-state';
import type { MusicQueueSource } from './music-player-state';
import { createThemedStyles, floatingShadow, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { useAppState } from '../../application/state/app-state';
import { MusicCover } from './music-cover';
import { AmbientCoverBackdrop, AudioEqualizer } from './music-visuals';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { anchoredMenuPosition } from '../../shared/components/anchored-menu';
import { personDisplayName } from '../people/person-profile';
import { feedback } from '../../shared/feedback';
import { MusicQualityBadge } from './music-quality';

type QueueSourceControl = MusicQueueSource | 'people';

const SOURCES: Array<{ id: QueueSourceControl; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'self', label: '我的音乐' },
  { id: 'people', label: '人物喜欢' },
];

const RECORD_ROTATION_DURATION = 16000;
const TONEARM_ANIMATION_DURATION = 380;
const TITLE_MARQUEE_GAP = 48;
const TITLE_MARQUEE_SPEED = 32;
const TITLE_MARQUEE_PAUSE = 1200;
const CONTROL_ICON_SIZE = 24;

export default function MusicPlayerScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const window = useWindowDimensions();
  const { queue: queueParam } = useLocalSearchParams<{ queue?: string }>();
  const player = useMusicPlayer();
  const { media, musicCollectionEntries, musicTracks, people, ready } = useAppState();
  const [queueOpen, setQueueOpen] = useState(queueParam === '1');
  const [scrubProgress, setScrubProgress] = useState<number | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreMenuPosition, setMoreMenuPosition] = useState<{ right: number; top: number }>({ right: spacing.md, top: 60 });
  const [progressWidth, setProgressWidth] = useState(1);
  const [progressHoverRatio, setProgressHoverRatio] = useState<number | null>(null);
  const [volumeHover, setVolumeHover] = useState(false);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [inlineSelectingPerson, setInlineSelectingPerson] = useState(false);
  const volumeWidthRef = useRef(88);
  const moreButtonRef = useRef<View>(null);
  const screenRef = useRef<View>(null);
  const queueInitialisedKeyRef = useRef<string | null>(null);
  const current = player.currentTrack;
  const displayVolume = player.muted ? 0 : player.volume;
  const playableTrackIds = useMemo(() => {
    const mediaIds = new Set(media.map((item) => item.id));
    return new Set(musicTracks.filter((track) => mediaIds.has(track.mediaId)).map((track) => track.id));
  }, [media, musicTracks]);
  const peopleWithMusic = useMemo(() => people.map((person) => ({
    person,
    count: new Set(musicCollectionEntries.filter((entry) => entry.targetType === 'person' && entry.targetId === person.id && playableTrackIds.has(entry.trackId)).map((entry) => entry.trackId)).size,
  })).filter((item) => item.count > 0), [musicCollectionEntries, people, playableTrackIds]);
  const selectedPerson = people.find((person) => person.id === player.queuePersonId) ?? null;
  const inlineSources: Array<{ id: QueueSourceControl; label: string }> = player.queuePlaylistId
    ? [{ id: 'playlist', label: '当前歌单' }, ...SOURCES]
    : SOURCES;
  const duration = player.duration || (current?.durationMs ?? 0) / 1000;
  const progress = duration ? Math.min(1, player.currentTime / duration) : 0;
  const mode = playbackModePresentation(player.mode);
  const sleepTimerActive = Boolean(player.sleepTimerEndsAt || player.sleepAfterTrack);
  const sleepTimerStatus = player.sleepAfterTrack
    ? '播放完当前歌曲后停止'
    : player.sleepTimerEndsAt
      ? formatSleepTimerRemaining(player.sleepTimerEndsAt, timerNow)
      : null;
  const currentQueueIndex = current ? player.queue.findIndex((track) => track.id === current.id) : -1;
  const progressPanResponder = useMemo(() => {
    const ratioAt = (locationX: number) => progressWidth > 0 ? Math.max(0, Math.min(1, locationX / progressWidth)) : 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => Boolean(player.duration),
      onMoveShouldSetPanResponder: (_event, gesture) => Boolean(player.duration) && Math.abs(gesture.dx) > 2,
      onPanResponderGrant: (event) => setScrubProgress(ratioAt(event.nativeEvent.locationX)),
      onPanResponderMove: (event) => setScrubProgress(ratioAt(event.nativeEvent.locationX)),
      onPanResponderRelease: (event) => {
        const value = ratioAt(event.nativeEvent.locationX);
        setScrubProgress(null);
        if (player.duration) void player.seekTo(player.duration * value);
      },
      onPanResponderTerminate: () => setScrubProgress(null),
    });
  }, [player.duration, player.seekTo, progressWidth]);
  const recordScale = Math.min(
    1,
    Math.max(0.78, 0.78 + (window.height - 640) * 0.001375),
    Math.max(0.72, (window.width - spacing.xl * 2) / 274),
  );

  useEffect(() => {
    if (queueParam === '1') setQueueOpen(true);
  }, [queueParam]);

  useEffect(() => {
    if (player.sleepTimerEndsAt === null) return;
    setTimerNow(Date.now());
    const interval = setInterval(() => setTimerNow(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, [player.sleepTimerEndsAt]);

  useEffect(() => {
    const sourceKey = `${player.queueSource}:${player.queuePersonId ?? ''}:${player.queuePlaylistId ?? ''}`;
    if (!ready || current || player.queue.length > 0 || queueInitialisedKeyRef.current === sourceKey) return;
    queueInitialisedKeyRef.current = sourceKey;
    player.setQueueSource(player.queueSource);
  }, [current, player.queue.length, player.queuePersonId, player.queuePlaylistId, player.queueSource, player.setQueueSource, ready]);

  useEffect(() => {
    if (!desktop || typeof globalThis.addEventListener !== 'function') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (!current) return;
      if (event.code === 'Space') {
        event.preventDefault();
        player.toggle();
      } else if (event.key === 'ArrowLeft' && duration > 0) {
        event.preventDefault();
        void player.seekTo(Math.max(0, player.currentTime - 5));
      } else if (event.key === 'ArrowRight' && duration > 0) {
        event.preventDefault();
        void player.seekTo(Math.min(duration, player.currentTime + 5));
      }
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => globalThis.removeEventListener('keydown', onKeyDown);
  }, [current, desktop, duration, player.currentTime, player.seekTo, player.toggle]);

  const selectTrack = (track: MusicTrack) => {
    const sourceId = player.queueSource === 'person' ? player.queuePersonId : player.queueSource === 'playlist' ? player.queuePlaylistId : null;
    void player.playTrack(track.id, player.queue.map((item) => item.id), player.queueSource, sourceId);
  };

  const minimize = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/music-box' as RelativePathString);
  };

  const shareCurrentTrack = () => {
    if (!current) return;
    router.push({ pathname: '/editor', params: { musicTrackId: current.id } });
  };

  const openShare = () => {
    setMoreOpen(false);
    shareCurrentTrack();
  };

  const openSleepTimer = () => {
    setMoreOpen(false);
    chooseSleepTimer();
  };

  const openMore = () => moreButtonRef.current?.measureInWindow((x, y, width, height) => {
    screenRef.current?.measureInWindow((screenX, screenY, screenWidth) => {
      setMoreMenuPosition(anchoredMenuPosition({ x, y, width, height }, { x: screenX, y: screenY, width: screenWidth }));
      setMoreOpen(true);
    });
  });

  const chooseSleepTimer = () => {
    const buttons = [15, 30, 45, 60].map((minutes) => ({
      text: `${minutes} 分钟`,
      onPress: () => player.setSleepTimer(minutes),
    }));
    feedback.alert('定时停止播放', player.sleepTimerEndsAt || player.sleepAfterTrack ? '已设置定时，可重新选择或取消。' : '选择播放多久后自动暂停。', [
      { text: '播放完当前歌曲后停止', onPress: () => player.setSleepAfterTrack(true) },
      ...buttons,
      ...((player.sleepTimerEndsAt || player.sleepAfterTrack) ? [{ text: '取消定时', style: 'destructive' as const, onPress: () => { player.setSleepTimer(null); player.setSleepAfterTrack(false); } }] : []),
      { text: '取消', style: 'cancel' },
    ]);
  };

  return (
    <SafeAreaView ref={screenRef} style={styles.safe}>
      {desktop ? (
        <ToolPageHeader
          backAccessibilityLabel="最小化播放器"
          onBack={minimize}
          right={current ? <View collapsable={false} ref={moreButtonRef}><ToolPageHeaderAction accessibilityLabel="更多播放操作" onPress={openMore}><VerticalMoreIcon /></ToolPageHeaderAction></View> : undefined}
          showBackOnDesktop
          subtitle={current ? currentQueueIndex >= 0 ? `${currentQueueIndex + 1} / ${player.queue.length}` : '当前曲目' : '未开始播放'}
          title="播放详情"
        />
      ) : (
        <View style={styles.header}>
          <View style={styles.headerSide}><Pressable accessibilityLabel="最小化播放器" onPress={minimize} style={styles.headerButton}><SymbolView name={{ android: 'keyboard_arrow_down', ios: 'chevron.down', web: 'keyboard_arrow_down' }} size={24} tintColor={colors.inkSoft} type="hierarchical" /></Pressable></View>
          <View style={styles.headerCopy}><Text style={styles.headerTitle}>播放详情</Text><Text numberOfLines={1} style={styles.headerMeta}>{current ? currentQueueIndex >= 0 ? `${currentQueueIndex + 1} / ${player.queue.length}` : '当前曲目' : '未开始播放'}</Text></View>
          <View style={[styles.headerSide, styles.headerSideRight]}>{current ? <View collapsable={false} ref={moreButtonRef}><Pressable accessibilityLabel="更多播放操作" accessibilityRole="button" onPress={openMore} style={styles.headerButton}><VerticalMoreIcon /></Pressable></View> : null}</View>
        </View>
      )}

      {current ? (
        desktop ? (
          <DesktopSplitPane
            defaultWidth={380}
            maxWidth={540}
            minMainWidth={420}
            minWidth={280}
            side="right"
            sidebar={(
              <View style={[styles.desktopQueueCol, FROSTED_PANEL_STYLE]}>
              <View style={styles.desktopQueueHead}>
                {inlineSelectingPerson ? (
                  <Pressable accessibilityLabel="返回播放队列" onPress={() => setInlineSelectingPerson(false)} style={styles.desktopQueueBack}>
                    <SymbolView name={{ android: 'arrow_back', ios: 'chevron.left', web: 'arrow_back' }} size={18} tintColor={colors.inkSoft} type="hierarchical" />
                  </Pressable>
                ) : null}
                <View style={styles.desktopQueueHeadCopy}>
                  <Text style={styles.desktopQueueTitle}>{inlineSelectingPerson ? '选择人物' : selectedPerson && player.queueSource === 'person' ? `${selectedPerson.name}喜欢的音乐` : '播放队列'}</Text>
                  <Text style={styles.desktopQueueCount}>{inlineSelectingPerson ? `${peopleWithMusic.length} 位人物` : `${player.queue.length} 首`}</Text>
                </View>
              </View>
              {inlineSelectingPerson ? (
                <ScrollView contentContainerStyle={styles.desktopQueueList} showsVerticalScrollIndicator={false} style={styles.desktopQueueScroll}>
                  {peopleWithMusic.map(({ person, count }) => {
                    const avatar = person.avatarMediaId ? media.find((item) => item.id === person.avatarMediaId) : null;
                    const selected = person.id === player.queuePersonId;
                    const displayName = personDisplayName(person);
                    return (
                      <Pressable key={person.id} accessibilityLabel={`查看${displayName}喜欢的音乐`} accessibilityState={{ selected }} onPress={() => { player.setQueueSource('person', person.id); setInlineSelectingPerson(false); }} style={({ pressed }) => [styles.personChoice, selected && styles.personChoiceSelected, pressed && styles.pressed]}>
                        <InitialAvatar label={displayName} seed={person.id} size={36} uri={avatar?.localPath} />
                        <View style={styles.personChoiceCopy}><Text numberOfLines={1} style={[styles.personChoiceName, selected && styles.personChoiceNameSelected]}>{displayName}</Text><Text style={styles.personChoiceMeta}>{count} 首喜欢的音乐</Text></View>
                        <SymbolView name={{ android: selected ? 'check' : 'chevron_right', ios: selected ? 'checkmark' : 'chevron.right', web: selected ? 'check' : 'chevron_right' }} size={16} tintColor={selected ? colors.life : colors.inkFaint} type="hierarchical" />
                      </Pressable>
                    );
                  })}
                  {peopleWithMusic.length === 0 ? <View style={styles.queueEmpty}><Text style={styles.emptyText}>还没有人物收藏音乐</Text></View> : null}
                </ScrollView>
              ) : (
                <>
                  <View style={styles.desktopQueueSources}>
                    {inlineSources.map((source) => {
                      const selected = source.id === 'people' ? player.queueSource === 'person' : player.queueSource === source.id;
                      return (
                        <Pressable
                          key={source.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => {
                            if (source.id === 'people') { setInlineSelectingPerson(true); return; }
                            setInlineSelectingPerson(false);
                            player.setQueueSource(source.id);
                          }}
                          style={[styles.desktopQueueSource, selected && styles.desktopQueueSourceActive]}
                        >
                          <Text style={[styles.desktopQueueSourceText, selected && styles.desktopQueueSourceTextActive]}>{source.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <ScrollView contentContainerStyle={styles.desktopQueueList} showsVerticalScrollIndicator={false} style={styles.desktopQueueScroll}>
                    {player.queue.map((track, idx) => {
                      const active = track.id === current.id;
                      return (
                        <Pressable key={track.id} accessibilityRole="button" onPress={() => selectTrack(track)} style={({ pressed }) => [styles.desktopQueueRow, active && styles.queueRowActive, pressed && styles.pressed]}>
                          <View style={styles.desktopQueueIdxSlot}>
                            {active && player.playing
                              ? <AudioEqualizer playing size="sm" />
                              : <Text style={styles.desktopInlineQueueIndex}>{idx + 1}</Text>}
                          </View>
                          <MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={34} style={styles.desktopQueueCover} />
                          <View style={styles.desktopQueueCopy}>
                            <View style={styles.queueTrackTitleRow}>
                              <Text numberOfLines={1} style={[styles.queueTrackTitle, active && styles.queueTrackTitleActive]}>{track.title}</Text>
                              <MusicQualityBadge quality={track.quality} />
                            </View>
                            <Text numberOfLines={1} style={styles.desktopQueueArtist}>{track.artist || '未知艺术家'}</Text>
                          </View>
                          <Text style={styles.desktopQueueDur}>{formatTrackDurationShort(track.durationMs)}</Text>
                        </Pressable>
                      );
                    })}
                    {player.queue.length === 0 ? <View style={styles.queueEmpty}><Text style={styles.emptyText}>当前来源没有音乐</Text></View> : null}
                  </ScrollView>
                </>
              )}
              </View>
            )}
            storageKey="music-player-queue"
          >
            <View style={styles.desktopStageCol}>
              <AmbientCoverBackdrop media={media.find((item) => item.id === current.coverMediaId)} variant="stage" />
              <View style={[styles.desktopPlinth, player.playing && styles.desktopPlinthPlaying]}>
                <RecordPlayer cover={media.find((item) => item.id === current.coverMediaId)} playing={player.playing} scale={1.06} />
              </View>
              <View style={styles.desktopTrackIdentity}>
                <ScrollingTrackTitle key={current.id} title={current.title} />
                <View style={styles.desktopMetaLine}>
                  {player.playing ? <AudioEqualizer playing size="sm" /> : null}
                  <Text numberOfLines={1} style={styles.artist}>{current.artist || '未知艺术家'}{current.album ? ` / ${current.album}` : ''}</Text>
                  <MusicQualityBadge quality={current.quality} />
                </View>
              </View>

              <View style={styles.desktopTimeline}>
                <View
                  {...({
                    onMouseMove: (event: { currentTarget: { getBoundingClientRect(): DOMRect }; clientX: number }) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      if (rect.width > 0) setProgressHoverRatio(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
                    },
                    onMouseLeave: () => setProgressHoverRatio(null),
                  } as object)}
                >
                  {progressHoverRatio !== null && duration > 0 ? (
                    <View style={[styles.desktopHoverTime, { left: `${progressHoverRatio * 100}%`, pointerEvents: 'none' }]}>
                      <Text style={styles.desktopHoverTimeText}>{formatTime(duration * progressHoverRatio)}</Text>
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityActions={[{ name: 'increment', label: '快进' }, { name: 'decrement', label: '快退' }]}
                    accessibilityLabel="播放进度"
                    accessibilityRole="adjustable"
                    accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(scrubProgress === null ? player.currentTime : duration * scrubProgress) }}
                    hitSlop={{ top: 8, bottom: 8 }}
                    onAccessibilityAction={(event) => {
                      if (!duration) return;
                      const next = Math.max(0, Math.min(1, progress + (event.nativeEvent.actionName === 'increment' ? 0.05 : -0.05)));
                      void player.seekTo(duration * next);
                    }}
                    onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
                    onPress={(event) => { if (duration) void player.seekTo(duration * Math.max(0, Math.min(1, event.nativeEvent.locationX / progressWidth))); }}
                    style={styles.progressTrack}
                    {...progressPanResponder.panHandlers}
                  >
                    <View style={[styles.progressRail, progressHoverRatio !== null && styles.desktopProgressRailHover]}>
                      <View style={[styles.progressFill, progressHoverRatio !== null && styles.desktopProgressRailHover, player.playing && styles.progressFillGlow, { width: `${(scrubProgress ?? progress) * 100}%` }]}>
                        <View style={[styles.desktopProgressThumb, (scrubProgress !== null || progressHoverRatio !== null) && styles.desktopProgressThumbVisible]} />
                      </View>
                    </View>
                  </Pressable>
                </View>
                <View style={styles.timeRow}><Text style={styles.timeText}>{formatTime(player.currentTime)}</Text><Text style={styles.timeText}>{formatTime(duration)}</Text></View>
              </View>

              {player.error ? <Pressable onPress={() => void player.next()} style={styles.error}><Text style={styles.errorText}>{player.error}</Text><Text style={styles.errorAction}>跳过</Text></Pressable> : null}

              <View style={[styles.desktopDeck, FROSTED_PANEL_STYLE]}>
                <View style={styles.desktopControlsRow}>
                  <PlayerIcon accessibilityLabel={mode.label} active={player.mode !== 'list'} icon={mode.icon} onPress={() => void player.setMode(nextPlaybackMode(player.mode))} />
                  <PlayerIcon accessibilityLabel="上一首" icon={{ android: 'skip_previous', ios: 'backward.end.fill', web: 'skip_previous' }} large onPress={() => void player.previous()} />
                  <Pressable accessibilityLabel={player.playing ? '暂停' : '播放'} onPress={player.toggle} style={({ pressed }) => [styles.desktopPlayButton, player.playing && styles.desktopPlayGlow, pressed && styles.pressed]}>
                    <SymbolView name={{ android: player.playing ? 'pause' : 'play_arrow', ios: player.playing ? 'pause.fill' : 'play.fill', web: player.playing ? 'pause' : 'play_arrow' }} size={24} tintColor={colors.onLife} type="hierarchical" />
                  </Pressable>
                  <PlayerIcon accessibilityLabel="下一首" icon={{ android: 'skip_next', ios: 'forward.end.fill', web: 'skip_next' }} large onPress={() => void player.next()} />
                  <PlayerIcon accessibilityLabel="播放队列" icon={{ android: 'queue_music', ios: 'list.bullet', web: 'queue_music' }} onPress={() => setQueueOpen(true)} />
                </View>

                <View style={styles.desktopUtilityBar}>
                  <View style={styles.desktopVolumeGroup}>
                    <Pressable accessibilityLabel={player.muted || displayVolume === 0 ? '取消静音' : '静音'} accessibilityRole="button" onPress={player.toggleMute} style={({ pressed }) => [styles.desktopVolumeBtn, pressed && styles.pressed]}>
                      <SymbolView
                        name={displayVolume === 0
                          ? { android: 'volume_off', ios: 'speaker.slash', web: 'volume_off' }
                          : displayVolume < 0.5
                            ? { android: 'volume_down', ios: 'speaker.wave.1', web: 'volume_down' }
                            : { android: 'volume_up', ios: 'speaker.wave.2', web: 'volume_up' }}
                        size={16}
                        tintColor={colors.inkSoft}
                        type="hierarchical"
                      />
                    </Pressable>
                    <Pressable
                      accessibilityLabel="音量"
                      accessibilityRole="adjustable"
                      onHoverIn={() => setVolumeHover(true)}
                      onHoverOut={() => setVolumeHover(false)}
                      onLayout={(event) => { volumeWidthRef.current = event.nativeEvent.layout.width; }}
                      onPress={(event) => player.setVolume(Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(1, volumeWidthRef.current))))}
                      onResponderMove={(event) => player.setVolume(Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(1, volumeWidthRef.current))))}
                      onStartShouldSetResponder={() => true}
                      style={styles.desktopVolumeHit}
                    >
                      <View style={[styles.desktopVolumeTrack, volumeHover && styles.desktopProgressRailHover, { pointerEvents: 'none' }]}>
                        <View style={[styles.desktopVolumeFill, volumeHover && styles.desktopProgressRailHover, { width: `${displayVolume * 100}%` }]}>
                          {volumeHover ? <View style={styles.desktopVolumeThumb} /> : null}
                        </View>
                      </View>
                    </Pressable>
                  </View>
                  {sleepTimerActive && sleepTimerStatus ? (
                    <Pressable accessibilityLabel={`定时停止：${sleepTimerStatus}`} onPress={chooseSleepTimer} style={({ pressed }) => [styles.sleepTimer, styles.sleepTimerActive, pressed && styles.pressed]}>
                      <SymbolView name={{ android: 'timer', ios: 'timer', web: 'timer' }} size={14} tintColor={colors.life} type="hierarchical" />
                      <Text style={styles.sleepTimerTextActive}>{sleepTimerStatus}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          </DesktopSplitPane>
        ) : (
        <View style={styles.playerBody}>
          <View style={styles.recordArea}>
            <RecordPlayer cover={media.find((item) => item.id === current.coverMediaId)} playing={player.playing} scale={recordScale} />
          </View>
          <View style={styles.controlPanel}>
            <View style={styles.trackIdentity}><ScrollingTrackTitle key={current.id} title={current.title} /><Text numberOfLines={1} style={styles.artist}>{current.artist || '未知艺术家'}{current.album ? ` / ${current.album}` : ''}</Text></View>

            <View style={styles.timeline}>
              <Pressable
                accessibilityActions={[{ name: 'increment', label: '快进' }, { name: 'decrement', label: '快退' }]}
                accessibilityLabel="播放进度"
                accessibilityRole="adjustable"
                accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(scrubProgress === null ? player.currentTime : duration * scrubProgress) }}
                hitSlop={{ top: 8, bottom: 8 }}
                onAccessibilityAction={(event) => {
                  if (!duration) return;
                  const next = Math.max(0, Math.min(1, progress + (event.nativeEvent.actionName === 'increment' ? 0.05 : -0.05)));
                  void player.seekTo(duration * next);
                }}
                onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
                onPress={(event) => { if (duration) void player.seekTo(duration * Math.max(0, Math.min(1, event.nativeEvent.locationX / progressWidth))); }}
               style={styles.progressTrack}
                {...progressPanResponder.panHandlers}
              >
                <View style={styles.progressRail}>
                  <View style={[styles.progressFill, { width: `${(scrubProgress ?? progress) * 100}%` }]}><View style={[styles.progressThumb, scrubProgress !== null && styles.progressThumbScrubbing]} /></View>
                </View>
              </Pressable>
              <View style={styles.timeRow}><Text style={styles.timeText}>{formatTime(player.currentTime)}</Text><Text style={styles.timeText}>{formatTime(duration)}</Text></View>
            </View>

            {player.error ? <Pressable onPress={() => void player.next()} style={styles.error}><Text style={styles.errorText}>{player.error}</Text><Text style={styles.errorAction}>跳过</Text></Pressable> : null}

            <View style={styles.controls}>
              <PlayerIcon accessibilityLabel={mode.label} icon={mode.icon} onPress={() => void player.setMode(nextPlaybackMode(player.mode))} />
              <PlayerIcon accessibilityLabel="上一首" icon={{ android: 'skip_previous', ios: 'backward.end.fill', web: 'skip_previous' }} large onPress={() => void player.previous()} />
              <Pressable accessibilityLabel={player.playing ? '暂停' : '播放'} onPress={player.toggle} style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}><SymbolView name={{ android: player.playing ? 'pause' : 'play_arrow', ios: player.playing ? 'pause.fill' : 'play.fill', web: player.playing ? 'pause' : 'play_arrow' }} size={CONTROL_ICON_SIZE} tintColor={colors.onLife} type="hierarchical" /></Pressable>
              <PlayerIcon accessibilityLabel="下一首" icon={{ android: 'skip_next', ios: 'forward.end.fill', web: 'skip_next' }} large onPress={() => void player.next()} />
              <PlayerIcon accessibilityLabel="播放队列" icon={{ android: 'queue_music', ios: 'list.bullet', web: 'queue_music' }} onPress={() => setQueueOpen(true)} />
            </View>
            <View style={styles.statusActions}>
              <Text style={styles.modeLabel}>{mode.label}</Text>
              {sleepTimerActive && sleepTimerStatus ? <Pressable accessibilityLabel={`定时停止：${sleepTimerStatus}`} onPress={chooseSleepTimer} style={({ pressed }) => [styles.sleepTimer, styles.sleepTimerActive, pressed && styles.pressed]}><SymbolView name={{ android: 'timer', ios: 'timer', web: 'timer' }} size={15} tintColor={colors.life} type="hierarchical" /><Text style={styles.sleepTimerTextActive}>{sleepTimerStatus}</Text></Pressable> : null}
            </View>
          </View>
        </View>
        )
      ) : (
        <View style={styles.empty}>
          <MusicCover size={96} style={styles.emptyDisc} />
          <Text style={styles.emptyTitle}>还没有正在播放的音乐</Text>
          <View style={styles.emptyActions}><Pressable onPress={() => setQueueOpen(true)} style={styles.emptyPrimary}><Text style={styles.emptyPrimaryText}>打开队列</Text></Pressable><Pressable onPress={() => router.replace('/music-box' as RelativePathString)} style={styles.emptySecondary}><Text style={styles.emptySecondaryText}>返回音乐盒</Text></Pressable></View>
        </View>
      )}

      {moreOpen ? <>
        <Pressable accessibilityLabel="关闭更多播放操作" onPress={() => setMoreOpen(false)} style={styles.menuBackdrop} />
        <View accessibilityLabel="更多播放操作" accessibilityRole="menu" style={[styles.moreMenu, moreMenuPosition]}>
          <MoreMenuItem icon={{ android: 'share', ios: 'square.and.arrow.up', web: 'share' }} label="分享到空间" onPress={openShare} />
          <MoreMenuItem icon={{ android: 'timer', ios: 'timer', web: 'timer' }} label={sleepTimerActive && sleepTimerStatus ? sleepTimerStatus : '定时停止播放'} onPress={openSleepTimer} />
        </View>
      </> : null}
      <QueueSheet currentTrackId={current?.id ?? null} onClose={() => setQueueOpen(false)} onSelect={selectTrack} open={queueOpen} />
    </SafeAreaView>
  );
}

function ScrollingTrackTitle({ title }: { title: string }) {
  const translateX = useRef(new Animated.Value(0)).current;
  const [viewportWidth, setViewportWidth] = useState(0);
  const [titleWidth, setTitleWidth] = useState(0);
  const scrolling = viewportWidth > 0 && titleWidth > viewportWidth + 1;

  useEffect(() => {
    translateX.stopAnimation();
    translateX.setValue(0);
    if (!scrolling) return;
    const distance = titleWidth + TITLE_MARQUEE_GAP;
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(TITLE_MARQUEE_PAUSE),
      Animated.timing(translateX, {
        toValue: -distance,
        duration: Math.round(distance / TITLE_MARQUEE_SPEED * 1000),
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [scrolling, titleWidth, translateX]);

  return (
    <View accessible accessibilityLabel={title} accessibilityRole="text" onLayout={(event) => setViewportWidth(event.nativeEvent.layout.width)} style={[styles.titleViewport, scrolling && MARQUEE_MASK_STYLE]}>
      <Animated.View style={[styles.titleTrack, !scrolling && styles.titleTrackStill, scrolling && styles.titleTrackScrolling, scrolling && { transform: [{ translateX }] }]}>
        <Text
          numberOfLines={Platform.OS === 'web' ? undefined : 1}
          onLayout={Platform.OS === 'web' ? (event) => setTitleWidth(event.nativeEvent.layout.width) : undefined}
          onTextLayout={Platform.OS !== 'web' ? (event) => setTitleWidth(event.nativeEvent.lines[0]?.width ?? 0) : undefined}
          style={styles.title}
        >
          {title}
        </Text>
        {scrolling ? <><View style={styles.titleMarqueeGap} /><Text accessible={false} importantForAccessibility="no" numberOfLines={Platform.OS === 'web' ? undefined : 1} style={styles.title}>{title}</Text></> : null}
      </Animated.View>
    </View>
  );
}

export function QueueSheet({ currentTrackId, onClose, onSelect, open }: { currentTrackId: string | null; onClose(): void; onSelect(track: MusicTrack): void; open: boolean }) {
  const insets = useSafeAreaInsets();
  const player = useMusicPlayer();
  const { media, musicCollectionEntries, musicTracks, people } = useAppState();
  const [selectingPerson, setSelectingPerson] = useState(false);
  const playableTrackIds = useMemo(() => {
    const mediaIds = new Set(media.map((item) => item.id));
    return new Set(musicTracks.filter((track) => mediaIds.has(track.mediaId)).map((track) => track.id));
  }, [media, musicTracks]);
  const peopleWithMusic = useMemo(() => people.map((person) => ({
    person,
    count: new Set(musicCollectionEntries.filter((entry) => entry.targetType === 'person' && entry.targetId === person.id && playableTrackIds.has(entry.trackId)).map((entry) => entry.trackId)).size,
  })).filter((item) => item.count > 0), [musicCollectionEntries, people, playableTrackIds]);
  const selectedPerson = people.find((person) => person.id === player.queuePersonId) ?? null;
  const sources: Array<{ id: QueueSourceControl; label: string }> = player.queuePlaylistId
    ? [{ id: 'playlist', label: '当前歌单' }, ...SOURCES]
    : SOURCES;
  useEffect(() => {
    if (open) setSelectingPerson(false);
  }, [open]);

  const selectSource = (source: QueueSourceControl) => {
    if (source === 'people') {
      setSelectingPerson(true);
      return;
    }
    setSelectingPerson(false);
    player.setQueueSource(source);
  };

  const selectPerson = (personId: string) => {
    player.setQueueSource('person', personId);
    setSelectingPerson(false);
  };

  const queueListRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!open || selectingPerson) return;
    const index = player.queue.findIndex((track) => track.id === currentTrackId);
    if (index < 0) return;
    const timer = setTimeout(() => {
      queueListRef.current?.scrollTo({ y: Math.max(0, index * 62 - 124), animated: true });
    }, 260);
    return () => clearTimeout(timer);
  }, [currentTrackId, open, player.queue, selectingPerson]);

  return (
    <DraggableBottomSheet accessibilityLabel="播放队列，向下拖动关闭" backdropStyle={styles.backdrop} onClose={onClose} open={open} sheetStyle={[styles.queueSheet, { paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.md) }]}>
            <View style={styles.queueHeader}>
              {selectingPerson ? <Pressable accessibilityLabel="返回播放队列" onPress={() => setSelectingPerson(false)} style={styles.queueBack}><SymbolView name={{ android: 'arrow_back', ios: 'chevron.left', web: 'arrow_back' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></Pressable> : null}
              <View style={styles.queueHeaderCopy}><Text style={styles.queueTitle}>{selectingPerson ? '选择人物' : selectedPerson && player.queueSource === 'person' ? `${selectedPerson.name}喜欢的音乐` : '播放队列'}</Text><Text style={styles.queueCount}>{selectingPerson ? peopleWithMusic.length ? `${peopleWithMusic.length} 个人物有收藏` : '' : `${player.queue.length} 首`}</Text></View>
            </View>
            {selectingPerson ? (
              <ScrollView contentContainerStyle={styles.peopleContent} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.queueList}>
                {peopleWithMusic.map(({ person, count }) => {
                  const avatar = person.avatarMediaId ? media.find((item) => item.id === person.avatarMediaId) : null;
                  const selected = person.id === player.queuePersonId;
                  const displayName = personDisplayName(person);
                  return <Pressable key={person.id} accessibilityLabel={`查看${displayName}喜欢的音乐`} accessibilityState={{ selected }} onPress={() => selectPerson(person.id)} style={({ pressed }) => [styles.personChoice, selected && styles.personChoiceSelected, pressed && styles.pressed]}><InitialAvatar label={displayName} seed={person.id} size={44} uri={avatar?.localPath} /><View style={styles.personChoiceCopy}><Text numberOfLines={1} style={[styles.personChoiceName, selected && styles.personChoiceNameSelected]}>{displayName}</Text><Text style={styles.personChoiceMeta}>{count} 首喜欢的音乐</Text></View><SymbolView name={{ android: selected ? 'check' : 'chevron_right', ios: selected ? 'checkmark' : 'chevron.right', web: selected ? 'check' : 'chevron_right' }} size={18} tintColor={selected ? colors.life : colors.inkFaint} type="hierarchical" /></Pressable>;
                })}
                {peopleWithMusic.length === 0 ? <View style={styles.queueEmpty}><Text style={styles.emptyText}>还没有人物收藏音乐</Text></View> : null}
              </ScrollView>
            ) : (
              <>
                <View style={styles.sources}>{sources.map((source) => {
                  const selected = source.id === 'people' ? player.queueSource === 'person' : player.queueSource === source.id;
                  return <Pressable key={source.id} accessibilityState={{ selected }} onPress={() => selectSource(source.id)} style={[styles.source, selected && styles.sourceActive]}><Text style={[styles.sourceText, selected && styles.sourceTextActive]}>{source.label}</Text></Pressable>;
                })}</View>
                <ScrollView ref={queueListRef} contentContainerStyle={styles.queueContent} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.queueList}>{player.queue.map((track, index) => <Pressable key={track.id} onPress={() => onSelect(track)} style={({ pressed }) => [styles.queueRow, track.id === currentTrackId && styles.queueRowActive, pressed && styles.pressed]}><View style={styles.queueState}><Text style={styles.queueIndex}>{index + 1}</Text></View><MusicCover media={media.find((item) => item.id === track.coverMediaId)} size={42} style={styles.queueCover} /><View style={styles.queueCopy}><View style={styles.queueTrackTitleRow}><Text numberOfLines={1} style={[styles.queueTrackTitle, track.id === currentTrackId && styles.queueTrackTitleActive]}>{track.title}</Text><MusicQualityBadge quality={track.quality} /></View><Text numberOfLines={1} style={styles.queueTrackMeta}>{track.artist || '未知艺术家'}{track.album ? ` / ${track.album}` : ''}</Text></View></Pressable>)}{player.queue.length === 0 ? <View style={styles.queueEmpty}><Text style={styles.emptyText}>当前来源没有音乐</Text></View> : null}</ScrollView>
              </>
            )}
    </DraggableBottomSheet>
  );
}

function RecordPlayer({ cover, playing, scale }: { cover?: Media | null; playing: boolean; scale: number }) {
  const rotation = useRef(new Animated.Value(0)).current;
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);
  const tonearmPose = useRef(new Animated.Value(playing ? 1 : 0)).current;
  const gradId = useId().replace(/[:]/g, '');

  useEffect(() => {
    let mounted = true;
    const spin = (from: number) => {
      if (!mounted) return;
      const duration = Math.max(220, Math.round((1 - from) * RECORD_ROTATION_DURATION));
      rotation.setValue(from);
      const animation = Animated.timing(rotation, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' });
      animationRef.current = animation;
      animation.start(({ finished }) => {
        if (!mounted || !finished) return;
        rotation.setValue(0);
        spin(0);
      });
    };

    if (playing) {
      rotation.stopAnimation((value) => spin(value % 1));
    } else {
      animationRef.current?.stop();
      rotation.stopAnimation();
    }
    return () => {
      mounted = false;
      animationRef.current?.stop();
      rotation.stopAnimation();
    };
  }, [playing, rotation]);

  useEffect(() => {
    Animated.timing(tonearmPose, {
      toValue: playing ? 1 : 0,
      duration: TONEARM_ANIMATION_DURATION,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [playing, tonearmPose]);

  const recordRotation = rotation.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const tonearmRotation = tonearmPose.interpolate({ inputRange: [0, 1], outputRange: ['-58deg', '0deg'] });
  const tonearmOpacity = tonearmPose.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] });
  const grooveRadii = [118, 112, 106, 100, 94, 88, 82, 76, 70, 64, 58];
  return (
    <View style={[styles.recordViewport, { width: 274 * scale, height: 270 * scale }]}>
      <View style={[styles.recordStage, { transform: [{ scale }] }]}>
        <View style={[styles.recordAura, playing && styles.recordAuraPlaying, { pointerEvents: 'none' }]} />
        <Animated.View style={[styles.record, { transform: [{ rotate: recordRotation }] }]}>
          <Svg height={246} style={StyleSheet.absoluteFill} viewBox="0 0 246 246" width={246}>
            <Defs>
              <LinearGradient id={`vinyl-${gradId}`} x1="0" x2="1" y1="0" y2="1">
                <Stop offset="0%" stopColor="#1A1E1C" />
                <Stop offset="36%" stopColor="#2A302D" />
                <Stop offset="55%" stopColor="#141816" />
                <Stop offset="82%" stopColor="#262C29" />
                <Stop offset="100%" stopColor="#111412" />
              </LinearGradient>
            </Defs>
            <Circle cx="123" cy="123" fill={`url(#vinyl-${gradId})`} r="123" />
            {grooveRadii.map((r, index) => (
              <Circle
                key={r}
                cx="123"
                cy="123"
                fill="none"
                r={r}
                stroke={index % 3 === 0 ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.05)'}
                strokeWidth={index === 0 ? 1.2 : 0.7}
              />
            ))}
          </Svg>
          <View style={styles.recordRing}>
            <View style={styles.recordLabel}>
              <MusicCover media={cover} size={92} style={styles.recordCover} />
              <View style={styles.recordLabelRim}>
                <View style={styles.recordHole} />
              </View>
            </View>
          </View>
        </Animated.View>
        <View style={[styles.recordStaticSheen, { pointerEvents: 'none' }]}>
          <Svg height={246} viewBox="0 0 246 246" width={246}>
            <Defs>
              <LinearGradient id={`sheen-${gradId}`} x1="0" x2="1" y1="0" y2="1">
                <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
                <Stop offset="32%" stopColor="#FFFFFF" stopOpacity="0.02" />
                <Stop offset="68%" stopColor="#FFFFFF" stopOpacity="0" />
                <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.11" />
              </LinearGradient>
            </Defs>
            <Path d="M123 123 L32 24 A123 123 0 0 1 110 2 Z" fill={`url(#sheen-${gradId})`} />
            <Path d="M123 123 L214 222 A123 123 0 0 1 136 244 Z" fill={`url(#sheen-${gradId})`} />
          </Svg>
        </View>
        <View style={[styles.tonearm, { pointerEvents: 'none' }]}>
          <Animated.View style={[styles.tonearmAssembly, { opacity: tonearmOpacity, transform: [{ rotate: tonearmRotation }] }]}>
            <View style={styles.tonearmPivot}><View style={styles.tonearmPivotCore} /></View>
            <View style={styles.tonearmArm} />
            <View style={styles.tonearmHead}>
              <View style={[styles.tonearmIndicator, playing && styles.tonearmIndicatorPlaying]} />
              <View style={styles.tonearmNeedle} />
            </View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

function PlayerIcon({ accessibilityLabel, active = false, icon, large = false, onPress }: { accessibilityLabel: string; active?: boolean; icon: ComponentProps<typeof SymbolView>['name']; large?: boolean; onPress(): void }) {
  return <Pressable accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [large ? styles.transportButton : styles.utilityButton, active && styles.utilityButtonActive, pressed && styles.pressed]}><SymbolView name={icon} size={CONTROL_ICON_SIZE} tintColor={active ? colors.life : large ? colors.ink : colors.inkSoft} type="hierarchical" /></Pressable>;
}

function nextPlaybackMode(mode: MusicPlaybackMode): MusicPlaybackMode {
  return mode === 'list' ? 'shuffle' : mode === 'shuffle' ? 'single' : 'list';
}

function playbackModePresentation(mode: MusicPlaybackMode): { icon: ComponentProps<typeof SymbolView>['name']; label: string } {
  if (mode === 'shuffle') return { icon: { android: 'shuffle', ios: 'shuffle', web: 'shuffle' }, label: '随机播放' };
  if (mode === 'single') return { icon: { android: 'repeat_one', ios: 'repeat.1', web: 'repeat_one' }, label: '单曲循环' };
  return { icon: { android: 'repeat', ios: 'repeat', web: 'repeat' }, label: '列表循环' };
}

function formatTime(value: number) {
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatTrackDurationShort(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return '—';
  return formatTime(durationMs / 1000);
}

function formatSleepTimerRemaining(endsAt: number, now: number): string {
  const remainingSeconds = Math.max(0, Math.ceil((endsAt - now) / 1_000));
  if (remainingSeconds < 60) return '不足 1 分钟';
  return `剩余 ${Math.ceil(remainingSeconds / 60)} 分钟`;
}

function MoreMenuItem({ icon, label, onPress }: { icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}><SymbolView name={icon} size={18} tintColor={colors.ink} type="hierarchical" /><Text style={styles.menuItemText}>{label}</Text></Pressable>;
}

function VerticalMoreIcon() {
  return <SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} style={{ pointerEvents: 'none' }} size={20} tintColor={colors.inkSoft} type="hierarchical" />;
}

const FROSTED_PANEL_STYLE = Platform.OS === 'web'
  ? ({ backdropFilter: 'blur(20px) saturate(140%)', WebkitBackdropFilter: 'blur(20px) saturate(140%)' } as unknown as ViewStyle)
  : undefined;

const MARQUEE_MASK_STYLE = Platform.OS === 'web'
  ? ({
      maskImage: 'linear-gradient(to right, transparent 0%, black 14px, black calc(100% - 20px), transparent 100%)',
      WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 14px, black calc(100% - 20px), transparent 100%)',
    } as unknown as ViewStyle)
  : undefined;

const styles = createThemedStyles(() => ({
  safe: { flex: 1, backgroundColor: colors.paper },
  header: { minHeight: 58, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' },
  headerSide: { width: 88, flexDirection: 'row', alignItems: 'center' },
  headerSideRight: { justifyContent: 'flex-end' },
  headerButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, alignItems: 'center' },
  headerTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  headerMeta: { marginTop: 2, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  playerBody: { flex: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, alignItems: 'center' },
  recordArea: { flex: 1, minHeight: 218, width: '100%', alignItems: 'center', justifyContent: 'center' },
  desktopStageCol: { flex: 1, minWidth: 0, position: 'relative', overflow: 'hidden', paddingHorizontal: 40, paddingVertical: 24, alignItems: 'center', justifyContent: 'center' },
  desktopPlinth: {
    padding: 22,
    borderRadius: 38,
    backgroundColor: getActiveColorTheme() === 'midnight' ? withAlpha(colors.sheet, 0.56) : withAlpha(colors.sheet, 0.52),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: getActiveColorTheme() === 'midnight' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(18, 26, 22, 0.08)',
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 24px 54px rgba(0, 0, 0, 0.58)'
      : '0 22px 48px rgba(18, 26, 22, 0.14)',
  },
  desktopPlinthPlaying: {
    boxShadow: getActiveColorTheme() === 'midnight'
      ? `0 26px 60px rgba(0, 0, 0, 0.62), 0 0 38px ${withAlpha(colors.life, 0.18)}`
      : `0 24px 56px ${withAlpha(colors.life, 0.22)}`,
  },
  desktopTrackIdentity: { width: '100%', maxWidth: 420, marginTop: 22, alignItems: 'center' },
  desktopMetaLine: { marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  desktopTimeline: { width: '100%', maxWidth: 420, marginTop: 20, position: 'relative' },
  desktopHoverTime: { position: 'absolute', top: -20, transform: [{ translateX: -18 }], paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.ink },
  desktopHoverTimeText: { color: colors.paper, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  desktopProgressRailHover: { height: 6 },
  progressFillGlow: { boxShadow: `0 0 10px ${withAlpha(colors.life, 0.42)}` },
  desktopProgressThumb: { width: 12, height: 12, marginRight: -6, borderWidth: 2, borderColor: colors.sheet, borderRadius: 6, backgroundColor: colors.life, opacity: 0 },
  desktopProgressThumbVisible: { opacity: 1 },
  desktopDeck: {
    width: '100%',
    maxWidth: 420,
    marginTop: 14,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 10,
    borderWidth: 1,
    borderColor: withAlpha(colors.line, 0.85),
    borderRadius: 20,
    backgroundColor: withAlpha(colors.sheet, 0.76),
    alignItems: 'center',
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 14px 32px rgba(0, 0, 0, 0.46)'
      : '0 12px 28px rgba(18, 26, 22, 0.08)',
  },
  desktopControlsRow: { width: '100%', maxWidth: 310, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopPlayButton: { width: 54, height: 54, alignItems: 'center', justifyContent: 'center', borderRadius: 27, backgroundColor: colors.life },
  desktopPlayGlow: { boxShadow: `0 8px 22px ${withAlpha(colors.life, 0.36)}` },
  desktopUtilityBar: { width: '100%', marginTop: 10, paddingTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: withAlpha(colors.line, 0.7) },
  desktopVolumeGroup: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  desktopVolumeBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopVolumeHit: { width: 88, height: 24, justifyContent: 'center' },
  desktopVolumeTrack: { width: '100%', height: 4, borderRadius: 2, backgroundColor: colors.line },
  desktopVolumeFill: { height: 4, justifyContent: 'center', alignItems: 'flex-end', borderRadius: 2, backgroundColor: colors.life },
  desktopVolumeThumb: { width: 10, height: 10, marginRight: -5, borderRadius: 5, backgroundColor: colors.life },
  desktopQueueCol: { flex: 1, width: '100%', minHeight: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: withAlpha(colors.sheet, 0.88) },
  desktopQueueHead: { minHeight: 54, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopQueueBack: { width: 28, height: 28, marginLeft: -6, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopQueueHeadCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  desktopQueueTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16, fontWeight: '600' },
  desktopQueueCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopQueueSources: { marginHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: spacing.xs, padding: 2, flexDirection: 'row', gap: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.paper },
  desktopQueueSource: { flex: 1, minHeight: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopQueueSourceActive: { backgroundColor: colors.sheet },
  desktopQueueSourceText: { color: colors.inkFaint, fontSize: typography.size.meta },
  desktopQueueSourceTextActive: { color: colors.lifeDeep, fontWeight: '700' },
  desktopQueueScroll: { flex: 1, minHeight: 0 },
  desktopQueueList: { padding: spacing.sm, paddingBottom: spacing.xl },
  desktopQueueRow: { minHeight: 50, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 8 },
  desktopQueueIdxSlot: { width: 22, alignItems: 'center', justifyContent: 'center' },
  desktopQueueCover: { borderRadius: 6 },
  desktopQueueCopy: { flex: 1, minWidth: 0 },
  desktopQueueArtist: { marginTop: 2, color: colors.inkFaint, fontSize: 11 },
  desktopQueueDur: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  desktopInlineQueueIndex: { width: 20, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, textAlign: 'center', ...TABULAR_NUMS },
  recordViewport: { alignItems: 'center', justifyContent: 'center' },
  recordStage: { width: 274, height: 270, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  recordAura: { position: 'absolute', width: 256, height: 256, borderRadius: 128, backgroundColor: 'transparent' },
  recordAuraPlaying: { boxShadow: `0 0 46px ${withAlpha(colors.life, 0.28)}` },
  record: { width: 246, height: 246, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 123, backgroundColor: colors.codeBackground, boxShadow: getActiveColorTheme() === 'midnight' ? '0px 16px 36px rgba(0, 0, 0, 0.62)' : '0px 14px 32px rgba(18, 26, 22, 0.28)', elevation: 8 },
  recordStaticSheen: { position: 'absolute', width: 246, height: 246, borderRadius: 123, overflow: 'hidden' },
  recordRing: { width: 112, height: 112, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', borderRadius: 56 },
  recordLabel: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center', borderRadius: 48, backgroundColor: colors.life, overflow: 'hidden' },
  recordCover: { position: 'absolute', borderRadius: 46 },
  recordLabelRim: { width: 90, height: 90, alignItems: 'center', justifyContent: 'center', borderWidth: 1.2, borderColor: 'rgba(255,255,255,0.45)', borderRadius: 45 },
  recordHole: { width: 11, height: 11, borderWidth: 2, borderColor: 'rgba(255,255,255,0.9)', borderRadius: 5.5, backgroundColor: colors.codeBackground },
  tonearm: { position: 'absolute', top: 4, right: 2, width: 96, height: 152 },
  tonearmAssembly: { position: 'absolute', top: 0, right: 0, width: 96, height: 152, transformOrigin: [81.5, 13.5, 0] },
  tonearmPivot: { position: 'absolute', top: 3, right: 3, width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 2.5, borderColor: colors.inkSoft, borderRadius: 11, backgroundColor: colors.sheet, boxShadow: getActiveColorTheme() === 'midnight' ? '0px 2px 8px rgba(0, 0, 0, 0.56)' : '0px 2px 6px rgba(18, 26, 22, 0.22)', elevation: 2 },
  tonearmPivotCore: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.inkSoft },
  tonearmArm: { position: 'absolute', top: 35, right: 4, width: 76, height: 5, borderRadius: 2.5, backgroundColor: colors.inkSoft, transform: [{ rotate: '-43deg' }] },
  tonearmHead: { position: 'absolute', top: 58, right: 66, width: 24, height: 13, borderRadius: 3, backgroundColor: colors.ink, transform: [{ rotate: '-43deg' }], alignItems: 'center', justifyContent: 'center' },
  tonearmIndicator: { width: 4, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.28)' },
  tonearmIndicatorPlaying: { backgroundColor: colors.sun, boxShadow: `0 0 6px ${colors.sun}` },
  tonearmNeedle: { position: 'absolute', bottom: -7, left: 10, width: 2, height: 9, backgroundColor: colors.life },
  controlPanel: { width: '100%', maxWidth: 480, alignItems: 'center' },
  trackIdentity: { width: '100%', minHeight: 62, alignItems: 'center', justifyContent: 'center' },
  titleViewport: { width: '100%', height: 31, overflow: 'hidden' },
  titleTrack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  titleTrackStill: { alignSelf: 'center' },
  titleTrackScrolling: { paddingLeft: 14 },
  title: { flexShrink: 0, color: colors.ink, fontFamily: typography.display, fontSize: 24, lineHeight: 31, ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap', maxWidth: 'none' } as object) : null) },
  titleMarqueeGap: { width: TITLE_MARQUEE_GAP },
  artist: { maxWidth: '100%', marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, textAlign: 'center' },
  timeline: { width: '100%', marginTop: spacing.md },
  progressTrack: { width: '100%', height: 32, justifyContent: 'center' },
  progressRail: { width: '100%', height: 5, justifyContent: 'center', borderRadius: 3, backgroundColor: colors.line },
  progressFill: { height: 5, minWidth: 4, justifyContent: 'center', alignItems: 'flex-end', borderRadius: 3, backgroundColor: colors.life },
  progressThumbScrubbing: { transform: [{ scale: 1.35 }] },
  progressThumb: { width: 14, height: 14, marginRight: -7, borderWidth: 2, borderColor: colors.sheet, borderRadius: 7, backgroundColor: colors.life, boxShadow: getActiveColorTheme() === 'midnight' ? '0px 0px 4px rgba(0, 0, 0, 0.48)' : '0px 0px 3px rgba(18, 26, 22, 0.18)', elevation: 2 },
  timeRow: { marginTop: 2, flexDirection: 'row', justifyContent: 'space-between' },
  timeText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  controls: { width: '100%', marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  utilityButton: { width: 42, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  utilityButtonActive: { backgroundColor: colors.lifeLight },
  transportButton: { width: 52, height: 56, alignItems: 'center', justifyContent: 'center' },
  playButton: { width: 68, height: 68, alignItems: 'center', justifyContent: 'center', borderRadius: 34, backgroundColor: colors.life },
  statusActions: { minHeight: 30, marginTop: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  modeLabel: { color: colors.inkFaint, fontSize: 11 },
  sleepTimer: { minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  sleepTimerActive: { paddingHorizontal: spacing.sm, borderRadius: 10, backgroundColor: colors.lifeLight },
  sleepTimerTextActive: { color: colors.life, fontSize: 11, fontWeight: '700', ...TABULAR_NUMS },
  menuBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 5 },
  moreMenu: { position: 'absolute', zIndex: 6, minWidth: 170, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, ...floatingShadow(), elevation: 6 },
  menuItem: { minHeight: 46, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  menuItemText: { color: colors.ink, fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.58 },
  error: { width: '100%', minHeight: 42, marginTop: spacing.sm, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 10, backgroundColor: colors.dangerLight },
  errorText: { flex: 1, color: colors.danger, fontSize: 11 },
  errorAction: { marginLeft: spacing.md, color: colors.danger, fontSize: 11, fontWeight: '700' },
  empty: { flex: 1, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  emptyDisc: { borderRadius: 48 },
  emptyTitle: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 19 },
  emptyText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  emptyActions: { marginTop: spacing.lg, flexDirection: 'row', gap: spacing.sm },
  emptyPrimary: { minHeight: 44, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  emptyPrimaryText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  emptySecondary: { minHeight: 44, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12 },
  emptySecondaryText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdropStrong },
  queueSheet: { maxHeight: '78%', paddingTop: spacing.md, paddingHorizontal: spacing.lg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.sheet },
  queueSheetTouch: { flexShrink: 1 },
  queueGrabber: { minHeight: 24, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line },
  queueHeader: { minHeight: 50, flexDirection: 'row', alignItems: 'center' },
  queueBack: { width: 40, height: 44, marginLeft: -spacing.sm, alignItems: 'center', justifyContent: 'center' },
  queueHeaderCopy: { flex: 1, minWidth: 0 },
  queueTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  queueCount: { marginTop: 3, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  sources: { marginTop: spacing.sm, padding: 3, flexDirection: 'row', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  source: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  sourceActive: { backgroundColor: colors.sheet },
  sourceText: { color: colors.inkFaint, fontSize: 11 },
  sourceTextActive: { color: colors.life, fontWeight: '700' },
  queueList: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: spacing.md },
  queueContent: { paddingBottom: spacing.md },
  queueRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  queueRowActive: { backgroundColor: colors.lifeLight },
  queueState: { width: 38, alignItems: 'center', justifyContent: 'center' },
  queueIndex: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  queueCover: { marginRight: spacing.sm, borderRadius: 8 },
  queueCopy: { flex: 1, minWidth: 0, paddingRight: spacing.md },
  queueTrackTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  queueTrackTitleRow: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  queueTrackTitleActive: { color: colors.life },
  queueTrackMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11 },
  queueEmpty: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  peopleContent: { paddingBottom: spacing.md },
  personChoice: { minHeight: 66, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  personChoiceSelected: { backgroundColor: colors.lifeLight },
  personChoiceCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  personChoiceName: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  personChoiceNameSelected: { color: colors.life },
  personChoiceMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
}));
