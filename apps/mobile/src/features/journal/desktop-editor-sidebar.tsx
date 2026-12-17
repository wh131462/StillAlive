import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { DayKey, Person } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { personDisplayName } from '../people/person-profile';

interface DesktopEditorSidebarProps {
  bodyLength: number;
  disabled: boolean;
  headerSubtitle: string;
  locationName: string | null;
  onOpenLocationPicker(): void;
  onOpenPersonPicker(): void;
  onSave(): void;
  selectedPeople: Person[];
  targetDay: DayKey;
}

/**
 * 桌面端编辑器的右侧记录摘要栏。它只承载已存在于编辑器状态里的信息，
 * 不复制编辑、草稿和保存逻辑。
 */
export function DesktopEditorSidebar({
  bodyLength,
  disabled,
  headerSubtitle,
  locationName,
  onOpenLocationPicker,
  onOpenPersonPicker,
  onSave,
  selectedPeople,
  targetDay
}: DesktopEditorSidebarProps) {
  return (
    <View style={styles.sidebar}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.eyebrow}>RECORD</Text>
        <Text style={styles.date}>{targetDay.replaceAll('-', '.')}</Text>
        <Text style={styles.subtitle}>{headerSubtitle}</Text>

        <View style={styles.metricRow}>
          <Text style={styles.sectionLabel}>字数</Text>
          <Text style={styles.metric}>{bodyLength} <Text style={styles.metricUnit}>字</Text></Text>
        </View>

        <View style={styles.rule} />
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>关联人物</Text>
          <Pressable accessibilityLabel="从侧栏添加关联人物" accessibilityRole="button" onPress={onOpenPersonPicker} style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}>
            <Text style={styles.linkText}>添加</Text>
          </Pressable>
        </View>
        {selectedPeople.length === 0 ? (
          <Text style={styles.muted}>还没有关联人物</Text>
        ) : (
          <View style={styles.people}>
            {selectedPeople.map((person) => (
              <View key={person.id} style={styles.personChip}>
                <Text numberOfLines={1} style={styles.personChipText}>{personDisplayName(person)}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={styles.rule} />
        <Text style={styles.sectionLabel}>位置</Text>
        <Pressable
          accessibilityLabel="从侧栏设置地点"
          accessibilityRole="button"
          onPress={onOpenLocationPicker}
          style={({ pressed }) => [styles.locationButton, pressed && styles.pressed]}
        >
          <Text numberOfLines={1} style={[styles.locationText, locationName && styles.locationTextActive]}>{locationName ?? '未记录位置'}</Text>
          <Text style={styles.linkText}>{locationName ? '修改' : '添加'}</Text>
        </Pressable>

        <View style={styles.rule} />
        <Pressable
          accessibilityLabel="从侧栏完成记录"
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onSave}
          style={({ pressed }) => [styles.saveButton, disabled && styles.disabled, pressed && styles.pressed]}
        >
          <Text style={styles.saveButtonText}>完成记录</Text>
        </Pressable>
        <Text style={styles.shortcut}>⌘ / Ctrl + Enter</Text>
      </ScrollView>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  sidebar: { width: 286, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.sm },
  eyebrow: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 1.2, fontWeight: '600' },
  date: { color: colors.ink, fontFamily: typography.mono, fontSize: 30, letterSpacing: 0.5, ...TABULAR_NUMS },
  subtitle: { color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 18 },
  metricRow: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionLabel: { color: colors.inkFaint, fontSize: typography.size.meta, letterSpacing: 0.7, fontWeight: '600' },
  metric: { color: colors.ink, fontFamily: typography.mono, fontSize: typography.size.title, ...TABULAR_NUMS },
  metricUnit: { color: colors.inkFaint, fontSize: typography.size.caption },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: spacing.xs, backgroundColor: colors.line },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  linkButton: { paddingHorizontal: spacing.xs, paddingVertical: 2 },
  linkText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  muted: { marginTop: spacing.xs, color: colors.inkFaint, fontSize: typography.size.caption },
  people: { marginTop: spacing.xs, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  personChip: { maxWidth: '100%', paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.md, backgroundColor: colors.lifeLight },
  personChipText: { color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '600' },
  locationButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  locationText: { flex: 1, color: colors.inkFaint, fontSize: typography.size.body },
  locationTextActive: { color: colors.inkSoft },
  saveButton: { minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.life },
  saveButtonText: { color: colors.onLife, fontSize: typography.size.label, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  shortcut: { color: colors.inkFaint, fontSize: typography.size.meta, textAlign: 'center' },
  pressed: { opacity: 0.7 }
}));
