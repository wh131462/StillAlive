import { StyleSheet } from 'react-native';
import type { TextStyle } from 'react-native';
import { colorThemes, colors, getActiveColorTheme, setActiveColorTheme, typography } from '@still-alive/tokens';
import type { ColorThemeId, ColorTokens } from '@still-alive/tokens';
import type { AppThemeId, NameStyleId } from '@still-alive/types';

export interface EditorTheme {
  colorScheme: 'light' | 'dark';
  paper: string;
  sheet: string;
  sheetSubtle: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  line: string;
  life: string;
  lifeDeep: string;
  lifeLight: string;
  lifeLine: string;
  sun: string;
  onLife: string;
  danger: string;
  dangerLight: string;
  dangerLine: string;
  overlay: string;
  codeBackground: string;
  codeForeground: string;
}

export const TABULAR_NUMS: TextStyle = { fontVariant: ['tabular-nums'] };

export const HERO_BOOK_RADIUS = {
  borderTopLeftRadius: 4,
  borderBottomRightRadius: 4,
  borderTopRightRadius: 24,
  borderBottomLeftRadius: 24,
} as const;

export function withAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!hex) return color;
  const value = hex[1].length === 3 ? hex[1].split('').map((part) => part + part).join('') : hex[1];
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export const FLOATING_SHADOW = {
  boxShadow: `0px 4px 16px ${withAlpha('#1D2420', 0.06)}`,
  elevation: 3,
} as const;

export const DARK_FLOATING_SHADOW = {
  boxShadow: `0px 6px 16px ${withAlpha('#000000', 0.34)}`,
  elevation: 6,
} as const;

/** Theme-aware floating shadow helper for use inside `createThemedStyles`. */
export function floatingShadow() {
  return getActiveColorTheme() === 'midnight' ? DARK_FLOATING_SHADOW : FLOATING_SHADOW;
}

export const PRESS_ROW = { opacity: 0.72 } as const;
export const PRESS_BUTTON = { opacity: 0.84, transform: [{ scale: 0.98 }] } as const;

export interface AvatarToneStyle {
  backgroundColor: string;
  accentColor: string;
  color: string;
  /** Angle of the rim mark in 22.5° steps. */
  markAngle: number;
}

/** Deterministic Morandi avatar tone and rim mark angle for a stable seed string (use person ids). */
export function avatarTone(seed: string): AvatarToneStyle {
  const tones = colors.avatarTones;
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  const tone = tones[hash % tones.length];
  return {
    backgroundColor: tone.background,
    accentColor: tone.accent,
    color: tone.ink,
    markAngle: ((hash ^ 0x9e3779b9) >>> 0) % 16,
  };
}

export const THEME_OPTIONS: ReadonlyArray<{ id: AppThemeId; label: string; colors: ColorTokens }> = [
  { id: 'moss', label: '苔绿', colors: colorThemes.moss },
  { id: 'sand', label: '暖砂', colors: colorThemes.sand },
  { id: 'midnight', label: '夜墨', colors: colorThemes.midnight },
];

export const NAME_STYLE_OPTIONS: ReadonlyArray<{ id: NameStyleId; label: string }> = [
  { id: 'fresh', label: '清简' },
  { id: 'journal', label: '手记' },
  { id: 'sunlit', label: '暖光' },
  { id: 'colorful', label: '彩字' },
  { id: 'iridescent', label: '炫彩' },
  { id: 'quiet', label: '留白' },
  { id: 'mono', label: '标注' },
  { id: 'ember', label: '余温' },
  { id: 'brush', label: '墨迹' },
  { id: 'poem', label: '诗笺' },
  { id: 'petal', label: '花笺' },
  { id: 'neon', label: '霓虹' },
];

export function applyColorTheme(theme: AppThemeId): void {
  setActiveColorTheme(theme);
}

export function createThemedStyles<T extends StyleSheet.NamedStyles<T>>(factory: () => T): T {
  const cache = new Map<ColorThemeId, T>();
  return new Proxy({} as T, {
    get: (_target, property: string | symbol) => {
      const theme = getActiveColorTheme();
      let themed = cache.get(theme);
      if (!themed) {
        themed = StyleSheet.create(factory());
        cache.set(theme, themed);
      }
      return themed[property as keyof T];
    },
  });
}

export function nameTextStyle(style: NameStyleId): TextStyle {
  if (style === 'journal') return { color: colors.inkSoft, fontFamily: typography.display, fontStyle: 'italic', fontWeight: '600', letterSpacing: 0.25 };
  if (style === 'sunlit') return { color: colors.sunInk, fontFamily: typography.body, fontWeight: '800', letterSpacing: 0.65 };
  if (style === 'colorful') return { color: colors.life, fontFamily: typography.body, fontWeight: '800', letterSpacing: 0.5 };
  if (style === 'iridescent') return { color: colors.life, fontFamily: typography.body, fontWeight: '800', letterSpacing: 0.6 };
  if (style === 'quiet') return { color: colors.inkSoft, fontFamily: typography.body, fontWeight: '500', letterSpacing: 0.35 };
  if (style === 'mono') return { color: colors.lifeDeep, fontFamily: typography.mono, fontWeight: '700', letterSpacing: 0.85 };
  if (style === 'ember') return { color: colors.danger, fontFamily: typography.body, fontWeight: '800', letterSpacing: 0.4 };
  if (style === 'brush') return { color: colors.ink, fontFamily: typography.display, fontStyle: 'italic', fontWeight: '700', letterSpacing: 0.9, textShadowColor: colors.line, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 0 };
  if (style === 'poem') return { color: colors.inkSoft, fontFamily: typography.display, fontWeight: '600', letterSpacing: 1.3 };
  if (style === 'petal') return { color: colors.life, fontFamily: typography.display, fontWeight: '700', letterSpacing: 0.45 };
  if (style === 'neon') return { color: colors.life, fontFamily: typography.body, fontWeight: '900', letterSpacing: 0.8, textShadowColor: colors.lifeLine, textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7 };
  return { color: colors.life, fontFamily: typography.body, fontWeight: '700' };
}

export function editorTheme(): EditorTheme {
  return {
    colorScheme: getActiveColorTheme() === 'midnight' ? 'dark' : 'light',
    paper: colors.paper,
    sheet: colors.sheet,
    sheetSubtle: colors.sheetSubtle,
    ink: colors.ink,
    inkSoft: colors.inkSoft,
    inkFaint: colors.inkFaint,
    line: colors.line,
    life: colors.life,
    lifeDeep: colors.lifeDeep,
    lifeLight: colors.lifeLight,
    lifeLine: colors.lifeLine,
    sun: colors.sun,
    onLife: colors.onLife,
    danger: colors.danger,
    dangerLight: colors.dangerLight,
    dangerLine: colors.dangerLine,
    overlay: colors.overlay,
    codeBackground: colors.codeBackground,
    codeForeground: colors.codeForeground,
  };
}
