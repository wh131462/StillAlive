import { useId, useMemo } from 'react';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Polyline,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { classifyFileTypeVisual, type FileVisualCategory } from '../core/file-type-visual';

interface FileTypeIconProps {
  fileName?: string | null;
  mimeType?: string | null;
  size?: number;
}

export function FileTypeIcon({ fileName, mimeType, size = 42 }: FileTypeIconProps) {
  const rawId = useId();
  const gradId = useMemo(() => `sa_ft_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId]);
  const visual = useMemo(() => classifyFileTypeVisual(fileName, mimeType), [fileName, mimeType]);
  const badgeFontSize = visual.badge.length >= 4 ? 7.6 : visual.badge.length === 3 ? 8.6 : 9.2;

  return (
    <Svg accessibilityLabel={visual.badge} height={size} viewBox="0 0 48 48" width={size}>
      <Defs>
        <LinearGradient id={gradId} x1="0" x2="1" y1="0" y2="1">
          <Stop offset="0" stopColor={visual.primary} />
          <Stop offset="1" stopColor={visual.primaryDeep} />
        </LinearGradient>
      </Defs>

      {/* Soft paper sheet with folded top-right corner */}
      <Path
        d="M11 4 H30 L40 14 V40 A4 4 0 0 1 36 44 H11 A4 4 0 0 1 7 40 V8 A4 4 0 0 1 11 4 Z"
        fill={visual.surface}
        stroke={visual.fold}
        strokeWidth="1.4"
      />
      <Path
        d="M30 4 V11 A3 3 0 0 0 33 14 H40 Z"
        fill={visual.fold}
      />

      {/* Subtle top-left accent dot for craft consistency */}
      <Circle cx="12.5" cy="9.5" fill={visual.primary} opacity="0.28" r="1.4" />

      {/* Category-specific vector emblem */}
      <CategoryEmblem category={visual.category} deep={visual.primaryDeep} primary={visual.primary} />

      {/* Vibrant gradient format ribbon */}
      <Rect fill={`url(#${gradId})`} height="12.5" rx="4.2" width="30" x="9" y="28.5" />
      <SvgText
        fill={visual.badgeText}
        fontFamily="sans-serif"
        fontSize={badgeFontSize}
        fontWeight="700"
        letterSpacing="0.4"
        textAnchor="middle"
        x="24"
        y="37.6"
      >
        {visual.badge}
      </SvgText>
    </Svg>
  );
}

function CategoryEmblem({
  category,
  primary,
  deep,
}: {
  category: FileVisualCategory;
  primary: string;
  deep: string;
}) {
  switch (category) {
    case 'pdf':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
          <Path d="M16 23.5 C19.5 23.5, 22.8 11.8, 21.5 11.8 C20.1 11.8, 20.5 18.8, 25.8 20.8 C29.5 22.1, 32.5 21.5, 32 19.6 C31.4 17.6, 20 19.6, 16 23.5 Z" />
        </G>
      );
    case 'word':
      return (
        <G strokeLinecap="round">
          <Line stroke={primary} strokeWidth="2.2" x1="14" x2="22" y1="14" y2="14" />
          <Line stroke={deep} strokeOpacity="0.6" strokeWidth="1.8" x1="14" x2="32" y1="18.6" y2="18.6" />
          <Line stroke={deep} strokeOpacity="0.45" strokeWidth="1.8" x1="14" x2="28.5" y1="22.8" y2="22.8" />
        </G>
      );
    case 'excel':
      return (
        <G fill="none" stroke={primary} strokeWidth="1.5">
          <Rect height="11.5" rx="1.8" width="18" x="14.5" y="12.5" />
          <Line strokeWidth="1.4" x1="14.5" x2="32.5" y1="16.8" y2="16.8" />
          <Line strokeWidth="1.4" x1="14.5" x2="32.5" y1="20.4" y2="20.4" />
          <Line strokeWidth="1.4" x1="21.5" x2="21.5" y1="12.5" y2="24" />
        </G>
      );
    case 'ppt':
      return (
        <G>
          <Rect fill="none" height="11" rx="1.8" stroke={primary} strokeWidth="1.6" width="18" x="14.5" y="12.5" />
          <Rect fill={primary} height="4.5" rx="0.8" width="3" x="17.5" y="17" />
          <Rect fill={deep} height="6.8" rx="0.8" width="3" x="22" y="14.7" />
          <Rect fill={primary} height="3.2" opacity="0.72" rx="0.8" width="3" x="26.5" y="18.3" />
        </G>
      );
    case 'image':
      return (
        <G>
          <Rect fill="none" height="11.5" rx="2" stroke={primary} strokeWidth="1.5" width="18.5" x="14.2" y="12.5" />
          <Circle cx="19.5" cy="16.3" fill={primary} r="1.7" />
          <Path d="M15.4 23 L20.2 18.6 L23.5 21.3 L26.9 17.6 L31.6 23 Z" fill={primary} opacity="0.82" />
        </G>
      );
    case 'video':
      return (
        <G>
          <Rect fill="none" height="11.8" rx="2.4" stroke={primary} strokeWidth="1.6" width="19" x="14" y="12.3" />
          <Path d="M21.4 15.1 L27.3 18.2 L21.4 21.3 Z" fill={primary} />
        </G>
      );
    case 'audio':
      return (
        <G strokeLinecap="round">
          <Line stroke={primary} strokeWidth="2.3" x1="16" x2="16" y1="17" y2="20.5" />
          <Line stroke={deep} strokeWidth="2.3" x1="20" x2="20" y1="13.5" y2="23.5" />
          <Line stroke={primary} strokeWidth="2.3" x1="24" x2="24" y1="11.8" y2="24.5" />
          <Line stroke={deep} strokeWidth="2.3" x1="28" x2="28" y1="15" y2="22" />
          <Line stroke={primary} strokeWidth="2.3" x1="32" x2="32" y1="17.5" y2="20" />
        </G>
      );
    case 'markdown':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9">
          <Polyline points="14.5,22.8 14.5,14.2 18.2,18.4 21.9,14.2 21.9,22.8" />
          <Line x1="29" x2="29" y1="13.8" y2="22.4" />
          <Polyline points="26,19.4 29,22.6 32,19.4" />
        </G>
      );
    case 'html':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9">
          <Polyline points="18.6,14.2 14.2,18.2 18.6,22.2" />
          <Line stroke={deep} x1="25.2" x2="22.4" y1="13.5" y2="23" />
          <Polyline points="29,14.2 33.4,18.2 29,22.2" />
        </G>
      );
    case 'json':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9">
          <Path d="M19.5 13 C16.8 13, 17 15.8, 16.5 17 C16 18, 14.8 18.2, 14.8 18.2 C14.8 18.2, 16 18.4, 16.5 19.4 C17 20.6, 16.8 23.4, 19.5 23.4" />
          <Path d="M28.5 13 C31.2 13, 31 15.8, 31.5 17 C32 18, 33.2 18.2, 33.2 18.2 C33.2 18.2, 32 18.4, 31.5 19.4 C31 20.6, 31.2 23.4, 28.5 23.4" />
          <Circle cx="24" cy="18.2" fill={deep} r="1.4" stroke="none" />
        </G>
      );
    case 'code':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.1">
          <Polyline points="15.5,14.4 20.2,18.2 15.5,22" />
          <Line stroke={deep} x1="23.5" x2="31.5" y1="22.2" y2="22.2" />
        </G>
      );
    case 'archive':
      return (
        <G>
          <Rect fill="none" height="12.5" rx="2" stroke={primary} strokeWidth="1.5" width="7.2" x="20.4" y="12" />
          <Line stroke={deep} strokeWidth="1.6" x1="22" x2="24" y1="14.6" y2="14.6" />
          <Line stroke={deep} strokeWidth="1.6" x1="24" x2="26" y1="17.2" y2="17.2" />
          <Line stroke={deep} strokeWidth="1.6" x1="22" x2="24" y1="19.8" y2="19.8" />
          <Line stroke={deep} strokeWidth="1.6" x1="24" x2="26" y1="22.4" y2="22.4" />
        </G>
      );
    case 'book':
      return (
        <G fill="none" stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6">
          <Path d="M24 14.5 C21.8 13, 17.8 13, 14.5 14.2 V23.4 C17.8 22.3, 21.8 22.3, 24 23.8" />
          <Path d="M24 14.5 C26.2 13, 30.2 13, 33.5 14.2 V23.4 C30.2 22.3, 26.2 22.3, 24 23.8" />
          <Line stroke={deep} x1="24" x2="24" y1="14.5" y2="23.8" />
        </G>
      );
    case 'backup':
      return (
        <G>
          <Path
            d="M24 11.8 L30.8 14.2 V18.8 C30.8 21.8, 27.9 23.9, 24 25 C20.1 23.9, 17.2 21.8, 17.2 18.8 V14.2 Z"
            fill={primary}
            opacity="0.16"
            stroke={primary}
            strokeLinejoin="round"
            strokeWidth="1.6"
          />
          <Polyline
            fill="none"
            points="20.8,18.4 23.1,20.7 27.5,16.2"
            stroke={deep}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </G>
      );
    case 'text':
      return (
        <G strokeLinecap="round">
          <Line stroke={primary} strokeWidth="1.9" x1="14.5" x2="31.5" y1="14.2" y2="14.2" />
          <Line stroke={deep} strokeOpacity="0.6" strokeWidth="1.8" x1="14.5" x2="31.5" y1="18.6" y2="18.6" />
          <Line stroke={deep} strokeOpacity="0.45" strokeWidth="1.8" x1="14.5" x2="25" y1="22.8" y2="22.8" />
        </G>
      );
    default:
      return (
        <G>
          <Circle cx="18" cy="18.4" fill={primary} r="1.8" />
          <Circle cx="24" cy="18.4" fill={deep} opacity="0.72" r="1.8" />
          <Circle cx="30" cy="18.4" fill={primary} opacity="0.46" r="1.8" />
        </G>
      );
  }
}
