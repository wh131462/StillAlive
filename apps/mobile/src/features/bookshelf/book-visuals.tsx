import { useId } from 'react';
import { Image, Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Polygon, Stop } from 'react-native-svg';
import type { Book, Media } from '@still-alive/types';
import { colors, getActiveColorTheme, typography } from '@still-alive/tokens';
import { createThemedStyles, withAlpha } from '../../shared/theme/app-theme';

export interface HardcoverTone {
  bg: string;
  frame: string;
  ink: string;
  spine: string;
}

const HARDCOVER_PALETTE_LIGHT: HardcoverTone[] = [
  { bg: '#E6ECE6', frame: '#B7C7B8', ink: '#2B4031', spine: '#526B59' },
  { bg: '#EEE7DA', frame: '#C9BEA8', ink: '#4A3E2D', spine: '#7A684D' },
  { bg: '#E3E8EE', frame: '#B6C3D1', ink: '#2D3C4D', spine: '#50647B' },
  { bg: '#EFE3DF', frame: '#CEB8B0', ink: '#4F352E', spine: '#7F594E' },
  { bg: '#EAE6EC', frame: '#C4BCC9', ink: '#3F3545', spine: '#6A5B73' },
  { bg: '#EBE9DC', frame: '#C6C2AA', ink: '#413E2C', spine: '#6B674B' },
];

const HARDCOVER_PALETTE_DARK: HardcoverTone[] = [
  { bg: '#26322A', frame: '#43584A', ink: '#DCE7DE', spine: '#1C261F' },
  { bg: '#322D25', frame: '#564D3E', ink: '#EBE3D5', spine: '#25211B' },
  { bg: '#252D36', frame: '#404E5D', ink: '#DCE5EE', spine: '#1B2229' },
  { bg: '#342826', frame: '#5A4541', ink: '#EEE0DD', spine: '#271E1C' },
  { bg: '#2D2932', frame: '#4D4655', ink: '#E4DFEA', spine: '#211E25' },
  { bg: '#2E2E24', frame: '#4F4F3E', ink: '#E7E7D8', spine: '#22221B' },
];

export function hardcoverToneForBook(book: Book): HardcoverTone {
  const dark = getActiveColorTheme() === 'midnight';
  const palette = dark ? HARDCOVER_PALETTE_DARK : HARDCOVER_PALETTE_LIGHT;
  if (book.parseStatus === 'failed' || book.parseStatus === 'protected') {
    return dark
      ? { bg: '#3A2322', frame: '#6A3E3C', ink: '#F3D4D2', spine: '#2B1817' }
      : { bg: '#F3E3E2', frame: '#D5B2B0', ink: '#6B2F2C', spine: '#8D4744' };
  }
  let hash = 0;
  for (let i = 0; i < book.title.length; i += 1) hash = (hash * 31 + book.title.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

export function hardcoverStamp(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return '书';
  const chars = [...trimmed];
  if (/^[A-Za-z0-9]/.test(chars[0])) {
    return chars.slice(0, 2).join('').toUpperCase();
  }
  return chars[0];
}

export function bookAuthorLabel(author: string | null | undefined): string {
  const value = author?.trim() ?? '';
  return !value || /[\u0000-\u001f\u007f]|þÿ|¢/.test(value) ? '作者未知' : value;
}

export function hasRealBookAuthor(author: string | null | undefined): boolean {
  const value = author?.trim() ?? '';
  return Boolean(value && !/[\u0000-\u001f\u007f]|þÿ|¢/.test(value));
}

export function chunkIntoRows<T>(items: T[], columns: number): T[][] {
  const safeCols = Math.max(1, columns);
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += safeCols) {
    rows.push(items.slice(index, index + safeCols));
  }
  return rows;
}

const BOOK_PAGE_SHEEN_LIGHT = Platform.OS === 'web'
  ? ({ backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.92) 0px, rgba(255,255,255,0.92) 2px, rgba(120,110,86,0.28) 2px, rgba(120,110,86,0.28) 3px)' } as unknown as ViewStyle)
  : undefined;
const BOOK_PAGE_SHEEN_DARK = Platform.OS === 'web'
  ? ({ backgroundImage: 'repeating-linear-gradient(90deg, rgba(62,74,65,0.95) 0px, rgba(62,74,65,0.95) 2px, rgba(18,24,20,0.85) 2px, rgba(18,24,20,0.85) 3px)' } as unknown as ViewStyle)
  : undefined;
const BOOK_SPINE_SHEEN = Platform.OS === 'web'
  ? ({ backgroundImage: 'linear-gradient(90deg, rgba(0,0,0,0.3), rgba(255,255,255,0.16) 52%, rgba(0,0,0,0.14))' } as unknown as ViewStyle)
  : undefined;
const BOOK_COVER_SHEEN = Platform.OS === 'web'
  ? ({ backgroundImage: 'linear-gradient(90deg, rgba(0,0,0,0.18) 0%, rgba(255,255,255,0.03) 9%, rgba(255,255,255,0.11) 76%, rgba(0,0,0,0.1) 100%), linear-gradient(180deg, rgba(255,255,255,0.09), transparent 24%, rgba(0,0,0,0.06))' } as unknown as ViewStyle)
  : undefined;

/**
 * 3D 实体精装书陈列单元（含书脊压纹、书页叠层、燕尾丝带书签与落地投影）。
 * 注意：无封面藏书票样式仅显示首字印章与格式徽标，严禁重复渲染完整书名文本以保证 E2E 精确选择。
 */
export function BookHardcover({
  book,
  compact = false,
  height,
  media,
  showProgressLine = true,
  showRibbon = true,
  showStatusDot = true,
  style,
  width,
}: {
  book: Book;
  compact?: boolean;
  height: number;
  media: Media[];
  showProgressLine?: boolean;
  showRibbon?: boolean;
  showStatusDot?: boolean;
  style?: StyleProp<ViewStyle>;
  width?: number;
}) {
  const ribbonGradId = useId().replace(/[:]/g, '');
  const cover = book.coverMediaId ? media.find((item) => item.id === book.coverMediaId) : undefined;
  const tone = hardcoverToneForBook(book);
  const stamp = hardcoverStamp(book.title);
  const readable = book.parseStatus === 'ready';
  const inProgress = readable && book.progress > 0 && book.progress < 1;
  const completed = readable && book.progress >= 1;
  const failed = book.parseStatus === 'failed' || book.parseStatus === 'protected';
  const dark = getActiveColorTheme() === 'midnight';
  const pageSheen = dark ? BOOK_PAGE_SHEEN_DARK : BOOK_PAGE_SHEEN_LIGHT;
  const spineWidth = compact ? 5 : 9;
  const stackWidth = compact ? 5 : 9;
  const ribbonWidth = compact ? 10 : 13;
  const ribbonHeight = compact ? 22 : 30;
  const ribbonColor = book.format === 'pdf' ? colors.sun : colors.life;
  const ribbonDeep = book.format === 'pdf' ? colors.sunInk : colors.lifeDeep;

  return (
    <View style={[styles.stageOuter, { height, width }, style]}>
      <View
        style={[
          styles.shelfShadow,
          { pointerEvents: 'none' },
        ]}
        testID={compact ? undefined : 'book-shelf-shadow'}
      />
      <View
        style={[styles.stage, { height }]}
        testID={compact ? undefined : 'desktop-book-stage'}
      >
        <View style={[styles.pageStack, { width: stackWidth }, pageSheen]} />
        <View style={[styles.spine, { width: spineWidth, backgroundColor: tone.spine }, BOOK_SPINE_SHEEN]} />
        <View style={[styles.front, { left: spineWidth - 1, right: stackWidth - 3, backgroundColor: tone.bg }]}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.coverInner}>
            {cover ? (
              <Image resizeMode="cover" source={{ uri: cover.localPath }} style={styles.coverImage} />
            ) : (
              <View style={[styles.clothArt, { borderColor: tone.frame }]}>
                <View style={[styles.clothInnerFrame, { borderColor: withAlpha(tone.frame, 0.55) }]}>
                  <Text style={[styles.clothFormat, { color: tone.ink }]}>{book.format.toUpperCase()}</Text>
                  <View style={[styles.clothSeal, { borderColor: tone.frame }]}>
                    <Text style={[styles.clothStamp, { color: tone.ink }, compact && styles.clothStampCompact]}>{stamp}</Text>
                  </View>
                  <View style={styles.clothFoot}>
                    <View style={[styles.clothRule, { backgroundColor: tone.frame }]} />
                  </View>
                </View>
              </View>
            )}
            <View style={[styles.coverSheen, BOOK_COVER_SHEEN, { pointerEvents: 'none' }]} />
            <View style={[styles.hingeCrease, { pointerEvents: 'none' }]} />
            {showProgressLine && inProgress ? (
              <View style={[styles.embeddedProgressTrack, { pointerEvents: 'none' }]}>
                <View style={[styles.embeddedProgressFill, { width: `${Math.max(4, Math.round(Math.min(1, book.progress) * 100))}%` }]} />
              </View>
            ) : null}
            {showStatusDot && completed ? (
              <View style={[styles.completedSeal, { pointerEvents: 'none' }]}>
                <View style={styles.completedSealInner} />
              </View>
            ) : null}
            {showStatusDot && !readable ? (
              <View style={[styles.statusDot, failed && styles.statusDotDanger, { pointerEvents: 'none' }]} />
            ) : null}
          </View>
        </View>
        {showRibbon && inProgress ? (
          <View
            style={[
              styles.ribbonWrap,
              { width: ribbonWidth, height: ribbonHeight, right: compact ? 10 : 16, pointerEvents: 'none' },
            ]}
            testID={compact ? undefined : 'book-silk-ribbon'}
          >
            <Svg height={ribbonHeight} viewBox="0 0 14 32" width={ribbonWidth}>
              <Defs>
                <LinearGradient id={`rb-${ribbonGradId}`} x1="0" x2="1" y1="0" y2="0">
                  <Stop offset="0%" stopColor={ribbonDeep} />
                  <Stop offset="48%" stopColor={ribbonColor} />
                  <Stop offset="100%" stopColor={ribbonDeep} />
                </LinearGradient>
              </Defs>
              <Polygon fill={`url(#rb-${ribbonGradId})`} points="0,0 14,0 14,32 7,25 0,32" />
            </Svg>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** 轻量级精装书微缩封面（用于列表行、书摘分组头、选择器）。 */
export function BookMiniCover({
  book,
  height = 50,
  media,
  style,
  width = 36,
}: {
  book: Book;
  height?: number;
  media: Media[];
  style?: StyleProp<ViewStyle>;
  width?: number;
}) {
  const cover = book.coverMediaId ? media.find((item) => item.id === book.coverMediaId) : undefined;
  const tone = hardcoverToneForBook(book);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.miniRoot,
        {
          width,
          height,
          backgroundColor: tone.bg,
          borderColor: withAlpha(tone.frame, 0.72),
        },
        style,
      ]}
    >
      {cover ? (
        <Image resizeMode="cover" source={{ uri: cover.localPath }} style={styles.coverImage} />
      ) : (
        <Text style={[styles.miniStamp, { color: tone.ink }]}>{hardcoverStamp(book.title)}</Text>
      )}
      <View style={[styles.miniSpine, { backgroundColor: withAlpha(tone.spine, 0.42), pointerEvents: 'none' }]} />
    </View>
  );
}

/** 实体书架层板（按主题切换温润浅木 / 亚麻橡木 / 深胡桃木）。 */
export function ShelfLedge({ style }: { style?: StyleProp<ViewStyle> }) {
  const theme = getActiveColorTheme();
  const surfaceStyle = Platform.OS === 'web'
    ? ({
        backgroundImage: theme === 'midnight'
          ? 'linear-gradient(180deg, #2A332D 0%, #1F2722 65%, #161C18 100%)'
          : theme === 'sand'
            ? 'linear-gradient(180deg, #EAE1D3 0%, #DFD3C0 68%, #CEC0AA 100%)'
            : 'linear-gradient(180deg, #E5E4DA 0%, #D9D8CC 68%, #C9C7B9 100%)',
      } as unknown as ViewStyle)
    : undefined;
  const topHighlight = theme === 'midnight'
    ? 'rgba(255,255,255,0.08)'
    : 'rgba(255,255,255,0.72)';
  const fallbackBg = theme === 'midnight' ? '#232B26' : theme === 'sand' ? '#DFD3C0' : '#D9D8CC';

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.ledgeWrap, style, { pointerEvents: 'none' }]}
    >
      <View style={[styles.ledgePlank, { backgroundColor: fallbackBg, borderTopColor: topHighlight }, surfaceStyle]} />
      <View style={styles.ledgeShadow} />
    </View>
  );
}

/** SVG 环形阅读进度指示器（用于桌面书桌开卷台）。 */
export function ReadingProgressRing({
  accentColor,
  progress,
  size = 44,
  strokeWidth = 3.5,
  textColor,
  trackColor,
}: {
  progress: number;
  size?: number;
  strokeWidth?: number;
  accentColor?: string;
  trackColor?: string;
  textColor?: string;
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped);
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg height={size} viewBox={`0 0 ${size} ${size}`} width={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke={trackColor ?? colors.line}
          strokeWidth={strokeWidth}
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke={accentColor ?? colors.life}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          strokeWidth={strokeWidth}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text style={[styles.ringText, textColor ? { color: textColor } : null]}>{Math.round(clamped * 100)}%</Text>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  stageOuter: { position: 'relative' },
  stage: { position: 'relative', width: '100%' },
  shelfShadow: {
    position: 'absolute',
    left: 6,
    right: 4,
    bottom: -3,
    height: 10,
    borderRadius: 999,
    backgroundColor: getActiveColorTheme() === 'midnight' ? 'rgba(0, 0, 0, 0.52)' : 'rgba(18, 26, 22, 0.18)',
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 4px 12px rgba(0, 0, 0, 0.6)'
      : '0 4px 10px rgba(18, 26, 22, 0.22)',
  },
  pageStack: {
    position: 'absolute',
    top: 4,
    right: 1,
    bottom: 4,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: getActiveColorTheme() === 'midnight' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(18, 26, 22, 0.14)',
    backgroundColor: colors.sheet,
  },
  spine: {
    position: 'absolute',
    top: 1,
    bottom: 1,
    left: 0,
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    zIndex: 2,
  },
  front: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: getActiveColorTheme() === 'midnight' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(18, 26, 22, 0.12)',
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 10px 22px rgba(0, 0, 0, 0.54)'
      : '0 8px 18px rgba(18, 26, 22, 0.16)',
    zIndex: 3,
  },
  coverInner: { flex: 1, position: 'relative' },
  coverImage: { width: '100%', height: '100%' },
  clothArt: {
    flex: 1,
    padding: 7,
    borderWidth: 1,
  },
  clothInnerFrame: {
    flex: 1,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 2,
  },
  clothFormat: {
    fontFamily: typography.mono,
    fontSize: 8,
    letterSpacing: 1.2,
    opacity: 0.72,
  },
  clothSeal: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  clothStamp: {
    fontFamily: typography.display,
    fontSize: 21,
    fontWeight: '600',
  },
  clothStampCompact: { fontSize: 16 },
  clothFoot: { width: '100%', alignItems: 'center', gap: 4 },
  clothRule: { width: '52%', height: 1, opacity: 0.65 },
  coverSheen: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  hingeCrease: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 6,
    width: 1,
    backgroundColor: 'rgba(0,0,0,0.12)',
  },
  embeddedProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  embeddedProgressFill: {
    height: 3,
    backgroundColor: colors.life,
  },
  completedSeal: {
    position: 'absolute',
    right: 7,
    bottom: 7,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.life,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  completedSealInner: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.onLife,
  },
  statusDot: {
    position: 'absolute',
    right: 7,
    top: 7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.sun,
    borderWidth: 1.5,
    borderColor: colors.sheet,
  },
  statusDotDanger: { backgroundColor: colors.danger },
  ribbonWrap: {
    position: 'absolute',
    top: -1,
    zIndex: 5,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 4px 10px rgba(0, 0, 0, 0.56)'
      : '0 4px 8px rgba(18, 26, 22, 0.24)',
  },
  miniRoot: {
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 2px 6px rgba(0, 0, 0, 0.45)'
      : '0 2px 5px rgba(18, 26, 22, 0.12)',
  },
  miniStamp: { fontFamily: typography.display, fontSize: 15, fontWeight: '600' },
  miniSpine: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 3 },
  ledgeWrap: { marginTop: 0, marginHorizontal: -6 },
  ledgePlank: {
    height: 12,
    borderRadius: 3,
    borderTopWidth: 1,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 6px 16px rgba(0, 0, 0, 0.56)'
      : '0 6px 14px rgba(18, 26, 22, 0.12)',
  },
  ledgeShadow: {
    height: 8,
    marginHorizontal: 10,
    backgroundColor: 'transparent',
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 6px 14px rgba(0, 0, 0, 0.42)'
      : '0 6px 12px rgba(18, 26, 22, 0.08)',
  },
  ringText: {
    position: 'absolute',
    color: getActiveColorTheme() === 'midnight' ? colors.ink : colors.lifeDeep,
    fontFamily: typography.mono,
    fontSize: 10,
    fontWeight: '700',
  },
}));
