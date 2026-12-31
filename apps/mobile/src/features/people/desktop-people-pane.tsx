import { useMemo, useState } from 'react';
import { useRouter, type RelativePathString } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { InitialAvatar } from '../../shared/components/initial-avatar';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { personDisplayName } from './person-profile';

/**
 * 人物详情页左侧的常驻人物列表。选中人物时主区域显示详情，
 * 点击列表项直接切换当前人物详情。
 */
export function DesktopPeoplePane({ activePersonId }: { activePersonId?: string | null }) {
  const router = useRouter();
  const { people, media, personRelationships } = useAppState();
  const [query, setQuery] = useState('');
  const visiblePeople = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return people
      .filter((person) => !normalized || [person.name, person.nickname, person.relationToMe ?? ''].some((value) => value.toLocaleLowerCase().includes(normalized)))
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  }, [people, query]);

  return (
    <View style={styles.pane}>
      <View style={styles.header}>
        <Text style={styles.title}>人物</Text>
        <Text style={styles.count}>{people.length} 人</Text>
      </View>
      <TextInput
        accessibilityLabel="筛选人物列表"
        onChangeText={setQuery}
        placeholder="筛选人物"
        placeholderTextColor={colors.inkFaint}
       style={styles.search}
        value={query}
      />
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {visiblePeople.length === 0 ? <Text style={styles.empty}>{query.trim() ? '没有找到匹配的人物。' : '还没有人物。'}</Text> : null}
        {visiblePeople.map((person) => {
          const displayName = personDisplayName(person);
          const avatar = person.avatarMediaId ? media.find((item) => item.id === person.avatarMediaId) : null;
          const active = activePersonId === person.id;
          return (
            <Pressable
              accessibilityLabel={`人物列表：${displayName}`}
              accessibilityRole="link"
              accessibilityState={{ selected: active }}
              {...(active ? { 'aria-current': 'page' as const } : {})}
              key={person.id}
              onPress={() => router.push(`/person/${person.id}` as RelativePathString)}
              testID={`desktop-person-row:${person.id}`}
             style={({ pressed }) => [styles.row, active && styles.rowActive, pressed && styles.rowPressed]}
            >
              <InitialAvatar imageLabel={`${displayName}的头像`} label={displayName} seed={person.id} size={30} uri={avatar?.localPath} />
              <View style={styles.rowCopy}>
                <Text numberOfLines={1} style={[styles.name, active && styles.nameActive]}>{displayName}</Text>
                {person.relationToMe ? <Text numberOfLines={1} style={styles.relation}>{person.relationToMe}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable
        accessibilityLabel="打开关系树"
        accessibilityRole="link"
        onPress={() => router.push('/relationship-tree' as RelativePathString)}
       style={({ pressed }) => [styles.treeLink, pressed && styles.rowPressed]}
      >
        <Text style={styles.treeLinkTitle}>我的关系树</Text>
        <Text style={styles.treeLinkMeta}>{personRelationships.length} 条关系 →</Text>
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  pane: {
    width: '100%',
    flex: 1,
    minHeight: 0,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.sm + 2,
    borderRightWidth: 1,
    borderRightColor: colors.line,
    backgroundColor: colors.sheet
  },
  header: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 4 },
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 16, fontWeight: '600' },
  count: { color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  search: {
    height: 32,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    backgroundColor: colors.paper,
    color: colors.ink,
    fontSize: typography.size.caption
  },
  list: { paddingTop: spacing.sm, paddingBottom: spacing.md, gap: 2 },
  empty: { paddingVertical: spacing.lg, color: colors.inkFaint, fontSize: typography.size.caption, textAlign: 'center' },
  row: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8
  },
  rowActive: { backgroundColor: colors.lifeLight },
  rowPressed: { opacity: 0.7 },
  rowCopy: { flex: 1, minWidth: 0 },
  name: { color: colors.inkSoft, fontSize: typography.size.label, fontWeight: '600' },
  nameActive: { color: colors.lifeDeep },
  relation: { marginTop: 1, color: colors.inkFaint, fontSize: typography.size.meta },
  treeLink: {
    marginTop: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft
  },
  treeLinkTitle: { color: colors.life, fontSize: typography.size.label, fontWeight: '700' },
  treeLinkMeta: { marginTop: 3, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS }
}));
