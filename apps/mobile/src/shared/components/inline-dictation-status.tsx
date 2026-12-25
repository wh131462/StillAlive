import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS } from '../theme/app-theme';
import { formatDictationTime } from './dictation-bar';

const WAVE_HEIGHTS = [6, 11, 16, 9, 18, 12, 7, 14, 10, 17, 11, 8];

interface InlineDictationStatusProps {
  elapsedMs: number;
  onCancel(): void;
  /** 不传时只显示状态、波形与取消；AI 问答把结束动作放在原发送按钮位置。 */
  onStop?(): void;
  style?: StyleProp<ViewStyle>;
}

/**
 * AI 问答 composer footer / 一句话记账使用的嵌入式听写状态行。
 * 它与 DictationBar 共用状态和计时语义，但嵌进原有输入卡片，不另起一条。
 */
export default function InlineDictationStatus({ elapsedMs, onCancel, onStop, style }: InlineDictationStatusProps) {
  return (
    <View accessibilityLabel="正在听写" style={[styles.row, style]}>
      <View style={styles.state}>
        <View style={styles.dot} />
        <Text style={styles.label}>正在听写</Text>
      </View>
      <Text style={styles.time}>{formatDictationTime(elapsedMs)}</Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.wave}>
        {WAVE_HEIGHTS.map((height, index) => <View key={index} style={[styles.waveBar, { height }]} />)}
      </View>
      <View style={styles.spacer} />
      <Pressable accessibilityLabel="取消听写" accessibilityRole="button" hitSlop={4} onPress={onCancel} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
        <Text style={styles.cancelText}>取消</Text>
      </Pressable>
      {onStop ? (
        <Pressable accessibilityLabel="结束听写" accessibilityRole="button" onPress={onStop} style={({ pressed }) => [styles.stop, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'stop', ios: 'stop.fill', web: 'stop' }} size={11} tintColor={colors.onLife} type="hierarchical" />
          <Text style={styles.stopText}>结束</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 40, paddingLeft: 10, paddingRight: 6, borderRadius: 14, backgroundColor: colors.lifeLight },
  state: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.life },
  label: { color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '700' },
  time: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 1.5, height: 18 },
  waveBar: { width: 2, borderRadius: 1.5, backgroundColor: colors.sun },
  spacer: { flex: 1 },
  cancel: { minHeight: 30, paddingHorizontal: 4, justifyContent: 'center' },
  cancelText: { color: colors.inkSoft, fontSize: typography.size.caption },
  stop: { height: 30, paddingHorizontal: 10, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.life },
  stopText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  pressed: { opacity: 0.7 },
}));
