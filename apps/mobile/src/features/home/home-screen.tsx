import { PostCommentComposer, PostCommentMenu, PostCommentPreview } from '../journal/post-comments';
import { PostLikeButton } from '../journal/post-actions';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LayoutAnimation, Pressable, ScrollView, SectionList, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { feedback } from '../../shared/feedback';
import { toDayKey } from '../../shared/core/day-key';
import { colors, spacing, typography } from '@still-alive/tokens';
import type { BirthdayCalendar, CheckIn, DayKey, Media, Person, Post, PostComment } from '@still-alive/types';
import type { NameStyleId } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';

import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { DatePickerField } from '../people/date-time-picker';
import type { DateParts } from '../people/date-time-picker';
import MarkdownView from '../journal/markdown-view.dom';
import { StyledName } from '../people/styled-name';
import { personDisplayName } from '../people/person-profile';
import { toSelectedPreviewFile } from '../files/file-preview.types';
import { openFilePreview } from '../files/open-file-preview';
import { TabPageHeader } from '../../shared/components/tab-page-header';
import { extractAudioEmbeds, formatAudioDuration } from '../journal/embedded-media';
import { birthdayForCalendar, birthdayFromDateString, nextBirthday } from '../people/person-profile';
import { resolveDeviceLocation, warmDeviceLocation } from '../../infrastructure/platform/device-location';
import { ensureAppPermission } from '../../infrastructure/platform/app-permissions';
import { writePersistentError } from '../../infrastructure/platform/persistent-log';
import { createThemedStyles, editorTheme, floatingShadow, HERO_BOOK_RADIUS, PRESS_BUTTON, PRESS_ROW, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import * as Clipboard from 'expo-clipboard';
import { MusicShareCard } from '../../application/components/music-share-card';
import { ReadingShareCard } from '../../application/components/reading-share-card';
import { extractMusicShares, withoutMusicShares } from '../../application/music-share';
import { readingSourceTitle, withoutReadingSourceQuote } from '../../application/reading-share';
import { MediaThumbnail } from '../../shared/components/media-thumbnail';
import { consumeNewPost } from '../../shared/new-post-signal';
import { haptic } from '../../shared/haptics';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { CalendarView, shiftMonth } from '../timeline/timeline-screen';

type TimelineItem =
  | { kind: 'check-in'; checkIn: CheckIn }
  | { kind: 'post'; post: Post };

interface TimelineSection {
  key: string;
  title: DayKey;
  data: TimelineItem[];
}

interface BirthdayPrompt {
  daysUntil: number;
  person: Person;
}

const AUDIO_WAVE_HEIGHTS = [7, 13, 19, 11, 23, 15, 9, 20, 12, 17, 8, 14];
const POST_PREVIEW_MAX_HEIGHT = 124;

export default function SpaceScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const desktop = isDesktopShell();
  const showDesktopCalendar = desktop && windowWidth >= 980;
  const { checkInToday, checkIns, deletePost, dismissBackupReminder, error, homeMemory, media, people, posts, preferences, readingNoteSources, ready, refreshHomeMemory, setPostPinned, shouldShowBackupReminder, today, todayCheckIn, updateCheckInCity, updatePreferences } = useAppState();
  const [postMenu, setPostMenu] = useState<{ post: Post; x: number; y: number } | null>(null);
  const [commentTarget, setCommentTarget] = useState<{ postId: string; commentId?: string } | null>(null);
  const commentPost = posts.find((post) => post.id === commentTarget?.postId);
  const openComment = (postId: string, comment?: PostComment) => {
    if (commentTarget) {
      if (commentTarget.postId !== postId || commentTarget.commentId !== comment?.id) feedback.alert('当前正在编辑评论', '请先发送或收起当前评论，再切换到其他评论。');
      return;
    }
    setCommentTarget({ postId, commentId: comment?.id });
  };
  const [profileName, setProfileName] = useState('');
  const [nickname, setNickname] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [birthDateCalendar, setBirthDateCalendar] = useState<BirthdayCalendar>('solar');
  const [birthDateIsLeapMonth, setBirthDateIsLeapMonth] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [showMemoryTrace, setShowMemoryTrace] = useState(false);
  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(null);
  const listRef = useRef<SectionList<TimelineItem, TimelineSection>>(null);
  const checkInActionInProgressRef = useRef(false);
  const checkInLocationTasksRef = useRef(new Set<string>());
  const todayPosts = posts.filter((post) => post.dayKey === today);
  const hasWritten = todayPosts.length > 0;
  const lastCheckInDay = checkIns[0]?.dayKey;
  const yesterday = toDayKey(new Date(new Date().setDate(new Date().getDate() - 1)));
  const returningAfterBreak = Boolean(lastCheckInDay && lastCheckInDay !== today && lastCheckInDay !== yesterday);
  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);
  const timelineSections = useMemo(() => buildTimelineSections(posts, checkIns), [checkIns, posts]);
  const upcomingBirthday = useMemo(() => findUpcomingBirthday(people, today), [people, today]);
  const memoryImageId = homeMemory ? firstMediaId(homeMemory.post.bodyMarkdown) : null;
  const memoryImage = memoryImageId ? mediaById.get(memoryImageId) : null;
  const memoryReadingSource = homeMemory ? readingNoteSources.find((source) => source.postId === homeMemory.post.id) ?? null : null;
  // 备份提醒优先展示；用户稍后处理后，今日页再轮换回忆卡片，避免次级卡片同时抢占注意力。
  const showBackupReminder = shouldShowBackupReminder;
  const showMemory = Boolean(homeMemory);
  const recordedDayKeys = [...posts.map((post) => post.dayKey), ...checkIns.map((item) => item.dayKey)];
  const recordedDays = new Set(recordedDayKeys).size;
  const latestRecordedDay = [...recordedDayKeys].sort().at(-1);
  const visualMediaCount = media.filter((item) => item.mimeType.startsWith('image/') || item.mimeType.startsWith('video/')).length;
  const voiceCount = media.filter((item) => item.mimeType.startsWith('audio/')).length;

  useFocusEffect(useCallback(() => {
    const postId = consumeNewPost();
    if (!postId) return;
    const sectionIndex = timelineSections.findIndex((section) => section.data.some((item) => item.kind === 'post' && item.post.id === postId));
    const itemIndex = sectionIndex >= 0 ? timelineSections[sectionIndex].data.findIndex((item) => item.kind === 'post' && item.post.id === postId) : -1;
    if (sectionIndex < 0 || itemIndex < 0) return;
    setHighlightedPostId(postId);
    const scrollTimer = setTimeout(() => {
      listRef.current?.scrollToLocation({ sectionIndex, itemIndex, viewPosition: 0.25, animated: true });
    }, 80);
    const clearTimer = setTimeout(() => setHighlightedPostId(null), 2400);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [timelineSections]));

  useEffect(() => {
    setProfileName(preferences.profileName);
    setNickname(preferences.nickname);
    setBirthDate(preferences.birthDate);
    setBirthDateCalendar(preferences.birthDateCalendar);
    setBirthDateIsLeapMonth(preferences.birthDateIsLeapMonth);
  }, [preferences.birthDate, preferences.birthDateCalendar, preferences.birthDateIsLeapMonth, preferences.nickname, preferences.profileName]);

  const resolveCheckInCity = useCallback(async (checkInId: string, requestPermission = true) => {
    if (checkInLocationTasksRef.current.has(checkInId)) return;
    checkInLocationTasksRef.current.add(checkInId);
    try {
      if (requestPermission && !isDesktopShell() && !await ensureAppPermission('location')) return;
      const location = await resolveDeviceLocation('city');
      await updateCheckInCity(checkInId, location.city);
    } catch (cause: unknown) {
      writePersistentError('location.check-in-city.failed', cause, { checkInId });
    } finally {
      checkInLocationTasksRef.current.delete(checkInId);
    }
  }, [updateCheckInCity]);

  useEffect(() => {
    if (!ready || !todayCheckIn || todayCheckIn.city || checkInActionInProgressRef.current) return;
    void resolveCheckInCity(todayCheckIn.id, false);
  }, [ready, resolveCheckInCity, todayCheckIn]);

  const handleCheckIn = async () => {
    if (todayCheckIn) {
      if (!todayCheckIn.city) void resolveCheckInCity(todayCheckIn.id, true);
      else feedback.notice(`今天已在${todayCheckIn.city}留下坐标`);
      return;
    }
    try {
      checkInActionInProgressRef.current = true;
      setCheckingIn(true);
      warmDeviceLocation('city');
      const checkIn = await checkInToday();
      haptic('success');
      void resolveCheckInCity(checkIn.id);
    } catch (cause: unknown) {
      feedback.alert('暂时无法打卡', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      checkInActionInProgressRef.current = false;
      setCheckingIn(false);
    }
  };

  const handlePrimaryAction = async () => {
    if (!todayCheckIn) {
      await handleCheckIn();
      return;
    }
    router.push('/editor');
  };

  const handleQuickPhoto = () => {
    if (!todayCheckIn) {
      feedback.notice('先打卡留下今日坐标，再开始记录');
      return;
    }
    router.push({ pathname: '/editor', params: { quickAction: 'photo' } });
  };

  const completeOnboarding = async () => {
    if (birthDate && !birthdayFromDateString(birthDate, birthDateCalendar, birthDateIsLeapMonth)) {
      feedback.alert('生日日期不存在');
      return;
    }
    await updatePreferences({ onboardingCompleted: true, profileName: profileName.trim(), nickname: nickname.trim(), birthDate, birthDateCalendar, birthDateIsLeapMonth: birthDateCalendar === 'lunar' && birthDateIsLeapMonth });
  };
  const birthDateParts: DateParts | null = /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? (() => { const [year, month, day] = birthDate.split('-').map(Number); return { year, month, day }; })() : null;
  const onboardingBirthday = birthdayFromDateString(birthDate, birthDateCalendar, birthDateIsLeapMonth);

  const changeBirthDateCalendar = (calendar: BirthdayCalendar) => {
    if (calendar === birthDateCalendar) return;
    if (onboardingBirthday) {
      const converted = birthdayForCalendar(onboardingBirthday, calendar);
      setBirthDate(`${converted.year}-${String(converted.month).padStart(2, '0')}-${String(converted.day).padStart(2, '0')}`);
      setBirthDateIsLeapMonth(converted.isLeapMonth);
    } else {
      setBirthDateIsLeapMonth(false);
    }
    setBirthDateCalendar(calendar);
  };

  const nowDate = new Date();
  const displayDateText = `${nowDate.getFullYear()}.${String(nowDate.getMonth() + 1).padStart(2, '0')}.${String(nowDate.getDate()).padStart(2, '0')}`;
  const displayWeekday = weekdayLabel(toDayKey(nowDate));

  const pageHeader = (
    <TabPageHeader
      action={<View style={[styles.dateWrap, desktop && styles.dateWrapDesktop]}><Text style={styles.date}>{displayDateText}</Text><Text style={styles.weekday}>{displayWeekday}</Text></View>}
      eyebrow="DAILY LOG"
      title="空间"
    />
  );

  const listHeader = (
    <View>
      {desktop ? null : pageHeader}

      {!ready ? <Text style={styles.stateMessage}>正在打开你的本地记录…</Text> : null}
      {error ? <Text style={styles.errorMessage}>本地记录暂时无法打开：{error}</Text> : null}

      <View testID="home-check-card" style={[styles.checkCard, desktop && styles.checkCardDesktop, !showMemoryTrace && todayCheckIn && styles.checkCardDone, showMemoryTrace && styles.memoryTraceCard]}>
        <View style={[[styles.checkCardAccent, !showMemoryTrace && !todayCheckIn && styles.checkCardPendingAccent], { pointerEvents: 'none' }]} />
        {desktop && !showMemoryTrace ? <Text aria-hidden style={[styles.checkCardWatermark, { pointerEvents: 'none' }]}>{today.slice(-2)}</Text> : null}
        <Pressable
          accessibilityHint="点击切换卡片内容"
          accessibilityLabel={showMemoryTrace ? '记忆追踪，点击返回打卡记录' : '打卡记录，点击查看记忆追踪'}
          accessibilityRole="button"
          onPress={() => setShowMemoryTrace((current) => !current)}
         style={({ pressed }) => pressed && styles.cardPressed}
        >
          <View style={styles.cardMetaRow}>
            {showMemoryTrace ? (
              <Text style={[styles.cardMeta, styles.memoryTraceMeta]}>MEMORY TRACE</Text>
            ) : (
              <View style={styles.cardMetaGroup}>
                <Text style={styles.cardMeta}>TODAY</Text>
                <Text style={styles.cardMetaDate}>{today.slice(5).replace('-', '.')}</Text>
              </View>
            )}
            <View style={styles.cardPageDots}>
              <View style={[styles.cardPageDot, !showMemoryTrace && styles.cardPageDotActive, !showMemoryTrace && !todayCheckIn && styles.cardPageDotPending]} />
              <View style={[styles.cardPageDot, showMemoryTrace && styles.memoryPageDotActive]} />
            </View>
          </View>
          {showMemoryTrace ? (
            <View style={styles.cardBody}>
              <Text style={styles.memoryTraceDescription}>{latestRecordedDay ? `最近一次留下在 ${formatChineseDate(latestRecordedDay)}。` : '从今天开始，留下第一段属于你的时间。'}</Text>
              <View style={styles.memoryTraceStats}>
                <View style={styles.memoryTraceStat}><Text style={styles.memoryTraceValue}>{recordedDays}</Text><Text style={styles.memoryTraceLabel}>记录天数</Text></View>
                <View style={styles.memoryTraceDivider} />
                <View style={styles.memoryTraceStat}><Text style={styles.memoryTraceValue}>{posts.length}</Text><Text style={styles.memoryTraceLabel}>记录</Text></View>
                <View style={styles.memoryTraceDivider} />
                <View style={styles.memoryTraceStat}><Text style={styles.memoryTraceValue}>{visualMediaCount}</Text><Text style={styles.memoryTraceLabel}>影像</Text></View>
                <View style={styles.memoryTraceDivider} />
                <View style={styles.memoryTraceStat}><Text style={styles.memoryTraceValue}>{voiceCount}</Text><Text style={styles.memoryTraceLabel}>语音</Text></View>
              </View>
            </View>
          ) : (
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, desktop && styles.cardTitleDesktop]}>
                {!todayCheckIn
                  ? returningAfterBreak ? '欢迎回来，今天也可以重新开始' : '为今天留一个坐标'
                  : hasWritten
                    ? <>今天已记下 <Text style={styles.cardTitleCount}>{todayPosts.length}</Text> 条</>
                    : todayCheckIn.city ? `今天已在${todayCheckIn.city}留下坐标` : '今天，已经留下了坐标'}
              </Text>
            </View>
          )}
        </Pressable>
        {showMemoryTrace ? null : (
          <View style={styles.heroActions}>
            <Pressable
              accessibilityRole="button"
              disabled={!ready || Boolean(error) || checkingIn}
              onPress={(event) => { event.stopPropagation(); void handlePrimaryAction(); }}
             style={({ pressed }) => [styles.primaryButton, (!ready || Boolean(error) || checkingIn) && styles.disabled, pressed && styles.pressed]}
            >
              <SymbolView
                name={todayCheckIn ? { android: 'edit', ios: 'square.and.pencil', web: 'edit' } : { android: 'location_on', ios: 'mappin.and.ellipse', web: 'location_on' }}
                size={16}
                tintColor={colors.onLife}
                type="hierarchical"
              />
              <Text style={styles.primaryButtonText}>
                {checkingIn ? '正在打卡…' : !todayCheckIn ? '打卡' : '写一条记录'}
              </Text>
            </Pressable>
            {desktop ? null : (
              <Pressable
                accessibilityLabel="快速拍照或图文记录"
                accessibilityRole="button"
                disabled={!ready || Boolean(error)}
                onPress={(event) => { event.stopPropagation(); handleQuickPhoto(); }}
               style={({ pressed }) => [styles.quickSubButton, (!ready || Boolean(error)) && styles.disabled, pressed && styles.pressed]}
              >
                <SymbolView name={{ android: 'photo_camera', ios: 'camera', web: 'photo_camera' }} size={18} tintColor={colors.life} type="hierarchical" />
              </Pressable>
            )}
            <Pressable
              accessibilityLabel="留下今日坐标"
              accessibilityRole="button"
              disabled={!ready || Boolean(error) || checkingIn}
              onPress={(event) => { event.stopPropagation(); void handleCheckIn(); }}
             style={({ pressed }) => [styles.quickSubButton, (!ready || Boolean(error) || checkingIn) && styles.disabled, pressed && styles.pressed]}
            >
              <SymbolView name={{ android: 'my_location', ios: 'location', web: 'my_location' }} size={18} tintColor={colors.life} type="hierarchical" />
            </Pressable>
          </View>
        )}
      </View>

      {upcomingBirthday ? (
        <Pressable accessibilityRole="button" onPress={() => router.push(`/person/${upcomingBirthday.person.id}`)} style={({ pressed }) => [styles.birthdayCard, pressed && styles.pressed]}>
          <InitialAvatar imageLabel={`${personDisplayName(upcomingBirthday.person)}的头像`} label={personDisplayName(upcomingBirthday.person)} seed={upcomingBirthday.person.id} size={46} uri={upcomingBirthday.person.avatarMediaId ? mediaById.get(upcomingBirthday.person.avatarMediaId)?.localPath : null} />
          <View style={styles.birthdayContent}>
            <Text style={styles.birthdayTitle}>{birthdayPromptTitle(upcomingBirthday)}</Text>
            <Text style={styles.promptFoot}>去看看 ›</Text>
          </View>
        </Pressable>
      ) : null}

      {showMemory && homeMemory ? (
        <View style={styles.memory}>
          <View style={styles.memoryHeader}>
            <Text style={styles.memoryLabel}>{memoryLabel(homeMemory, today)}</Text>
            <View style={styles.memoryHeaderRight}>
              <Text style={styles.memoryDate}>{homeMemory.post.dayKey.replaceAll('-', '.')}</Text>
              <Pressable accessibilityLabel="换一条回忆" accessibilityRole="button" onPress={() => void refreshHomeMemory()} style={({ pressed }) => [styles.memoryShuffle, pressed && styles.pressed]}><Text style={styles.memoryShuffleText}>换一个</Text></Pressable>
            </View>
          </View>
          <View style={styles.memoryCard}>
            <Pressable accessibilityRole="button" onPress={() => router.push(`/post/${homeMemory.post.id}`)} style={({ pressed }) => pressed && styles.pressed}>
              {memoryImage ? <MediaThumbnail accessibilityLabel="回忆媒体" item={memoryImage} style={styles.memoryImage} /> : null}
              <Text numberOfLines={4} style={styles.memoryText}>{memoryExcerpt(homeMemory.post.bodyMarkdown, memoryReadingSource)}</Text>
            </Pressable>
            <PostCommentPreview post={homeMemory.post} />
          </View>
        </View>
      ) : null}

      {showBackupReminder ? (
        <View style={styles.backupReminder}>
          <Text style={styles.backupTitle}>已经留下不少内容了。</Text>
          <View style={styles.backupActions}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/backup')} style={styles.backupPrimary}><Text style={styles.backupPrimaryText}>现在备份</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => void dismissBackupReminder()} style={styles.backupLater}><Text style={styles.backupLaterText}>以后再说</Text></Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.timelineHeading}>
        <View>
          <Text style={styles.timelineTitle}>我的动态</Text>
        </View>
        <Text style={styles.timelineCount}>{posts.length + checkIns.length} ITEMS</Text>
      </View>
    </View>
  );

  const openPostWithSelectionCheck = (postId: string) => {
    if (desktop && typeof window !== 'undefined' && window.getSelection()?.toString().trim()) return;
    router.push(`/post/${postId}`);
  };

  const openPostContextMenu = (post: Post, x: number, y: number) => {
    if (!desktop) return;
    setPostMenu({ post, x, y });
  };

  const feedArea = (
      <AppKeyboardAvoidingView style={styles.feed}>
      <SectionList<TimelineItem, TimelineSection>
        ref={listRef}
        keyboardShouldPersistTaps="handled"
       style={styles.feed}
        contentContainerStyle={[styles.container, desktop && styles.desktopContainer, showDesktopCalendar && styles.desktopFeedContainer]}
        keyExtractor={(item) => item.kind === 'post' ? item.post.id : item.checkIn.id}
        ListEmptyComponent={<Text style={styles.empty}>还没有记录。今天，可以从一个小小的坐标开始。</Text>}
        ListHeaderComponent={listHeader}
        onScrollToIndexFailed={(info) => (listRef.current as unknown as { scrollToOffset?: (params: { offset: number; animated?: boolean }) => void } | null)?.scrollToOffset?.({ offset: info.averageItemLength * info.index, animated: true })}
        renderItem={({ item, index, section }) => {
          const isFirst = index === 0;
          const isLast = index === section.data.length - 1;
          return item.kind === 'post' ? (
            <PostCard
              authorName={preferences.nickname || preferences.profileName || '我'}
              desktop={desktop}
              highlighted={item.post.id === highlightedPostId}
              isFirst={isFirst}
              isLast={isLast}
              mediaById={mediaById}
              nameStyle={preferences.selfNameStyle}
              onComment={(comment) => openComment(item.post.id, comment)}
              onContextMenu={(x, y) => openPostContextMenu(item.post, x, y)}
              onImagePress={(imageIndex, images) => openFilePreview(router, images.map(toSelectedPreviewFile), imageIndex)}
              onPress={() => openPostWithSelectionCheck(item.post.id)}
              post={item.post}
              readingSource={readingNoteSources.find((source) => source.postId === item.post.id) ?? null}
            />
          ) : <CheckInRow checkIn={item.checkIn} isFirst={isFirst} isLast={isLast} />;
        }}
        renderSectionHeader={({ section }) => <DayHeader dayKey={section.title} today={today} />}
        sections={timelineSections}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
      />
      {commentPost && commentTarget ? <PostCommentComposer key={`${commentPost.id}:${commentTarget.commentId ?? 'new'}`} post={commentPost} comment={commentPost.comments.find((comment) => comment.id === commentTarget.commentId)} onClose={() => setCommentTarget(null)} /> : null}
      </AppKeyboardAvoidingView>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {desktop ? pageHeader : null}
      {desktop ? (
        <DesktopSplitPane
          defaultWidth={windowWidth < 1240 ? 296 : 332}
          maxWidth={480}
          minMainWidth={420}
          minWidth={260}
          side="right"
          sidebar={<DesktopCalendarPanel />}
          sidebarHidden={!showDesktopCalendar}
          storageKey="home-calendar"
        >
          {feedArea}
        </DesktopSplitPane>
      ) : (
        <View style={styles.feed}>{feedArea}</View>
      )}

      {postMenu ? (
        <DesktopContextMenu
          items={[
            { id: 'open', label: '打开详情', onPress: () => router.push(`/post/${postMenu.post.id}`) },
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
              onPress: () => void Clipboard.setStringAsync(markdownToPlainText(postMenu.post.bodyMarkdown)).then(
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

      <DraggableBottomSheet accessibilityLabel="首次设置" backdropStyle={styles.onboardingBackdrop} dismissDisabled keyboardAvoiding onClose={() => undefined} open={ready && !preferences.onboardingCompleted} sheetStyle={styles.onboardingSheet}>
            <ScrollView contentContainerStyle={styles.onboardingContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.onboardingScroll}>
              <Text style={styles.onboardingLabel}>STILL ALIVE 仍在</Text>
              <Text style={styles.onboardingTitle}>每天留下一点，{`\n`}慢慢得到一份生命档案。</Text>
              <Text style={styles.onboardingText}>无需注册。记录、人物和媒体默认只保存在这台设备，可以随时完整导出。</Text>
              <TextInput maxLength={40} onChangeText={setProfileName} placeholder="姓名" placeholderTextColor={colors.inkFaint} style={styles.onboardingInput} value={profileName} />
              <TextInput maxLength={30} onChangeText={setNickname} placeholder="昵称 可选" placeholderTextColor={colors.inkFaint} style={styles.onboardingInput} value={nickname} />
              <View style={styles.onboardingCalendar}>
                <Text style={styles.onboardingCalendarLabel}>生日历法</Text>
                <View style={styles.onboardingSegmented}>{(['solar', 'lunar'] as const).map((calendar) => <Pressable key={calendar} accessibilityRole="button" accessibilityState={{ selected: birthDateCalendar === calendar }} onPress={() => changeBirthDateCalendar(calendar)} style={[styles.onboardingSegment, birthDateCalendar === calendar && styles.onboardingSegmentActive]}><Text style={[styles.onboardingSegmentText, birthDateCalendar === calendar && styles.onboardingSegmentTextActive]}>{calendar === 'solar' ? '公历' : '农历'}</Text></Pressable>)}</View>
              </View>
              <DatePickerField calendar={birthDateCalendar} isLeapMonth={birthDateIsLeapMonth} label={`${birthDateCalendar === 'solar' ? '公历' : '农历'}生日 可跳过`} onChange={({ year, month, day }, nextIsLeapMonth) => { setBirthDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`); setBirthDateIsLeapMonth(nextIsLeapMonth); }} onClear={() => { setBirthDate(''); setBirthDateIsLeapMonth(false); }} value={birthDateParts} />
              <Pressable accessibilityRole="button" onPress={() => void completeOnboarding()} style={styles.onboardingButton}><Text style={styles.onboardingButtonText}>进入空间</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => void updatePreferences({ onboardingCompleted: true })} style={styles.onboardingSkip}><Text style={styles.onboardingSkipText}>暂时跳过</Text></Pressable>
            </ScrollView>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function DesktopCalendarPanel() {
  const router = useRouter();
  const { checkIns, ledgerTransactions, people, posts, preferences, readingNoteSources, today, todayCheckIn } = useAppState();
  const [activeMonth, setActiveMonth] = useState(today.slice(0, 7));
  const [selectedDay, setSelectedDay] = useState<DayKey>(today);
  const checkInDays = useMemo(() => new Set(checkIns.map((item) => item.dayKey)), [checkIns]);
  const selfBirthday = useMemo(
    () => birthdayFromDateString(preferences.birthDate, preferences.birthDateCalendar, preferences.birthDateIsLeapMonth),
    [preferences.birthDate, preferences.birthDateCalendar, preferences.birthDateIsLeapMonth]
  );
  const selectedCheckIn = checkIns.find((item) => item.dayKey === selectedDay);
  const selectedPosts = posts
    .filter((post) => post.dayKey === selectedDay)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));

  const selectDay = (dayKey: DayKey) => {
    setActiveMonth(dayKey.slice(0, 7));
    setSelectedDay(dayKey);
  };
  const changeMonth = (offset: number) => {
    const next = shiftMonth(activeMonth, offset);
    setActiveMonth(next);
    setSelectedDay(`${next}-01` as DayKey);
  };
  const openEditorForDay = (dayKey: DayKey) => {
    if (dayKey === today && !todayCheckIn) {
      router.push('/');
      return;
    }
    router.push({ pathname: '/editor', params: { dayKey } });
  };

  return (
    <View style={styles.desktopCalendarPane}>
      <ScrollView contentContainerStyle={styles.desktopCalendarContent} showsVerticalScrollIndicator={false}>
        <CalendarView
          activeMonth={activeMonth}
          checkInDays={checkInDays}
          ledgerTransactions={ledgerTransactions}
          onChangeMonth={changeMonth}
          onOpenPost={(postId) => router.push(`/post/${postId}`)}
          onSelectDay={selectDay}
          onWrite={openEditorForDay}
          people={people}
          posts={posts}
          readingNoteSources={readingNoteSources}
          selectedCheckIn={selectedCheckIn}
          selectedDay={selectedDay}
          selectedPosts={selectedPosts}
          selfBirthday={selfBirthday}
          today={today}
        />
      </ScrollView>
    </View>
  );
}

function DayHeader({ dayKey, today }: { dayKey: DayKey; today: DayKey }) {
  return (
    <View style={styles.dayHeader}>
      <Text style={styles.dayTitle}>{formatDayTitle(dayKey, today)}</Text>
      <View style={styles.dayMetaGroup}>
        <Text style={styles.dayMeta}>{dayKey.replaceAll('-', '.')}</Text>
        <Text style={styles.dayWeekday}>{weekdayLabel(dayKey)}</Text>
      </View>
      <View style={styles.dayLine} />
    </View>
  );
}

function TimelineRail({ createdAt, doubleRing = false, isFirst, isLast }: { createdAt: string; doubleRing?: boolean; isFirst: boolean; isLast: boolean }) {
  return (
    <View style={styles.railCol}>
      <Text style={styles.railTime}>{formatTime(createdAt)}</Text>
      <View style={styles.railAxis}>
        <View style={[styles.railLineTop, isFirst && styles.railLineHidden]} />
        {doubleRing ? (
          <View style={styles.checkInDot}><View style={styles.checkInDotCore} /></View>
        ) : (
          <View style={styles.postDot} />
        )}
        <View style={[styles.railLineBottom, isLast && styles.railLineHidden]} />
      </View>
    </View>
  );
}

function CheckInRow({ checkIn, isFirst, isLast }: { checkIn: CheckIn; isFirst: boolean; isLast: boolean }) {
  return (
    <View accessibilityLabel={`${checkIn.dayKey} ${checkIn.city ? `${checkIn.city} ` : ''}${formatTime(checkIn.createdAt)} 留下坐标`} style={styles.timelineItem}>
      <TimelineRail createdAt={checkIn.createdAt} doubleRing isFirst={isFirst} isLast={isLast} />
      <View style={[styles.timelineRight, styles.checkInBody]}>
        <View style={styles.checkInRow}>
          <Text style={styles.checkInTitle}>留下坐标</Text>
          {checkIn.city ? (
            <View style={styles.checkInLocation}>
              <SymbolView name={{ android: 'location_on', ios: 'mappin', web: 'location_on' }} size={11} tintColor={colors.inkFaint} type="hierarchical" />
              <Text numberOfLines={1} style={styles.checkInCity}>{checkIn.city}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function PostCard({ authorName, desktop, highlighted, isFirst, isLast, mediaById, nameStyle, onComment, onContextMenu, onImagePress, onPress, post, readingSource }: { authorName: string; desktop: boolean; highlighted?: boolean; isFirst: boolean; isLast: boolean; mediaById: Map<string, Media>; nameStyle: NameStyleId; onComment(comment?: PostComment): void; onContextMenu(x: number, y: number): void; onImagePress(index: number, images: Media[]): void; onPress(): void; post: Post; readingSource: ReturnType<typeof useAppState>['readingNoteSources'][number] | null }) {
  const [bodyOverflowed, setBodyOverflowed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const mediaIds = extractMediaIds(post.bodyMarkdown);
  const images = mediaIds.map((id) => mediaById.get(id)).filter((item): item is Media => Boolean(item));
  const orderedMarkdown = withoutReadingSourceQuote(withoutMusicShares(post.bodyMarkdown), readingSource);
  const audioEmbeds = extractAudioEmbeds(post.bodyMarkdown);
  const musicShare = extractMusicShares(post.bodyMarkdown)[0] ?? null;
  const hasOverflow = bodyOverflowed || images.length > 9 || audioEmbeds.length > 2;

  const toggleExpanded = () => {
    LayoutAnimation.configureNext({
      duration: 200,
      create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      update: { type: LayoutAnimation.Types.easeInEaseOut },
      delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    });
    setExpanded((value) => !value);
  };

  const contextMenuProps = desktop ? {
    onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
      event.preventDefault();
      onContextMenu(event.clientX, event.clientY);
    },
  } : {};

  return (
    <View style={[styles.timelineItem, highlighted && styles.postCardHighlighted]} {...(contextMenuProps as object)}>
      <TimelineRail createdAt={post.createdAt} isFirst={isFirst} isLast={isLast} />
      <View style={styles.timelineRight}>
        <Pressable accessibilityLabel={`打开 ${post.dayKey} ${formatTime(post.createdAt)} 的记录${post.liked ? '，已喜欢' : ''}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.feedPressed}>
          <View style={styles.postAuthorRow}>
            <StyledName numberOfLines={1} style={styles.postAuthor} value={authorName} variant={nameStyle} />
            {post.pinned ? <View style={styles.postPinnedBadge}><Text style={styles.postPinned}>置顶</Text></View> : null}
          </View>
        </Pressable>
        {renderPostPreviewSegments({ desktop, displayMarkdown: orderedMarkdown, expanded, mediaById, onImagePress, onOpen: onPress, onOverflowChange: setBodyOverflowed })}
        {hasOverflow && !expanded ? (
          <Pressable accessibilityRole="button" hitSlop={6} onPress={(event) => { event.stopPropagation(); toggleExpanded(); }} style={({ pressed }) => [styles.expandButton, pressed && styles.rowPressed]}>
            <Text style={styles.expandButtonText}>展开全文</Text>
          </Pressable>
        ) : expanded ? (
          <Pressable accessibilityRole="button" hitSlop={6} onPress={(event) => { event.stopPropagation(); toggleExpanded(); }} style={({ pressed }) => [styles.expandButton, pressed && styles.rowPressed]}>
            <Text style={styles.expandButtonText}>收起</Text>
          </Pressable>
        ) : null}
        {readingSource ? <View style={styles.readingShare}><ReadingShareCard source={readingSource} /></View> : null}
        {musicShare ? <View style={styles.musicShare}><MusicShareCard share={musicShare} /></View> : null}
        <View style={styles.postFooter}>
          <View style={styles.postLocationGroup}>
            {post.locationName ? (
              <View style={styles.postLocationItem}>
                <SymbolView name={{ android: 'location_on', ios: 'mappin', web: 'location_on' }} size={12} tintColor={colors.inkFaint} type="hierarchical" />
                <Text numberOfLines={1} style={styles.postTime}>{post.locationName}</Text>
              </View>
            ) : null}
            {post.updatedAt !== post.createdAt ? (
              <View style={styles.postEditedBadge}><Text style={styles.postEditedText}>已编辑</Text></View>
            ) : null}
          </View>
          <View style={styles.postActions}>
            <PostLikeButton post={post} />
            <PostCommentMenu onComment={() => onComment()} />
          </View>
        </View>
        <PostCommentPreview post={post} onEdit={onComment} />
      </View>
    </View>
  );
}

type RenderSegment =
  | { type: 'markdown'; value: string }
  | { type: 'image-group'; items: Array<{ id: string; alt: string }> }
  | { type: 'audio'; id: string; durationMs: number };

function groupPreviewSegments(segments: PreviewSegment[]): RenderSegment[] {
  const grouped: RenderSegment[] = [];
  for (const segment of segments) {
    if (segment.type === 'markdown') {
      if (!segment.value.trim()) continue;
      grouped.push(segment);
      continue;
    }
    if (segment.type === 'image') {
      const last = grouped[grouped.length - 1];
      if (last && last.type === 'image-group') {
        last.items.push({ id: segment.id, alt: segment.alt });
      } else {
        grouped.push({ type: 'image-group', items: [{ id: segment.id, alt: segment.alt }] });
      }
      continue;
    }
    grouped.push(segment);
  }
  return grouped;
}

function renderPostPreviewSegments({ desktop, displayMarkdown, expanded, mediaById, onImagePress, onOpen, onOverflowChange }: { desktop: boolean; displayMarkdown: string; expanded: boolean; mediaById: Map<string, Media>; onImagePress(index: number, images: Media[]): void; onOpen(): void; onOverflowChange(overflowed: boolean): void }) {
  const segments = groupPreviewSegments(splitPreviewSegments(displayMarkdown));
  const images = segments.flatMap((segment) => segment.type === 'image-group' ? segment.items : []).map((segment) => mediaById.get(segment.id)).filter((item): item is Media => Boolean(item));
  const imageIndexes = new Map(images.map((item, index) => [item.id, index]));
  return <>{segments.map((segment, index) => {
    if (segment.type === 'markdown') {
      return <Pressable key={`markdown_${index}`} accessibilityRole="button" onPress={onOpen} style={({ pressed }) => !desktop && pressed && styles.feedPressed}><View style={[styles.postMarkdownFrame, !desktop && { pointerEvents: 'none' }]}><MarkdownView dom={{ containerStyle: styles.postMarkdown, matchContents: true, scrollEnabled: false, style: styles.postMarkdown }} markdown={segment.value.trim()} maxHeight={expanded ? undefined : POST_PREVIEW_MAX_HEIGHT} media={[]} onOverflowChange={onOverflowChange} preview theme={editorTheme()} variant="feed" /></View></Pressable>;
    }
    if (segment.type === 'image-group') {
      const resolved = segment.items
        .map((entry) => {
          const item = mediaById.get(entry.id);
          return item ? { ...entry, item } : null;
        })
        .filter((entry): entry is { id: string; alt: string; item: Media } => Boolean(entry));
      if (!resolved.length) return null;
      if (resolved.length === 1) {
        const only = resolved[0];
        const imageIndex = imageIndexes.get(only.item.id) ?? 0;
        return (
          <Pressable key={`image_${index}`} accessibilityLabel={only.alt || '预览记录媒体'} accessibilityRole="button" onPress={(event) => { event.stopPropagation(); onImagePress(imageIndex, images); }} style={({ pressed }) => [pressed && styles.rowPressed]}>
            <MediaThumbnail accessibilityLabel={only.alt || '记录图片'} item={only.item} style={[styles.postSingleImage, { aspectRatio: previewAspectRatio(only.item) }]} />
          </Pressable>
        );
      }
      const twoColumn = resolved.length === 2 || resolved.length === 4;
      const limitReached = !expanded && resolved.length > 9;
      const visible = limitReached ? resolved.slice(0, 9) : resolved;
      const overflowCount = resolved.length - 9;
      return (
        <View key={`image_group_${index}`} style={styles.postImageGrid}>
          {visible.map((entry, tileIndex) => {
            const imageIndex = imageIndexes.get(entry.item.id) ?? 0;
            const showOverflowBadge = limitReached && tileIndex === 8 && overflowCount > 0;
            return (
              <Pressable
                key={`${entry.id}_${tileIndex}`}
                accessibilityLabel={entry.alt || '预览记录媒体'}
                accessibilityRole="button"
                onPress={(event) => { event.stopPropagation(); onImagePress(imageIndex, images); }}
               style={({ pressed }) => [twoColumn ? styles.postGridTileTwo : styles.postGridTileThree, pressed && styles.rowPressed]}
              >
                <MediaThumbnail accessibilityLabel={entry.alt || '记录图片'} item={entry.item} style={styles.postGridMedia} />
                {showOverflowBadge ? <View style={styles.postImageOverflowBadge}><Text style={styles.postImageOverflowText}>+{overflowCount}</Text></View> : null}
              </Pressable>
            );
          })}
        </View>
      );
    }
    const audio = extractAudioEmbeds(`![语音](audio://${segment.id}?duration=${segment.durationMs})`)[0];
    return audio ? <AudioPreviews key={`audio_${index}`} audioEmbeds={[audio]} mediaById={mediaById} /> : null;
  })}</>;
}

type PreviewSegment = { type: 'markdown'; value: string } | { type: 'image'; id: string; alt: string } | { type: 'audio'; id: string; durationMs: number };

function splitPreviewSegments(markdown: string): PreviewSegment[] {
  const segments: PreviewSegment[] = [];
  const pattern = /!\[([^\]]*)\]\(media:\/\/([^)]+)\)|!\[语音\]\(audio:\/\/([^)?]+)(?:\?duration=(\d+))?\)/g;
  let offset = 0;
  for (const match of markdown.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > offset) segments.push({ type: 'markdown', value: markdown.slice(offset, index) });
    if (match[3]) segments.push({ type: 'audio', durationMs: Number(match[4] ?? 0), id: match[3] });
    else segments.push({ type: 'image', alt: match[1] ?? '', id: match[2] });
    offset = index + match[0].length;
  }
  if (offset < markdown.length) segments.push({ type: 'markdown', value: markdown.slice(offset) });
  return segments;
}

function AudioPreviews({ audioEmbeds, mediaById }: { audioEmbeds: ReturnType<typeof extractAudioEmbeds>; mediaById: Map<string, Media> }) {
  const visibleAudio = audioEmbeds.slice(0, 2);
  return (
    <View style={styles.audioList}>
      {visibleAudio.map((audio, index) => (
        <View key={`${audio.id}_${index}`} style={styles.audioPreview}>
          <View style={styles.audioIcon}><Text style={styles.audioIconText}>♪</Text></View>
          <View style={styles.audioBody}>
            <View style={styles.audioWave}>
              {AUDIO_WAVE_HEIGHTS.map((height, waveIndex) => <View key={waveIndex} style={[styles.audioWaveBar, { height }]} />)}
            </View>
            <View style={styles.audioMetaRow}>
              <Text style={styles.audioLabel}>{mediaById.has(audio.id) ? '语音记录' : '语音文件暂时不可用'}</Text>
              <Text style={styles.audioDuration}>{formatAudioDuration(audio.durationMs)}</Text>
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

function buildTimelineSections(posts: Post[], checkIns: CheckIn[]): TimelineSection[] {
  const pinnedItemsByDay = new Map<DayKey, TimelineItem[]>();
  const itemsByDay = new Map<DayKey, TimelineItem[]>();
  for (const post of posts) {
    itemsByDay.set(post.dayKey, [...(itemsByDay.get(post.dayKey) ?? []), { kind: 'post', post }]);
    if (post.pinned) pinnedItemsByDay.set(post.dayKey, [...(pinnedItemsByDay.get(post.dayKey) ?? []), { kind: 'post', post }]);
  }
  for (const checkIn of checkIns) itemsByDay.set(checkIn.dayKey, [...(itemsByDay.get(checkIn.dayKey) ?? []), { kind: 'check-in', checkIn }]);
  return [pinnedItemsByDay, itemsByDay].flatMap((items, groupIndex) => [...items.entries()]
    .sort(([leftDay], [rightDay]) => rightDay.localeCompare(leftDay))
    .map(([title, items]) => ({
      key: `${groupIndex === 0 ? 'pinned' : 'regular'}:${title}`,
      title,
      data: items.sort(compareTimelineItems),
    })));
}

function compareTimelineItems(left: TimelineItem, right: TimelineItem): number {
  const difference = timelineItemTime(right) - timelineItemTime(left);
  if (Number.isFinite(difference) && difference !== 0) return difference;
  return timelineItemId(right).localeCompare(timelineItemId(left));
}

function timelineItemTime(item: TimelineItem): number {
  return new Date(item.kind === 'post' ? item.post.createdAt : item.checkIn.createdAt).getTime();
}

function timelineItemId(item: TimelineItem): string {
  return item.kind === 'post' ? item.post.id : item.checkIn.id;
}

function findUpcomingBirthday(people: Person[], today: DayKey): BirthdayPrompt | null {
  const [year, month, day] = today.split('-').map(Number);
  const start = new Date(year, month - 1, day, 12);
  const prompts = people.flatMap((person) => {
    if (!person.birthday) return [];
    const date = nextBirthday(person.birthday, start);
    const daysUntil = Math.round((date.getTime() - start.getTime()) / 86_400_000);
    return daysUntil <= 3 ? [{ daysUntil, person }] : [];
  });
  return prompts.sort((left, right) => left.daysUntil - right.daysUntil || personDisplayName(left.person).localeCompare(personDisplayName(right.person)))[0] ?? null;
}

function birthdayPromptTitle(prompt: BirthdayPrompt): string {
  const name = personDisplayName(prompt.person);
  if (prompt.daysUntil === 0) return `今天是 ${name} 的生日`;
  if (prompt.daysUntil === 1) return `${name} 的生日就在明天`;
  return `${name} 的生日还有 ${prompt.daysUntil} 天`;
}

function previewAspectRatio(media: Media): number {
  if (!media.width || !media.height) return 4 / 3;
  return Math.min(2, Math.max(1.15, media.width / media.height));
}

function formatDayTitle(dayKey: DayKey, today: DayKey): string {
  if (dayKey === today) return '今天';
  const [year, month, day] = today.split('-').map(Number);
  const yesterday = toDayKey(new Date(year, month - 1, day - 1));
  if (dayKey === yesterday) return '昨天';
  const [dayYear, dayMonth, dayValue] = dayKey.split('-').map(Number);
  return dayYear === year ? `${dayMonth} 月 ${dayValue} 日` : `${dayYear} 年 ${dayMonth} 月 ${dayValue} 日`;
}

function weekdayLabel(dayKey: DayKey): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return `周${['日', '一', '二', '三', '四', '五', '六'][new Date(year, month - 1, day).getDay()]}`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatChineseDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${year}年${Number(month)}月${Number(day)}日`;
}

function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^```.*$/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+\[([ xX])\]\s*/gm, (_match, checked: string) => checked.toLocaleLowerCase() === 'x' ? '☑ ' : '☐ ')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/~~|\*\*|__|[*_`]/g, '')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, '')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractMediaIds(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(/!\[[^\]]*\]\(media:\/\/([^)]+)\)/g)].map((match) => match[1]))];
}

function firstMediaId(markdown: string): string | null {
  return markdown.match(/!\[[^\]]*\]\(media:\/\/([^)]+)\)/)?.[1] ?? null;
}

function memoryExcerpt(markdown: string, readingSource: ReturnType<typeof useAppState>['readingNoteSources'][number] | null): string {
  const audioEmbeds = extractAudioEmbeds(markdown);
  const sharedMusic = extractMusicShares(markdown)[0];
  const text = markdownToPlainText(withoutReadingSourceQuote(markdown, readingSource)).replace(/\[照片\]/g, '').trim();
  return text || (readingSource ? `那天读了《${readingSourceTitle(readingSource)}》。` : sharedMusic ? `那天分享了《${sharedMusic.title}》。` : audioEmbeds.length ? `那天留下了 ${audioEmbeds.length} 段语音。` : '那天留下了一张图片。');
}

function memoryLabel(memory: NonNullable<ReturnType<typeof useAppState>['homeMemory']>, today: string): string {
  if (memory.kind === 'person') return `想起 ${personDisplayName(memory.person)}`;
  const years = Number(today.slice(0, 4)) - Number(memory.post.dayKey.slice(0, 4));
  return years === 1 ? '一年前的今天' : `${years} 年前的今天`;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { padding: spacing.lg, paddingBottom: spacing.xxl + 96 },
  desktopContainer: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: spacing.xl },
  desktopFeedContainer: { width: '100%', maxWidth: 880, alignSelf: 'center' },
  desktopCalendarPane: { width: '100%', flex: 1, minHeight: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.sheet },
  desktopCalendarContent: { padding: spacing.md, paddingBottom: spacing.xl },
  dateWrap: { alignItems: 'flex-end' },
  dateWrapDesktop: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  date: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 12.5, lineHeight: 18, textAlign: 'right', ...TABULAR_NUMS },
  weekday: { color: colors.inkFaint, fontSize: 12, lineHeight: 16, textAlign: 'right' },
  stateMessage: { marginBottom: spacing.sm, color: colors.inkFaint, fontSize: typography.size.caption },
  errorMessage: { marginBottom: spacing.sm, color: colors.danger, fontSize: typography.size.caption, lineHeight: 18 },
  checkCard: { padding: 20, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, ...HERO_BOOK_RADIUS, backgroundColor: colors.sheet },
  checkCardDesktop: { padding: 22, borderRadius: 12, borderTopLeftRadius: 12, borderTopRightRadius: 12, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, ...floatingShadow() },
  checkCardWatermark: { position: 'absolute', top: -18, right: 22, color: colors.life, fontFamily: typography.display, fontSize: 152, lineHeight: 152, opacity: 0.06 },
  checkCardDone: { borderColor: colors.lifeLine },
  memoryTraceCard: { borderColor: colors.lifeLine },
  checkCardAccent: { position: 'absolute', top: 0, right: 24, width: 64, height: 4, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: colors.life },
  checkCardPendingAccent: { backgroundColor: colors.sun },
  cardPressed: { opacity: 0.92 },
  cardMetaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardMetaGroup: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  cardMeta: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.1, ...TABULAR_NUMS },
  cardMetaDate: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.6, ...TABULAR_NUMS },
  memoryTraceMeta: { color: colors.life },
  cardPageDots: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  cardPageDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.line },
  cardPageDotActive: { width: 13, backgroundColor: colors.life },
  cardPageDotPending: { backgroundColor: colors.sun },
  memoryPageDotActive: { width: 13, backgroundColor: colors.life },
  cardBody: {},
  cardTitle: { marginTop: 12, color: colors.ink, fontFamily: typography.display, fontSize: 24, lineHeight: 32 },
  cardTitleDesktop: { fontSize: 30, lineHeight: 38, letterSpacing: 0.3 },
  cardTitleCount: { fontFamily: typography.display, fontSize: 26, fontWeight: '600', ...TABULAR_NUMS },
  heroActions: { marginTop: 20, flexDirection: 'row', alignItems: 'center', gap: 10 },
  primaryButton: { flex: 1, height: 44, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12, backgroundColor: colors.life },
  primaryButtonText: { color: colors.onLife, fontSize: 14.5, fontWeight: '600' },
  quickSubButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 22, backgroundColor: colors.lifeLight },
  memoryTraceDescription: { marginTop: 12, color: colors.inkSoft, fontSize: 14.5, lineHeight: 23 },
  memoryTraceStats: { marginTop: 16, paddingTop: 12, flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lifeLine },
  memoryTraceStat: { flex: 1, alignItems: 'center' },
  memoryTraceValue: { color: colors.life, fontFamily: typography.display, fontSize: 22, ...TABULAR_NUMS },
  memoryTraceLabel: { marginTop: 2, color: colors.inkFaint, fontSize: 11 },
  memoryTraceDivider: { width: StyleSheet.hairlineWidth, height: 24, backgroundColor: colors.lifeLine },
  pressed: PRESS_BUTTON,
  rowPressed: PRESS_ROW,
  disabled: { opacity: 0.5 },
  birthdayCard: { marginTop: spacing.lg, padding: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  birthdayContent: { flex: 1, marginLeft: spacing.md },
  birthdayTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  promptFoot: { marginTop: 4, color: colors.inkFaint, fontSize: 11 },
  memory: { marginTop: spacing.lg },
  memoryHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  memoryLabel: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  memoryDate: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  memoryHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  memoryShuffle: { minHeight: 28, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 14, backgroundColor: colors.lifeLight },
  memoryShuffleText: { color: colors.life, fontSize: 11, fontWeight: '600' },
  memoryCard: { marginTop: spacing.sm, padding: 16, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  memoryImage: { width: '100%', height: 180, marginBottom: spacing.md, borderRadius: 10, backgroundColor: colors.lifeLight },
  memoryText: { color: colors.ink, fontFamily: typography.display, fontSize: 16.5, lineHeight: 27 },
  backupReminder: { marginTop: spacing.lg, padding: 18, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sunLight },
  backupTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  backupActions: { marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  backupPrimary: { minWidth: 88, minHeight: 40, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.life },
  backupPrimaryText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  backupLater: { minWidth: 88, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  backupLaterText: { color: colors.inkSoft, fontSize: 12 },
  timelineHeading: { marginTop: 28, paddingBottom: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  timelineTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20 },
  timelineCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1, ...TABULAR_NUMS },
  dayHeader: { marginTop: 16, paddingTop: 10, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.paper },
  dayTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17, fontWeight: '600' },
  dayMetaGroup: { marginLeft: 8, flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  dayMeta: { color: colors.inkFaint, fontSize: 12, ...TABULAR_NUMS },
  dayWeekday: { color: colors.inkFaint, fontSize: 12 },
  dayLine: { flex: 1, marginLeft: 12, height: 1, backgroundColor: colors.line },
  timelineItem: { flexDirection: 'row', alignItems: 'stretch' },
  railCol: { width: 56, flexDirection: 'row', alignItems: 'stretch' },
  railTime: { width: 38, color: colors.inkFaint, fontSize: 12, lineHeight: 20, includeFontPadding: false, textAlign: 'right', ...TABULAR_NUMS },
  railAxis: { width: 18, alignItems: 'center', position: 'relative' },
  railLineTop: { width: 1, height: 4, backgroundColor: colors.line },
  railLineBottom: { flex: 1, width: 1, backgroundColor: colors.line },
  railLineHidden: { backgroundColor: 'transparent' },
  postDot: { width: 13, height: 13, borderRadius: 6.5, borderWidth: 3, borderColor: colors.paper, backgroundColor: colors.life },
  checkInDot: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: colors.lifeLight },
  checkInDotCore: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.life },
  timelineRight: { flex: 1, minWidth: 0, marginLeft: 10, paddingBottom: 20 },
  checkInBody: { paddingBottom: 14, justifyContent: 'flex-start' },
  checkInRow: { minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkInTitle: { color: colors.inkSoft, fontSize: 13, lineHeight: 20, includeFontPadding: false },
  checkInLocation: { maxWidth: '72%', paddingHorizontal: 7, paddingVertical: 1, flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 6, backgroundColor: colors.sheetSubtle },
  checkInCity: { flexShrink: 1, color: colors.inkSoft, fontSize: 11.5 },
  postCardHighlighted: { marginHorizontal: -spacing.sm, paddingHorizontal: spacing.sm, paddingTop: 6, borderRadius: 12, backgroundColor: colors.lifeLight },
  feedPressed: PRESS_ROW,
  postAuthorRow: { minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: 6 },
  postAuthor: { color: colors.life, fontFamily: typography.body, fontSize: 13.5, lineHeight: 20, includeFontPadding: false, fontWeight: '600' },
  postPinnedBadge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.lifeLight },
  postPinned: { color: colors.life, fontSize: 11, fontWeight: '600' },
  postMarkdownFrame: { width: '100%', marginTop: 4 },
  postMarkdown: { width: '100%', alignSelf: 'stretch', backgroundColor: 'transparent' },
  expandButton: { alignSelf: 'flex-start', marginTop: 4, paddingVertical: 2 },
  expandButtonText: { color: colors.life, fontSize: 13, fontWeight: '600' },
  musicShare: { marginTop: spacing.sm },
  readingShare: { marginTop: spacing.sm },
  postSingleImage: { width: '100%', maxHeight: 280, marginTop: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.lifeLight },
  postImageGrid: { marginTop: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  postGridTileTwo: { width: '48.6%', aspectRatio: 1, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.lifeLight },
  postGridTileThree: { width: '31.7%', aspectRatio: 1, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.lifeLight },
  postGridMedia: { width: '100%', height: '100%' },
  postImageOverflowBadge: { position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(29, 36, 32, 0.45)' },
  postImageOverflowText: { color: '#FAF9F5', fontFamily: typography.mono, fontSize: 16, fontWeight: '700', ...TABULAR_NUMS },
  audioList: { marginTop: spacing.sm, gap: 6 },
  audioPreview: { minHeight: 56, padding: spacing.sm, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 10, backgroundColor: colors.lifeLight },
  audioIcon: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.life },
  audioIconText: { color: colors.onLife, fontSize: 15 },
  audioBody: { flex: 1, marginLeft: spacing.sm },
  audioWave: { height: 24, flexDirection: 'row', alignItems: 'center', gap: 3 },
  audioWaveBar: { width: 3, borderRadius: 2, backgroundColor: colors.lifeLine },
  audioMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  audioLabel: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.5 },
  audioDuration: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  feed: { flex: 1 },
  postFooter: { marginTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  postActions: { marginLeft: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 4 },
  postLocationGroup: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  postLocationItem: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 3 },
  postTime: { flexShrink: 1, color: colors.inkFaint, fontSize: 12 },
  postEditedBadge: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.sheetSubtle },
  postEditedText: { color: colors.inkFaint, fontSize: 11 },
  empty: { paddingVertical: spacing.xl, color: colors.inkFaint, fontFamily: typography.display, fontSize: 15, lineHeight: 26 },
  onboardingBackdrop: { backgroundColor: colors.backdropStrong },
  onboardingSheet: { maxHeight: '92%', backgroundColor: colors.sheet },
  onboardingScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  onboardingContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  onboardingLabel: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.4 },
  onboardingTitle: { marginTop: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 27, lineHeight: 37 },
  onboardingText: { marginTop: spacing.md, color: colors.inkSoft, fontSize: 13, lineHeight: 21 },
  onboardingInput: { minHeight: 48, marginTop: spacing.md, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper, color: colors.ink, fontSize: 14 },
  onboardingCalendar: { marginTop: spacing.md },
  onboardingCalendarLabel: { marginBottom: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  onboardingSegmented: { flexDirection: 'row', padding: 3, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  onboardingSegment: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  onboardingSegmentActive: { backgroundColor: colors.sheet },
  onboardingSegmentText: { color: colors.inkFaint, fontSize: 12 },
  onboardingSegmentTextActive: { color: colors.life, fontWeight: '700' },
  onboardingButton: { minHeight: 48, marginTop: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  onboardingButtonText: { color: colors.onLife, fontSize: 14, fontWeight: '600' },
  onboardingSkip: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  onboardingSkipText: { color: colors.inkFaint, fontSize: 12 },
}));
