import { useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { Media } from '@still-alive/types';
import { colors, getActiveColorTheme } from '@still-alive/tokens';
import { createThemedStyles, withAlpha } from '../../shared/theme/app-theme';
import { MusicCover } from './music-cover';

const EQ_IDLE_HEIGHTS = [0.34, 0.56, 0.4, 0.28];
const EQ_NATIVE_DURATIONS = [620, 480, 700, 560];
const EQ_NATIVE_PEAKS = [0.95, 1, 0.88, 0.82];
const SLEEVE_SHEEN_STYLE = Platform.OS === 'web'
  ? ({ backgroundImage: 'linear-gradient(125deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 34%, transparent 62%, rgba(0,0,0,0.16) 100%)' } as unknown as ViewStyle)
  : undefined;

/** 播放中实时跳动的四柱声波指示器（Web 走 CSS keyframe，原生走 Animated）。 */
export function AudioEqualizer({
  color,
  playing,
  size = 'sm',
  style,
}: {
  color?: string;
  playing: boolean;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}) {
  const barColor = color ?? colors.life;
  const dims = size === 'md'
    ? { width: 18, height: 16, barWidth: 3, gap: 2 }
    : { width: 14, height: 13, barWidth: 2.2, gap: 1.8 };
  const animsRef = useRef<Animated.Value[] | null>(null);
  if (Platform.OS !== 'web' && !animsRef.current) {
    animsRef.current = EQ_IDLE_HEIGHTS.map((value) => new Animated.Value(value));
  }

  useEffect(() => {
    if (Platform.OS === 'web' || !animsRef.current) return;
    const values = animsRef.current;
    if (!playing) {
      values.forEach((anim, index) => {
        anim.stopAnimation();
        Animated.timing(anim, {
          toValue: EQ_IDLE_HEIGHTS[index],
          duration: 180,
          useNativeDriver: true,
        }).start();
      });
      return;
    }
    const loops = values.map((anim, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(anim, {
            toValue: EQ_NATIVE_PEAKS[index],
            duration: Math.round(EQ_NATIVE_DURATIONS[index] * 0.5),
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0.24,
            duration: Math.round(EQ_NATIVE_DURATIONS[index] * 0.5),
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => {
      loops.forEach((loop) => loop.stop());
    };
  }, [playing]);

  if (Platform.OS === 'web') {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.eqWrap,
          { width: dims.width, height: dims.height, gap: dims.gap, opacity: playing ? 1 : 0.55 },
          style,
        ]}
        testID={playing ? 'music-eq-playing' : 'music-eq-idle'}
      >
        {EQ_IDLE_HEIGHTS.map((idleScale, index) => (
          <View
            key={index}
            style={[
              styles.eqBar,
              {
                width: dims.barWidth,
                height: dims.height,
                borderRadius: dims.barWidth / 2,
                backgroundColor: barColor,
                transform: [{ scaleY: playing ? 1 : idleScale }],
              },
            ]}
            testID={`music-eq-bar-${index}`}
          />
        ))}
      </View>
    );
  }

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.eqWrap, { width: dims.width, height: dims.height, gap: dims.gap, opacity: playing ? 1 : 0.55 }, style]}
    >
      {EQ_IDLE_HEIGHTS.map((_, index) => {
        const anim = animsRef.current?.[index];
        return (
          <Animated.View
            key={index}
            style={[
              styles.eqBar,
              {
                width: dims.barWidth,
                height: dims.height,
                borderRadius: dims.barWidth / 2,
                backgroundColor: barColor,
                transform: anim ? [{ scaleY: anim }] : undefined,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

/** LP 黑胶封套 + 右侧探出唱盘（悬停时 CSS 驱动黑胶滑出，播放中自动旋转）。 */
export function VinylSleeveArt({
  media,
  playing = false,
  radius,
  showDisc = true,
  size,
  style,
}: {
  media?: Media | null;
  playing?: boolean;
  radius?: number;
  showDisc?: boolean;
  size: number;
  style?: StyleProp<ViewStyle>;
}) {
  const gradId = useId().replace(/[:]/g, '');
  const cornerRadius = radius ?? Math.min(12, Math.max(7, Math.round(size * 0.09)));
  const discPeek = showDisc ? Math.round(size * (playing ? 0.34 : 0.24)) : 0;
  const discSize = Math.round(size * 0.9);
  const discTop = Math.round((size - discSize) / 2);
  const discLeft = Math.round(size - discSize * 0.62 - (playing ? 0 : size * 0.08));
  const dark = getActiveColorTheme() === 'midnight';

  return (
    <View
      style={[
        styles.sleeveRoot,
        { width: size + discPeek, height: size },
        style,
      ]}
    >
      {showDisc ? (
        <View
          style={[
            styles.discWrap,
            { width: discSize, height: discSize, top: discTop, left: discLeft },
          ]}
          testID="vinyl-peek-slide"
        >
          <View
            style={{ width: discSize, height: discSize }}
            testID={playing ? 'vinyl-peek-disc-playing' : 'vinyl-peek-disc'}
          >
            <Svg height={discSize} viewBox="0 0 100 100" width={discSize}>
              <Defs>
                <LinearGradient id={`vs-${gradId}`} x1="0" x2="1" y1="0" y2="1">
                  <Stop offset="0%" stopColor="#1B1F1D" />
                  <Stop offset="34%" stopColor="#2E3531" />
                  <Stop offset="52%" stopColor="#161917" />
                  <Stop offset="76%" stopColor="#2B312E" />
                  <Stop offset="100%" stopColor="#121413" />
                </LinearGradient>
              </Defs>
              <Circle cx="50" cy="50" fill={`url(#vs-${gradId})`} r="49" />
              <Circle cx="50" cy="50" fill="none" r="44" stroke="rgba(255,255,255,0.09)" strokeWidth="0.7" />
              <Circle cx="50" cy="50" fill="none" r="38" stroke="rgba(255,255,255,0.06)" strokeWidth="0.6" />
              <Circle cx="50" cy="50" fill="none" r="32" stroke="rgba(255,255,255,0.09)" strokeWidth="0.6" />
              <Circle cx="50" cy="50" fill="none" r="26" stroke="rgba(255,255,255,0.06)" strokeWidth="0.6" />
              <Circle cx="50" cy="50" fill={colors.life} r="17" />
              <Circle cx="50" cy="50" fill="none" r="14.2" stroke="rgba(255,255,255,0.28)" strokeWidth="0.7" />
              <Circle cx="50" cy="50" fill="#181C1A" r="3.2" />
            </Svg>
          </View>
        </View>
      ) : null}

      <View
        style={[
          styles.sleeveBox,
          {
            width: size,
            height: size,
            borderRadius: cornerRadius,
            borderColor: dark ? 'rgba(255,255,255,0.12)' : 'rgba(18, 26, 22, 0.12)',
            boxShadow: dark
              ? '0 12px 26px rgba(0, 0, 0, 0.52)'
              : '0 10px 24px rgba(18, 26, 22, 0.16)',
          },
        ]}
      >
        <MusicCover media={media} size={size} style={{ borderRadius: cornerRadius } as StyleProp<ImageStyle>} />
        <View style={[styles.sleeveSheen, SLEEVE_SHEEN_STYLE, { pointerEvents: 'none' }]} />
        <View style={[styles.sleeveSpineCrease, { pointerEvents: 'none' }]} />
      </View>
    </View>
  );
}

/** 封面模糊散焦氛围流光层（自动适配 moss/sand/midnight，保证前景文字可读性）。 */
export function AmbientCoverBackdrop({
  animated = true,
  media,
  style,
  variant = 'hero',
}: {
  animated?: boolean;
  media?: Media | null;
  style?: StyleProp<ViewStyle>;
  variant?: 'hero' | 'stage';
}) {
  const [failed, setFailed] = useState(false);
  const gradId = useId().replace(/[:]/g, '');
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    setFailed(false);
    fade.setValue(0.35);
    Animated.timing(fade, {
      toValue: 1,
      duration: 360,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [fade, media?.localPath]);
  const dark = getActiveColorTheme() === 'midnight';
  const hasImage = Boolean(media?.localPath && !failed);
  const isStage = variant === 'stage';

  const veilStyle = Platform.OS === 'web'
    ? ({
        backgroundImage: dark
          ? isStage
            ? `radial-gradient(circle at 50% 44%, ${withAlpha(colors.paper, 0.34)} 0%, ${withAlpha(colors.paper, 0.82)} 70%, ${colors.paper} 100%)`
            : `linear-gradient(105deg, ${withAlpha(colors.sheet, 0.42)} 0%, ${withAlpha(colors.sheet, 0.84)} 58%, ${withAlpha(colors.paper, 0.94)} 100%)`
          : isStage
            ? `radial-gradient(circle at 50% 44%, ${withAlpha(colors.paper, 0.48)} 0%, ${withAlpha(colors.paper, 0.84)} 68%, ${colors.paper} 100%)`
            : `linear-gradient(105deg, ${withAlpha(colors.sheet, 0.6)} 0%, ${withAlpha(colors.sheet, 0.88)} 56%, ${withAlpha(colors.paper, 0.95)} 100%)`,
      } as unknown as ViewStyle)
    : undefined;

  const blurImageStyle = Platform.OS === 'web'
    ? ({
        filter: isStage ? 'blur(64px) saturate(1.45)' : 'blur(44px) saturate(1.35)',
        opacity: dark ? (isStage ? 0.54 : 0.52) : (isStage ? 0.46 : 0.36),
        transform: [{ scale: 1.24 }],
      } as unknown as ImageStyle)
    : ({
        opacity: dark ? 0.22 : 0.16,
      } as ImageStyle);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.ambientRoot, style, { pointerEvents: 'none' }]}
    >
      <Animated.View
        style={[StyleSheet.absoluteFill, { opacity: fade }]}
        testID={animated && Platform.OS === 'web' ? 'music-ambient-aura' : undefined}
      >
        {hasImage ? (
          <Image
            accessibilityIgnoresInvertColors
            onError={() => setFailed(true)}
            resizeMode="cover"
            source={{ uri: media!.localPath }}
            style={[StyleSheet.absoluteFill, blurImageStyle]}
          />
        ) : (
          <Svg height="100%" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill} viewBox="0 0 400 220" width="100%">
            <Defs>
              <RadialGradient cx={isStage ? '50%' : '18%'} cy={isStage ? '45%' : '40%'} id={`aa-${gradId}`} r={isStage ? '64%' : '58%'}>
                <Stop offset="0%" stopColor={colors.life} stopOpacity={dark ? 0.28 : 0.19} />
                <Stop offset="100%" stopColor={colors.life} stopOpacity="0" />
              </RadialGradient>
              <RadialGradient cx={isStage ? '76%' : '82%'} cy={isStage ? '78%' : '20%'} id={`ab-${gradId}`} r="54%">
                <Stop offset="0%" stopColor={colors.sun} stopOpacity={dark ? 0.18 : 0.16} />
                <Stop offset="100%" stopColor={colors.sun} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Rect fill={`url(#aa-${gradId})`} height="220" width="400" x="0" y="0" />
            <Rect fill={`url(#ab-${gradId})`} height="220" width="400" x="0" y="0" />
          </Svg>
        )}
      </Animated.View>
      <View style={[StyleSheet.absoluteFill, veilStyle]} />
    </View>
  );
}

const styles = createThemedStyles(() => ({
  eqWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  eqBar: {
    transformOrigin: '50% 100%',
  },
  sleeveRoot: {
    position: 'relative',
    overflow: 'visible',
  },
  discWrap: {
    position: 'absolute',
    borderRadius: 999,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 8px 18px rgba(0, 0, 0, 0.52)'
      : '0 6px 14px rgba(18, 26, 22, 0.24)',
  },
  sleeveBox: {
    position: 'relative',
    zIndex: 2,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.sheetSubtle,
  },
  sleeveSheen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sleeveSpineCrease: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 4,
    width: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  ambientRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
  },
}));
