import { useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { CheckIn, DayKey, Post } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';

import { toDayKey } from '../../shared/core/day-key';
import { StyledName } from '../people/styled-name';
import { TabPageHeader } from '../../shared/components/tab-page-header';
import { createThemedStyles, HERO_BOOK_RADIUS, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { DESKTOP_CONTENT_MAX_WIDTH, desktopContentStyle } from '../../shared/theme/desktop-layout';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

export default function DataScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [heatmapWidth, setHeatmapWidth] = useState(0);
  const desktop = isDesktopShell();
  const { albumMedia, albums, books, checkIns, ledgerTransactions, media, musicCollectionEntries, musicPlaylists, posts, preferences, today } = useAppState();
  const avatar = preferences.profileAvatarMediaId ? media.find((item) => item.id === preferences.profileAvatarMediaId) : null;
  const selfAlbums = albums.filter((album) => album.personId === null);
  const selfAlbumIds = new Set(selfAlbums.map((album) => album.id));
  const selfPhotos = albumMedia.filter((item) => selfAlbumIds.has(item.albumId));
  const selfMusicCount = musicCollectionEntries.filter((entry) => entry.targetType === 'self').length;
  const recordedDays = new Set([...posts.map((post) => post.dayKey), ...checkIns.map((item) => item.dayKey)]).size;
  const desktopTwoColumn = desktop && width >= 980;
  const contentWidth = Math.min(width, DESKTOP_CONTENT_MAX_WIDTH);
  const heatmapWidthForCalendar = heatmapWidth || Math.max(240, desktopTwoColumn ? contentWidth - 360 : contentWidth - spacing.lg * 2);
  const visibleHeatmapWeeks = Math.max(1, Math.floor((heatmapWidthForCalendar - spacing.md * 2 - HEATMAP_WEEKDAY_WIDTH) / HEATMAP_WEEK_STEP));
  const activityHeatmap = useMemo(() => buildActivityHeatmap(today, posts, checkIns, visibleHeatmapWeeks), [checkIns, posts, today, visibleHeatmapWeeks]);

  const profileCard = (
    <Pressable accessibilityRole="button" onPress={() => router.push('/profile')} style={({ pressed }) => [styles.profileCard, pressed && styles.pressed]}>
      <View style={[styles.profileCardAccent, { pointerEvents: 'none' }]} />
      <InitialAvatar imageLabel="我的头像" label={preferences.nickname.trim() || preferences.profileName.trim() || '我'} seed="self" size={72} style={styles.avatar} uri={avatar?.localPath} />
      <View style={styles.profileCopy}><StyledName numberOfLines={1} style={styles.name} value={preferences.nickname.trim() || '未设置昵称'} variant={preferences.selfNameStyle} />{preferences.profileSignature ? <Text numberOfLines={2} style={styles.profileSignature}>{preferences.profileSignature}</Text> : null}</View>
      <View style={styles.editIcon}><SymbolView name={{ android: 'edit', ios: 'pencil', web: 'edit' }} size={16} tintColor={colors.life} type="hierarchical" /></View>
    </Pressable>
  );

  const statsPanel = (
    <View onLayout={(event) => setHeatmapWidth(event.nativeEvent.layout.width)} style={styles.recordPanel}>
      <View style={styles.stats}>
        <Stat label="记录" value={posts.length} />
        <View style={styles.statDivider} />
        <Stat label="打卡" value={checkIns.length} />
        <View style={styles.statDivider} />
        <Stat label="记录天数" value={recordedDays} />
        <View style={styles.statDivider} />
        <Stat label="评论" value={posts.reduce((total, post) => total + post.comments.length, 0)} />
      </View>

      <ActivityHeatmap activeDays={activityHeatmap.activeDays} monthLabels={activityHeatmap.monthLabels} weeks={activityHeatmap.weeks} />
    </View>
  );

  if (desktop) {
    return <SafeAreaView edges={['top']} style={styles.safeArea}>
      <TabPageHeader title="我的" />
      <ScrollView contentContainerStyle={[styles.desktopContent, desktopContentStyle]} showsVerticalScrollIndicator={false}>
        {profileCard}
        <View style={[styles.desktopGrid, !desktopTwoColumn && styles.desktopGridStacked]}>
          <View style={styles.desktopMainCol}>
            <Text style={styles.desktopSectionLabel}>统计</Text>
            {statsPanel}
          </View>
          <View style={[styles.desktopSideCol, !desktopTwoColumn && styles.desktopSideColStacked]}>
            <Text style={styles.desktopSectionLabel}>快捷入口</Text>
            <View style={styles.spacePanel}>
              <QuickLinkEntry icon={{ android: 'person', ios: 'person', web: 'person' }} label="个人资料" onPress={() => router.push('/profile')} />
              <QuickLinkEntry icon={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }} label="相册" meta={selfAlbums.length ? `${selfAlbums.length} 个` : undefined} onPress={() => router.push('/person/albums')} />
              <QuickLinkEntry icon={{ android: 'label', ios: 'tag', web: 'label' }} label="标签管理" onPress={() => router.push('/tag-management')} />
              <QuickLinkEntry icon={{ android: 'inventory_2', ios: 'archivebox', web: 'inventory_2' }} label="数据管理" onPress={() => router.push('/backup')} />
              <QuickLinkEntry icon={{ android: 'info', ios: 'info.circle', web: 'info' }} label="关于仍在" last onPress={() => router.push('/about' as RelativePathString)} />
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>;
  }

  return <SafeAreaView edges={['top']} style={styles.safeArea}>
    <ScrollView contentContainerStyle={[styles.content, desktop && desktopContentStyle]} showsVerticalScrollIndicator={false}>
      <TabPageHeader
        action={<Pressable accessibilityLabel="设置" accessibilityRole="button" onPress={() => router.push('/settings')} style={styles.settingsButton}><SymbolView name={{ android: 'settings', ios: 'gearshape', web: 'settings' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></Pressable>}
        eyebrow="PROFILE"
        title="我的"
      />

      {profileCard}

      <Text style={styles.sectionLabel}>统计</Text>
      {statsPanel}

      {!desktop ? <>
      <Text style={styles.sectionLabel}>我的空间</Text>
      <View style={styles.spacePanel}>
        <SpaceEntry
          accessibilityLabel="打开我的相册"
          icon={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }}
          index="01"
          meta={selfAlbums.length ? `${selfAlbums.length} 个相册，${selfPhotos.length} 个媒体` : undefined}
          onPress={() => router.push('/person/albums')}
          title="相册"
        />
        <SpaceEntry
          accessibilityLabel="打开我的音乐盒"
          icon={{ android: 'music_note', ios: 'music.note', web: 'music_note' }}
          index="02"
          meta={selfMusicCount || musicPlaylists.length ? `${selfMusicCount} 首音乐，${musicPlaylists.length} 个歌单` : undefined}
          onPress={() => router.push('/music-box' as RelativePathString)}
          title="音乐盒"
        />
        <SpaceEntry
          accessibilityLabel="打开我的书架"
          icon={{ android: 'menu_book', ios: 'book.closed.fill', web: 'menu_book' }}
          index="03"
          meta={books.length ? `${books.length} 本书` : undefined}
          onPress={() => router.push('/bookshelf' as RelativePathString)}
          title="书架"
          warm
        />
        <SpaceEntry
          accessibilityLabel="打开我的账本"
          icon={{ android: 'account_balance_wallet', ios: 'wallet.pass', web: 'account_balance_wallet' }}
          index="04"
          meta={ledgerTransactions.length ? `${ledgerTransactions.length} 笔账单` : undefined}
          onPress={() => router.push('/ledger' as RelativePathString)}
          title="账本"
        />
        <SpaceEntry
          accessibilityLabel="打开我的密码本"
          icon={{ android: 'key', ios: 'key.fill', web: 'key' }}
          index="05"
          meta="本机加密，离开即锁定"
          onPress={() => router.push('/vault')}
          title="密码本"
          warm
        />
        <SpaceEntry
          accessibilityLabel="打开互联"
          icon={{ android: 'devices', ios: 'laptopcomputer.and.iphone', web: 'devices' }}
          index="06"
          last
          meta="局域网消息与同步"
          onPress={() => router.push('/lan-sync' as RelativePathString)}
          title="互联"
        />
      </View>
      </> : null}

    </ScrollView>
  </SafeAreaView>;
}

function Stat({ label, value }: { label: string; value: number }) { return <View style={styles.stat}><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>; }

interface HeatmapCell {
  count: number;
  dayKey: DayKey;
  isFuture: boolean;
}

interface ActivityHeatmapData {
  monthLabels: string[];
  activeDays: number;
  weeks: HeatmapCell[][];
}

function ActivityHeatmap({ activeDays, monthLabels, weeks }: ActivityHeatmapData) {
  return <View accessibilityLabel={`记录热力，有 ${activeDays} 天留下记录`} accessible style={styles.activityCard}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.heatmapContent}>
      <View>
        <View style={styles.monthLabels}><View style={styles.weekdaySpacer} />{monthLabels.map((label, index) => <View key={index} style={styles.monthLabelCell}><Text style={styles.monthLabel}>{label}</Text></View>)}</View>
        <View style={styles.heatmapRow}>
          <View style={styles.weekdayLabels}>{['日', '', '二', '', '四', '', '六'].map((label, index) => <Text key={index} style={styles.weekdayLabel}>{label}</Text>)}</View>
          <View style={styles.heatmapGrid}>
            {weeks.map((week, weekIndex) => <View key={weekIndex} style={styles.heatmapWeek}>{week.map((cell) => <View key={cell.dayKey} style={[styles.heatmapCell, { backgroundColor: activityCellColor(cell.count) }, cell.isFuture && styles.heatmapCellFuture]} />)}</View>)}
          </View>
        </View>
      </View>
    </ScrollView>
    <View style={styles.heatmapLegend}><Text style={styles.heatmapLegendText}>少</Text>{[0, 1, 2, 4, 6].map((count) => <View key={count} style={[styles.legendCell, { backgroundColor: activityCellColor(count) }]} />)}<Text style={styles.heatmapLegendText}>多</Text></View>
  </View>;
}

function buildActivityHeatmap(today: DayKey, posts: Post[], checkIns: CheckIn[], minimumWeekCount: number): ActivityHeatmapData {
  const counts = new Map<DayKey, number>();
  for (const item of [...posts, ...checkIns]) counts.set(item.dayKey, (counts.get(item.dayKey) ?? 0) + 1);
  const end = dateFromDayKey(today);
  const firstRecordedDay = [...counts.keys()].sort()[0];
  const start = firstRecordedDay ? dateFromDayKey(firstRecordedDay) : end;
  const gridStart = addDays(start, -start.getDay());
  const gridEnd = addDays(end, 6 - end.getDay());
  const actualWeekCount = Math.round((gridEnd.getTime() - gridStart.getTime()) / (7 * DAY_MS)) + 1;
  const weekCount = Math.max(minimumWeekCount, actualWeekCount);
  let activeDays = 0;
  const weeks = Array.from({ length: weekCount }, (_, weekIndex) => Array.from({ length: 7 }, (_, dayIndex) => {
    const date = addDays(gridStart, weekIndex * 7 + dayIndex);
    const dayKey = toDayKey(date);
    const inRange = date >= start && date <= end;
    const count = inRange ? counts.get(dayKey) ?? 0 : 0;
    if (count > 0) activeDays += 1;
    return { count, dayKey, isFuture: date > end };
  }));
  const monthLabels = weeks.map((week, index) => {
    const month = week[0].dayKey.slice(0, 7);
    return index === 0 || month !== weeks[index - 1][0].dayKey.slice(0, 7) ? `${Number(month.slice(5))}月` : '';
  });
  return { activeDays, monthLabels, weeks };
}

function dateFromDayKey(dayKey: DayKey): Date {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HEATMAP_WEEKDAY_WIDTH = 22;
const HEATMAP_WEEK_STEP = 14;

function activityCellColor(count: number): string {
  if (count === 0) return colors.lineSoft;
  if (count === 1) return colors.lifeLight;
  if (count <= 3) return colors.lifeLine;
  if (count <= 5) return colors.lifeDeep;
  return colors.life;
}

function SpaceEntry({ accessibilityLabel, icon, index, last = false, meta, onPress, title, warm = false }: { accessibilityLabel: string; icon: ComponentProps<typeof SymbolView>['name']; index: string; last?: boolean; meta?: string; onPress(): void; title: string; warm?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.spaceEntry, last && styles.spaceEntryLast, pressed && styles.pressed]}><Text style={[styles.spaceIndex, warm && styles.spaceIndexWarm]}>{index}</Text><View style={[styles.spaceIcon, warm && styles.spaceIconWarm]}><SymbolView name={icon} style={{ pointerEvents: 'none' }} size={21} tintColor={warm ? colors.sunInk : colors.life} type="hierarchical" /></View><Text style={styles.spaceTitle}>{title}</Text>{meta ? <Text numberOfLines={1} style={styles.spaceMeta}>{meta}</Text> : null}<SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>;
}

function QuickLinkEntry({ icon, last = false, label, meta, onPress }: { icon: ComponentProps<typeof SymbolView>['name']; last?: boolean; label: string; meta?: string; onPress(): void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.quickEntry, last && styles.spaceEntryLast, pressed && styles.pressed]}>
    <View style={styles.quickIcon}><SymbolView name={icon} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.life} type="hierarchical" /></View>
    <Text style={styles.quickLabel}>{label}</Text>
    {meta ? <Text numberOfLines={1} style={styles.spaceMeta}>{meta}</Text> : null}
    <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
  </Pressable>;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper }, content: { padding: spacing.lg, paddingBottom: spacing.xxl + 96 }, desktopContent: { padding: 24, paddingBottom: spacing.xxl }, settingsButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 21, backgroundColor: colors.sheet },
  desktopGrid: { marginTop: spacing.xl, flexDirection: 'row', alignItems: 'flex-start', gap: 20 },
  desktopGridStacked: { flexDirection: 'column', alignItems: 'stretch' },
  desktopMainCol: { flex: 1, minWidth: 0 },
  desktopSideCol: { width: 280, flexShrink: 0 },
  desktopSideColStacked: { width: '100%' },
  desktopSectionLabel: { marginBottom: spacing.sm, color: colors.inkSoft, fontSize: 13, fontWeight: '700' },
  quickEntry: { minHeight: 46, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  quickIcon: { width: 28, height: 28, marginRight: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: colors.lifeLight },
  quickLabel: { flex: 1, color: colors.ink, fontSize: 13.5, fontWeight: '500' },
  profileCard: { marginTop: 0, padding: 20, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, ...HERO_BOOK_RADIUS, backgroundColor: colors.sheet }, profileCardAccent: { position: 'absolute', top: 0, right: 24, width: 58, height: 4, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: colors.life }, avatar: { width: 72, height: 72, borderWidth: 1.5, borderColor: colors.lifeLine, borderRadius: 36 }, profileCopy: { flex: 1, marginLeft: spacing.md, paddingRight: spacing.xl }, name: { fontFamily: typography.display, fontSize: 21 }, profileSignature: { marginTop: 5, color: colors.inkSoft, fontFamily: typography.display, fontSize: 12, lineHeight: 18 }, editIcon: { position: 'absolute', top: 14, right: 14, width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.lifeLight },
  sectionLabel: { marginTop: 26, marginBottom: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.2 },
  recordPanel: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, stats: { minHeight: 82, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', backgroundColor: 'transparent' }, stat: { flex: 1, alignItems: 'center' }, statValue: { color: colors.ink, fontFamily: typography.display, fontSize: 24, ...TABULAR_NUMS }, statLabel: { marginTop: 3, color: colors.inkFaint, fontSize: 11 }, statDivider: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: colors.line }, activityCard: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }, heatmapContent: { paddingTop: spacing.md }, monthLabels: { height: 16, paddingLeft: 22, flexDirection: 'row' }, monthLabelCell: { width: 11, marginRight: 3 }, monthLabel: { width: 28, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 9, ...TABULAR_NUMS }, heatmapRow: { flexDirection: 'row', alignItems: 'center' }, weekdaySpacer: { width: 22 }, weekdayLabels: { width: 18, height: 95, marginRight: spacing.xs, justifyContent: 'space-between' }, weekdayLabel: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 9, lineHeight: 9, textAlign: 'right' }, heatmapGrid: { height: 95, flexDirection: 'row' }, heatmapWeek: { width: 11, marginRight: 3, rowGap: 3 }, heatmapCell: { width: 11, height: 11, borderRadius: 2 }, heatmapCellFuture: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineSoft }, heatmapLegend: { marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }, heatmapLegendText: { color: colors.inkFaint, fontSize: 11 }, legendCell: { width: 9, height: 9, borderRadius: 2 },
  spacePanel: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  spaceEntry: { minHeight: 62, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  spaceEntryLast: { borderBottomWidth: 0 },
  spaceIndex: { width: 26, color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.4, ...TABULAR_NUMS },
  spaceIndexWarm: { color: colors.sunInk },
  spaceIcon: { width: 32, height: 32, marginRight: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  spaceIconWarm: { backgroundColor: colors.sunLight },
  spaceTitle: { flex: 1, color: colors.ink, fontFamily: typography.display, fontSize: 16.5 },
  spaceMeta: { flexShrink: 1, marginRight: spacing.xs, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, textAlign: 'right', ...TABULAR_NUMS },
  pressed: { opacity: 0.68, transform: [{ scale: 0.985 }] },
}));
