import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS } from '../theme/app-theme';
import { fillVoiceWaveform } from '../core/voice-waveform';

const WAVE_BAR_COUNT = 16;

export function formatDictationTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

interface DictationBarProps {
  elapsedMs: number;
  waveform: number[];
  onCancel(): void;
  onStop(): void;
}

/**
 * 听写时替代底部工具栏的 54px 声音条。它不承载识别文本：
 * 文字始终在输入区原位显示，这条只负责状态、计时、取消与结束。
 */
export default function DictationBar({ elapsedMs, waveform, onCancel, onStop }: DictationBarProps) {
  const bars = fillVoiceWaveform(waveform, WAVE_BAR_COUNT).map((level) => 4 + Math.round(level * 18));
  return (
    <View accessibilityLabel="正在听写" style={styles.bar}>
      <View style={styles.state}>
        <View style={styles.dot} />
        <Text style={styles.label}>正在听写</Text>
      </View>
      <Text style={styles.time}>{formatDictationTime(elapsedMs)}</Text>
      <View style={styles.wave} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {bars.map((height, index) => <View key={index} style={[styles.waveBar, { height }]} />)}
      </View>
      <View style={styles.spacer} />
      <Pressable accessibilityLabel="取消听写" accessibilityRole="button" hitSlop={4} onPress={onCancel} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
        <Text style={styles.cancelText}>取消</Text>
      </Pressable>
      <Pressable accessibilityLabel="结束听写" accessibilityRole="button" onPress={onStop} style={({ pressed }) => [styles.stop, pressed && styles.pressed]}>
        <SymbolView name={{ android: 'stop', ios: 'stop.fill', web: 'stop' }} size={13} tintColor={colors.lifeDeep} type="hierarchical" />
        <Text style={styles.stopText}>结束</Text>
      </Pressable>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 54,
    paddingLeft: 16,
    paddingRight: 7,
    borderRadius: 27,
    backgroundColor: colors.lifeDeep,
    shadowColor: colors.lifeDeep,
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  state: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.sun },
  label: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  time: { color: colors.onLifeMuted, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 22 },
  waveBar: { width: 2.5, borderRadius: 2, backgroundColor: colors.sun, opacity: 0.88 },
  spacer: { flex: 1 },
  cancel: { minHeight: 34, paddingHorizontal: 5, justifyContent: 'center' },
  cancelText: { color: colors.onLifeMuted, fontSize: typography.size.caption },
  stop: { height: 34, paddingHorizontal: 12, borderRadius: 17, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.onLife },
  stopText: { color: colors.lifeDeep, fontSize: typography.size.caption, fontWeight: '700' },
  pressed: { opacity: 0.72 },
}));
