import { usePathname, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { MusicTrack } from '@still-alive/types';
import { useMusicPlayer } from '../../features/music/music-player-state';
import { MusicCover } from '../../features/music/music-cover';
import { QueueSheet } from '../../features/music/music-player-screen';
import { useAppState } from '../state/app-state';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';

/** 桌面端把迷你播放器固定在主内容区底部，替代移动端可拖拽的悬浮小圆片。 */
export function DesktopMusicBar() {
  const router = useRouter();
  const pathname = usePathname();
  const player = useMusicPlayer();
  const { media } = useAppState();
  const [queueOpen, setQueueOpen] = useState(false);
  const current = player.currentTrack;
  if (!current || pathname === '/music-player' || pathname === '/reader') return null;
  const duration = player.duration || (current.durationMs ?? 0) / 1000;
  const progress = duration > 0 ? Math.min(1, Math.max(0, player.currentTime / duration)) : 0;
  const selectQueuedTrack = (track: MusicTrack) => {
    const sourceId = player.queueSource === 'person' ? player.queuePersonId : player.queueSource === 'playlist' ? player.queuePlaylistId : null;
    void player.playTrack(track.id, player.queue.map((item) => item.id), player.queueSource, sourceId);
  };
  return (
    <>
    <View style={styles.bar} testID="desktop-music-bar">
      <Pressable accessibilityLabel="打开音乐播放页" accessibilityRole="button" onPress={() => router.push('/music-player' as never)} style={({ pressed }) => [styles.info, pressed && styles.pressed]}>
        <MusicCover media={media.find((item) => item.id === current.coverMediaId)} size={40} style={styles.cover} />
        <View style={styles.copy}>
          <Text numberOfLines={1} style={styles.title}>{current.title}</Text>
          <Text numberOfLines={1} style={styles.artist}>{current.artist || '未知艺术家'}</Text>
        </View>
      </Pressable>
      <View style={styles.center}>
        <View style={styles.controls}>
          <Pressable accessibilityLabel="上一首" accessibilityRole="button" hitSlop={4} onPress={() => void player.previous()} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'skip_previous', ios: 'backward.end.fill', web: 'skip_previous' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
          <Pressable accessibilityLabel={player.playing ? '暂停音乐' : '播放音乐'} accessibilityRole="button" hitSlop={4} onPress={player.toggle} style={({ pressed }) => [styles.play, pressed && styles.pressed]}>
            <SymbolView name={{ android: player.playing ? 'pause' : 'play_arrow', ios: player.playing ? 'pause.fill' : 'play.fill', web: player.playing ? 'pause' : 'play_arrow' }} size={17} tintColor={colors.onLife} type="hierarchical" />
          </Pressable>
          <Pressable accessibilityLabel="下一首" accessibilityRole="button" hitSlop={4} onPress={() => void player.next()} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'skip_next', ios: 'forward.end.fill', web: 'skip_next' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
        </View>
        <View style={styles.progressRow}>
          <Text style={styles.time}>{formatTime(player.currentTime)}</Text>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${progress * 100}%` }]} /></View>
          <Text style={styles.time}>{formatTime(duration)}</Text>
        </View>
      </View>
      <View style={styles.actions}>
        <Pressable accessibilityLabel="播放队列" accessibilityRole="button" hitSlop={4} onPress={() => setQueueOpen(true)} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'queue_music', ios: 'list.bullet', web: 'queue_music' }} size={18} tintColor={colors.inkSoft} type="hierarchical" />
        </Pressable>
        <Pressable accessibilityLabel="关闭音乐播放器" accessibilityRole="button" hitSlop={4} onPress={player.close} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={17} tintColor={colors.inkFaint} type="hierarchical" />
        </Pressable>
      </View>
    </View>
    <QueueSheet currentTrackId={current.id} onClose={() => setQueueOpen(false)} onSelect={selectQueuedTrack} open={queueOpen} />
    </>
  );
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  bar: { height: 64, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.lg, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.sheet },
  info: { width: 240, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cover: { borderRadius: 6 },
  copy: { flex: 1, minWidth: 0 },
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 13 },
  artist: { marginTop: 1, color: colors.inkFaint, fontSize: 11 },
  center: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  skip: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  play: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.life },
  progressRow: { width: '100%', maxWidth: 420, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  progressTrack: { flex: 1, height: 3, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.lifeLight },
  progressFill: { height: 3, borderRadius: 2, backgroundColor: colors.life },
  time: { minWidth: 34, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  pressed: { opacity: 0.62 },
}));
