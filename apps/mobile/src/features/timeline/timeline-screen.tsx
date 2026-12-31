import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Birthday, BirthdayCalendar, CheckIn, DayKey, LedgerTransaction, Person, Post } from '@still-alive/types';
import { toDayKey } from '../../shared/core/day-key';
import { colors, spacing, typography } from '@still-alive/tokens';
import { SolarDay } from 'tyme4ts';
import { useAppState } from '../../application/state/app-state';
import { extractAudioEmbeds, withoutEmbeddedAttachments } from '../journal/embedded-media';
import { birthdayFromDateString, birthdaysInSolarYear, toLocalDayKey } from '../people/person-profile';
import { TabPageHeader } from '../../shared/components/tab-page-header';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { extractMusicShares } from '../../application/music-share';
import { readingSourceTitle, withoutReadingSourceQuote } from '../../application/reading-share';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { feedback } from '../../shared/feedback';
import * as Clipboard from 'expo-clipboard';

type CalendarMarkerKind = 'check-in' | 'text' | 'image' | 'audio' | 'ledger';

const birthdayCakeSource = require('../../../assets/birthday-cake.png');

export default function CalendarScreen() {
  const router = useRouter();
  const { checkIns, ledgerTransactions, people, posts, preferences, readingNoteSources, today, todayCheckIn } = useAppState();
  const [activeMonth, setActiveMonth] = useState(today.slice(0, 7));
  const [selectedDay, setSelectedDay] = useState<DayKey>(today);
  const checkInDays = useMemo(() => new Set(checkIns.map((item) => item.dayKey)), [checkIns]);
  const selfBirthday = useMemo(
    () => birthdayFromDateString(preferences.birthDate, preferences.birthDateCalendar, preferences.birthDateIsLeapMonth),
    [preferences.birthDate, preferences.birthDateCalendar, preferences.birthDateIsLeapMonth],
  );
  const selectedCheckIn = checkIns.find((item) => item.dayKey === selectedDay);
  const selectedPosts = posts
    .filter((post) => post.dayKey === selectedDay)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));

  const openEditorForDay = (dayKey: DayKey) => {
    if (dayKey === today && !todayCheckIn) {
      router.push('/');
      return;
    }
    router.push({ pathname: '/editor', params: { dayKey } });
  };

  const changeMonth = (offset: number) => {
    const next = shiftMonth(activeMonth, offset);
    setActiveMonth(next);
    setSelectedDay(`${next}-01` as DayKey);
  };
  const desktop = isDesktopShell();

  const selectDay = (dayKey: DayKey) => {
    setActiveMonth(dayKey.slice(0, 7));
    setSelectedDay(dayKey);
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {desktop ? <TabPageHeader eyebrow="CALENDAR" title="日历" /> : null}
      <ScrollView contentContainerStyle={[styles.container, desktop && styles.desktopContainer]} showsVerticalScrollIndicator={false}>
        {desktop ? null : <TabPageHeader eyebrow="CALENDAR" title="日历" />}
        <CalendarView
          activeMonth={activeMonth}
          checkInDays={checkInDays}
          layout={desktop ? 'desktop' : 'mobile'}
          ledgerTransactions={ledgerTransactions}
          onChangeMonth={changeMonth}
          onOpenPost={(postId) => router.push(`/post/${postId}`)}
          onSelectDay={selectDay}
          onWrite={openEditorForDay}
          people={people}
          posts={posts}
          selectedCheckIn={selectedCheckIn}
          selectedDay={selectedDay}
          selectedPosts={selectedPosts}
          readingNoteSources={readingNoteSources}
          selfBirthday={selfBirthday}
          today={today}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

export interface CalendarViewProps {
  activeMonth: string;
  checkInDays: Set<DayKey>;
  layout?: 'mobile' | 'desktop';
  ledgerTransactions: LedgerTransaction[];
  onChangeMonth(offset: number): void;
  onOpenPost(postId: string): void;
  onSelectDay(dayKey: DayKey): void;
  onWrite(dayKey: DayKey): void;
  people: Person[];
  posts: Post[];
  selectedCheckIn?: CheckIn;
  selectedDay: DayKey;
  selectedPosts: Post[];
  readingNoteSources: ReturnType<typeof useAppState>['readingNoteSources'];
  selfBirthday: Birthday | null;
  today: DayKey;
}

function BirthdayCakeIcon({ size }: { size: number }) {
  return <Image accessibilityIgnoresInvertColors accessible={false} resizeMode="contain" source={birthdayCakeSource} style={{ width: size, height: size, tintColor: colors.sunInk }} />;
}

export function CalendarView({ activeMonth, checkInDays, layout = 'mobile', ledgerTransactions, onChangeMonth, onOpenPost, onSelectDay, onWrite, people, posts, readingNoteSources, selectedCheckIn, selectedDay, selectedPosts, selfBirthday, today }: CalendarViewProps) {
  const router = useRouter();
  const { deletePost, setPostPinned } = useAppState();
  const [almanacExpanded, setAlmanacExpanded] = useState(false);
  const [postMenu, setPostMenu] = useState<{ post: Post; x: number; y: number } | null>(null);
  const desktop = layout === 'desktop';
  const weeks = useMemo(() => {
    const cells = calendarCells(activeMonth);
    return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
  }, [activeMonth]);
  const postsByDay = useMemo(() => {
    const values = new Map<DayKey, Post[]>();
    for (const post of posts) values.set(post.dayKey, [...(values.get(post.dayKey) ?? []), post]);
    return values;
  }, [posts]);
  const birthdaysByDay = useMemo(() => {
    const values = new Map<DayKey, CalendarBirthday[]>();
    const years = new Set(weeks.flat().map((dayKey) => Number(dayKey.slice(0, 4))));
    const owners: CalendarBirthdayOwner[] = [
      ...(selfBirthday ? [{ birthday: selfBirthday, id: 'self', name: '我' }] : []),
      ...people,
    ];
    for (const year of years) {
      for (const [dayKey, birthdays] of calendarBirthdaysByDay(owners, year)) values.set(dayKey, birthdays);
    }
    return values;
  }, [people, selfBirthday, weeks]);
  const ledgerDays = useMemo(() => new Set(ledgerTransactions.map((item) => item.dayKey)), [ledgerTransactions]);
  const selectedLunarDate = lunarDateInfo(selectedDay);
  const selectedAlmanac = almanacInfo(selectedDay);
  const selectedBirthdays = birthdaysByDay.get(selectedDay) ?? [];
  const selectedLedger = ledgerTransactions.filter((item) => item.dayKey === selectedDay);
  const selectedLedgerExpense = selectedLedger.filter((item) => item.type === 'expense').reduce((sum, item) => sum + item.amountCents, 0);
  const selectedLedgerIncome = selectedLedger.filter((item) => item.type === 'income').reduce((sum, item) => sum + item.amountCents, 0);
  const selectedItemCount = selectedPosts.length + Number(Boolean(selectedCheckIn));
  const selectedEcho = useMemo(() => findEchoPost(posts, selectedDay), [posts, selectedDay]);
  const [year, month] = activeMonth.split('-');

  return (
    <View style={styles.calendarSection}>
      <View style={desktop ? styles.desktopCalendarRow : undefined}>
      <View style={desktop ? styles.desktopCalendarMain : undefined}>
      <View style={styles.calendarHeader}>
        <Pressable accessibilityLabel="回到当前月份" accessibilityRole="button" hitSlop={8} onPress={() => onSelectDay(today)} style={({ pressed }) => [styles.monthJump, pressed && styles.monthJumpPressed]}>
          <Text style={styles.calendarYear}>{year} MONTH {month}</Text>
          <Text style={styles.calendarTitle}>{Number(month)} 月</Text>
        </Pressable>
        <View style={styles.monthArrows}>
          <Pressable accessibilityLabel="上一个月" accessibilityRole="button" onPress={() => onChangeMonth(-1)} style={styles.monthArrow}><SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} style={{ pointerEvents: 'none' }} size={20} tintColor={colors.life} type="hierarchical" /></Pressable>
          <Pressable accessibilityLabel="下一个月" accessibilityRole="button" onPress={() => onChangeMonth(1)} style={styles.monthArrow}><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={20} tintColor={colors.life} type="hierarchical" /></Pressable>
        </View>
      </View>
      <View style={styles.weekRow}>{['日', '一', '二', '三', '四', '五', '六'].map((day, index) => <Text key={day} style={[styles.weekLabel, (index === 0 || index === 6) && styles.weekLabelWeekend]}>周{day}</Text>)}</View>
      <View style={styles.calendarGrid}>
        {weeks.map((week, rowIndex) => (
          <View key={`week_${rowIndex}`} style={styles.calendarWeek}>
            {week.map((dayKey, columnIndex) => {
              const dividers = [columnIndex < 6 && styles.calendarCellColumnDivider, rowIndex < weeks.length - 1 && styles.calendarCellRowDivider];
              const dayPosts = postsByDay.get(dayKey) ?? [];
              const dayBirthdays = birthdaysByDay.get(dayKey) ?? [];
              const itemCount = dayPosts.length + Number(checkInDays.has(dayKey));
              const activityCount = Math.min(3, itemCount + Number(ledgerDays.has(dayKey)));
              const activityDots = activityDotColors(activityCount);
              const outsideMonth = !dayKey.startsWith(activeMonth);
              const selected = dayKey === selectedDay;
              const isToday = dayKey === today;
              const lunarDate = lunarDateInfo(dayKey);
              return (
                <Pressable
                  key={dayKey}
                  accessibilityLabel={`${dayKey}${lunarDate ? `，农历${lunarDate.fullLabel}` : ''}${dayBirthdays.length ? `，有 ${dayBirthdays.length} 个生日` : ''}${itemCount ? `，有 ${itemCount} 条内容` : ''}${ledgerDays.has(dayKey) ? '，有账本记录' : ''}`}
                  accessibilityRole="button"
                  onPress={() => onSelectDay(dayKey)}
                 style={[desktop ? styles.calendarCellDesktop : styles.calendarCell, ...dividers, outsideMonth && styles.calendarCellOutsideMonth, selected && styles.calendarCellSelected]}
                >
                  <View style={styles.calendarDayRow}>
                    <Text style={[styles.calendarDay, outsideMonth && styles.calendarDayOutsideMonth, isToday && styles.calendarDayToday, selected && styles.calendarDaySelected]}>{Number(dayKey.slice(8))}</Text>
                    {isToday ? <View style={styles.todayMark}><Text style={styles.todayMarkText}>今</Text></View> : null}
                  </View>
                  {lunarDate ? <Text numberOfLines={1} style={[styles.lunarDay, outsideMonth && styles.lunarDayOutsideMonth, lunarDate.emphasis && styles.lunarFestival, selected && styles.lunarDaySelected]}>{lunarDate.shortLabel}</Text> : null}
                  {dayBirthdays.length || activityDots.length ? (
                    <View style={styles.calendarIndicators}>
                      {dayBirthdays.length ? <BirthdayCakeIcon size={11} /> : null}
                      {activityDots.length ? <View style={styles.calendarMarks}>{activityDots.map((dotColor, index) => <View key={`${dayKey}_mark_${index}`} style={[styles.calendarMark, { backgroundColor: dotColor }]} />)}</View> : null}
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      <View style={styles.calendarLegend}>
        <View style={styles.legendItem}>
          <View style={styles.legendDots}>
            {activityDotColors(3).map((dotColor, index) => <View key={`legend_${index}`} style={[styles.legendMark, { backgroundColor: dotColor }]} />)}
          </View>
          <Text style={styles.legendText}>记录活跃度</Text>
        </View>
        <View style={styles.legendItem}><BirthdayCakeIcon size={11} /><Text style={styles.legendText}>生日</Text></View>
      </View>

      </View>
      <View style={desktop ? styles.desktopCalendarSide : undefined}>
      <View style={styles.selectedPanel}>
        <View style={styles.selectedHeader}>
          <View style={styles.selectedDateBlock}>
            <View style={styles.selectedDateRow}>
              <Text style={styles.selectedDate}>{selectedDay.replaceAll('-', '.')}</Text>
              <Text style={styles.selectedWeekday}>{chineseWeekdayLabel(selectedDay)}</Text>
            </View>
            {selectedLunarDate ? <Text style={styles.selectedLunar}>农历 {selectedLunarDate.fullLabel}{selectedLunarDate.term ? ` ${selectedLunarDate.term}` : ''}</Text> : null}
            {!selectedBirthdays.length && !selectedItemCount && !selectedLedger.length && !selectedEcho ? <Text style={styles.selectedHint}>这一天还没有内容</Text> : null}
          </View>
          {selectedDay <= today ? <Pressable accessibilityRole="button" onPress={() => onWrite(selectedDay)} style={styles.writeButton}><Text style={styles.writeButtonText}>{selectedDay === today ? '写一条' : '补写一条'}</Text></Pressable> : null}
        </View>
        {selectedBirthdays.length || selectedItemCount || selectedLedger.length || selectedEcho ? (
          <View style={styles.selectedList}>
            {selectedBirthdays.map((birthday) => (
              <View key={`${birthday.personId}_${birthday.calendar}`} style={styles.selectedEntry}>
                <View style={styles.selectedEntryRail}><BirthdayCakeIcon size={14} /></View>
                <View style={styles.selectedEntryContent}>
                  <Text style={styles.selectedEntryMeta}>{birthday.personId === 'self' ? '我的生日' : '人物生日'}</Text>
                  <Text style={styles.selectedEntryTitle}>{selectedDay === today ? '今天' : '这一天'}是{birthday.personName}的{birthdayCalendarLabel(birthday.calendar)}生日</Text>
                </View>
              </View>
            ))}
            {selectedCheckIn ? (
              <View style={styles.selectedEntry}>
                <View style={styles.selectedEntryRail}><View style={[styles.selectedEntryDot, { backgroundColor: markerColor('check-in') }]} /></View>
                <View style={styles.selectedEntryContent}>
                  <Text style={styles.selectedEntryMeta}>打卡 / {selectedCheckIn.city ? `${selectedCheckIn.city} / ` : ''}{formatTime(selectedCheckIn.createdAt)}</Text>
                  <Text style={styles.selectedEntryTitle}>在{selectedCheckIn.city || '这里'}留下记录</Text>
                </View>
              </View>
            ) : null}
            {selectedLedger.length ? (
              <View style={styles.selectedEntry} accessibilityLabel={`账本 ${selectedLedger.length} 笔，支出 ${formatLedgerMoney(selectedLedgerExpense)}，收入 ${formatLedgerMoney(selectedLedgerIncome)}`}>
                <View style={styles.selectedEntryRail}><View style={[styles.selectedEntryDot, { backgroundColor: colors.sunInk }]} /></View>
                <View style={styles.selectedEntryContent}>
                  <Text style={styles.selectedEntryMeta}>账本 / {selectedLedger.length} 条</Text>
                  <Text ellipsizeMode="tail" numberOfLines={1} style={styles.selectedEntryTitle}>支出 {formatLedgerMoney(selectedLedgerExpense)}　收入 {formatLedgerMoney(selectedLedgerIncome)}</Text>
                </View>
              </View>
            ) : null}
            {selectedEcho ? (() => {
              const echoYears = Number(selectedDay.slice(0, 4)) - Number(selectedEcho.dayKey.slice(0, 4));
              const previewText = calendarPostPreview(withoutEmbeddedAttachments(selectedEcho.bodyMarkdown));
              return <Pressable accessibilityLabel={`打开 ${echoYears} 年前的今天的记录`} accessibilityRole="button" onPress={() => onOpenPost(selectedEcho.id)} style={({ pressed }) => [styles.selectedEntry, styles.selectedEntryEcho, pressed && styles.selectedEntryPressed]}>
                <View style={styles.selectedEntryRail}><View style={[styles.selectedEntryDot, { backgroundColor: colors.sunInk }]} /></View>
                <View style={styles.selectedEntryContent}>
                  <View style={styles.selectedEchoMetaRow}>
                    <Text style={[styles.selectedEntryMeta, styles.selectedEchoMeta, styles.selectedEchoMetaItem]}>{echoYears} 年前的今天</Text>
                    <Text style={[styles.selectedEntryMeta, styles.selectedEchoMetaItem]}>{selectedEcho.dayKey.replaceAll('-', '.')}</Text>
                  </View>
                  <Text ellipsizeMode="tail" numberOfLines={1} style={styles.selectedEntryTitle}>{previewText || '那天留下了一段记录'}</Text>
                </View>
                <SymbolView accessibilityElementsHidden name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.life} type="hierarchical" />
              </Pressable>;
            })() : null}
            {selectedPosts.map((post) => {
              const readingSource = readingNoteSources.find((source) => source.postId === post.id) ?? null;
              const attachmentLabel = postAttachmentLabel(post.bodyMarkdown, readingSource);
              const previewText = calendarPostPreview(withoutReadingSourceQuote(withoutEmbeddedAttachments(post.bodyMarkdown), readingSource));
              const markerKind = postMarkerKind(post.bodyMarkdown);
              const contextProps = desktop ? {
                onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
                  event.preventDefault();
                  setPostMenu({ post, x: event.clientX, y: event.clientY });
                },
              } : {};
              return (
                <Pressable key={post.id} accessibilityLabel={`打开 ${formatTime(post.createdAt)} 的记录`} accessibilityRole="button" onPress={() => onOpenPost(post.id)} style={({ pressed }) => [styles.selectedEntry, pressed && styles.selectedEntryPressed]} {...(contextProps as object)}>
                  <View style={styles.selectedEntryRail}><View style={[styles.selectedEntryDot, { backgroundColor: markerColor(markerKind) }]} /></View>
                  <View style={styles.selectedEntryContent}>
                    <Text style={styles.selectedEntryMeta}>{markerLabel(markerKind)} / {post.locationName ? `${post.locationName} / ` : ''}{formatTime(post.createdAt)}{attachmentLabel ? ` / ${attachmentLabel}` : ''}</Text>
                    <Text ellipsizeMode="tail" numberOfLines={1} style={styles.selectedEntryTitle}>{previewText || attachmentLabel || '记录了一些内容'}</Text>
                  </View>
                  <SymbolView accessibilityElementsHidden name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.life} type="hierarchical" />
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>

      {selectedAlmanac ? (
        <View accessibilityLabel={`黄历宜忌，${selectedAlmanac.luck}，宜：${selectedAlmanac.recommends.join('、')}，忌：${selectedAlmanac.avoids.join('、')}`} style={styles.almanacCard}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: almanacExpanded }}
            onPress={() => {
              LayoutAnimation.configureNext({
                duration: 200,
                create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
                update: { type: LayoutAnimation.Types.easeInEaseOut },
                delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
              });
              setAlmanacExpanded((current) => !current);
            }}
           style={({ pressed }) => [styles.almanacSummaryRow, pressed && styles.almanacPressed]}
          >
            <View style={[styles.almanacSealCompact, selectedAlmanac.luck === '吉' ? styles.almanacLuckySeal : styles.almanacUnluckySeal]}>
              <Text style={[styles.almanacSealCompactText, selectedAlmanac.luck === '吉' ? styles.almanacLuckySealText : styles.almanacUnluckySealText]}>{selectedAlmanac.luck}</Text>
            </View>
            <Text numberOfLines={1} style={styles.almanacPreview}>
              <Text style={styles.almanacPreviewRecommend}>宜</Text> {selectedAlmanac.recommends.slice(0, 3).join('、') || '诸事不宜'}　<Text style={styles.almanacPreviewAvoid}>忌</Text> {selectedAlmanac.avoids.slice(0, 3).join('、') || '诸事不忌'}
            </Text>
            <SymbolView name={{ android: almanacExpanded ? 'expand_less' : 'expand_more', ios: almanacExpanded ? 'chevron.up' : 'chevron.down', web: almanacExpanded ? 'expand_less' : 'expand_more' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
          </Pressable>
          {almanacExpanded ? (
            <View style={styles.almanacDetail}>
              <View style={styles.almanacRow}>
                <View style={[styles.almanacBadge, styles.almanacRecommendBadge]}><Text style={[styles.almanacBadgeText, styles.almanacRecommendBadgeText]}>宜</Text></View>
                <Text style={styles.almanacText}>{selectedAlmanac.recommends.join('、') || '诸事不宜'}</Text>
              </View>
              <View style={[styles.almanacRow, styles.almanacAvoidRow]}>
                <View style={[styles.almanacBadge, styles.almanacAvoidBadge]}><Text style={[styles.almanacBadgeText, styles.almanacAvoidBadgeText]}>忌</Text></View>
                <Text style={styles.almanacText}>{selectedAlmanac.avoids.join('、') || '诸事不忌'}</Text>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      </View>
      </View>
      {postMenu ? (
        <DesktopContextMenu
          items={[
            { id: 'open', label: '打开详情', onPress: () => onOpenPost(postMenu.post.id) },
            { id: 'edit', label: '编辑记录', onPress: () => router.push({ pathname: '/editor', params: { postId: postMenu.post.id } }) },
            {
              id: 'pin',
              label: postMenu.post.pinned ? '取消置顶' : '置顶记录',
              onPress: () => void setPostPinned(postMenu.post.id, !postMenu.post.pinned).catch((cause: unknown) => feedback.alert('操作失败', cause instanceof Error ? cause.message : '请稍后重试。')),
            },
            {
              id: 'copy',
              label: '复制正文',
              separatorBefore: true,
              onPress: () => void Clipboard.setStringAsync(withoutEmbeddedAttachments(postMenu.post.bodyMarkdown).trim()).then(
                () => feedback.notice('已复制正文'),
                () => feedback.notice('复制失败'),
              ),
            },
            {
              id: 'delete',
              label: '删除记录',
              destructive: true,
              separatorBefore: true,
              onPress: () => feedback.alert('删除这条记录？', '正文、评论、语音、人物关联和不再使用的本地媒体也会一并清理。', [
                { text: '取消', style: 'cancel' },
                { text: '删除', style: 'destructive', onPress: () => void deletePost(postMenu.post.id).catch((cause: unknown) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')) },
              ]),
            },
          ]}
          onClose={() => setPostMenu(null)}
          x={postMenu.x}
          y={postMenu.y}
        />
      ) : null}
    </View>
  );
}

function calendarPostPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^```.*$/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+\[([ xX])\]\s*/gm, (_match, checked: string) => checked.toLowerCase() === 'x' ? '☑ ' : '☐ ')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/~~|\*\*|__|[*_`]/g, '')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, '')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function activityDotColors(count: number): string[] {
  if (count <= 0) return [];
  if (count === 1) return [colors.lifeLine];
  if (count === 2) return [colors.lifeLine, colors.life];
  return [colors.lifeLine, colors.lifeDeep, colors.life];
}

interface CalendarBirthday {
  calendar: BirthdayCalendar;
  personId: string;
  personName: string;
}

interface CalendarBirthdayOwner {
  birthday: Birthday | null;
  id: string;
  name: string;
}

function calendarBirthdaysByDay(people: CalendarBirthdayOwner[], solarYear: number): Map<DayKey, CalendarBirthday[]> {
  const values = new Map<DayKey, CalendarBirthday[]>();
  for (const person of people) {
    if (!person.birthday) continue;
    for (const occurrence of birthdaysInSolarYear(person.birthday, solarYear)) {
      const dayKey = toLocalDayKey(occurrence);
      values.set(dayKey, [...(values.get(dayKey) ?? []), { calendar: person.birthday.calendar, personId: person.id, personName: person.name }]);
    }
  }
  for (const birthdays of values.values()) birthdays.sort((left, right) => left.personName.localeCompare(right.personName) || left.calendar.localeCompare(right.calendar));
  return values;
}

function birthdayCalendarLabel(calendar: BirthdayCalendar): string {
  return calendar === 'solar' ? '公历' : '农历';
}

function calendarCells(month: string): DayKey[] {
  const [year, value] = month.split('-').map(Number);
  const first = new Date(year, value - 1, 1);
  const offset = first.getDay();
  const dayCount = new Date(year, value, 0).getDate();
  const cellCount = Math.ceil((offset + dayCount) / 7) * 7;
  return Array.from({ length: cellCount }, (_, index) => toDayKey(new Date(year, value - 1, index - offset + 1)));
}

export function shiftMonth(month: string, offset: number): string {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(year, value - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function chineseWeekdayLabel(dayKey: DayKey): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return `周${['日', '一', '二', '三', '四', '五', '六'][new Date(year, month - 1, day).getDay()]}`;
}

interface LunarDateInfo {
  shortLabel: string;
  fullLabel: string;
  emphasis: boolean;
  term: string | null;
}

interface AlmanacInfo {
  luck: string;
  recommends: string[];
  avoids: string[];
}

function almanacInfo(dayKey: DayKey): AlmanacInfo | null {
  try {
    const [year, month, day] = dayKey.split('-').map(Number);
    const lunar = SolarDay.fromYmd(year, month, day).getLunarDay();
    return {
      luck: lunar.getTwelveStar().getEcliptic().getLuck().getName(),
      recommends: lunar.getRecommends().map((item) => item.getName()),
      avoids: lunar.getAvoids().map((item) => item.getName()),
    };
  } catch {
    return null;
  }
}

function lunarDateInfo(dayKey: DayKey): LunarDateInfo | null {
  try {
    const [year, month, day] = dayKey.split('-').map(Number);
    const solar = SolarDay.fromYmd(year, month, day);
    const lunar = solar.getLunarDay();
    const lunarMonth = lunar.getLunarMonth();
    const festival = lunar.getFestival()?.getName() ?? solar.getFestival()?.getName() ?? null;
    const term = solar.getTermDay().getDayIndex() === 0 ? solar.getTerm().getName() : null;
    return {
      shortLabel: festival ?? term ?? (lunar.getName() === '初一' ? lunarMonth.getName() : lunar.getName()),
      fullLabel: `${lunarMonth.getLunarYear().getName().replace(/^农历/, '')} ${lunarMonth.getName()}${lunar.getName()}`,
      emphasis: Boolean(festival || term),
      term,
    };
  } catch {
    return null;
  }
}

function formatTime(iso: string): string {
  const value = new Date(iso);
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
}

function formatLedgerMoney(cents: number): string { return `¥${(cents / 100).toFixed(2)}`; }

function postAttachmentLabel(markdown: string, readingSource: ReturnType<typeof useAppState>['readingNoteSources'][number] | null): string {
  const imageCount = [...markdown.matchAll(/!\[[^\]]*\]\(media:\/\/([^)]+)\)/g)].length;
  const audioCount = extractAudioEmbeds(markdown).length;
  const musicCount = extractMusicShares(markdown).length;
  return [readingSource ? `引用《${readingSourceTitle(readingSource)}》` : '', musicCount ? `${musicCount} 首音乐` : '', imageCount ? `${imageCount} 个影像` : '', audioCount ? `${audioCount} 段语音` : ''].filter(Boolean).join('/');
}

function postMarkerKind(markdown: string): CalendarMarkerKind {
  if (extractAudioEmbeds(markdown).length) return 'audio';
  if (/!\[[^\]]*\]\(media:\/\/([^)]+)\)/.test(markdown)) return 'image';
  return 'text';
}

function markerColor(kind: CalendarMarkerKind): string {
  if (kind === 'check-in') return colors.inkFaint;
  if (kind === 'image') return colors.sunInk;
  if (kind === 'audio') return colors.danger;
  if (kind === 'ledger') return colors.sunInk;
  return colors.life;
}

function markerLabel(kind: CalendarMarkerKind): string {
  if (kind === 'check-in') return '打卡';
  if (kind === 'image') return '影像记录';
  if (kind === 'audio') return '录音记录';
  if (kind === 'ledger') return '账本记录';
  return '文字记录';
}

function findEchoPost(posts: Post[], selectedDay: DayKey): Post | null {
  const mmdd = selectedDay.slice(5);
  const selectedYear = Number(selectedDay.slice(0, 4));
  return posts
    .filter((post) => post.dayKey.slice(5) === mmdd && Number(post.dayKey.slice(0, 4)) < selectedYear)
    .sort((left, right) => right.dayKey.localeCompare(left.dayKey) || right.createdAt.localeCompare(left.createdAt))[0] ?? null;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { padding: spacing.lg, paddingBottom: spacing.xxl + 96 },
  desktopContainer: { width: '100%', maxWidth: 1120, alignSelf: 'center', paddingHorizontal: 24, paddingTop: 20, paddingBottom: spacing.xl },
  desktopCalendarRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  desktopCalendarMain: { flex: 1, minWidth: 0 },
  desktopCalendarSide: { width: 320, flexShrink: 0 },
  calendarSection: { marginTop: 0 },
  calendarHeader: { minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthJump: { borderRadius: 8 },
  monthJumpPressed: { opacity: 0.55 },
  calendarYear: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.2, ...TABULAR_NUMS },
  calendarTitle: { marginTop: 3, color: colors.ink, fontFamily: typography.display, fontSize: 28, lineHeight: 34 },
  monthArrows: { flexDirection: 'row', gap: spacing.sm },
  monthArrow: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 21, backgroundColor: colors.sheet },
  weekRow: { flexDirection: 'row', marginTop: spacing.md, paddingBottom: spacing.sm },
  weekLabel: { flex: 1, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.3, textAlign: 'center' },
  weekLabelWeekend: { color: colors.sunInk },
  calendarGrid: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  calendarWeek: { flexDirection: 'row' },
  calendarCell: { flex: 1, aspectRatio: 0.72, paddingTop: 8, paddingHorizontal: 4, alignItems: 'center', overflow: 'hidden', backgroundColor: colors.sheet },
  calendarCellDesktop: { flex: 1, height: 84, paddingTop: 8, paddingHorizontal: 4, alignItems: 'center', overflow: 'hidden', backgroundColor: colors.sheet },
  calendarCellColumnDivider: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
  calendarCellRowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  calendarCellOutsideMonth: { backgroundColor: colors.paper },
  calendarCellSelected: { backgroundColor: colors.lifeLight },
  calendarDayRow: { minHeight: 22, flexDirection: 'row', alignItems: 'center', gap: 2 },
  calendarDay: { color: colors.inkSoft, fontFamily: typography.display, fontSize: 16, ...TABULAR_NUMS },
  calendarDayOutsideMonth: { color: colors.inkFaint },
  calendarDayToday: { color: colors.life, fontWeight: '700' },
  calendarDaySelected: { color: colors.life },
  todayMark: { width: 14, height: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: colors.life },
  todayMarkText: { color: colors.onLife, fontSize: 9, fontWeight: '700' },
  lunarDay: { maxWidth: '100%', color: colors.inkFaint, fontSize: 10, lineHeight: 13 },
  lunarDayOutsideMonth: { opacity: 0.58 },
  lunarFestival: { color: colors.sunInk, fontWeight: '700' },
  lunarDaySelected: { color: colors.life },
  calendarIndicators: { position: 'absolute', right: 0, bottom: 5, left: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  calendarMarks: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  calendarMark: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.life },
  calendarLegend: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDots: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  legendText: { color: colors.inkFaint, fontSize: 11 },
  legendMark: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.life },
  selectedPanel: { marginTop: 16, padding: 18, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  selectedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  selectedDateBlock: { flex: 1, paddingRight: spacing.md },
  selectedDateRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  selectedDate: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1, ...TABULAR_NUMS },
  selectedWeekday: { color: colors.inkSoft, fontSize: 11 },
  selectedLunar: { marginTop: 5, color: colors.ink, fontFamily: typography.display, fontSize: 15 },
  selectedHint: { marginTop: 5, color: colors.inkFaint, fontSize: 12 },
  writeButton: { minWidth: 74, height: 36, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  writeButtonText: { color: colors.onLife, fontSize: 12, fontWeight: '600' },
  selectedList: { marginTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  selectedEntry: { minHeight: 64, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  selectedEntryPressed: { opacity: 0.68 },
  selectedEntryEcho: { marginTop: spacing.xs, paddingLeft: spacing.sm, borderLeftWidth: 2, borderLeftColor: colors.sunInk, borderRadius: 6, backgroundColor: colors.sunLight },
  selectedEchoMetaRow: { marginBottom: 4, flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  selectedEchoMeta: { color: colors.sunInk },
  selectedEchoMetaItem: { marginBottom: 0 },
  selectedEntryRail: { width: 20, alignSelf: 'stretch', alignItems: 'flex-start', paddingTop: 6 },
  selectedEntryDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.life },
  selectedEntryContent: { minWidth: 0, flex: 1 },
  selectedEntryMeta: { marginBottom: 4, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.4, ...TABULAR_NUMS },
  selectedEntryTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 15, lineHeight: 22, ...TABULAR_NUMS },
  almanacCard: { marginTop: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  almanacSummaryRow: { minHeight: 52, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  almanacPressed: { opacity: 0.7 },
  almanacSealCompact: { width: 26, height: 26, borderWidth: 1.5, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  almanacSealCompactText: { fontFamily: typography.display, fontSize: 13, fontWeight: '700' },
  almanacLuckySeal: { borderColor: colors.life },
  almanacUnluckySeal: { borderColor: colors.danger },
  almanacLuckySealText: { color: colors.life },
  almanacUnluckySealText: { color: colors.danger },
  almanacPreview: { flex: 1, color: colors.inkSoft, fontSize: 13 },
  almanacPreviewRecommend: { color: colors.life, fontWeight: '600' },
  almanacPreviewAvoid: { color: colors.danger, fontWeight: '600' },
  almanacDetail: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  almanacRow: { minHeight: 54, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  almanacAvoidRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineSoft },
  almanacBadge: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  almanacRecommendBadge: { backgroundColor: colors.lifeLight },
  almanacAvoidBadge: { backgroundColor: colors.dangerLight },
  almanacBadgeText: { fontFamily: typography.display, fontSize: 13, fontWeight: '700' },
  almanacRecommendBadgeText: { color: colors.life },
  almanacAvoidBadgeText: { color: colors.danger },
  almanacText: { flex: 1, paddingTop: 2, color: colors.inkSoft, fontFamily: typography.display, fontSize: 13.5, lineHeight: 21 },
}));
