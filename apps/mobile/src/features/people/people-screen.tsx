import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { useAppState } from '../../application/state/app-state';
import { TabPageHeader } from '../../shared/components/tab-page-header';
import { createThemedStyles, HERO_BOOK_RADIUS, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopContentStyle, DESKTOP_SECONDARY_RAIL_WIDTH } from '../../shared/theme/desktop-layout';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { personDisplayName } from './person-profile';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { StyledName } from './styled-name';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { DesktopPeoplePane } from './desktop-people-pane';

export default function PeopleScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const { createPerson, getPostsByPerson, media, people, personRelationships, posts, preferences, today } = useAppState();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [sortByName, setSortByName] = useState(false);
  const [summaries, setSummaries] = useState<Record<string, { count: number; latestDay: string | null }>>({});

  useEffect(() => {
    let active = true;
    void Promise.all(people.map(async (person) => {
      const relatedPosts = await getPostsByPerson(person.id);
      const latestDay = relatedPosts.reduce<string | null>((latest, post) => !latest || post.dayKey > latest ? post.dayKey : latest, null);
      return [person.id, { count: relatedPosts.length, latestDay }] as const;
    })).then((entries) => {
      if (!active) return;
      setSummaries(Object.fromEntries(entries));
    }).catch(() => {
      if (active) setSummaries({});
    });
    return () => { active = false; };
  }, [getPostsByPerson, people, posts]);

  const visiblePeople = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return people
      .filter((person) => !normalizedQuery || [person.name, person.nickname, person.relationToMe ?? '', person.impression ?? ''].some((value) => value.toLocaleLowerCase().includes(normalizedQuery)))
      .sort((a, b) => {
        if (sortByName) return a.name.localeCompare(b.name, 'zh-CN');
        const latestA = summaries[a.id]?.latestDay ?? '';
        const latestB = summaries[b.id]?.latestDay ?? '';
        return latestB.localeCompare(latestA) || a.name.localeCompare(b.name, 'zh-CN');
      });
  }, [people, query, sortByName, summaries]);

  const handleCreate = async () => {
    const value = name.trim();
    if (!value) return;
    try {
      await createPerson(value);
      setName('');
      setCreating(false);
    } catch (cause: unknown) {
      feedback.alert('创建失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const pageHeader = (
    <TabPageHeader
      action={(
        <View style={styles.headerActions}>
          <Pressable accessibilityLabel="导入对方填写的资料" accessibilityRole="button" onPress={() => router.push('/profile-collection/import')} style={({ pressed }) => [styles.addButton, desktop && styles.desktopAddButton, pressed && styles.addButtonPressed]}><SymbolView name={{ android: 'move_to_inbox', ios: 'tray.and.arrow.down.fill', web: 'move_to_inbox' }} style={{ pointerEvents: 'none' }} size={desktop ? 17 : 20} tintColor={colors.life} type="hierarchical" /></Pressable>
          <Pressable accessibilityLabel="添加人物" accessibilityRole="button" onPress={() => setCreating(true)} style={({ pressed }) => [styles.addButton, desktop && styles.desktopAddButton, pressed && styles.addButtonPressed]}><SymbolView name={{ android: 'person_add', ios: 'person.badge.plus', web: 'person_add' }} style={{ pointerEvents: 'none' }} size={desktop ? 17 : 20} tintColor={colors.life} type="hierarchical" /></Pressable>
        </View>
      )}
      eyebrow="PEOPLE"
      title="人物"
    />
  );

  const bodyContent = (
    <ScrollView contentContainerStyle={[styles.container, desktop && styles.desktopContainer]} showsVerticalScrollIndicator={false}>
      {desktop ? null : pageHeader}

        {people.length === 0 ? (
          <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>还没有人物</Text>
            <Text style={styles.emptyAction}>添加第一个人物 →</Text>
          </Pressable>
        ) : (
          <>
            <Pressable accessibilityLabel="打开我的关系树" accessibilityRole="button" onPress={() => router.push('/relationship-tree' as RelativePathString)} style={({ pressed }) => [styles.relationshipTreeCard, pressed && styles.relationshipTreeCardPressed]}>
              <View style={styles.relationshipTreeCopy}>
                <Text style={styles.relationshipTreeTitle}>我的关系树</Text>
                {personRelationships.length ? <Text style={styles.relationshipTreeHint}>已经建立 {personRelationships.length} 条人物关系</Text> : null}
              </View>
              <View style={[styles.relationshipTreeMark, { pointerEvents: 'none' }]}>
                <View style={[styles.relationshipTreeBranch, styles.relationshipTreeBranchTop]} />
                <View style={[styles.relationshipTreeBranch, styles.relationshipTreeBranchBottom]} />
                <View style={[styles.relationshipTreeDot, styles.relationshipTreeDotRoot]}><Text style={styles.relationshipTreeDotText}>我</Text></View>
                <View style={[styles.relationshipTreeDot, styles.relationshipTreeDotTop]} />
                <View style={[styles.relationshipTreeDot, styles.relationshipTreeDotBottom]} />
              </View>
              <View style={styles.relationshipTreeAction}>
                <Text style={styles.relationshipTreeActionText}>进入图谱</Text>
                <SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} style={{ pointerEvents: 'none' }} size={14} tintColor={colors.onLife} type="hierarchical" />
              </View>
            </Pressable>
            <View style={styles.controls}>
              <View accessibilityRole="search" style={styles.searchField}>
                <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={18} tintColor={searchFocused ? colors.life : colors.inkFaint} type="hierarchical" />
                <TextInput
                  accessibilityLabel="搜索人物、关系或印象"
                  autoCorrect={false}
                  onBlur={() => setSearchFocused(false)}
                  onChangeText={setQuery}
                  onFocus={() => setSearchFocused(true)}
                  placeholder="搜索人物、关系或印象"
                  placeholderTextColor={colors.inkFaint}
                  returnKeyType="search"
                 style={styles.searchInput}
                  value={query}
                />
                {query ? (
                  <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" hitSlop={8} onPress={() => setQuery('')} style={({ pressed }) => [styles.clearButton, pressed && styles.clearButtonPressed]}>
                    <SymbolView name={{ android: 'close', ios: 'xmark.circle.fill', web: 'close' }} style={{ pointerEvents: 'none' }} size={17} tintColor={colors.inkFaint} type="hierarchical" />
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.controlsMeta}>
                <Text accessibilityLiveRegion="polite" style={styles.resultCount}>{query.trim() ? `${visiblePeople.length} 个结果` : `共 ${people.length} 人`}</Text>
                <View style={styles.sortGroup}>
                  <Text style={styles.sortLabel}>排序</Text>
                  <View accessibilityLabel="人物排序方式" style={styles.sortControl}>
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: !sortByName }} onPress={() => setSortByName(false)} style={[styles.sortOption, !sortByName && styles.sortOptionActive]}>
                      <Text style={[styles.sortOptionText, !sortByName && styles.sortOptionTextActive]}>最近</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: sortByName }} onPress={() => setSortByName(true)} style={[styles.sortOption, sortByName && styles.sortOptionActive]}>
                      <Text style={[styles.sortOptionText, sortByName && styles.sortOptionTextActive]}>名称</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>
            {visiblePeople.length ? <View style={styles.list}>
            {visiblePeople.map((person, index) => {
              const avatar = person.avatarMediaId ? media.find((item) => item.id === person.avatarMediaId) : null;
              const displayName = personDisplayName(person);
              const summary = summaries[person.id];
              return <Pressable key={person.id} accessibilityLabel={`查看${displayName}的人物详情`} accessibilityRole="button" onPress={() => router.push(`/person/${person.id}`)} style={({ pressed }) => [styles.personRow, index === visiblePeople.length - 1 && styles.personRowLast, pressed && styles.personRowPressed]}>
                <InitialAvatar imageLabel={`${displayName}的头像`} label={displayName} seed={person.id} size={48} uri={avatar?.localPath} />
                <View style={styles.personInfo}>
                  <View style={styles.personTitleRow}>
                    <StyledName numberOfLines={1} style={styles.personName} value={displayName} variant={preferences.friendNameStyle} />
                    {person.relationToMe ? <Text numberOfLines={1} style={styles.personRelation}>{person.relationToMe}</Text> : null}
                  </View>
                  <Text numberOfLines={1} style={styles.personMeta}>{person.impression ?? '还没有留下关于 ta 的印象'}</Text>
                  {summary && summary.count > 0 ? (
                    <View style={styles.personStatsRow}>
                      <Text style={styles.personStats}>{summary.count} 条共同记录</Text>
                      <Text style={styles.personStatsRecent}>最近 {formatRelativeDay(summary.latestDay, today)}</Text>
                    </View>
                  ) : (
                    <Text style={styles.personStats}>{!summary ? '正在整理共同记录…' : '暂无共同记录'}</Text>
                  )}
                </View>
                <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
              </Pressable>;
            })}
            </View> : <View style={styles.noResults}><Text style={styles.noResultsText}>没有找到匹配的人物。</Text></View>}
          </>
        )}
        </ScrollView>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {desktop ? pageHeader : null}
      <AppKeyboardAvoidingView style={styles.flex}>
        {desktop ? (
          <DesktopSplitPane defaultWidth={DESKTOP_SECONDARY_RAIL_WIDTH} maxWidth={420} minWidth={188} sidebar={<DesktopPeoplePane />} storageKey="people">
            {bodyContent}
          </DesktopSplitPane>
        ) : bodyContent}
      </AppKeyboardAvoidingView>

      <DraggableBottomSheet keyboardAvoiding onClose={() => setCreating(false)} open={creating} sheetStyle={styles.sheet}>
              <Text style={styles.sheetTitle}>先记下一个名字</Text>
              <Text style={styles.sheetHint}>其他信息以后再补，也可以一直不补。</Text>
              <TextInput maxLength={40} onChangeText={setName} onSubmitEditing={() => void handleCreate()} placeholder="名字" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.input} value={name} />
              <Pressable accessibilityRole="button" disabled={!name.trim()} onPress={() => void handleCreate()} style={({ pressed }) => [styles.confirmButton, !name.trim() && styles.confirmButtonDisabled, pressed && styles.confirmButtonPressed]}>
                <Text style={styles.confirmButtonText}>创建人物</Text>
              </Pressable>
      </DraggableBottomSheet>
    </SafeAreaView>
  );
}

function formatRelativeDay(dayKey: string | null, today: string): string {
  if (!dayKey) return '还没有记录';
  if (dayKey === today) return '今天';
  const [year, month, day] = dayKey.split('-').map(Number);
  const [todayYear, todayMonth, todayDay] = today.split('-').map(Number);
  const value = new Date(year, month - 1, day).getTime();
  const base = new Date(todayYear, todayMonth - 1, todayDay).getTime();
  const days = Math.round((base - value) / 86_400_000);
  if (days === 1) return '昨天';
  if (days > 1 && days < 30) return `${days} 天前`;
  return year === todayYear ? `${month} 月 ${day} 日` : `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.paper },
  container: { padding: spacing.lg, paddingBottom: spacing.xxl },
  desktopContainer: { ...desktopContentStyle, paddingHorizontal: 24, paddingTop: 20, paddingBottom: spacing.xl },
  headerActions: { flexDirection: 'row', gap: spacing.sm },
  addButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 21, backgroundColor: colors.lifeLight },
  desktopAddButton: { width: 30, height: 30, borderRadius: 8 },
  addButtonPressed: { opacity: 0.72, transform: [{ scale: 0.94 }] },
  controls: { marginBottom: spacing.md },
  relationshipTreeCard: { minHeight: 152, position: 'relative', marginBottom: spacing.md, padding: spacing.lg, overflow: 'hidden', ...HERO_BOOK_RADIUS, backgroundColor: colors.life },
  relationshipTreeCardPressed: { opacity: 0.88, transform: [{ scale: 0.992 }] },
  relationshipTreeCopy: { zIndex: 2, maxWidth: '64%' },
  relationshipTreeTitle: { marginTop: 4, color: colors.onLife, fontFamily: typography.display, fontSize: 24 },
  relationshipTreeHint: { marginTop: 6, color: colors.onLifeMuted, fontSize: 12, lineHeight: 18, ...TABULAR_NUMS },
  relationshipTreeMark: { width: 112, height: 118, position: 'absolute', right: 8, top: 12, opacity: 0.34 },
  relationshipTreeBranch: { width: 48, height: StyleSheet.hairlineWidth, position: 'absolute', left: 34, backgroundColor: colors.onLifeLine },
  relationshipTreeBranchTop: { top: 37, transform: [{ rotate: '-28deg' }] },
  relationshipTreeBranchBottom: { top: 78, transform: [{ rotate: '28deg' }] },
  relationshipTreeDot: { width: 27, height: 27, position: 'absolute', borderWidth: 1, borderColor: colors.onLifeLine, borderRadius: 14, backgroundColor: colors.lifeDeep },
  relationshipTreeDotRoot: { left: 18, top: 47, alignItems: 'center', justifyContent: 'center', borderColor: colors.onLife },
  relationshipTreeDotTop: { right: 8, top: 14 },
  relationshipTreeDotBottom: { right: 8, bottom: 12 },
  relationshipTreeDotText: { color: colors.onLife, fontFamily: typography.display, fontSize: 11 },
  relationshipTreeAction: { height: 32, position: 'absolute', left: spacing.lg, bottom: 16, zIndex: 3, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: colors.onLifeLine, borderRadius: 12, backgroundColor: 'rgba(250, 249, 245, 0.16)' },
  relationshipTreeActionText: { color: colors.onLife, fontSize: 12, fontWeight: '600' },
  searchField: { height: 48, paddingLeft: spacing.md, paddingRight: 6, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  searchInput: { flex: 1, height: '100%', paddingHorizontal: spacing.sm, paddingVertical: 0, color: colors.ink, fontSize: 14 },
  clearButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18 },
  clearButtonPressed: { backgroundColor: colors.lifeLight },
  controlsMeta: { minHeight: 40, marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.4, ...TABULAR_NUMS },
  sortGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sortLabel: { color: colors.inkFaint, fontSize: 11 },
  sortControl: { width: 126, height: 36, padding: 3, flexDirection: 'row', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  sortOption: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  sortOptionActive: { backgroundColor: colors.life },
  sortOptionText: { color: colors.inkFaint, fontSize: 11 },
  sortOptionTextActive: { color: colors.onLife, fontWeight: '700' },
  emptyCard: { marginTop: 0, padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 19 },
  emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' },
  list: { marginTop: 0, paddingHorizontal: spacing.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  personRow: { minHeight: 92, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  personRowLast: { borderBottomWidth: 0 },
  personRowPressed: { opacity: 0.65 },
  personInfo: { flex: 1, marginLeft: spacing.md },
  personTitleRow: { flexDirection: 'row', alignItems: 'center' },
  personName: { maxWidth: '64%', color: colors.ink, fontFamily: typography.display, fontSize: 16.5 },
  personRelation: { maxWidth: '34%', marginLeft: spacing.sm, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', borderRadius: 8, backgroundColor: colors.lifeLight, color: colors.life, fontSize: 11 },
  personMeta: { marginTop: 4, marginRight: spacing.md, color: colors.inkSoft, fontSize: 12.5, lineHeight: 18 },
  personStatsRow: { marginTop: 4, marginRight: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 10 },
  personStats: { marginTop: 4, marginRight: spacing.md, color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS },
  personStatsRecent: { color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS },
  noResults: { padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  noResultsText: { color: colors.inkSoft, fontSize: 13 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop },
  sheet: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  handle: { width: 38, height: 4, alignSelf: 'center', marginVertical: spacing.md, borderRadius: 2, backgroundColor: colors.line },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 25 },
  sheetHint: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 12 },
  input: { height: 52, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper, color: colors.ink, fontSize: 16 },
  confirmButton: { height: 50, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  confirmButtonDisabled: { opacity: 0.35 },
  confirmButtonPressed: { opacity: 0.82 },
  confirmButtonText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
}));
