import MaskedView from '@react-native-masked-view/masked-view';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { getActiveColorTheme, typography } from '@still-alive/tokens';
import type { NameStyleId } from '@still-alive/types';
import { nameTextStyle } from '../../shared/theme/app-theme';

interface StyledNameProps {
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  value: string;
  variant: NameStyleId;
}

const NAME_COLORS = {
  moss: ['#1E5C45', '#B37C1F', '#A84A3F', '#446B8A'],
  sand: ['#9A5A3A', '#B97A18', '#A3473F', '#527264'],
  midnight: ['#78C99A', '#E0B95E', '#E0877C', '#8FB7E8'],
} as const;

const IRIDESCENT_COLORS = {
  moss: createGradientBands(NAME_COLORS.moss),
  sand: createGradientBands(NAME_COLORS.sand),
  midnight: createGradientBands(NAME_COLORS.midnight),
} as const;

export function StyledName({ numberOfLines, style, value, variant }: StyledNameProps) {
  const theme = getActiveColorTheme();
  const palette = NAME_COLORS[theme];
  const [maskSize, setMaskSize] = useState<{ width: number; height: number } | null>(null);

  if (variant === 'iridescent') {
    if (Platform.OS === 'web') {
      // Web 端的 MaskedView 不渲染填充层，只会留下黑色遮罩文字。
      // 使用 CSS 渐变裁切到文字，保持与移动端一致的横向渐变色带。
      const gradientTextStyle = {
        backgroundImage: `linear-gradient(90deg, ${IRIDESCENT_COLORS[theme].join(', ')})`,
        backgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        color: 'transparent',
        // 浏览器里 Text 会撑满列宽，渐变会落到整块容器上导致名字只剩一个颜色。
        width: 'fit-content',
      } as unknown as TextStyle;
      return <Text accessibilityLabel={value} numberOfLines={numberOfLines} style={[style, nameTextStyle(variant), gradientTextStyle]}>{value}</Text>;
    }
    const flattenedStyle = StyleSheet.flatten(style) ?? {};
    const { maxWidth: _maxWidth, ...unconstrainedStyle } = flattenedStyle;
    const textStyle = [unconstrainedStyle, nameTextStyle(variant)];
    const lines = numberOfLines ?? 1;
    return <View accessibilityLabel={value} accessibilityRole="text" accessible style={styles.iridescentName}>
      <Text accessible={false} numberOfLines={lines} onLayout={(event) => { const { width, height } = event.nativeEvent.layout; if (!maskSize || maskSize.width !== width || maskSize.height !== height) setMaskSize({ width, height }); }} style={[textStyle, styles.measureText]}>{value}</Text>
      {maskSize ? <MaskedView accessible={false} style={[[styles.maskedText, maskSize], { pointerEvents: 'none' }]} maskElement={<Text accessible={false} numberOfLines={lines} style={[textStyle, styles.maskText]}>{value}</Text>}>
        <View style={styles.gradient}>{IRIDESCENT_COLORS[theme].map((color, index) => <View key={`${color}_${index}`} style={[styles.gradientBand, { backgroundColor: color }]} />)}</View>
      </MaskedView> : null}
    </View>;
  }

  if (variant === 'petal') {
    return <Text accessibilityLabel={value} numberOfLines={numberOfLines} style={[style, nameTextStyle(variant)]}>
      {[...value].map((character, index) => <Text key={`${character}_${index}`} style={{ color: palette[(index * 2) % palette.length], fontFamily: typography.display, fontStyle: index % 2 ? 'italic' : 'normal' }}>{character}</Text>)}
    </Text>;
  }

  if (variant === 'colorful') {
    const flattenedStyle = StyleSheet.flatten(style) ?? {};
    const { maxWidth: _maxWidth, ...unconstrainedStyle } = flattenedStyle;
    return <Text accessibilityLabel={value} numberOfLines={numberOfLines} style={[unconstrainedStyle, nameTextStyle(variant)]}>
      {[...value].map((character, index) => <Text key={`${character}_${index}`} style={{ color: palette[index % palette.length] }}>{character}</Text>)}
    </Text>;
  }

  return (
    <Text accessibilityLabel={value} numberOfLines={numberOfLines} style={[style, nameTextStyle(variant)]}>
      {value}
    </Text>
  );
}

const styles = StyleSheet.create({
  iridescentName: { maxWidth: '100%', flexShrink: 0 },
  measureText: { opacity: 0, flexShrink: 0 },
  maskedText: { position: 'absolute', left: 0, top: 0 },
  maskText: { color: '#000000', flexShrink: 0 },
  gradient: { flex: 1, flexDirection: 'row' },
  gradientBand: { flex: 1 },
});

function createGradientBands(palette: readonly string[], count = 24): string[] {
  return Array.from({ length: count }, (_, index) => {
    const position = index / (count - 1) * (palette.length - 1);
    const startIndex = Math.floor(position);
    const endIndex = Math.min(startIndex + 1, palette.length - 1);
    return mixHexColors(palette[startIndex], palette[endIndex], position - startIndex);
  });
}

function mixHexColors(start: string, end: string, amount: number): string {
  const startValue = Number.parseInt(start.slice(1), 16);
  const endValue = Number.parseInt(end.slice(1), 16);
  const channel = (shift: number) => Math.round(((startValue >> shift) & 255) * (1 - amount) + ((endValue >> shift) & 255) * amount).toString(16).padStart(2, '0');
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}
