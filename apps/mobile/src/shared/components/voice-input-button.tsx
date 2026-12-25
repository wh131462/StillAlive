import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { colors } from '@still-alive/tokens';
import { createThemedStyles } from '../theme/app-theme';

interface VoiceInputButtonProps {
  onPress(): void;
  disabled?: boolean;
  size?: number;
  testID?: string;
  /** 传入下面值时按钮原地回显模型下载进度（0–1）；null 表示总大小未知。 */
  downloadProgress?: number | null;
}

/** 入口按钮：只负责开始听写；听写过程中由听写控件接管。 */
export default function VoiceInputButton({ onPress, disabled = false, size = 32, testID, downloadProgress }: VoiceInputButtonProps) {
  const [hovered, setHovered] = useState(false);
  const downloading = downloadProgress !== undefined;
  const percent = downloadProgress === undefined || downloadProgress === null ? null : Math.round(downloadProgress * 100);
  const label = downloading ? `语音转文字，模型下载中${percent === null ? '' : ` ${percent}%`}` : '语音转文字';
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        { width: size, height: size, borderRadius: size / 2 },
        downloading && styles.downloading,
        hovered && !disabled && styles.hovered,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {downloading ? (
        <Text style={[styles.progressText, { fontSize: Math.max(8, Math.round(size * 0.29)) }]}>{percent === null ? '…' : `${percent}%`}</Text>
      ) : (
        <SymbolView
          name={{ android: 'speech_to_text', ios: 'waveform.and.mic', web: 'speech_to_text' }}
          size={Math.round(size * 0.5)}
          tintColor={disabled ? colors.inkFaint : colors.life}
          type="hierarchical"
        />
      )}
    </Pressable>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.lifeLight },
  disabled: { opacity: 0.42 },
  hovered: { opacity: 0.82 },
  downloading: { backgroundColor: colors.lifeLight },
  progressText: { color: colors.lifeDeep, fontWeight: '700', textAlign: 'center', includeFontPadding: false },
  pressed: { opacity: 0.68 },
}));
