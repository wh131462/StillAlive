import { Fragment } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';

export type ProfileCollectionStage = 'choose' | 'send' | 'import';

const STEPS: ReadonlyArray<{ id: ProfileCollectionStage; label: string }> = [
  { id: 'choose', label: '选择内容' },
  { id: 'send', label: '发送邀请' },
  { id: 'import', label: '导入回信' },
];

export function ProfileCollectionProgress({ stage }: { stage: ProfileCollectionStage }) {
  const currentIndex = STEPS.findIndex((step) => step.id === stage);
  return (
    <View style={styles.progress}>
      {STEPS.map((step, index) => {
        const done = index < currentIndex;
        const current = index === currentIndex;
        return (
          <Fragment key={step.id}>
            {index > 0 ? <View style={[styles.line, index <= currentIndex && styles.lineDone]} /> : null}
            <View accessible accessibilityLabel={`第 ${index + 1} 步，${step.label}${done ? '，已完成' : current ? '，当前步骤' : ''}`} style={styles.step}>
              <View style={[styles.index, done && styles.indexDone, current && styles.indexCurrent]}>
                {done ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={12} tintColor={colors.life} type="hierarchical" /> : <Text style={[styles.indexText, current && styles.indexTextCurrent]}>{index + 1}</Text>}
              </View>
              <Text style={[styles.label, done && styles.labelDone, current && styles.labelCurrent]}>{step.label}</Text>
            </View>
          </Fragment>
        );
      })}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  progress: { width: '100%', maxWidth: 480, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', marginTop: spacing.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 22, backgroundColor: colors.sheet },
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  index: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 11, backgroundColor: colors.paper },
  indexDone: { borderColor: colors.lifeLine, backgroundColor: colors.lifeLight },
  indexCurrent: { borderColor: colors.life, backgroundColor: colors.life },
  indexText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, fontWeight: '700', ...TABULAR_NUMS },
  indexTextCurrent: { color: colors.onLife },
  line: { flex: 1, minWidth: spacing.xs, height: StyleSheet.hairlineWidth, marginHorizontal: spacing.xs, backgroundColor: colors.line },
  lineDone: { backgroundColor: colors.lifeLine },
  label: { color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '600' },
  labelDone: { color: colors.inkSoft },
  labelCurrent: { color: colors.ink, fontWeight: '800' },
}));
