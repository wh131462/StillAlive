export type ColorThemeId = 'moss' | 'sand' | 'midnight';

export interface ColorTokens {
  paper: string;
  sheet: string;
  sheetSubtle: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  line: string;
  lineSoft: string;
  life: string;
  lifeDeep: string;
  lifeLight: string;
  lifeLine: string;
  sun: string;
  sunInk: string;
  sunLight: string;
  onLife: string;
  onLifeMuted: string;
  onLifeLine: string;
  danger: string;
  dangerLight: string;
  dangerLine: string;
  backdrop: string;
  backdropStrong: string;
  overlay: string;
  toolbar: string;
  codeBackground: string;
  codeForeground: string;
  controlDisabled: string;
  avatarTones: readonly AvatarTone[];
}

export interface AvatarTone {
  background: string;
  accent: string;
  ink: string;
}

export const colorThemes: Record<ColorThemeId, ColorTokens> = {
  moss: {
    paper: '#F3F2EC', sheet: '#FAF9F5', sheetSubtle: '#ECECE4', ink: '#1D2420', inkSoft: '#5F6963', inkFaint: '#8F9892',
    line: '#E4E3DA', lineSoft: '#EAE9E1',
    life: '#1E5C45', lifeDeep: '#174936', lifeLight: '#E1EEE6', lifeLine: '#C3DACB',
    sun: '#D4A84F', sunInk: '#7A5A18', sunLight: '#F1E8CA', onLife: '#FAF9F5', onLifeMuted: 'rgba(250, 249, 245, 0.78)', onLifeLine: 'rgba(250, 249, 245, 0.24)',
    danger: '#A84A3F', dangerLight: '#F6E6E2', dangerLine: '#DFBDB7',
    backdrop: 'rgba(29, 36, 32, 0.28)', backdropStrong: 'rgba(29, 36, 32, 0.44)', overlay: 'rgba(29, 36, 32, 0.48)',
    toolbar: '#FAF9F5', codeBackground: '#242B27', codeForeground: '#F3F2EC',
    controlDisabled: '#C8D3CC',
    avatarTones: [
      { background: '#5B7669', accent: '#DCE8E0', ink: '#FAF9F5' },
      { background: '#836C5F', accent: '#EFE2D8', ink: '#FAF9F5' },
      { background: '#627186', accent: '#DCE3EE', ink: '#FAF9F5' },
      { background: '#836973', accent: '#ECE0E4', ink: '#FAF9F5' },
      { background: '#5B7576', accent: '#D6E7E6', ink: '#FAF9F5' },
      { background: '#847250', accent: '#F0E4CE', ink: '#FAF9F5' },
    ],
  },
  sand: {
    paper: '#F3EDE2', sheet: '#FBF7F0', sheetSubtle: '#ECE4D8', ink: '#2E261F', inkSoft: '#635649', inkFaint: '#928577',
    line: '#E4DACD', lineSoft: '#ECE4D8',
    life: '#9A5A3A', lifeDeep: '#7D472E', lifeLight: '#EFE0D3', lifeLine: '#D7BCA7',
    sun: '#C58B2B', sunInk: '#6F4E14', sunLight: '#F2E2B9', onLife: '#FBF7F0', onLifeMuted: 'rgba(251, 247, 240, 0.78)', onLifeLine: 'rgba(251, 247, 240, 0.24)',
    danger: '#A84A3F', dangerLight: '#F6E1DB', dangerLine: '#DFB6AC',
    backdrop: 'rgba(46, 38, 31, 0.28)', backdropStrong: 'rgba(46, 38, 31, 0.44)', overlay: 'rgba(46, 38, 31, 0.5)',
    toolbar: '#FBF7F0', codeBackground: '#332A23', codeForeground: '#FBF7F0',
    controlDisabled: '#D8CCC0',
    avatarTones: [
      { background: '#826957', accent: '#ECE0D3', ink: '#FBF7F0' },
      { background: '#6F7563', accent: '#E3E5DC', ink: '#FBF7F0' },
      { background: '#82665F', accent: '#E8DDD8', ink: '#FBF7F0' },
      { background: '#80704B', accent: '#EFE6D0', ink: '#FBF7F0' },
      { background: '#656B7D', accent: '#E0E2E9', ink: '#FBF7F0' },
      { background: '#786776', accent: '#E7DEE6', ink: '#FBF7F0' },
    ],
  },
  midnight: {
    paper: '#111713', sheet: '#1A211C', sheetSubtle: '#232C25', ink: '#F0F2EB', inkSoft: '#B9C3B9', inkFaint: '#919E93',
    line: '#2E3931', lineSoft: '#252F28',
    life: '#78C99A', lifeDeep: '#5EB081', lifeLight: '#22352A', lifeLine: '#355442',
    sun: '#E0B95E', sunInk: '#E0B95E', sunLight: '#3D3521', onLife: '#102019', onLifeMuted: 'rgba(16, 32, 25, 0.72)', onLifeLine: 'rgba(16, 32, 25, 0.22)',
    danger: '#E0877C', dangerLight: '#3B2523', dangerLine: '#5E3834',
    backdrop: 'rgba(0, 0, 0, 0.48)', backdropStrong: 'rgba(0, 0, 0, 0.66)', overlay: 'rgba(0, 0, 0, 0.58)',
    toolbar: '#222A24', codeBackground: '#090D0A', codeForeground: '#E7ECE5',
    controlDisabled: '#344038',
    avatarTones: [
      { background: '#63726A', accent: '#949F97', ink: '#102019' },
      { background: '#746961', accent: '#9F9991', ink: '#102019' },
      { background: '#626D77', accent: '#949CA0', ink: '#102019' },
      { background: '#74666B', accent: '#9F9798', ink: '#102019' },
      { background: '#5E7271', accent: '#919F9C', ink: '#102019' },
      { background: '#736E59', accent: '#9F9C8C', ink: '#102019' },
    ],
  },
};

let activeColorTheme: ColorThemeId = 'moss';

export function getActiveColorTheme(): ColorThemeId { return activeColorTheme; }
export function setActiveColorTheme(theme: ColorThemeId): void { activeColorTheme = theme; }

export const colors = new Proxy({} as ColorTokens, {
  get: (_target, property: keyof ColorTokens) => colorThemes[activeColorTheme][property],
});

export const spacing = { xs: 4, sm: 8, md: 12, lg: 20, xl: 28, xxl: 40 } as const;
export const radius = { sm: 4, md: 12, lg: 14, xl: 24 } as const;
export const typography = {
  display: 'serif',
  body: 'sans-serif',
  mono: 'monospace',
  size: {
    meta: 11,
    caption: 12,
    label: 13,
    body: 14.5,
    bodyLarge: 16,
    title: 20,
    display: 36,
  },
} as const;
