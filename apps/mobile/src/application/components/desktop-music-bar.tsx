import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View, type GestureResponderEvent, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { SymbolView } from 'expo-symbols';
import { colors, getActiveColorTheme, spacing, typography } from '@still-alive/tokens';
import type { MusicPlaybackMode, MusicTrack } from '@still-alive/types';
import { useMusicPlayer } from '../../features/music/music-player-state';
import { MusicCover } from '../../features/music/music-cover';
import { AudioEqualizer } from '../../features/music/music-visuals';
import { QueueSheet } from '../../features/music/music-player-screen';
import { useAppState } from '../state/app-state';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';

const MODE_ORDER: MusicPlaybackMode[] = ['list', 'shuffle', 'single'];
const MODE_LABEL: Record<MusicPlaybackMode, string> = {
  list: '列表循环',
  shuffle: '随机播放',
  single: '单曲循环',
};

const BUBBLE_SIZE = 56;
const BUBBLE_EXPANDED_WIDTH = 342;
const BUBBLE_EXPANDED_HEIGHT = 58;
const BUBBLE_EDGE_MARGIN = 18;
const BUBBLE_TOP_SAFE = 52;

let savedBubblePos: { x: number; y: number } | null = null;

function isDesktopMusicSection(pathname: string): boolean {
  return pathname === '/music-box'
    || pathname === '/music-playlist'
    || pathname.startsWith('/music-playlist/')
    || pathname === '/person/music';
}

function clampBubblePos(pos: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  const maxX = Math.max(BUBBLE_EDGE_MARGIN, width - BUBBLE_SIZE - BUBBLE_EDGE_MARGIN);
  const maxY = Math.max(BUBBLE_TOP_SAFE, height - BUBBLE_SIZE - BUBBLE_EDGE_MARGIN);
  return {
    x: Math.max(BUBBLE_EDGE_MARGIN, Math.min(maxX, Math.round(pos.x))),
    y: Math.max(BUBBLE_TOP_SAFE, Math.min(maxY, Math.round(pos.y))),
  };
}

/** 桌面端音乐播放控制：在音乐分区显示底部播放栏，在其他页面显示可拖拽悬浮气泡。 */
export function DesktopMusicBar() {
  const router = useRouter();
  const pathname = usePathname();
  const player = useMusicPlayer();
  const { media } = useAppState();
  const [queueOpen, setQueueOpen] = useState(false);
  const [infoHovered, setInfoHovered] = useState(false);
  const [progressHovered, setProgressHovered] = useState(false);
  const [progressHoverRatio, setProgressHoverRatio] = useState<number | null>(null);
  const [volumeHovered, setVolumeHovered] = useState(false);
  const progressWidthRef = useRef(0);
  const volumeWidthRef = useRef(72);
  const current = player.currentTrack;
  if (!current || pathname === '/music-player' || pathname === '/reader') return null;

  const duration = player.duration || (current.durationMs ?? 0) / 1000;
  const progress = duration > 0 ? Math.min(1, Math.max(0, player.currentTime / duration)) : 0;
  const displayVolume = player.muted ? 0 : player.volume;
  const nextMode = MODE_ORDER[(MODE_ORDER.indexOf(player.mode) + 1) % MODE_ORDER.length];
  const coverMedia = media.find((item) => item.id === current.coverMediaId);

  const selectQueuedTrack = (track: MusicTrack) => {
    const sourceId = player.queueSource === 'person' ? player.queuePersonId : player.queueSource === 'playlist' ? player.queuePlaylistId : null;
    void player.playTrack(track.id, player.queue.map((item) => item.id), player.queueSource, sourceId);
  };

  if (!isDesktopMusicSection(pathname)) {
    return (
      <>
        <DesktopMusicBubble
          coverMedia={coverMedia}
          current={current}
          onClose={player.close}
          onNext={() => void player.next()}
          onOpenPlayer={() => router.push('/music-player' as never)}
          onOpenQueue={() => setQueueOpen(true)}
          onPrevious={() => void player.previous()}
          onToggle={player.toggle}
          pathname={pathname}
          playing={player.playing}
          progress={progress}
          queueOpen={queueOpen}
        />
        <QueueSheet currentTrackId={current.id} onClose={() => setQueueOpen(false)} onSelect={selectQueuedTrack} open={queueOpen} />
      </>
    );
  }

  const ratioFromEvent = (event: GestureResponderEvent, width: number): number => {
    if (width <= 0) return 0;
    return Math.max(0, Math.min(1, event.nativeEvent.locationX / width));
  };

  const handleSeek = (event: GestureResponderEvent) => {
    if (duration <= 0) return;
    const ratio = ratioFromEvent(event, progressWidthRef.current);
    void player.seekTo(ratio * duration);
  };

  const handleVolume = (event: GestureResponderEvent) => {
    player.setVolume(ratioFromEvent(event, volumeWidthRef.current));
  };

  const modeIcon = player.mode === 'shuffle'
    ? { android: 'shuffle' as const, ios: 'shuffle' as const, web: 'shuffle' as const }
    : player.mode === 'single'
      ? { android: 'repeat_one' as const, ios: 'repeat.1' as const, web: 'repeat_one' as const }
      : { android: 'repeat' as const, ios: 'repeat' as const, web: 'repeat' as const };

  const volumeIcon = displayVolume === 0
    ? { android: 'volume_off' as const, ios: 'speaker.slash' as const, web: 'volume_off' as const }
    : displayVolume < 0.5
      ? { android: 'volume_down' as const, ios: 'speaker.wave.1' as const, web: 'volume_down' as const }
      : { android: 'volume_up' as const, ios: 'speaker.wave.2' as const, web: 'volume_up' as const };

  return (
    <>
      <View style={[styles.bar, FROSTED_BAR_STYLE]} testID="desktop-music-bar">
        <Pressable
          accessibilityLabel="打开音乐播放页"
          accessibilityRole="button"
          onHoverIn={() => setInfoHovered(true)}
          onHoverOut={() => setInfoHovered(false)}
          onPress={() => router.push('/music-player' as never)}
          style={({ pressed }) => [styles.info, infoHovered && styles.infoHover, pressed && styles.pressed]}
        >
          <View style={styles.coverWrap}>
            <View style={styles.vinylRim} testID={player.playing ? 'music-mini-spin-playing' : 'music-mini-spin-idle'}>
              <MusicCover media={coverMedia} size={36} style={styles.cover} />
              <View style={[styles.spindleDot, { pointerEvents: 'none' }]} />
            </View>
            {infoHovered ? (
              <View style={[styles.coverOverlay, { pointerEvents: 'none' }]}>
                <SymbolView name={{ android: 'open_in_full', ios: 'arrow.up.left.and.arrow.down.right', web: 'open_in_full' }} size={14} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
              </View>
            ) : null}
          </View>
          <View style={styles.copy}>
            <View style={styles.titleRow}>
              <Text numberOfLines={1} style={styles.title}>{current.title}</Text>
              {player.playing ? <AudioEqualizer playing size="sm" style={styles.titleEq} /> : null}
            </View>
            <Text numberOfLines={1} style={styles.artist}>{current.artist || '未知艺术家'}</Text>
          </View>
        </Pressable>

        <View style={styles.center}>
          <View style={styles.controls}>
            <Pressable
              accessibilityLabel={`播放模式：${MODE_LABEL[player.mode]}，点击切换`}
              accessibilityRole="button"
              hitSlop={4}
              onPress={() => void player.setMode(nextMode)}
              style={({ pressed }) => [styles.secondaryIcon, pressed && styles.pressed]}
            >
              <SymbolView name={modeIcon} size={15} tintColor={player.mode === 'list' ? colors.inkFaint : colors.life} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="上一首" accessibilityRole="button" hitSlop={4} onPress={() => void player.previous()} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'skip_previous', ios: 'backward.end.fill', web: 'skip_previous' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel={player.playing ? '暂停音乐' : '播放音乐'} accessibilityRole="button" hitSlop={4} onPress={player.toggle} style={({ pressed }) => [styles.play, player.playing && styles.playActiveGlow, pressed && styles.pressed]}>
              <SymbolView name={{ android: player.playing ? 'pause' : 'play_arrow', ios: player.playing ? 'pause.fill' : 'play.fill', web: player.playing ? 'pause' : 'play_arrow' }} size={17} tintColor={colors.onLife} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="下一首" accessibilityRole="button" hitSlop={4} onPress={() => void player.next()} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'skip_next', ios: 'forward.end.fill', web: 'skip_next' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
            </Pressable>
          </View>
          <View style={styles.progressRow}>
            <Text style={styles.time}>{formatTime(player.currentTime)}</Text>
            <View
              style={styles.progressOuter}
              {...(Platform.OS === 'web'
                ? ({
                    onMouseMove: (event: { currentTarget: { getBoundingClientRect(): DOMRect }; clientX: number }) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      if (rect.width > 0) setProgressHoverRatio(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
                    },
                    onMouseLeave: () => setProgressHoverRatio(null),
                  } as object)
                : {})}
            >
              {progressHoverRatio !== null && duration > 0 ? (
                <View style={[styles.hoverBubble, { left: `${progressHoverRatio * 100}%`, pointerEvents: 'none' }]}>
                  <Text style={styles.hoverBubbleText}>{formatTime(duration * progressHoverRatio)}</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityLabel="播放进度"
                accessibilityRole="adjustable"
                onHoverIn={() => setProgressHovered(true)}
                onHoverOut={() => setProgressHovered(false)}
                onLayout={(event: LayoutChangeEvent) => { progressWidthRef.current = event.nativeEvent.layout.width; }}
                onPress={handleSeek}
                onResponderMove={handleSeek}
                onStartShouldSetResponder={() => true}
                style={styles.progressHitArea}
              >
                <View style={[styles.progressTrack, progressHovered && styles.trackHover, { pointerEvents: 'none' }]}>
                  <View style={[styles.progressFill, progressHovered && styles.trackHover, { width: `${progress * 100}%` }]}>
                    {progressHovered ? <View style={styles.sliderThumb} /> : null}
                  </View>
                </View>
              </Pressable>
            </View>
            <Text style={styles.time}>{formatTime(duration)}</Text>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityLabel={player.muted || displayVolume === 0 ? '取消静音' : '静音'}
            accessibilityRole="button"
            hitSlop={4}
            onPress={player.toggleMute}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <SymbolView name={volumeIcon} size={16} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
          <Pressable
            accessibilityLabel="音量"
            accessibilityRole="adjustable"
            onHoverIn={() => setVolumeHovered(true)}
            onHoverOut={() => setVolumeHovered(false)}
            onLayout={(event: LayoutChangeEvent) => { volumeWidthRef.current = event.nativeEvent.layout.width; }}
            onPress={handleVolume}
            onResponderMove={handleVolume}
            onStartShouldSetResponder={() => true}
            style={styles.volumeHitArea}
          >
            <View style={[styles.progressTrack, volumeHovered && styles.trackHover, { pointerEvents: 'none' }]}>
              <View style={[styles.progressFill, volumeHovered && styles.trackHover, { width: `${displayVolume * 100}%` }]}>
                {volumeHovered ? <View style={styles.sliderThumb} /> : null}
              </View>
            </View>
          </Pressable>
          <Pressable accessibilityLabel="播放队列" accessibilityRole="button" hitSlop={4} onPress={() => setQueueOpen(true)} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'queue_music', ios: 'list.bullet', web: 'queue_music' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
          <Pressable accessibilityLabel="关闭音乐播放器" accessibilityRole="button" hitSlop={4} onPress={player.close} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
          </Pressable>
        </View>
      </View>
      <QueueSheet currentTrackId={current.id} onClose={() => setQueueOpen(false)} onSelect={selectQueuedTrack} open={queueOpen} />
    </>
  );
}

function DesktopMusicBubble({
  coverMedia,
  current,
  onClose,
  onNext,
  onOpenPlayer,
  onOpenQueue,
  onPrevious,
  onToggle,
  pathname,
  playing,
  progress,
  queueOpen,
}: {
  coverMedia: ReturnType<typeof useAppState>['media'][number] | undefined;
  current: MusicTrack;
  playing: boolean;
  progress: number;
  queueOpen: boolean;
  pathname: string;
  onToggle(): void;
  onPrevious(): void;
  onNext(): void;
  onOpenPlayer(): void;
  onOpenQueue(): void;
  onClose(): void;
}) {
  const dimensions = useWindowDimensions();
  const [pos, setPos] = useState<{ x: number; y: number }>(() => (
    clampBubblePos(
      savedBubblePos ?? { x: dimensions.width - BUBBLE_SIZE - 22, y: dimensions.height - BUBBLE_SIZE - 22 },
      dimensions.width,
      dimensions.height,
    )
  ));
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);

  // 窗口缩放时把气泡限制在可视范围内
  useEffect(() => {
    setPos((currentPos) => {
      const next = clampBubblePos(currentPos, dimensions.width, dimensions.height);
      savedBubblePos = next;
      return next;
    });
  }, [dimensions.width, dimensions.height]);

  useEffect(() => {
    setExpanded(false);
  }, [pathname]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !expanded || queueOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded, queueOpen]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !dragging) return;
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 5) drag.moved = true;
      const next = clampBubblePos({ x: drag.originX + dx, y: drag.originY + dy }, dimensions.width, dimensions.height);
      savedBubblePos = next;
      setPos(next);
    };
    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragging(false);
      if (drag && !drag.moved) {
        setExpanded(true);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, dimensions.width, dimensions.height]);

  const isExpanded = (expanded || queueOpen) && !dragging;
  const ringRadius = 25;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - progress);

  const anchorRight = pos.x + BUBBLE_SIZE / 2 > dimensions.width / 2;
  const expandedLeft = anchorRight
    ? Math.max(BUBBLE_EDGE_MARGIN, Math.min(dimensions.width - BUBBLE_EXPANDED_WIDTH - BUBBLE_EDGE_MARGIN, pos.x + BUBBLE_SIZE - BUBBLE_EXPANDED_WIDTH))
    : Math.max(BUBBLE_EDGE_MARGIN, Math.min(dimensions.width - BUBBLE_EXPANDED_WIDTH - BUBBLE_EDGE_MARGIN, pos.x));
  const expandedTop = Math.max(BUBBLE_TOP_SAFE, Math.min(dimensions.height - BUBBLE_EXPANDED_HEIGHT - BUBBLE_EDGE_MARGIN, pos.y - 1));

  const fixedBase: ViewStyle = Platform.OS === 'web'
    ? ({ position: 'fixed' } as unknown as ViewStyle)
    : { position: 'absolute' };

  return (
    <>
      {expanded && !queueOpen ? (
        <Pressable
          accessibilityLabel="收起悬浮音乐播放器"
          onPress={() => setExpanded(false)}
          style={[fixedBase, styles.bubbleDismissBackdrop]}
        />
      ) : null}

      {isExpanded ? (
        <View
          testID="desktop-music-bubble-expanded"
          style={[
            fixedBase,
            styles.bubbleExpanded,
            FROSTED_BAR_STYLE,
            { left: expandedLeft, top: expandedTop },
          ]}
        >
          <Pressable
            accessibilityLabel="打开音乐播放页"
            accessibilityRole="button"
            onPress={() => { setExpanded(false); onOpenPlayer(); }}
            style={({ pressed }) => [styles.bubbleInfoBtn, pressed && styles.pressed]}
          >
            <View style={styles.bubbleMiniVinyl} testID={playing ? 'music-mini-spin-playing' : 'music-mini-spin-idle'}>
              <MusicCover media={coverMedia} size={34} style={styles.bubbleMiniCover} />
              <View style={[styles.bubbleMiniSpindle, { pointerEvents: 'none' }]} />
            </View>
            <View style={styles.copy}>
              <View style={styles.titleRow}>
                <Text numberOfLines={1} style={styles.title}>{current.title}</Text>
                {playing ? <AudioEqualizer playing size="sm" style={styles.titleEq} /> : null}
              </View>
              <Text numberOfLines={1} style={styles.artist}>{current.artist || '未知艺术家'}</Text>
            </View>
          </Pressable>

          <View style={styles.bubbleControls}>
            <Pressable accessibilityLabel="上一首" accessibilityRole="button" hitSlop={4} onPress={onPrevious} style={({ pressed }) => [styles.bubbleIconBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'skip_previous', ios: 'backward.end.fill', web: 'skip_previous' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel={playing ? '暂停音乐' : '播放音乐'} accessibilityRole="button" hitSlop={4} onPress={onToggle} style={({ pressed }) => [styles.bubblePlayBtn, playing && styles.playActiveGlow, pressed && styles.pressed]}>
              <SymbolView name={{ android: playing ? 'pause' : 'play_arrow', ios: playing ? 'pause.fill' : 'play.fill', web: playing ? 'pause' : 'play_arrow' }} size={16} tintColor={colors.onLife} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="下一首" accessibilityRole="button" hitSlop={4} onPress={onNext} style={({ pressed }) => [styles.bubbleIconBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'skip_next', ios: 'forward.end.fill', web: 'skip_next' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="播放队列" accessibilityRole="button" hitSlop={4} onPress={onOpenQueue} style={({ pressed }) => [styles.bubbleIconBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'queue_music', ios: 'list.bullet', web: 'queue_music' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="关闭音乐播放器" accessibilityRole="button" hitSlop={4} onPress={onClose} style={({ pressed }) => [styles.bubbleIconBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
            </Pressable>
          </View>

          <View style={[styles.bubbleProgressTrack, { pointerEvents: 'none' }]}>
            <View style={[styles.bubbleProgressFill, { width: `${progress * 100}%` }]} />
          </View>
        </View>
      ) : (
        <View
          accessibilityLabel={`展开迷你播放器，${playing ? '正在播放' : '已暂停'} ${current.title}`}
          accessibilityRole="button"
          testID="desktop-music-bubble"
          style={[
            fixedBase,
            styles.bubbleOrb,
            FROSTED_BAR_STYLE,
            { left: pos.x, top: pos.y },
          ]}
          {...(Platform.OS === 'web'
            ? ({
                onMouseDown: (event: { clientX: number; clientY: number; preventDefault(): void }) => {
                  event.preventDefault();
                  dragRef.current = {
                    startX: event.clientX,
                    startY: event.clientY,
                    originX: pos.x,
                    originY: pos.y,
                    moved: false,
                  };
                  setDragging(true);
                },
              } as object)
            : null)}
        >
          <Svg height={BUBBLE_SIZE} style={styles.bubbleRingSvg} viewBox={`0 0 ${BUBBLE_SIZE} ${BUBBLE_SIZE}`} width={BUBBLE_SIZE}>
            <Circle
              cx={BUBBLE_SIZE / 2}
              cy={BUBBLE_SIZE / 2}
              fill="none"
              r={ringRadius}
              stroke={withAlpha(colors.line, 0.85)}
              strokeWidth={2.4}
            />
            <Circle
              cx={BUBBLE_SIZE / 2}
              cy={BUBBLE_SIZE / 2}
              fill="none"
              r={ringRadius}
              stroke={colors.life}
              strokeDasharray={`${ringCircumference} ${ringCircumference}`}
              strokeDashoffset={ringDashOffset}
              strokeLinecap="round"
              strokeWidth={2.4}
              transform={`rotate(-90 ${BUBBLE_SIZE / 2} ${BUBBLE_SIZE / 2})`}
            />
          </Svg>
          <View style={styles.bubbleVinylWrap} testID={playing ? 'music-mini-spin-playing' : 'music-mini-spin-idle'}>
            <MusicCover media={coverMedia} size={38} style={styles.bubbleOrbCover} />
            <View style={[styles.spindleDot, { pointerEvents: 'none' }]} />
          </View>
          <View style={[styles.bubbleStatusBadge, { pointerEvents: 'none' }]}>
            {playing ? (
              <AudioEqualizer color={colors.onLife} playing size="sm" style={styles.bubbleBadgeEq} />
            ) : (
              <SymbolView name={{ android: 'pause', ios: 'pause.fill', web: 'pause' }} size={10} tintColor={colors.onLife} type="hierarchical" />
            )}
          </View>
        </View>
      )}
    </>
  );
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const FROSTED_BAR_STYLE = Platform.OS === 'web'
  ? ({ backdropFilter: 'blur(20px) saturate(145%)', WebkitBackdropFilter: 'blur(20px) saturate(145%)' } as unknown as ViewStyle)
  : undefined;

const styles = createThemedStyles(() => ({
  bar: {
    height: 64,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: withAlpha(colors.sheet, 0.92),
    flexShrink: 0,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 -6px 22px rgba(0, 0, 0, 0.42)'
      : '0 -4px 18px rgba(18, 26, 22, 0.04)',
  },
  info: { width: 276, minWidth: 0, padding: 5, marginLeft: -5, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 10 },
  infoHover: { backgroundColor: colors.sheetSubtle },
  coverWrap: { position: 'relative', width: 42, height: 42, borderRadius: 21, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  vinylRim: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.codeBackground, borderWidth: 1.5, borderColor: getActiveColorTheme() === 'midnight' ? 'rgba(255, 255, 255, 0.16)' : 'rgba(18, 26, 22, 0.22)', overflow: 'hidden' },
  cover: { borderRadius: 18 },
  spindleDot: { position: 'absolute', width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.codeBackground, borderWidth: 1.2, borderColor: 'rgba(255,255,255,0.72)' },
  coverOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: 'rgba(12, 16, 14, 0.48)' },
  copy: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  title: { flexShrink: 1, color: colors.ink, fontFamily: typography.display, fontSize: 13, fontWeight: '600' },
  titleEq: { flexShrink: 0 },
  artist: { marginTop: 1, color: colors.inkFaint, fontSize: 11 },
  center: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  secondaryIcon: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  skip: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  play: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.life },
  playActiveGlow: { boxShadow: `0 4px 12px ${withAlpha(colors.life, 0.34)}` },
  progressRow: { width: '100%', maxWidth: 460, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  progressOuter: { flex: 1, position: 'relative', justifyContent: 'center' },
  hoverBubble: { position: 'absolute', top: -22, transform: [{ translateX: -18 }], paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: colors.ink },
  hoverBubbleText: { color: colors.paper, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  progressHitArea: { width: '100%', height: 16, justifyContent: 'center' },
  progressTrack: { width: '100%', height: 3, justifyContent: 'center', borderRadius: 3, backgroundColor: colors.lifeLight },
  progressFill: { height: 3, justifyContent: 'center', alignItems: 'flex-end', borderRadius: 3, backgroundColor: colors.life },
  trackHover: { height: 5 },
  sliderThumb: { width: 10, height: 10, marginRight: -5, borderRadius: 5, backgroundColor: colors.life, borderWidth: 1.5, borderColor: colors.sheet },
  time: { minWidth: 32, color: colors.inkFaint, fontSize: 10.5, ...TABULAR_NUMS },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  volumeHitArea: { width: 72, height: 24, marginRight: 4, justifyContent: 'center' },
  iconButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  bubbleDismissBackdrop: { top: 0, right: 0, bottom: 0, left: 0, zIndex: 48 },
  bubbleOrb: {
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: BUBBLE_SIZE / 2,
    zIndex: 49,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: withAlpha(colors.line, 0.9),
    backgroundColor: withAlpha(colors.sheet, 0.92),
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 12px 28px rgba(0, 0, 0, 0.56)'
      : '0 10px 26px rgba(18, 26, 22, 0.18)',
  },
  bubbleRingSvg: { position: 'absolute', top: -1, left: -1 },
  bubbleVinylWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.codeBackground,
  },
  bubbleOrbCover: { borderRadius: 19 },
  bubbleStatusBadge: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.life,
    borderWidth: 1.5,
    borderColor: colors.sheet,
  },
  bubbleBadgeEq: { transform: [{ scale: 0.62 }] },
  bubbleExpanded: {
    width: BUBBLE_EXPANDED_WIDTH,
    height: BUBBLE_EXPANDED_HEIGHT,
    borderRadius: BUBBLE_EXPANDED_HEIGHT / 2,
    zIndex: 49,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: withAlpha(colors.line, 0.9),
    backgroundColor: withAlpha(colors.sheet, getActiveColorTheme() === 'midnight' ? 0.92 : 0.94),
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 16px 38px rgba(0, 0, 0, 0.6)'
      : '0 14px 32px rgba(18, 26, 22, 0.2)',
  },
  bubbleInfoBtn: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 20, paddingRight: 4 },
  bubbleMiniVinyl: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.codeBackground,
    borderWidth: 1.2,
    borderColor: getActiveColorTheme() === 'midnight' ? 'rgba(255, 255, 255, 0.16)' : 'rgba(18, 26, 22, 0.2)',
    overflow: 'hidden',
  },
  bubbleMiniCover: { borderRadius: 17 },
  bubbleMiniSpindle: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: colors.codeBackground, borderWidth: 1, borderColor: 'rgba(255,255,255,0.72)' },
  bubbleControls: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  bubbleIconBtn: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  bubblePlayBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.life, marginHorizontal: 2 },
  bubbleProgressTrack: { position: 'absolute', left: 16, right: 16, bottom: 0, height: 2, backgroundColor: withAlpha(colors.line, 0.55) },
  bubbleProgressFill: { height: 2, backgroundColor: colors.life },
  pressed: { opacity: 0.62 },
}));
