import { PostCommentPreview } from '../journal/post-comments';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { PersonEvent, Post, ProfileCollectionRequest } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { useAi } from '../../application/ai/ai-provider';
import { buildPersonImpressionMessages } from '../../application/ai/ai-tasks';
import { aiErrorMessage } from '../ai/ai-copy';
import { stripMarkdown } from '../ai/domain/knowledge-types';
import { genderOption } from './gender-picker';
import { extractAudioEmbeds } from '../journal/embedded-media';
import { constellationForBirthday, formatBirthday, nextBirthday, personDisplayName, toLocalDayKey, zodiacForBirthday } from './person-profile';
import { avatarTone, createThemedStyles, floatingShadow, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { extractMusicShares, withoutMusicShares } from '../../application/music-share';
import { readingSourceTitle, withoutReadingSourceQuote } from '../../application/reading-share';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { MediaThumbnail } from '../../shared/components/media-thumbnail';
import { feedback } from '../../shared/feedback';
import { haptic } from '../../shared/haptics';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { StyledName } from './styled-name';

export default function PersonScreen() {
  const router = useRouter();
  const window = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { albums, deletePersonEvent, getPostsByPerson, listProfileCollectionRequests, media, mergePersons, musicCollectionEntries, people, personBooks, personTags, personEvents, posts: allPosts, preferences, readingNoteSources, ready, savePersonEvent, setPersonMemoryEnabled, tagDefinitions, tagSystemSettings, todayCheckIn, updatePerson } = useAppState();
  const [posts, setPosts] = useState<Post[]>([]);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'posts' | 'events'>('all');
  const [timelineGroup, setTimelineGroup] = useState<'date' | 'time'>('date');
  const [showPrivate, setShowPrivate] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreMenuPosition, setMoreMenuPosition] = useState<{ right: number; top: number }>({ right: spacing.md, top: 60 });
  const [mergePickerOpen, setMergePickerOpen] = useState(false);
  const [mergeSelection, setMergeSelection] = useState<string[]>([]);
  const [pendingInvite, setPendingInvite] = useState<ProfileCollectionRequest | null>(null);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const ai = useAi();
  const [aiSuggestion, setAiSuggestion] = useState<string | null>(null);
  const [aiSuggestionLoading, setAiSuggestionLoading] = useState(false);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const moreButtonRef = useRef<View>(null);
  const person = useMemo(() => people.find((item) => item.id === id), [id, people]);
  const displayName = person ? personDisplayName(person) : '';
  const avatar = person?.avatarMediaId ? media.find((item) => item.id === person.avatarMediaId) : null;
  const gender = genderOption(person?.gender ?? null);
  const personAssignments = personTags.filter((item) => item.personId === person?.id);
  const enabledSystems = new Set(tagSystemSettings.filter((item) => item.enabled).map((item) => item.system));
  const labels = person ? [
    enabledSystems.has('mbti') ? personAssignments.find((item) => item.kind === 'mbti')?.value : null,
    enabledSystems.has('constellation') && person.birthday ? constellationForBirthday(person.birthday) : null,
    enabledSystems.has('zodiac') && person.birthday ? `${zodiacForBirthday(person.birthday)}年` : null,
    ...(enabledSystems.has('custom') ? personAssignments.filter((item) => item.kind === 'custom').map((item) => tagDefinitions.find((tag) => tag.id === item.value)?.name ?? null) : []),
  ].filter((value): value is string => Boolean(value)) : [];

  useEffect(() => {
    if (!ready || !id) return;
    void getPostsByPerson(id).then(setPosts);
  }, [allPosts, getPostsByPerson, id, ready]);

  useFocusEffect(useCallback(() => {
    if (!ready || !id) return;
    let active = true;
    void listProfileCollectionRequests().then((requests) => {
      if (!active) return;
      const now = Date.now();
      setPendingInvite(requests.find((request) => request.personId === id
        && request.status === 'pending'
        && Boolean(request.invitationUrl)
        && new Date(request.expiresAt).getTime() > now) ?? null);
    }).catch(() => {
      if (active) setPendingInvite(null);
    });
    return () => { active = false; };
  }, [id, listProfileCollectionRequests, ready]));

  useEffect(() => {
    if (ready && !person) router.replace('/people');
  }, [person, ready, router]);

  const impressionSuggestions = useMemo(() => buildImpressionSuggestions(posts), [posts]);
  const impressionSuggestion = impressionSuggestions.length ? impressionSuggestions[suggestionIndex % impressionSuggestions.length] : null;
  const personMusicCount = person ? musicCollectionEntries.filter((entry) => entry.targetType === 'person' && entry.targetId === person.id).length : 0;
  const personBookCount = person ? personBooks.filter((entry) => entry.personId === person.id).length : 0;
  const events = person ? personEvents.filter((event) => event.personId === person.id) : [];
  const privateHidden = person?.privacyMode === 'private' && !showPrivate;
  const timelineItems = [
    ...(timelineFilter !== 'events' ? posts.map((post) => ({ kind: 'post' as const, key: post.id, date: post.dayKey, post })) : []),
    ...(timelineFilter !== 'posts' ? events.map((event) => ({ kind: 'event' as const, key: event.id, date: timelineGroup === 'date' ? event.createdAt.slice(0, 10) : event.timeText ?? '未标注时间', event })) : []),
  ].sort((left, right) => (right.kind === 'event' && right.event.pinned ? 1 : 0) - (left.kind === 'event' && left.event.pinned ? 1 : 0) || right.date.localeCompare(left.date));

  const adoptImpression = async () => {
    if (!person || !impressionSuggestion) return;
    try {
      await updatePerson(person.id, {
        name: person.name, nickname: person.nickname, bio: person.bio, avatarMediaId: person.avatarMediaId,
        gender: person.gender, relationToMe: person.relationToMe, impression: impressionSuggestion.text,
        birthday: person.birthday, contacts: person.contacts, customFields: person.customFields,
        importantDates: person.importantDates, privacyMode: person.privacyMode,
      });
      haptic('success');
      feedback.notice('已写入印象，只改了这一句');
      setSuggestionDismissed(true);
    } catch (cause: unknown) {
      feedback.alert('采纳失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const generateAiImpression = async () => {
    if (!person || aiSuggestionLoading) return;
    if (!ai.enabled) {
      feedback.alert('AI 功能未启用', '启用后可以让 AI 从记录里再给一句印象建议。');
      return;
    }
    const samples = posts.slice(0, 20).map((post) => ({ dayKey: post.dayKey, text: stripMarkdown(post.bodyMarkdown) })).filter((item) => item.text.trim());
    if (!samples.length) {
      feedback.alert('还没有共同的记录', '先写下与这位人物有关的记录，AI 才有依据。');
      return;
    }
    setAiSuggestionLoading(true);
    try {
      const result = await ai.chat(buildPersonImpressionMessages({ personName: person.nickname.trim() || person.name, relation: person.relationToMe, posts: samples }), { taskId: 'person.impression', maxOutputTokens: 200, temperature: 0.65 });
      setAiSuggestion(result.text.trim().replace(/^["“]|["”]$/gu, ''));
    } catch (cause) {
      feedback.alert('AI 生成失败', aiErrorMessage(cause));
    } finally {
      setAiSuggestionLoading(false);
    }
  };

  const adoptAiImpression = async () => {
    if (!person || !aiSuggestion) return;
    try {
      await updatePerson(person.id, {
        name: person.name, nickname: person.nickname, bio: person.bio, avatarMediaId: person.avatarMediaId,
        gender: person.gender, relationToMe: person.relationToMe, impression: aiSuggestion,
        birthday: person.birthday, contacts: person.contacts, customFields: person.customFields,
        importantDates: person.importantDates, privacyMode: person.privacyMode,
      });
      haptic('success');
      feedback.notice('已写入印象，只改了这一句');
      setAiSuggestion(null);
      setSuggestionDismissed(true);
    } catch (cause: unknown) {
      feedback.alert('采纳失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const openMergePicker = () => {
    if (!person) return;
    const candidates = people.filter((item) => item.id !== person.id);
    if (!candidates.length) { feedback.alert('暂无可合并人物', '请先创建另一个人物记录。'); return; }
    setMergeSelection([]);
    setMergePickerOpen(true);
  };

  const confirmMerge = () => {
    if (!person || !mergeSelection.length) return;
    const sourceNames = people.filter((item) => mergeSelection.includes(item.id)).map((item) => personDisplayName(item)).join('、');
    setMergePickerOpen(false);
    feedback.alert('确认合并人物', `目标：${displayName}\n来源：${sourceNames}\n来源人物的记录、相册、音乐、书籍和资料将归入目标人物。`, [{ text: '取消', style: 'cancel' }, { text: '确认合并', style: 'destructive', onPress: () => void mergePersons(person.id, mergeSelection).then(() => feedback.alert('合并完成', '重复人物及其关联记录已归入当前人物。'), (cause: unknown) => feedback.alert('合并失败', cause instanceof Error ? cause.message : '请稍后重试。')) }]);
  };

  const openMore = () => {
    if (!person) return;
    moreButtonRef.current?.measureInWindow((x, y, width, height) => {
      setMoreMenuPosition({ right: Math.max(spacing.md, window.width - x - width), top: y + height + 4 });
      setMoreOpen(true);
    });
  };

  const editPerson = () => {
    if (!person) return;
    setMoreOpen(false);
    router.push({ pathname: '/person/edit', params: { id: person.id } });
  };

  const invitePerson = () => {
    if (!person || privateHidden) return;
    setMoreOpen(false);
    router.push(pendingInvite
      ? { pathname: '/profile-collection/invite', params: { personId: person.id, requestId: pendingInvite.id } }
      : { pathname: '/profile-collection/invite', params: { personId: person.id } });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader
        onBack={() => router.back()}
        right={person ? <View collapsable={false} ref={moreButtonRef}><ToolPageHeaderAction accessibilityLabel="人物更多操作" onPress={openMore}><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={21} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction></View> : undefined}
        title="人物详情"
      />
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        {person ? (
          <>
            <View style={styles.identityCard}>
              <View style={styles.identityRow}>
                <View style={[styles.avatar, !avatar && { backgroundColor: avatarTone(person.id).backgroundColor }]}>{avatar ? <Image accessibilityLabel={`${displayName}的头像`} resizeMode="cover" source={{ uri: avatar.localPath }} style={styles.avatarImage} /> : <Text style={[styles.avatarText, { color: avatarTone(person.id).color }]}>{displayName.slice(0, 1)}</Text>}</View>
                <View style={styles.identityCopy}>
                <StyledName numberOfLines={2} style={styles.name} value={displayName} variant={preferences.friendNameStyle} />
                  <View style={styles.relationPill}><Text numberOfLines={1} style={styles.relation}>{person.relationToMe ?? '暂时不定义关系'}</Text></View>
                </View>
              </View>
              <View style={styles.impressionBlock}>
                {person.bio ? <><Text style={styles.impressionLabel}>个人简介</Text><Text style={styles.impression}>{person.bio}</Text></> : null}
                <Text style={styles.impressionLabel}>关于 ta 的印象</Text>
                <Text style={[styles.impression, !person.impression && styles.impressionEmpty]}>{person.impression ?? '还没有留下印象'}</Text>
                {ai.enabled && !privateHidden ? <Pressable accessibilityRole="button" disabled={aiSuggestionLoading} onPress={() => void generateAiImpression()} style={({ pressed }) => [styles.impressionAiButton, pressed && styles.featureRowPressed]}><Text style={styles.impressionAiText}>{aiSuggestionLoading ? 'AI 正在从记录里找…' : '让 AI 从记录里再给一句'}</Text></Pressable> : null}
                {person.privacyMode === 'private' ? <Text style={styles.privateBadge}>资料已隐藏</Text> : null}
              </View>
            </View>

            {!privateHidden && !suggestionDismissed && !person.impression?.trim() && impressionSuggestion ? (
              <View style={styles.growCard}>
                <Text style={styles.growLabel}>从记录里长出来</Text>
                <Text style={styles.growQuote}>“{impressionSuggestion.text}”</Text>
                <Text style={styles.growSource}>来自 {impressionSuggestion.dayKey.replaceAll('-', '.')} 的记录</Text>
                <View style={styles.growActions}>
                  <Pressable accessibilityRole="button" onPress={() => void adoptImpression()} style={({ pressed }) => [styles.growPrimary, pressed && styles.featureRowPressed]}><Text style={styles.growPrimaryText}>采纳为印象</Text></Pressable>
                  <Pressable accessibilityRole="button" onPress={() => setSuggestionIndex((current) => current + 1)} style={({ pressed }) => [styles.growSecondary, pressed && styles.featureRowPressed]}><Text style={styles.growSecondaryText}>换一句</Text></Pressable>
                  {ai.enabled ? <Pressable accessibilityRole="button" disabled={aiSuggestionLoading} onPress={() => void generateAiImpression()} style={({ pressed }) => [styles.growSecondary, aiSuggestionLoading && styles.disabled, pressed && styles.featureRowPressed]}><Text style={styles.growSecondaryText}>{aiSuggestionLoading ? 'AI 生成中…' : '让 AI 再给一句'}</Text></Pressable> : null}
                  <Pressable accessibilityRole="button" onPress={() => setSuggestionDismissed(true)} style={({ pressed }) => [styles.growQuiet, pressed && styles.featureRowPressed]}><Text style={styles.growQuietText}>先不用</Text></Pressable>
                </View>
              </View>
            ) : null}

            {!privateHidden && aiSuggestion ? (
              <View style={styles.growCard}>
                <Text style={styles.growLabel}>AI 的建议</Text>
                <Text style={styles.growQuote}>“{aiSuggestion}”</Text>
                <Text style={styles.growSource}>基于最近记录生成，需要你确认才会写入</Text>
                <View style={styles.growActions}>
                  <Pressable accessibilityRole="button" disabled={aiSuggestionLoading} onPress={() => void adoptAiImpression()} style={({ pressed }) => [styles.growPrimary, aiSuggestionLoading && styles.disabled, pressed && styles.featureRowPressed]}><Text style={styles.growPrimaryText}>采纳为印象</Text></Pressable>
                  <Pressable accessibilityRole="button" disabled={aiSuggestionLoading} onPress={() => void generateAiImpression()} style={({ pressed }) => [styles.growSecondary, aiSuggestionLoading && styles.disabled, pressed && styles.featureRowPressed]}><Text style={styles.growSecondaryText}>{aiSuggestionLoading ? '生成中…' : '换一句'}</Text></Pressable>
                  <Pressable accessibilityRole="button" onPress={() => setAiSuggestion(null)} style={({ pressed }) => [styles.growQuiet, pressed && styles.featureRowPressed]}><Text style={styles.growQuietText}>丢弃</Text></Pressable>
                </View>
              </View>
            ) : null}

            <View style={styles.sectionHeading}><Text style={styles.sectionEyebrow}>人物资料</Text></View>
            <View style={styles.profileCard}>
              <View style={styles.profileRow}>
                <Text style={styles.profileLabel}>性别</Text>
                <View style={styles.profileValue}>{gender ? <View style={styles.genderValue}><SymbolView fallback={<Text style={styles.genderFallback}>{gender.glyph}</Text>} name={gender.icon} size={16} tintColor={colors.life} type="hierarchical" /><Text style={styles.profileMetaTitle}>{gender.label}</Text></View> : <Text style={styles.profileEmpty}>未设置</Text>}</View>
              </View>
              <View style={styles.profileDivider} />
              <View style={styles.profileRow}>
                <Text style={styles.profileLabel}>生日</Text>
                <View style={styles.profileValue}>
                  {person.birthday ? <><Text style={styles.profileMetaTitle}>{formatBirthday(person.birthday)}</Text><Text style={styles.profileMetaHint}>下一次 {toLocalDayKey(nextBirthday(person.birthday))}</Text></> : <Text style={styles.profileEmpty}>还没有记录生日</Text>}
                </View>
              </View>
              <View style={styles.profileDivider} />
              <View style={[styles.profileRow, styles.tagRow]}>
                <Text style={styles.profileLabel}>联系</Text>
                <View style={styles.profileValue}>
                  {privateHidden ? <Text style={styles.profileEmpty}>资料已隐藏</Text> : person.contacts.length ? person.contacts.map((contact) => <Pressable key={contact.id} onLongPress={() => void Clipboard.setStringAsync(contact.value).then(() => feedback.alert('已复制', `${contact.type}已复制到剪贴板。`))} onPress={() => { if (/手机|电话/u.test(contact.type)) void Linking.openURL(`tel:${contact.value}`).catch(() => feedback.alert('无法拨号', '请手动复制联系方式。')); }} style={styles.contactLine}><Text numberOfLines={1} style={styles.contactType}>{contact.type}</Text><Text selectable style={styles.contactValue}>{contact.value}</Text></Pressable>) : <Text style={styles.profileEmpty}>还没有联系方式</Text>}
                </View>
              </View>
              <View style={styles.profileDivider} />
              <View style={[styles.profileRow, styles.tagRow]}>
                <Text style={styles.profileLabel}>标签</Text>
                <View style={styles.profileValue}>
                  {labels.length ? <View style={styles.tags}>{labels.map((label) => <View key={label} style={styles.tag}><Text style={styles.tagText}>{label}</Text></View>)}</View> : <Text style={styles.profileEmpty}>还没有人物标签</Text>}
                </View>
              </View>
              {!privateHidden && Object.entries(person.customFields).map(([key, value]) => <View key={key}><View style={styles.profileDivider} /><View style={[styles.profileRow, styles.tagRow]}><Text style={styles.profileLabel}>{key}</Text><View style={styles.profileValue}><Text selectable style={styles.profileMetaTitle}>{value}</Text></View></View></View>)}
            </View>
            {!privateHidden && person.importantDates.length ? <>
              <View style={[styles.sectionHeading, styles.importantDateHeading]}><Text style={styles.sectionEyebrow}>重要日期</Text><Text style={styles.sectionHeadingMeta}>{person.importantDates.length} 个</Text></View>
              <View style={styles.importantDateCard}>
                {person.importantDates.map((item, index) => {
                  const parts = importantDateParts(item.date);
                  return <View key={item.id}>
                    {index > 0 ? <View style={styles.importantDateDivider} /> : null}
                    <View style={styles.importantDateRow}>
                      <View style={styles.importantDateMarker}>
                        {parts ? <><Text style={styles.importantDateMonth}>{parts.month}月</Text><Text style={styles.importantDateDay}>{parts.day}</Text></> : <SymbolView name={{ android: 'event', ios: 'calendar', web: 'event' }} size={18} tintColor={colors.life} type="hierarchical" />}
                      </View>
                      <View style={styles.importantDateCopy}>
                        <Text numberOfLines={2} style={styles.importantDateName}>{item.name}</Text>
                        <View style={styles.importantDateValueRow}>
                          <Text style={styles.importantDateValue}>{formatImportantDate(item.date)}</Text>
                          <Text style={[styles.importantDateReminder, !item.reminderEnabled && styles.importantDateReminderOff]}>{item.reminderEnabled ? '年度提醒' : '不提醒'}</Text>
                        </View>
                        {item.note ? <Text style={styles.importantDateNote}>{item.note}</Text> : null}
                      </View>
                    </View>
                  </View>;
                })}
              </View>
            </> : null}
            {person.privacyMode === 'private' ? <Pressable accessibilityRole="button" onPress={() => setShowPrivate((value) => !value)} style={styles.privateToggle}><Text style={styles.privateToggleText}>{privateHidden ? '查看隐私资料' : '隐藏隐私资料'}</Text></Pressable> : null}

            <View style={styles.sectionHeading}><Text style={styles.sectionEyebrow}>收藏与回忆</Text></View>
            <View style={styles.featureCard}>
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/person/music', params: { personId: person.id } })} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}>
                <View style={styles.featureCopy}><Text style={styles.featureTitle}>喜欢的音乐</Text></View>
                <View style={styles.featureMeta}><Text style={styles.albumCount}>{personMusicCount} 首</Text><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" /></View>
              </Pressable>
              <View style={styles.featureDivider} />
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/person/books', params: { personId: person.id } })} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}>
                <View style={styles.featureCopy}><Text style={styles.featureTitle}>喜欢的书籍</Text></View>
                <View style={styles.featureMeta}><Text style={styles.albumCount}>{personBookCount} 本</Text><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" /></View>
              </Pressable>
              <View style={styles.featureDivider} />
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/person/albums', params: { personId: person.id } })} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}>
                <View style={styles.featureCopy}><Text style={styles.featureTitle}>人物相册</Text></View>
                <View style={styles.featureMeta}><Text style={styles.albumCount}>{albums.filter((album) => album.personId === person.id).length} 个</Text><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" /></View>
              </Pressable>
              <View style={styles.featureDivider} />
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: person.memoryEnabled }} onPress={() => void setPersonMemoryEnabled(person.id, !person.memoryEnabled)} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}>
                <View style={styles.featureCopy}>
                  <Text style={styles.featureTitle}>空间回忆</Text>
                  {person.memoryEnabled ? null : <Text style={styles.featureHint}>记录仍会完整保留</Text>}
                </View>
                <View style={[styles.memorySwitch, person.memoryEnabled && styles.memorySwitchOn]}><View style={[styles.memoryThumb, person.memoryEnabled && styles.memoryThumbOn]} /></View>
              </Pressable>
              {!privateHidden ? <>
                <View style={styles.featureDivider} />
                <Pressable accessibilityRole="button" onPress={() => router.push(pendingInvite
                  ? { pathname: '/profile-collection/invite', params: { personId: person.id, requestId: pendingInvite.id } }
                  : { pathname: '/profile-collection/invite', params: { personId: person.id } })} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}>
                  <View style={styles.featureCopy}><Text style={styles.featureTitle}>邀请本人补充</Text><Text style={styles.featureHint}>{pendingInvite ? formatInviteRemaining(pendingInvite.expiresAt) : '由本人填写，7 天有效'}</Text></View>
                  <View style={styles.featureMeta}><Text style={styles.albumCount}>{pendingInvite ? '待回信' : '生成'}</Text><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} pointerEvents="none" size={16} tintColor={colors.inkFaint} type="hierarchical" /></View>
                </Pressable>
              </> : null}
              <View style={styles.featureDivider} />
              <Pressable accessibilityRole="button" onPress={openMergePicker} style={({ pressed }) => [styles.featureRow, pressed && styles.featureRowPressed]}><View style={styles.featureCopy}><Text style={styles.featureTitle}>合并重复人物</Text></View><SymbolView name={{ android: 'merge_type', ios: 'arrow.triangle.merge', web: 'merge_type' }} size={16} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
            </View>

            <View style={styles.sectionLine}><View><Text style={styles.sectionTitle}>共同留下的日子</Text><Text style={styles.count}>{timelineItems.length} 条</Text></View><Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/person/event', params: { id: person.id } })} style={({ pressed }) => [styles.writeEventButton, pressed && styles.featureRowPressed]}><Text style={styles.writeEventText}>写经历</Text><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={16} tintColor={colors.onLife} type="hierarchical" /></Pressable></View>
            <View style={styles.timelineControls}><View style={styles.controlRow}>{(['all', 'posts', 'events'] as const).map((filter) => <Pressable key={filter} onPress={() => setTimelineFilter(filter)} style={[styles.controlChip, timelineFilter === filter && styles.controlChipActive]}><Text style={[styles.controlChipText, timelineFilter === filter && styles.controlChipTextActive]}>{filter === 'all' ? '全部' : filter === 'posts' ? '记录' : '经历'}</Text></Pressable>)}</View><View style={styles.controlRow}>{(['date', 'time'] as const).map((group) => <Pressable key={group} onPress={() => setTimelineGroup(group)} style={[styles.controlChip, timelineGroup === group && styles.controlChipActive]}><Text style={[styles.controlChipText, timelineGroup === group && styles.controlChipTextActive]}>{group === 'date' ? '按日期' : '按模糊时间'}</Text></Pressable>)}</View></View>
            {timelineItems.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>还没有共同记录</Text>
                <Text style={styles.emptyText}>{todayCheckIn ? '写下一条记录，它会自动留在这里。' : '今天打卡后，就可以写下第一条共同记忆。'}</Text>
              </View>
            ) : timelineItems.map((item, index) => {
              const previous = timelineItems[index - 1];
              const groupChanged = !previous || previous.date !== item.date;
              if (item.kind === 'event') return <View key={item.key}>{groupChanged ? <Text style={styles.groupLabel}>{item.date}</Text> : null}<EventCard event={item.event} onPress={() => router.push({ pathname: '/person/event-detail', params: { id: person.id, eventId: item.event.id } })} /></View>;
              const post = item.post;
              const imageId = firstMediaId(post.bodyMarkdown);
              const image = imageId ? media.find((item) => item.id === imageId) : undefined;
              const readingSource = readingNoteSources.find((source) => source.postId === post.id) ?? null;
              const body = markdownToPlainText(withoutReadingSourceQuote(post.bodyMarkdown, readingSource));
              return (
                <View key={post.id}>{groupChanged ? <Text style={styles.groupLabel}>{item.date}</Text> : null}<Pressable accessibilityRole="button" onPress={() => router.push(`/post/${post.id}`)} style={({ pressed }) => [styles.memory, pressed && styles.memoryPressed]}>
                  <Text style={styles.date}>{post.dayKey.replaceAll('-', '.')}</Text>
                  {image ? <MediaThumbnail accessibilityLabel="共同记忆媒体" item={image} style={styles.memoryImage} /> : null}
                  <Text style={styles.body}>{body || (readingSource ? `读了《${readingSourceTitle(readingSource)}》` : extractMusicShares(post.bodyMarkdown)[0] ? `分享了《${extractMusicShares(post.bodyMarkdown)[0].title}》` : extractAudioEmbeds(post.bodyMarkdown).length ? `${extractAudioEmbeds(post.bodyMarkdown).length} 段语音` : image?.mimeType.startsWith('video/') ? '一段视频' : '一张照片')}</Text>
                  <PostCommentPreview post={post} />
                </Pressable></View>
              );
            })}
          </>
        ) : ready ? (
          <Text style={styles.missing}>这个人物不存在或已被删除。</Text>
        ) : null}
      </ScrollView>
      {moreOpen ? <><Pressable accessibilityLabel="关闭人物菜单" onPress={() => setMoreOpen(false)} style={styles.menuBackdrop} /><View accessibilityLabel="人物更多操作" accessibilityRole="menu" style={[styles.moreMenu, moreMenuPosition]}>
        <MoreMenuItem icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="编辑人物详情" onPress={editPerson} />
        {!privateHidden ? <MoreMenuItem icon={{ android: 'send', ios: 'paperplane.fill', web: 'send' }} label="邀请本人填写" onPress={invitePerson} /> : null}
      </View></> : null}
      <DraggableBottomSheet accessibilityLabel="选择要合并的人物，向下拖动关闭" onClose={() => setMergePickerOpen(false)} open={mergePickerOpen} sheetStyle={styles.mergeSheet}>
        <Text style={styles.mergeTitle}>选择重复人物</Text>
        <Text style={styles.mergeHint}>资料和关联内容会归入“{displayName}”。</Text>
        <ScrollView contentContainerStyle={styles.mergeListContent} nestedScrollEnabled style={styles.mergeList} showsVerticalScrollIndicator={false}>
          {people.filter((item) => item.id !== person?.id).map((member) => {
            const selected = mergeSelection.includes(member.id);
            return <Pressable key={member.id} accessibilityLabel={`选择${personDisplayName(member)}`} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => setMergeSelection((current) => selected ? current.filter((value) => value !== member.id) : [...current, member.id])} style={({ pressed }) => [styles.mergeCandidate, selected && styles.mergeCandidateSelected, pressed && styles.featureRowPressed]}>
              <View style={[styles.mergeAvatar, !selected && { backgroundColor: avatarTone(member.id).backgroundColor }, selected && styles.mergeAvatarSelected]}><Text style={[styles.mergeAvatarText, !selected && { color: avatarTone(member.id).color }, selected && styles.mergeAvatarTextSelected]}>{personDisplayName(member).slice(0, 1)}</Text></View>
              <View style={styles.mergeCandidateCopy}><Text numberOfLines={1} style={styles.mergeCandidateName}>{personDisplayName(member)}</Text><Text numberOfLines={1} style={styles.mergeCandidateMeta}>{member.relationToMe ?? '未设置关系'}</Text></View>
              <View style={[styles.mergeCheckbox, selected && styles.mergeCheckboxSelected]}>{selected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={15} tintColor={colors.onLife} type="hierarchical" /> : null}</View>
            </Pressable>;
          })}
          {people.filter((item) => item.id !== person?.id).length ? null : <Text style={styles.mergeEmpty}>没有其他人物可以合并。</Text>}
        </ScrollView>
        <Pressable accessibilityRole="button" disabled={!mergeSelection.length} onPress={confirmMerge} style={[styles.mergeConfirm, !mergeSelection.length && styles.disabled]}><Text style={styles.mergeConfirmText}>{mergeSelection.length ? `继续合并（${mergeSelection.length}）` : '请选择人物'}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => setMergePickerOpen(false)} style={styles.mergeCancel}><Text style={styles.mergeCancelText}>取消</Text></Pressable>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function markdownToPlainText(markdown: string): string {
  return withoutMusicShares(markdown).replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/^#{1,3}\s+/gm, '').replace(/^[-*>]\s+/gm, '').replace(/[*_`]/g, '').trim();
}

function firstMediaId(markdown: string): string | null {
  return markdown.match(/!\[[^\]]*\]\(media:\/\/([^)]+)\)/)?.[1] ?? null;
}

function importantDateParts(value: string): { month: string; day: string } | null {
  const match = value.match(/^(?:\d{4}-)?(\d{2})-(\d{2})$/);
  return match ? { month: match[1], day: match[2] } : null;
}

function formatImportantDate(value: string): string {
  const match = value.match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
  if (!match) return value;
  const [, year, month, day] = match;
  return year ? `${year}年${Number(month)}月${Number(day)}日` : `${Number(month)}月${Number(day)}日`;
}

function EventCard({ event, onPress }: { event: PersonEvent; onPress(): void }) {
  return <Pressable accessibilityLabel={`打开经历：${event.title}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.eventCard, pressed && styles.memoryPressed]}>
    <View style={styles.eventCardHead}><View style={styles.eventMarker}><SymbolView name={{ android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' }} size={16} tintColor={colors.life} type="hierarchical" /></View><View style={styles.eventCardMeta}><Text style={styles.eventEyebrow}>经历{event.pinned ? ' / 已置顶' : ''}</Text><Text numberOfLines={1} style={styles.eventTime}>{event.timeText || '时间待补充'}</Text></View><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></View>
    <Text style={styles.eventTitle}>{event.title}</Text>
    {event.description ? <Text numberOfLines={4} style={styles.eventBody}>{event.description}</Text> : <Text style={styles.eventEmpty}>还没有补充更多细节</Text>}
  </Pressable>;
}

function MoreMenuItem({ icon, label, onPress }: { icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}><SymbolView name={icon} size={18} tintColor={colors.ink} type="hierarchical" /><Text style={styles.menuItemText}>{label}</Text></Pressable>;
}

function buildImpressionSuggestions(posts: Post[]): Array<{ text: string; dayKey: string }> {
  const seen = new Set<string>();
  const suggestions: Array<{ text: string; dayKey: string }> = [];
  for (const post of posts.slice(0, 4)) {
    const text = extractImpressionSentence(post.bodyMarkdown);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    suggestions.push({ text, dayKey: post.dayKey });
    if (suggestions.length >= 3) break;
  }
  return suggestions;
}

function extractImpressionSentence(markdown: string): string | null {
  const plain = markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^```.*$/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return null;
  const sentences = plain.match(/[^。！？!?]+[。！？!?]?/g)?.map((item) => item.trim()).filter(Boolean) ?? [];
  const candidate = sentences.find((item) => item.length >= 6 && item.length <= 80) ?? plain.slice(0, 60);
  return candidate.length >= 6 ? candidate.slice(0, 80) : null;
}

function formatInviteRemaining(value: string): string {
  const remaining = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return '已过期';
  const hours = Math.ceil(remaining / 3_600_000);
  return hours >= 24 ? `剩 ${Math.ceil(hours / 24)} 天` : `剩 ${hours} 小时`;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { padding: spacing.lg, paddingBottom: spacing.xxl + 96 },
  growCard: { marginTop: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 14, backgroundColor: colors.sheet },
  growLabel: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.1 },
  growQuote: { marginTop: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 15, lineHeight: 24 },
  growSource: { marginTop: spacing.xs, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  growActions: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  growPrimary: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  growPrimaryText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  growSecondary: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12 },
  growSecondaryText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  growQuiet: { minHeight: 40, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  growQuietText: { color: colors.inkFaint, fontSize: 11 },
  identityCard: { padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  identityRow: { flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 38, backgroundColor: colors.lifeLight },
  avatarImage: { width: '100%', height: '100%' },
  avatarText: { color: colors.ink, fontFamily: typography.display, fontSize: 31 },
  identityCopy: { flex: 1, marginLeft: spacing.lg, alignItems: 'flex-start' },
  name: { color: colors.ink, fontFamily: typography.display, fontSize: 30, lineHeight: 38 },
  relationPill: { maxWidth: '100%', marginTop: spacing.sm, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: colors.lifeLight },
  relation: { color: colors.life, fontSize: 11 },
  privateBadge: { marginTop: spacing.sm, color: colors.danger, fontSize: 11 },
  impressionAiButton: { alignSelf: 'flex-start', minHeight: 32, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  impressionAiText: { color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '700' },
  impressionBlock: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  impressionLabel: { color: colors.inkFaint, fontSize: typography.size.meta },
  impression: { marginTop: spacing.sm, color: colors.inkSoft, fontFamily: typography.display, fontSize: 15, lineHeight: 25 },
  impressionEmpty: { color: colors.inkFaint, fontFamily: typography.body, fontSize: 11 },
  sectionHeading: { marginTop: spacing.xl, marginBottom: spacing.sm },
  importantDateHeading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionEyebrow: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.1 },
  sectionHeadingMeta: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  profileCard: { paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  profileRow: { minHeight: 70, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center' },
  tagRow: { alignItems: 'flex-start' },
  profileLabel: { width: 58, paddingTop: 1, color: colors.inkFaint, fontSize: 11 },
  profileValue: { flex: 1 },
  genderValue: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  genderFallback: { width: 16, color: colors.life, fontSize: 16, lineHeight: 19, textAlign: 'center' },
  profileMetaTitle: { color: colors.ink, fontSize: 12, ...TABULAR_NUMS },
  profileMetaHint: { marginTop: 5, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  profileEmpty: { color: colors.inkFaint, fontSize: 11 },
  contactLine: { minHeight: 28, flexDirection: 'row', alignItems: 'flex-start' },
  contactType: { width: 72, color: colors.inkFaint, fontSize: 11 },
  contactValue: { minWidth: 0, flex: 1, color: colors.ink, fontSize: 12, ...TABULAR_NUMS },
  profileDivider: { marginLeft: 58, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  importantDateCard: { paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  importantDateRow: { minHeight: 82, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center' },
  importantDateMarker: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.lifeLight },
  importantDateMonth: { color: colors.life, fontFamily: typography.mono, fontSize: 10, letterSpacing: 0.6, ...TABULAR_NUMS },
  importantDateDay: { marginTop: 1, color: colors.life, fontFamily: typography.display, fontSize: 18, lineHeight: 20, ...TABULAR_NUMS },
  importantDateCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md },
  importantDateName: { color: colors.ink, fontFamily: typography.display, fontSize: 15, lineHeight: 20 },
  importantDateValueRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  importantDateValue: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  importantDateReminder: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8, backgroundColor: colors.lifeLight, color: colors.life, fontSize: 11 },
  importantDateReminderOff: { backgroundColor: colors.paper, color: colors.inkFaint },
  importantDateNote: { marginTop: 5, color: colors.inkFaint, fontSize: 11, lineHeight: 17 },
  importantDateDivider: { marginLeft: 46 + spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  privateToggle: { minHeight: 44, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight },
  privateToggleText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  tag: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 15, backgroundColor: colors.lifeLight },
  tagText: { color: colors.life, fontSize: 11 },
  featureCard: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  featureRow: { minHeight: 76, paddingHorizontal: spacing.md, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center' },
  featureRowPressed: { opacity: 0.58 },
  featureCopy: { flex: 1, paddingRight: spacing.md },
  featureTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 15 },
  featureHint: { marginTop: 5, color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS },
  featureMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  featureDivider: { marginLeft: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  albumCount: { color: colors.life, fontSize: 11, ...TABULAR_NUMS },
  memorySwitch: { width: 40, height: 24, padding: 3, justifyContent: 'center', borderRadius: 12, backgroundColor: colors.line },
  memorySwitchOn: { backgroundColor: colors.life },
  memoryThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.sheet },
  memoryThumbOn: { alignSelf: 'flex-end' },
  sectionLine: { marginTop: spacing.xxl, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  sectionTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  count: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  emptyCard: { marginTop: spacing.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17 },
  emptyText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, lineHeight: 20 },
  memory: { paddingVertical: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  memoryPressed: { opacity: 0.62 },
  timelineControls: { marginTop: spacing.md, gap: spacing.sm },
  controlRow: { flexDirection: 'row', gap: spacing.sm },
  controlChip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.sheet },
  controlChipActive: { borderColor: colors.life, backgroundColor: colors.life },
  controlChipText: { color: colors.inkSoft, fontSize: 11 },
  controlChipTextActive: { color: colors.onLife, fontWeight: '700' },
  writeEventButton: { minHeight: 38, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, backgroundColor: colors.life },
  writeEventText: { color: colors.onLife, fontSize: 11, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  eventCard: { marginTop: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  eventCardHead: { flexDirection: 'row', alignItems: 'center' },
  eventMarker: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.lifeLight },
  eventCardMeta: { minWidth: 0, flex: 1, marginLeft: spacing.sm },
  eventEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  groupLabel: { marginTop: spacing.md, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1, ...TABULAR_NUMS },
  eventTitle: { flex: 1, color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  eventTime: { marginTop: spacing.xs, color: colors.life, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  eventBody: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12, lineHeight: 20 },
  eventEmpty: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 11 },
  mergeSheet: { maxHeight: '86%', paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  mergeTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 },
  mergeHint: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 11, lineHeight: 18 }, mergeEmpty: { paddingVertical: spacing.lg, color: colors.inkFaint, fontSize: 12, textAlign: 'center' },
  mergeList: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: spacing.md },
  mergeListContent: { paddingBottom: spacing.xs },
  mergeCandidate: { minHeight: 68, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  mergeCandidateSelected: { backgroundColor: colors.lifeLight },
  mergeAvatar: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.lineSoft },
  mergeAvatarSelected: { backgroundColor: colors.life },
  mergeAvatarText: { color: colors.inkSoft, fontFamily: typography.display, fontSize: 16 },
  mergeAvatarTextSelected: { color: colors.onLife },
  mergeCandidateCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md },
  mergeCandidateName: { color: colors.ink, fontFamily: typography.display, fontSize: 15 },
  mergeCandidateMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11 },
  mergeCheckbox: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
  mergeCheckboxSelected: { borderColor: colors.life, backgroundColor: colors.life },
  mergeConfirm: { minHeight: 50, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  mergeConfirmText: { color: colors.onLife, fontSize: 11, fontWeight: '800' },
  mergeCancel: { minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  mergeCancelText: { color: colors.inkSoft, fontSize: 11, fontWeight: '700' },
  menuBackdrop: { position: 'absolute', inset: 0 },
  moreMenu: { position: 'absolute', minWidth: 180, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, ...floatingShadow() },
  menuItem: { minHeight: 48, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  menuItemText: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  menuItemPressed: { opacity: 0.62 },
  date: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1.1, ...TABULAR_NUMS },
  memoryImage: { width: '100%', height: 190, marginTop: spacing.md, borderRadius: 10, backgroundColor: colors.lifeLight },
  body: { marginTop: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 16, lineHeight: 28 },
  missing: { marginTop: spacing.xxl, color: colors.inkSoft, fontFamily: typography.display, fontSize: 17 },
}));
