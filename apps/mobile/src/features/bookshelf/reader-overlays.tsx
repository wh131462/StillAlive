import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { Animated, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';
import type { Book, BookExcerpt, Media, Post, ReaderTheme, ReaderTocItem, ReadingNoteSource, ReadingPreferences } from '@still-alive/types';
import { colors, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import type { BookLocator, ReaderAnchor, ReaderSearchMatch, ReaderSelection } from './book-reader';
import { applyPageTurnMode, effectivePageTurnMode, pageFromBookLocation } from './book-reader';
import { BookMiniCover, ReadingProgressRing } from './book-visuals';

export type ReaderLeftDrawerTab = 'toc' | 'search';
export type ReaderRightDrawerTab = 'excerpts' | 'notes' | 'display';

export interface ReaderPalette {
  background: string;
  desk: string;
  chrome: string;
  surface: string;
  line: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  highlightFill: string;
  highlightOpacity: string;
  highlightBlend: string;
  isNight: boolean;
}

export const READER_THEMES: Array<{ id: ReaderTheme; label: string; swatch: string; ink: string; line: string; accent: string }> = [
  { id: 'paper', label: '纸白', swatch: '#F8F7F2', ink: '#242824', line: 'rgba(36,40,36,0.18)', accent: '#2F6B4D' },
  { id: 'warm', label: '暖黄', swatch: '#EFE4CB', ink: '#3D372C', line: 'rgba(64,58,48,0.2)', accent: '#55705F' },
  { id: 'green', label: '护眼', swatch: '#E8F0DE', ink: '#28362A', line: 'rgba(41,55,43,0.18)', accent: '#4C7256' },
  { id: 'night', label: '夜间', swatch: '#141815', ink: '#E9ECE6', line: 'rgba(233,236,230,0.22)', accent: '#86AF90' },
];

export const FROSTED_CHROME_STYLE = Platform.OS === 'web'
  ? ({ backdropFilter: 'blur(20px) saturate(140%)', WebkitBackdropFilter: 'blur(20px) saturate(140%)' } as unknown as ViewStyle)
  : undefined;

export function readerPalette(theme: ReaderTheme): ReaderPalette {
  if (theme === 'night') {
    return {
      background: '#141815',
      desk: '#0D100E',
      chrome: '#1C221E',
      surface: '#232A25',
      line: 'rgba(233, 236, 230, 0.13)',
      text: '#E9ECE6',
      muted: '#9AA49B',
      accent: '#86AF90',
      accentSoft: '#29382D',
      highlightFill: '#86AF90',
      highlightOpacity: '0.36',
      highlightBlend: 'screen',
      isNight: true,
    };
  }
  if (theme === 'warm') {
    return {
      background: '#EFE4CB',
      desk: '#E3D5B6',
      chrome: '#F8F0DF',
      surface: '#EAE0C7',
      line: 'rgba(64, 58, 48, 0.14)',
      text: '#3D372C',
      muted: '#756A58',
      accent: '#55705F',
      accentSoft: '#DCE7D8',
      highlightFill: '#D4B05E',
      highlightOpacity: '0.34',
      highlightBlend: 'multiply',
      isNight: false,
    };
  }
  if (theme === 'green') {
    return {
      background: '#E8F0DE',
      desk: '#DAE5CE',
      chrome: '#F1F7EA',
      surface: '#DEE8D3',
      line: 'rgba(41, 55, 43, 0.13)',
      text: '#28362A',
      muted: '#5F6B60',
      accent: '#4C7256',
      accentSoft: '#D1E4D2',
      highlightFill: '#98BE83',
      highlightOpacity: '0.34',
      highlightBlend: 'multiply',
      isNight: false,
    };
  }
  return {
    background: '#F8F7F2',
    desk: '#EBEAE3',
    chrome: '#FFFFFF',
    surface: '#F1F0EA',
    line: 'rgba(36, 40, 36, 0.11)',
    text: '#242824',
    muted: '#666C63',
    accent: '#2F6B4D',
    accentSoft: '#DCE8DF',
    highlightFill: '#E5CE73',
    highlightOpacity: '0.36',
    highlightBlend: 'multiply',
    isNight: false,
  };
}

function darkSafeShadow(isNight: boolean, level: 'sm' | 'md' | 'lg' = 'md'): ViewStyle {
  if (Platform.OS !== 'web') {
    return { elevation: level === 'lg' ? 10 : level === 'md' ? 6 : 3 };
  }
  if (isNight) {
    if (level === 'lg') return { boxShadow: '0 22px 54px rgba(0, 0, 0, 0.62)' } as unknown as ViewStyle;
    if (level === 'sm') return { boxShadow: '0 8px 20px rgba(0, 0, 0, 0.44)' } as unknown as ViewStyle;
    return { boxShadow: '0 14px 36px rgba(0, 0, 0, 0.54)' } as unknown as ViewStyle;
  }
  if (level === 'lg') return { boxShadow: '0 20px 52px rgba(18, 26, 22, 0.16)' } as unknown as ViewStyle;
  if (level === 'sm') return { boxShadow: '0 8px 20px rgba(18, 26, 22, 0.1)' } as unknown as ViewStyle;
  return { boxShadow: '0 14px 34px rgba(18, 26, 22, 0.13)' } as unknown as ViewStyle;
}

export function pdfPageFromTocHref(href: string): number | null {
  const page = Number(href.match(/^pdf:(\d+)$/)?.[1]);
  return Number.isInteger(page) && page > 0 ? page : null;
}

export function formatExcerptLocation(excerpt: BookExcerpt): string {
  if (excerpt.locationType === 'pdf-page') return `第 ${pageFromBookLocation(excerpt.location)} 页 · ${excerpt.sourceKind === 'selection' ? '选区' : '手动'}`;
  if (excerpt.locationType === 'epub-cfi' || excerpt.locationType === 'reflow-cfi') return excerpt.chapterTitle || '正文选区';
  return excerpt.chapterTitle || '手动摘抄';
}

export function formatExcerptDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function notePreview(markdown: string): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || '空笔记';
}

function clampPopoverPosition(
  anchor: ReaderAnchor | null | undefined,
  boxWidth: number,
  boxHeight: number,
  windowWidth: number,
  windowHeight: number,
  topSafe: number,
): { left: number; top: number } {
  const pad = 16;
  if (!anchor) {
    return {
      left: Math.max(pad, Math.round((windowWidth - boxWidth) / 2)),
      top: Math.max(topSafe + 16, Math.round((windowHeight - boxHeight) / 2 - 20)),
    };
  }
  const left = Math.max(pad, Math.min(windowWidth - boxWidth - pad, Math.round(anchor.x - boxWidth / 2)));
  const preferAbove = anchor.y - boxHeight - 12;
  const top = preferAbove >= topSafe + 12
    ? Math.round(preferAbove)
    : Math.max(topSafe + 12, Math.min(windowHeight - boxHeight - pad, Math.round(anchor.bottom + 12)));
  return { left, top };
}

export function ReaderSelectionPopover({
  onCopy,
  onDismiss,
  onSave,
  onWrite,
  palette,
  selection,
  topSafe,
}: {
  selection: ReaderSelection;
  palette: ReaderPalette;
  topSafe: number;
  onSave(note: string | null): void;
  onCopy(): void;
  onWrite(): void;
  onDismiss(): void;
}) {
  const window = useWindowDimensions();
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    setNoteOpen(false);
    setNoteDraft('');
  }, [selection.text, selection.locator]);

  const width = noteOpen ? 316 : 302;
  const height = noteOpen ? 156 : 44;
  const pos = clampPopoverPosition(selection.anchor, width, height, window.width, window.height, topSafe);

  return (
    <View
      testID="reader-selection-popover"
      style={[
        styles.popoverCard,
        FROSTED_CHROME_STYLE,
        darkSafeShadow(palette.isNight, 'lg'),
        {
          left: pos.left,
          top: pos.top,
          width,
          borderColor: palette.line,
          backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.94 : 0.96),
        },
      ]}
    >
      <View style={styles.popoverActionBar}>
        <PopoverActionButton
          accessibilityLabel="高亮摘抄"
          icon={{ android: 'border_color', ios: 'highlighter', web: 'border_color' }}
          label="高亮摘抄"
          onPress={() => onSave(null)}
          palette={palette}
          primary
        />
        <PopoverDivider palette={palette} />
        <PopoverActionButton
          accessibilityLabel="添加批注"
          active={noteOpen}
          icon={{ android: 'comment', ios: 'text.bubble', web: 'comment' }}
          label="批注"
          onPress={() => setNoteOpen((open) => !open)}
          palette={palette}
        />
        <PopoverActionButton
          accessibilityLabel="复制选中文字"
          icon={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }}
          label="复制"
          onPress={onCopy}
          palette={palette}
        />
        <PopoverActionButton
          accessibilityLabel="引用写观后感"
          icon={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }}
          label="观后感"
          onPress={onWrite}
          palette={palette}
        />
      </View>
      {noteOpen ? (
        <View style={[styles.popoverNoteBox, { borderTopColor: palette.line }]}>
          <TextInput
            autoFocus
            maxLength={4000}
            multiline
            onChangeText={setNoteDraft}
            onKeyPress={(event) => {
              const native = event.nativeEvent as { key?: string; shiftKey?: boolean };
              if (Platform.OS === 'web' && native.key === 'Enter' && !native.shiftKey) {
                event.preventDefault?.();
                onSave(noteDraft.trim() || null);
              }
            }}
            placeholder="写下此刻的想法…"
            placeholderTextColor={palette.muted}
            style={[styles.popoverNoteInput, { backgroundColor: palette.background, borderColor: palette.line, color: palette.text }]}
            textAlignVertical="top"
            value={noteDraft}
          />
          <View style={styles.popoverNoteFooter}>
            <Pressable accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [styles.popoverMiniBtn, pressed && styles.pressed]}>
              <Text style={[styles.popoverMiniBtnText, { color: palette.muted }]}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => onSave(noteDraft.trim() || null)}
              style={({ pressed }) => [styles.popoverSaveBtn, { backgroundColor: palette.accent }, pressed && styles.pressed]}
            >
              <Text style={[styles.popoverSaveBtnText, { color: palette.isNight ? '#111612' : '#FFFFFF' }]}>保存高亮与批注</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function ReaderHighlightPopover({
  anchor,
  excerpt,
  onClose,
  onCopy,
  onDelete,
  onUpdateNote,
  onWrite,
  palette,
  topSafe,
}: {
  excerpt: BookExcerpt;
  anchor: ReaderAnchor | null;
  palette: ReaderPalette;
  topSafe: number;
  onUpdateNote(excerpt: BookExcerpt, note: string | null): void;
  onCopy(excerpt: BookExcerpt): void;
  onWrite(excerptId: string): void;
  onDelete(excerptId: string): void;
  onClose(): void;
}) {
  const window = useWindowDimensions();
  const [editing, setEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState(excerpt.note ?? '');

  useEffect(() => {
    setEditing(false);
    setNoteDraft(excerpt.note ?? '');
  }, [excerpt.id, excerpt.note]);

  const width = 320;
  const estHeight = editing ? 248 : excerpt.note ? 196 : 148;
  const pos = clampPopoverPosition(anchor, width, estHeight, window.width, window.height, topSafe);

  const commitNote = () => {
    onUpdateNote(excerpt, noteDraft.trim() || null);
    setEditing(false);
  };

  return (
    <View
      testID="reader-highlight-popover"
      style={[
        styles.highlightPopover,
        FROSTED_CHROME_STYLE,
        darkSafeShadow(palette.isNight, 'lg'),
        {
          left: pos.left,
          top: pos.top,
          width,
          borderColor: palette.line,
          backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.95 : 0.97),
        },
      ]}
    >
      <View style={styles.highlightPopoverHeader}>
        <Text numberOfLines={1} style={[styles.highlightPopoverLocation, { color: palette.muted }]}>{formatExcerptLocation(excerpt)}</Text>
        <Pressable accessibilityLabel="关闭批注气泡" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.iconMiniClose, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={14} tintColor={palette.muted} type="hierarchical" />
        </Pressable>
      </View>
      <View style={[styles.highlightQuoteBlock, { borderLeftColor: palette.accent }]}>
        <Text numberOfLines={4} style={[styles.highlightQuoteText, { color: palette.text }]}>{excerpt.text}</Text>
      </View>
      {editing ? (
        <View style={styles.highlightEditBox}>
          <TextInput
            autoFocus
            maxLength={4000}
            multiline
            onChangeText={setNoteDraft}
            placeholder="写下你的批注…"
            placeholderTextColor={palette.muted}
            style={[styles.popoverNoteInput, { backgroundColor: palette.background, borderColor: palette.line, color: palette.text }]}
            textAlignVertical="top"
            value={noteDraft}
          />
          <View style={styles.popoverNoteFooter}>
            <Pressable accessibilityRole="button" onPress={() => { setNoteDraft(excerpt.note ?? ''); setEditing(false); }} style={({ pressed }) => [styles.popoverMiniBtn, pressed && styles.pressed]}>
              <Text style={[styles.popoverMiniBtnText, { color: palette.muted }]}>取消</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={commitNote} style={({ pressed }) => [styles.popoverSaveBtn, { backgroundColor: palette.accent }, pressed && styles.pressed]}>
              <Text style={[styles.popoverSaveBtnText, { color: palette.isNight ? '#111612' : '#FFFFFF' }]}>保存</Text>
            </Pressable>
          </View>
        </View>
      ) : excerpt.note ? (
        <Pressable accessibilityRole="button" onPress={() => setEditing(true)} style={[styles.highlightNoteDisplay, { backgroundColor: withAlpha(palette.accentSoft, palette.isNight ? 0.65 : 0.6) }]}>
          <Text numberOfLines={4} style={[styles.highlightNoteText, { color: palette.text }]}>{excerpt.note}</Text>
        </Pressable>
      ) : null}
      <View style={[styles.highlightFooterBar, { borderTopColor: palette.line }]}>
        <PopoverActionButton
          accessibilityLabel={excerpt.note ? '编辑批注' : '添加批注'}
          icon={{ android: 'edit', ios: 'pencil', web: 'edit' }}
          label={excerpt.note ? '改批注' : '批注'}
          onPress={() => setEditing(true)}
          palette={palette}
        />
        <PopoverActionButton
          accessibilityLabel="复制书摘"
          icon={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }}
          label="复制"
          onPress={() => onCopy(excerpt)}
          palette={palette}
        />
        <PopoverActionButton
          accessibilityLabel="引用写观后感"
          icon={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }}
          label="观后感"
          onPress={() => onWrite(excerpt.id)}
          palette={palette}
        />
        <Pressable accessibilityLabel="删除书摘" accessibilityRole="button" onPress={() => onDelete(excerpt.id)} style={({ pressed }) => [styles.highlightDeleteBtn, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={15} tintColor={colors.danger} type="hierarchical" />
        </Pressable>
      </View>
    </View>
  );
}

function PopoverActionButton({
  accessibilityLabel,
  active = false,
  icon,
  label,
  onPress,
  palette,
  primary = false,
}: {
  accessibilityLabel: string;
  active?: boolean;
  icon: ComponentProps<typeof SymbolView>['name'];
  label: string;
  onPress(): void;
  palette: ReaderPalette;
  primary?: boolean;
}) {
  const tint = primary ? (palette.isNight ? '#111612' : '#FFFFFF') : active ? palette.accent : palette.text;
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.popoverBtn,
        primary && { backgroundColor: palette.accent, borderRadius: 9 },
        active && !primary && { backgroundColor: palette.accentSoft, borderRadius: 9 },
        pressed && styles.pressed,
      ]}
    >
      <SymbolView name={icon} size={14} tintColor={tint} type="hierarchical" />
      <Text numberOfLines={1} style={[styles.popoverBtnText, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

function PopoverDivider({ palette }: { palette: ReaderPalette }) {
  return <View style={[styles.popoverDivider, { backgroundColor: palette.line }]} />;
}

export function ReaderProgressDock({
  bookFormat,
  chapterTitle,
  controlsProgress,
  controlsVisible,
  jumpBack,
  locationLabel,
  onClearJumpBack,
  onJumpBack,
  onOpenJump,
  onOpenToc,
  onScrubCommit,
  onSetPdfZoom,
  palette,
  pdfScale,
  pdfZoomEnabled,
  progression,
  toc,
}: {
  bookFormat: Book['format'];
  chapterTitle: string;
  progression: number;
  locationLabel: string;
  toc: ReaderTocItem[];
  palette: ReaderPalette;
  controlsProgress: Animated.Value;
  controlsVisible: boolean;
  jumpBack: { locator: BookLocator; label: string } | null;
  pdfZoomEnabled: boolean;
  pdfScale: number;
  onScrubCommit(ratio: number): void;
  onOpenToc(): void;
  onOpenJump(): void;
  onSetPdfZoom(scale: number): void;
  onJumpBack(): void;
  onClearJumpBack(): void;
}) {
  const trackRef = useRef<View>(null);
  const [draggingRatio, setDraggingRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const draggingRatioRef = useRef<number | null>(null);

  const ratioFromClientX = (clientX: number): number | null => {
    const el = trackRef.current as unknown as HTMLElement | null;
    if (!el?.getBoundingClientRect) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || draggingRatio === null) return;
    const onMove = (event: MouseEvent) => {
      const next = ratioFromClientX(event.clientX);
      if (next !== null) {
        draggingRatioRef.current = next;
        setDraggingRatio(next);
      }
    };
    const onUp = () => {
      const finalRatio = draggingRatioRef.current;
      draggingRatioRef.current = null;
      setDraggingRatio(null);
      if (finalRatio !== null) onScrubCommit(finalRatio);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [draggingRatio !== null, onScrubCommit]);

  const activeRatio = draggingRatio ?? hoverRatio;
  const displayRatio = draggingRatio ?? Math.max(0, Math.min(1, progression));
  const previewChapter = activeRatio !== null ? previewChapterLabel(bookFormat, toc, activeRatio) : null;
  const totalPages = bookFormat === 'pdf' && toc.length > 0 ? Math.max(...toc.map((t) => pdfPageFromTocHref(t.href) ?? 1)) : 1;

  return (
    <Animated.View
      accessibilityElementsHidden={!controlsVisible}
      importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.dockAnchor,
        {
          opacity: controlsProgress,
          transform: [{ translateY: controlsProgress.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
          pointerEvents: 'box-none',
        },
      ]}
    >
      {jumpBack ? (
        <View
          testID="reader-jump-back"
          style={[
            styles.jumpBackPill,
            FROSTED_CHROME_STYLE,
            darkSafeShadow(palette.isNight, 'sm'),
            {
              backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.92 : 0.94),
              borderColor: palette.line,
              pointerEvents: controlsVisible ? 'auto' : 'none',
            },
          ]}
        >
          <Pressable accessibilityLabel={`返回上一位置：${jumpBack.label}`} accessibilityRole="button" onPress={onJumpBack} style={({ pressed }) => [styles.jumpBackMain, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'undo', ios: 'arrow.uturn.backward', web: 'undo' }} size={13} tintColor={palette.accent} type="hierarchical" />
            <Text numberOfLines={1} style={[styles.jumpBackText, { color: palette.text }]}>返回 · {jumpBack.label}</Text>
          </Pressable>
          <Pressable accessibilityLabel="关闭返回提示" accessibilityRole="button" onPress={onClearJumpBack} style={({ pressed }) => [styles.jumpBackClose, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={12} tintColor={palette.muted} type="hierarchical" />
          </Pressable>
        </View>
      ) : null}

      <View
        testID="desktop-reader-progress-dock"
        style={[
          styles.dockCapsule,
          FROSTED_CHROME_STYLE,
          darkSafeShadow(palette.isNight, 'md'),
          {
            backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.88 : 0.92),
            borderColor: palette.line,
            pointerEvents: controlsVisible ? 'auto' : 'none',
          },
        ]}
      >
        <Pressable accessibilityLabel="打开目录" accessibilityRole="button" onPress={onOpenToc} style={({ pressed }) => [styles.dockChapterBtn, pressed && styles.pressed]}>
          <Text numberOfLines={1} style={[styles.dockChapterText, { color: palette.muted }]}>{chapterTitle}</Text>
        </Pressable>

        <View
          ref={trackRef}
          testID="reader-progress-scrubber"
          style={styles.dockScrubberWrap}
          {...(Platform.OS === 'web'
            ? ({
                onMouseMove: (event: { clientX: number }) => {
                  const ratio = ratioFromClientX(event.clientX);
                  if (ratio !== null) setHoverRatio(ratio);
                },
                onMouseLeave: () => setHoverRatio(null),
                onMouseDown: (event: { clientX: number; preventDefault(): void }) => {
                  event.preventDefault();
                  const ratio = ratioFromClientX(event.clientX);
                  if (ratio !== null) {
                    draggingRatioRef.current = ratio;
                    setDraggingRatio(ratio);
                  }
                },
              } as object)
            : null)}
        >
          {activeRatio !== null ? (
            <View
              style={[
                styles.scrubberTooltip,
                darkSafeShadow(palette.isNight, 'sm'),
                {
                  left: `${Math.round(activeRatio * 100)}%`,
                  backgroundColor: palette.isNight ? '#28312B' : '#1E2521',
                  pointerEvents: 'none',
                },
              ]}
            >
              <Text numberOfLines={1} style={styles.scrubberTooltipText}>
                {previewChapter ? `${previewChapter} · ` : ''}{Math.round(activeRatio * 100)}%
              </Text>
            </View>
          ) : null}

          <View testID="reader-scrubber-rail" style={[styles.scrubberRail, { backgroundColor: palette.line }]}>
            {toc.length > 1 && toc.length <= 48
              ? toc.slice(1).map((item, idx) => {
                  const pos = bookFormat === 'pdf'
                    ? ((pdfPageFromTocHref(item.href) ?? 1) - 1) / Math.max(1, totalPages - 1)
                    : (idx + 1) / toc.length;
                  return (
                    <View
                      key={`${item.href}:${idx}`}
                      style={[
                        styles.scrubberTick,
                        {
                          left: `${Math.max(2, Math.min(98, pos * 100))}%`,
                          backgroundColor: withAlpha(palette.background, 0.72),
                        },
                      ]}
                    />
                  );
                })
              : null}
            <View style={[styles.scrubberFill, { width: `${Math.round(displayRatio * 100)}%`, backgroundColor: palette.accent }]} />
            <View
              style={[
                styles.scrubberThumb,
                {
                  left: `${Math.round(displayRatio * 100)}%`,
                  backgroundColor: palette.accent,
                  borderColor: palette.chrome,
                  opacity: activeRatio !== null ? 1 : 0.72,
                },
              ]}
            />
          </View>
        </View>

        <Pressable
          accessibilityLabel={bookFormat === 'pdf' ? `当前 ${locationLabel}，跳转页码` : `阅读进度 ${locationLabel}`}
          accessibilityRole="button"
          onPress={bookFormat === 'pdf' ? onOpenJump : onOpenToc}
          style={({ pressed }) => [styles.dockLocationBtn, pressed && styles.pressed]}
        >
          <Text style={[styles.dockLocationText, { color: palette.text }]}>{locationLabel}</Text>
        </Pressable>

        {pdfZoomEnabled ? (
          <View style={[styles.dockZoomCapsule, { borderLeftColor: palette.line }]}>
            <Pressable accessibilityLabel="缩小 PDF" accessibilityRole="button" onPress={() => onSetPdfZoom(pdfScale - 0.25)} style={({ pressed }) => [styles.dockZoomBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'remove', ios: 'minus', web: 'remove' }} size={13} tintColor={palette.muted} type="hierarchical" />
            </Pressable>
            <Pressable accessibilityLabel="重置 PDF 缩放" accessibilityRole="button" onPress={() => onSetPdfZoom(1)} style={({ pressed }) => [styles.dockZoomValueBtn, pressed && styles.pressed]}>
              <Text style={[styles.dockZoomText, { color: palette.text }]}>{Math.round(pdfScale * 100)}%</Text>
            </Pressable>
            <Pressable accessibilityLabel="放大 PDF" accessibilityRole="button" onPress={() => onSetPdfZoom(pdfScale + 0.25)} style={({ pressed }) => [styles.dockZoomBtn, pressed && styles.pressed]}>
              <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={13} tintColor={palette.muted} type="hierarchical" />
            </Pressable>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

function previewChapterLabel(format: Book['format'], toc: ReaderTocItem[], ratio: number): string | null {
  if (!toc.length) return null;
  if (format === 'pdf') {
    const pages = toc.map((item) => ({ item, page: pdfPageFromTocHref(item.href) ?? 1 }));
    const maxPage = Math.max(1, ...pages.map((p) => p.page));
    const estPage = Math.round(1 + ratio * (maxPage - 1));
    let found = pages[0]?.item ?? null;
    for (const p of pages) {
      if (p.page <= estPage) found = p.item;
    }
    return found?.label ?? null;
  }
  const index = Math.min(toc.length - 1, Math.max(0, Math.floor(ratio * toc.length)));
  return toc[index]?.label ?? null;
}

export function MobileProgressScrubber({
  onScrubCommit,
  palette,
  progression,
}: {
  progression: number;
  palette: ReaderPalette;
  onScrubCommit(ratio: number): void;
}) {
  const [width, setWidth] = useState(1);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const ratioRef = useRef(0);

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        const next = Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(1, width)));
        ratioRef.current = next;
        setScrubRatio(next);
      },
      onPanResponderMove: (event) => {
        const next = Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(1, width)));
        ratioRef.current = next;
        setScrubRatio(next);
      },
      onPanResponderRelease: () => {
        const final = ratioRef.current;
        setScrubRatio(null);
        onScrubCommit(final);
      },
      onPanResponderTerminate: () => setScrubRatio(null),
    }),
  ).current;

  const display = scrubRatio ?? Math.max(0, Math.min(1, progression));

  return (
    <View
      onLayout={(event) => setWidth(Math.max(1, event.nativeEvent.layout.width))}
      style={styles.mobileScrubberHit}
      {...responder.panHandlers}
    >
      <View style={[styles.mobileScrubberRail, { backgroundColor: palette.line }]}>
        <View style={[styles.mobileScrubberFill, { width: `${Math.round(display * 100)}%`, backgroundColor: palette.accent }]} />
        <View
          style={[
            styles.mobileScrubberThumb,
            {
              left: `${Math.round(display * 100)}%`,
              backgroundColor: palette.accent,
              borderColor: palette.background,
              transform: [{ scale: scrubRatio !== null ? 1.25 : 1 }],
            },
          ]}
        />
      </View>
    </View>
  );
}

export function DesktopLeftDrawer({
  currentHref,
  onClose,
  onSearchChange,
  onSelectSearchMatch,
  onSelectTab,
  onSelectToc,
  palette,
  searchQuery,
  searchResults,
  searching,
  tab,
  toc,
  tocEnabled,
  topOffset,
}: {
  tab: ReaderLeftDrawerTab;
  toc: ReaderTocItem[];
  tocEnabled: boolean;
  currentHref: string | null;
  searchQuery: string;
  searchResults: ReaderSearchMatch[];
  searching: boolean;
  palette: ReaderPalette;
  topOffset: number;
  onSelectTab(tab: ReaderLeftDrawerTab): void;
  onSelectToc(item: ReaderTocItem): void;
  onSearchChange(value: string): void;
  onSelectSearchMatch(match: ReaderSearchMatch): void;
  onClose(): void;
}) {
  const [tocQuery, setTocQuery] = useState('');
  const normalizedTocQuery = tocQuery.trim().toLocaleLowerCase();
  const filteredToc = normalizedTocQuery ? toc.filter((item) => item.label.toLocaleLowerCase().includes(normalizedTocQuery)) : toc;

  return (
    <View
      testID={tab === 'toc' ? 'desktop-reader-toc' : 'desktop-reader-search'}
      style={[
        styles.floatingDrawer,
        styles.floatingDrawerLeft,
        FROSTED_CHROME_STYLE,
        darkSafeShadow(palette.isNight, 'lg'),
        {
          top: topOffset,
          borderColor: palette.line,
          backgroundColor: withAlpha(palette.surface, palette.isNight ? 0.92 : 0.94),
        },
      ]}
    >
      <View style={[styles.drawerHeader, { borderBottomColor: palette.line }]}>
        <View style={[styles.drawerTabRail, { backgroundColor: palette.background, borderColor: palette.line }]}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'toc', disabled: !tocEnabled }}
            disabled={!tocEnabled}
            onPress={() => onSelectTab('toc')}
            style={[styles.drawerTabPill, tab === 'toc' && { backgroundColor: palette.chrome }, !tocEnabled && styles.disabled]}
          >
            <Text style={[styles.drawerTabText, { color: tab === 'toc' ? palette.accent : palette.muted }]}>目录</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'search' }}
            onPress={() => onSelectTab('search')}
            style={[styles.drawerTabPill, tab === 'search' && { backgroundColor: palette.chrome }]}
          >
            <Text style={[styles.drawerTabText, { color: tab === 'search' ? palette.accent : palette.muted }]}>搜索</Text>
          </Pressable>
        </View>
        <Pressable accessibilityLabel="关闭侧栏" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={15} tintColor={palette.muted} type="hierarchical" />
        </Pressable>
      </View>

      {tab === 'toc' ? (
        <View style={styles.drawerBody}>
          <View style={styles.drawerMetaRow}>
            <Text style={[styles.drawerMetaText, { color: palette.muted }]}>{toc.length ? `${toc.length} 节` : '无可用大纲'}</Text>
          </View>
          <View style={[styles.searchField, { borderColor: palette.line, backgroundColor: palette.background }]}>
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={13} tintColor={palette.muted} type="hierarchical" />
            <TextInput
              accessibilityLabel="筛选大纲"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setTocQuery}
              placeholder="筛选章节"
              placeholderTextColor={palette.muted}
              style={[styles.searchFieldInput, { color: palette.text }]}
              value={tocQuery}
            />
            {tocQuery ? (
              <Pressable accessibilityLabel="清除大纲筛选" accessibilityRole="button" onPress={() => setTocQuery('')} style={styles.searchClearBtn}>
                <SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={13} tintColor={palette.muted} type="hierarchical" />
              </Pressable>
            ) : null}
          </View>
          <ScrollView contentContainerStyle={styles.drawerListContent} style={styles.drawerScroll}>
            {filteredToc.map((item, index) => {
              const active = currentHref === item.href;
              const page = pdfPageFromTocHref(item.href);
              return (
                <Pressable
                  key={`${item.href}:${item.label}:${index}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelectToc(item)}
                  style={({ pressed }) => [
                    styles.tocRow,
                    {
                      paddingLeft: 8 + Math.min(item.depth, 4) * 12,
                      backgroundColor: active ? palette.accentSoft : 'transparent',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.tocMark, { backgroundColor: active ? palette.accent : 'transparent' }]} />
                  <Text numberOfLines={2} style={[styles.tocLabel, item.depth === 0 && styles.tocRootLabel, { color: active ? palette.accent : palette.text }]}>{item.label}</Text>
                  {page ? <Text style={[styles.tocPage, { color: active ? palette.accent : palette.muted }]}>{page}</Text> : null}
                </Pressable>
              );
            })}
            {filteredToc.length === 0 ? <Text style={[styles.emptyCopy, { color: palette.muted }]}>{toc.length === 0 ? '这本书没有可用大纲' : '没有匹配的章节'}</Text> : null}
          </ScrollView>
        </View>
      ) : (
        <View style={styles.drawerBody}>
          <View style={[styles.searchField, { borderColor: palette.line, backgroundColor: palette.background }]}>
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={13} tintColor={palette.muted} type="hierarchical" />
            <TextInput
              accessibilityLabel="搜索本书正文"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              onChangeText={onSearchChange}
              placeholder="搜索本书正文…"
              placeholderTextColor={palette.muted}
              returnKeyType="search"
              style={[styles.searchFieldInput, { color: palette.text }]}
              value={searchQuery}
            />
            {searchQuery ? (
              <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" onPress={() => onSearchChange('')} style={styles.searchClearBtn}>
                <SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={13} tintColor={palette.muted} type="hierarchical" />
              </Pressable>
            ) : null}
          </View>
          <View style={styles.drawerMetaRow}>
            <Text style={[styles.drawerMetaText, { color: palette.muted }]}>
              {!searchQuery.trim()
                ? '输入关键词定位正文片段'
                : searching
                  ? '正在搜索…'
                  : searchResults.length >= 80
                    ? `至少 ${searchResults.length} 处匹配`
                    : `${searchResults.length} 处匹配`}
            </Text>
          </View>
          <ScrollView contentContainerStyle={styles.drawerListContent} keyboardShouldPersistTaps="handled" style={styles.drawerScroll}>
            {searchResults.map((match) => (
              <Pressable
                key={match.id}
                accessibilityRole="button"
                onPress={() => onSelectSearchMatch(match)}
                style={({ pressed }) => [
                  styles.searchResultCard,
                  { borderColor: palette.line, backgroundColor: withAlpha(palette.background, palette.isNight ? 0.65 : 0.8) },
                  pressed && styles.pressed,
                ]}
              >
                <HighlightedSnippet palette={palette} query={searchQuery.trim()} text={match.snippet} />
                {match.chapterTitle ? (
                  <Text numberOfLines={1} style={[styles.searchResultChapter, { color: palette.muted }]}>{match.chapterTitle}</Text>
                ) : null}
              </Pressable>
            ))}
            {searchQuery.trim() && !searching && searchResults.length === 0 ? (
              <Text style={[styles.emptyCopy, { color: palette.muted }]}>没有找到匹配内容</Text>
            ) : null}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

function HighlightedSnippet({ palette, query, text }: { text: string; query: string; palette: ReaderPalette }) {
  if (!query) return <Text numberOfLines={3} style={[styles.searchResultSnippet, { color: palette.text }]}>{text}</Text>;
  const lowerText = text.toLocaleLowerCase();
  const lowerQuery = query.toLocaleLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx < 0) return <Text numberOfLines={3} style={[styles.searchResultSnippet, { color: palette.text }]}>{text}</Text>;
  return (
    <Text numberOfLines={3} style={[styles.searchResultSnippet, { color: palette.text }]}>
      {text.slice(0, idx)}
      <Text style={{ backgroundColor: withAlpha(palette.highlightFill, 0.5), color: palette.text, fontWeight: '700' }}>
        {text.slice(idx, idx + query.length)}
      </Text>
      {text.slice(idx + query.length)}
    </Text>
  );
}

export function DesktopRightDrawer({
  bookNotes,
  capabilities,
  draft,
  excerpts,
  fontsLoaded,
  manual,
  onChangeDraft,
  onClose,
  onCopyExcerpt,
  onCreateNote,
  onDeleteExcerpt,
  onLocateExcerpt,
  onOpenNote,
  onPersistPreferences,
  onSaveAsDefault,
  onSaveExcerpt,
  onSelectTab,
  onSetPdfZoom,
  onUpdateExcerptNote,
  onWriteFromExcerpt,
  palette,
  preferences,
  systemFonts,
  tab,
  topOffset,
}: {
  tab: ReaderRightDrawerTab;
  palette: ReaderPalette;
  topOffset: number;
  draft: string;
  excerpts: BookExcerpt[];
  manual: boolean;
  bookNotes: Array<{ post: Post; source: ReadingNoteSource }>;
  preferences: ReadingPreferences;
  capabilities: { reflow: boolean; fontSize: boolean; lineHeight: boolean; zoom: boolean; highlights: boolean };
  systemFonts: string[];
  fontsLoaded: boolean;
  onSelectTab(tab: ReaderRightDrawerTab): void;
  onClose(): void;
  onChangeDraft(value: string): void;
  onSaveExcerpt(): void;
  onLocateExcerpt(excerpt: BookExcerpt): void;
  onUpdateExcerptNote(excerpt: BookExcerpt, note: string | null): void;
  onCopyExcerpt(excerpt: BookExcerpt): void;
  onWriteFromExcerpt(excerptId: string): void;
  onDeleteExcerpt(excerptId: string): void;
  onCreateNote(): void;
  onOpenNote(postId: string): void;
  onPersistPreferences(next: ReadingPreferences): void;
  onSetPdfZoom(scale: number): void;
  onSaveAsDefault(): void;
}) {
  const [fontPickerOpen, setFontPickerOpen] = useState(false);
  const [fontSearch, setFontSearch] = useState('');
  const [editingExcerptId, setEditingExcerptId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');

  useEffect(() => {
    if (tab !== 'display') setFontPickerOpen(false);
  }, [tab]);

  const fontSearchValue = fontSearch.trim().toLocaleLowerCase();
  const visibleSystemFonts = fontSearchValue
    ? systemFonts.filter((name) => name.toLocaleLowerCase().includes(fontSearchValue))
    : systemFonts;
  const selectedFontLabel = preferences.fontName ?? (preferences.fontFamily === 'serif' ? '默认衬线' : '默认无衬线');
  const testId = tab === 'excerpts'
    ? 'desktop-reader-notes'
    : tab === 'notes'
      ? 'desktop-reader-notes-panel'
      : 'desktop-reader-display-drawer';

  return (
    <View
      testID={testId}
      style={[
        styles.floatingDrawer,
        styles.floatingDrawerRight,
        FROSTED_CHROME_STYLE,
        darkSafeShadow(palette.isNight, 'lg'),
        {
          top: topOffset,
          borderColor: palette.line,
          backgroundColor: withAlpha(palette.surface, palette.isNight ? 0.92 : 0.94),
        },
      ]}
    >
      <View style={[styles.drawerHeader, { borderBottomColor: palette.line }]}>
        {tab === 'display' && fontPickerOpen ? (
          <Pressable accessibilityLabel="返回显示设置" accessibilityRole="button" onPress={() => setFontPickerOpen(false)} style={({ pressed }) => [styles.drawerBackBtn, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={16} tintColor={palette.muted} type="hierarchical" />
            <Text style={[styles.drawerBackTitle, { color: palette.text }]}>选择字体</Text>
          </Pressable>
        ) : (
          <View style={[styles.drawerTabRail, { backgroundColor: palette.background, borderColor: palette.line }]}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'excerpts' }}
              onPress={() => onSelectTab('excerpts')}
              style={[styles.drawerTabPill, tab === 'excerpts' && { backgroundColor: palette.chrome }]}
            >
              <Text style={[styles.drawerTabText, { color: tab === 'excerpts' ? palette.accent : palette.muted }]}>{excerpts.length ? `书摘 ${excerpts.length}` : '书摘'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'notes' }}
              onPress={() => onSelectTab('notes')}
              style={[styles.drawerTabPill, tab === 'notes' && { backgroundColor: palette.chrome }]}
            >
              <Text style={[styles.drawerTabText, { color: tab === 'notes' ? palette.accent : palette.muted }]}>{bookNotes.length ? `笔记 ${bookNotes.length}` : '笔记'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'display' }}
              onPress={() => onSelectTab('display')}
              style={[styles.drawerTabPill, tab === 'display' && { backgroundColor: palette.chrome }]}
            >
              <Text style={[styles.drawerTabText, { color: tab === 'display' ? palette.accent : palette.muted }]}>排版</Text>
            </Pressable>
          </View>
        )}
        <Pressable accessibilityLabel={tab === 'display' ? '关闭显示设置' : '关闭侧栏'} accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={15} tintColor={palette.muted} type="hierarchical" />
        </Pressable>
      </View>

      {tab === 'excerpts' ? (
        <View style={styles.drawerBody}>
          <View style={styles.drawerMetaRow}>
            <Text style={[styles.drawerMetaText, { color: palette.muted }]}>{excerpts.length} 条书摘</Text>
            <Pressable accessibilityRole="button" onPress={onCreateNote} style={({ pressed }) => [styles.inlineHeadingAction, pressed && styles.pressed]}>
              <Text style={[styles.inlineHeadingActionText, { color: palette.accent }]}>写读书笔记</Text>
            </Pressable>
          </View>
          {!manual ? (
            <View style={[styles.selectionChip, { backgroundColor: withAlpha(palette.accent, 0.14) }]}>
              <View style={[styles.selectionChipDot, { backgroundColor: palette.accent }]} />
              <Text style={[styles.selectionChipText, { color: palette.accent }]}>{capabilities.highlights ? '已捕获选区 · 可高亮' : '已捕获选区'}</Text>
            </View>
          ) : null}
          <TextInput
            accessibilityLabel="输入摘抄内容"
            maxLength={20_000}
            multiline
            onChangeText={onChangeDraft}
            placeholder="输入摘抄内容"
            placeholderTextColor={palette.muted}
            style={[styles.manualExcerptInput, { borderColor: palette.line, backgroundColor: palette.background, color: palette.text }]}
            textAlignVertical="top"
            value={draft}
          />
          <Pressable
            accessibilityRole="button"
            disabled={!draft.trim()}
            onPress={onSaveExcerpt}
            style={({ pressed }) => [
              styles.manualSaveBtn,
              { backgroundColor: palette.accent },
              !draft.trim() && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.manualSaveBtnText, { color: palette.isNight ? '#111612' : '#FFFFFF' }]}>保存书摘</Text>
          </Pressable>
          <ScrollView contentContainerStyle={styles.drawerListContent} keyboardShouldPersistTaps="handled" style={styles.drawerScroll}>
            {excerpts.map((excerpt) => {
              const editingThis = editingExcerptId === excerpt.id;
              return (
                <View
                  key={excerpt.id}
                  style={[
                    styles.excerptCard,
                    {
                      borderColor: palette.line,
                      borderLeftColor: palette.accent,
                      backgroundColor: withAlpha(palette.background, palette.isNight ? 0.68 : 0.82),
                    },
                  ]}
                >
                  <Pressable
                    accessibilityHint="跳转到原文位置"
                    accessibilityLabel={`跳到书摘位置：${excerpt.text}`}
                    accessibilityRole="button"
                    onPress={() => onLocateExcerpt(excerpt)}
                    style={({ pressed }) => pressed && styles.pressed}
                  >
                    <Text numberOfLines={6} style={[styles.excerptQuote, { color: palette.text }]}>{excerpt.text}</Text>
                  </Pressable>
                  {editingThis ? (
                    <View style={styles.excerptNoteEdit}>
                      <TextInput
                        autoFocus
                        maxLength={4000}
                        multiline
                        onChangeText={setEditingNoteDraft}
                        placeholder="写下批注…"
                        placeholderTextColor={palette.muted}
                        style={[styles.popoverNoteInput, { backgroundColor: palette.chrome, borderColor: palette.line, color: palette.text }]}
                        textAlignVertical="top"
                        value={editingNoteDraft}
                      />
                      <View style={styles.popoverNoteFooter}>
                        <Pressable accessibilityRole="button" onPress={() => setEditingExcerptId(null)} style={({ pressed }) => [styles.popoverMiniBtn, pressed && styles.pressed]}>
                          <Text style={[styles.popoverMiniBtnText, { color: palette.muted }]}>取消</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            onUpdateExcerptNote(excerpt, editingNoteDraft.trim() || null);
                            setEditingExcerptId(null);
                          }}
                          style={({ pressed }) => [styles.popoverSaveBtn, { backgroundColor: palette.accent }, pressed && styles.pressed]}
                        >
                          <Text style={[styles.popoverSaveBtnText, { color: palette.isNight ? '#111612' : '#FFFFFF' }]}>保存</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : excerpt.note ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setEditingExcerptId(excerpt.id);
                        setEditingNoteDraft(excerpt.note ?? '');
                      }}
                      style={[styles.excerptNoteBlock, { borderLeftColor: withAlpha(palette.accent, 0.5) }]}
                    >
                      <Text numberOfLines={4} style={[styles.excerptNoteText, { color: palette.muted }]}>{excerpt.note}</Text>
                    </Pressable>
                  ) : null}
                  <View style={styles.excerptMetaRow}>
                    <Text numberOfLines={1} style={[styles.excerptMetaText, { color: palette.muted }]}>{formatExcerptLocation(excerpt)}</Text>
                    <Text style={[styles.excerptMetaDate, { color: palette.muted }]}>{formatExcerptDate(excerpt.createdAt)}</Text>
                  </View>
                  <View style={styles.excerptActionRow}>
                    <View style={styles.excerptActionGroup}>
                      <Pressable
                        accessibilityLabel={excerpt.note ? '编辑批注' : '添加批注'}
                        accessibilityRole="button"
                        onPress={() => {
                          setEditingExcerptId(excerpt.id);
                          setEditingNoteDraft(excerpt.note ?? '');
                        }}
                        style={({ pressed }) => [styles.excerptActionLink, pressed && styles.pressed]}
                      >
                        <Text style={[styles.excerptActionLinkText, { color: palette.muted }]}>{excerpt.note ? '改批注' : '批注'}</Text>
                      </Pressable>
                      <Pressable accessibilityLabel="复制书摘" accessibilityRole="button" onPress={() => onCopyExcerpt(excerpt)} style={({ pressed }) => [styles.excerptActionLink, pressed && styles.pressed]}>
                        <Text style={[styles.excerptActionLinkText, { color: palette.muted }]}>复制</Text>
                      </Pressable>
                      <Pressable accessibilityLabel="引用书摘写观后感" accessibilityRole="button" onPress={() => onWriteFromExcerpt(excerpt.id)} style={({ pressed }) => [styles.excerptActionLink, pressed && styles.pressed]}>
                        <Text style={[styles.excerptActionLinkText, { color: palette.accent }]}>观后感</Text>
                      </Pressable>
                    </View>
                    <Pressable accessibilityLabel="删除书摘" accessibilityRole="button" onPress={() => onDeleteExcerpt(excerpt.id)} style={({ pressed }) => [styles.iconMiniClose, pressed && styles.pressed]}>
                      <SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={14} tintColor={colors.danger} type="hierarchical" />
                    </Pressable>
                  </View>
                </View>
              );
            })}
            {excerpts.length === 0 ? <Text style={[styles.emptyCopy, { color: palette.muted }]}>选中正文即可高亮摘抄</Text> : null}
          </ScrollView>
        </View>
      ) : null}

      {tab === 'notes' ? (
        <View style={styles.drawerBody}>
          <View style={styles.drawerMetaRow}>
            <Text style={[styles.drawerMetaText, { color: palette.muted }]}>{bookNotes.length} 篇笔记</Text>
            <Pressable accessibilityRole="button" onPress={onCreateNote} style={({ pressed }) => [styles.inlineHeadingAction, pressed && styles.pressed]}>
              <Text style={[styles.inlineHeadingActionText, { color: palette.accent }]}>写读书笔记</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.drawerListContent} style={styles.drawerScroll}>
            {bookNotes.map(({ post, source }) => (
              <Pressable
                key={post.id}
                accessibilityLabel={`打开 ${post.dayKey.replaceAll('-', '.')} 的读书笔记`}
                accessibilityRole="button"
                onPress={() => onOpenNote(post.id)}
                style={({ pressed }) => [styles.noteCard, { borderBottomColor: palette.line }, pressed && styles.pressed]}
              >
                <View style={styles.noteMetaRow}>
                  <Text style={[styles.noteDate, { color: palette.muted }]}>{post.dayKey.replaceAll('-', '.')}</Text>
                  {source.quoteSnapshots.length ? <Text style={[styles.noteQuoteCount, { color: palette.muted }]}>{source.quoteSnapshots.length} 段引用</Text> : null}
                  <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={13} tintColor={palette.muted} type="hierarchical" />
                </View>
                <Text numberOfLines={4} style={[styles.notePreview, { color: palette.text }]}>{notePreview(post.bodyMarkdown)}</Text>
                {source.quoteSnapshots[0]?.text ? <Text numberOfLines={2} style={[styles.noteSnapshot, { borderLeftColor: palette.line, color: palette.muted }]}>“{source.quoteSnapshots[0].text}”</Text> : null}
              </Pressable>
            ))}
            {bookNotes.length === 0 ? (
              <View style={styles.emptyCentered}>
                <SymbolView name={{ android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' }} size={22} tintColor={palette.muted} type="hierarchical" />
                <Text style={[styles.emptyCopy, { color: palette.muted }]}>还没有读书笔记</Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {tab === 'display' ? (
        fontPickerOpen ? (
          <View style={styles.drawerBody}>
            <View style={[styles.searchField, { borderColor: palette.line, backgroundColor: palette.background }]}>
              <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={13} tintColor={palette.muted} type="hierarchical" />
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                onChangeText={setFontSearch}
                placeholder="搜索系统字体"
                placeholderTextColor={palette.muted}
                style={[styles.searchFieldInput, { color: palette.text }]}
                value={fontSearch}
              />
            </View>
            <ScrollView contentContainerStyle={styles.drawerListContent} keyboardShouldPersistTaps="handled" style={styles.drawerScroll}>
              <Text style={[styles.settingSectionLabel, { color: palette.muted }]}>内置</Text>
              <InlineFontOption
                active={!preferences.fontName && preferences.fontFamily === 'serif'}
                label="默认衬线"
                onPress={() => { onPersistPreferences({ ...preferences, fontFamily: 'serif', fontName: null }); setFontPickerOpen(false); }}
                palette={palette}
                previewFontFamily="serif"
              />
              <InlineFontOption
                active={!preferences.fontName && preferences.fontFamily === 'sans'}
                label="默认无衬线"
                onPress={() => { onPersistPreferences({ ...preferences, fontFamily: 'sans', fontName: null }); setFontPickerOpen(false); }}
                palette={palette}
                previewFontFamily="sans-serif"
              />
              <Text style={[styles.settingSectionLabel, { color: palette.muted }]}>系统字体</Text>
              {!fontsLoaded ? <Text style={[styles.emptyCopy, { color: palette.muted }]}>正在读取系统字体…</Text> : null}
              {fontsLoaded && visibleSystemFonts.length === 0 ? (
                <Text style={[styles.emptyCopy, { color: palette.muted }]}>{systemFonts.length === 0 ? '当前环境无法读取系统字体' : '没有匹配的字体'}</Text>
              ) : null}
              {visibleSystemFonts.map((name) => (
                <InlineFontOption
                  key={name}
                  active={preferences.fontName === name}
                  label={name}
                  onPress={() => { onPersistPreferences({ ...preferences, fontName: name }); setFontPickerOpen(false); }}
                  palette={palette}
                  previewFontFamily={name}
                />
              ))}
            </ScrollView>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.displayBody} showsVerticalScrollIndicator={false} style={styles.drawerScroll}>
            <Text style={[styles.settingSectionLabel, { color: palette.muted }]}>阅读主题</Text>
            <View style={styles.themeOptions}>
              {READER_THEMES.map((option) => {
                const selected = preferences.theme === option.id;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityLabel={option.label}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => onPersistPreferences({ ...preferences, theme: option.id })}
                    style={({ pressed }) => [
                      styles.themePaperCard,
                      {
                        backgroundColor: option.swatch,
                        borderColor: selected ? option.accent : palette.line,
                        borderWidth: selected ? 2 : 1,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.themePaperAa, { color: option.ink }]}>Aa</Text>
                    <View style={styles.themePaperLines}>
                      <View style={[styles.themePaperLine, { backgroundColor: option.line, width: '92%' }]} />
                      <View style={[styles.themePaperLine, { backgroundColor: option.line, width: '68%' }]} />
                    </View>
                    <Text style={[styles.themeLabel, { color: selected ? option.accent : option.ink }]}>{option.label}</Text>
                    {selected ? <View style={[styles.themePaperDot, { backgroundColor: option.accent }]} /> : null}
                  </Pressable>
                );
              })}
            </View>

            {capabilities.reflow ? (
              <>
                <Text style={[styles.settingSectionLabel, { color: palette.muted }]}>排版</Text>
                {preferences.flow !== 'scrolled' ? (
                  <SettingRow icon={{ android: 'chrome_reader_mode', ios: 'book', web: 'chrome_reader_mode' }} label="页面" palette={palette}>
                    <View style={[styles.segmented, { backgroundColor: palette.background, borderColor: palette.line }]}>
                      <Segment active={preferences.spread !== 'double'} label="单页" onPress={() => onPersistPreferences({ ...preferences, spread: 'single' })} palette={palette} />
                      <Segment active={preferences.spread === 'double'} label="双页" onPress={() => onPersistPreferences({ ...preferences, spread: 'double' })} palette={palette} />
                    </View>
                  </SettingRow>
                ) : null}
                {capabilities.fontSize ? (
                  <SettingRow icon={{ android: 'format_size', ios: 'textformat.size', web: 'format_size' }} label="字号" palette={palette}>
                    <Stepper label={`${preferences.fontSize} px`} onDecrease={() => onPersistPreferences({ ...preferences, fontSize: Math.max(14, preferences.fontSize - 1) })} onIncrease={() => onPersistPreferences({ ...preferences, fontSize: Math.min(32, preferences.fontSize + 1) })} palette={palette} />
                  </SettingRow>
                ) : null}
                {capabilities.lineHeight ? (
                  <SettingRow icon={{ android: 'format_line_spacing', ios: 'arrow.up.and.down.text.horizontal', web: 'format_line_spacing' }} label="行距" palette={palette}>
                    <Stepper label={preferences.lineHeight.toFixed(1)} onDecrease={() => onPersistPreferences({ ...preferences, lineHeight: Math.max(1.3, Number((preferences.lineHeight - 0.1).toFixed(1))) })} onIncrease={() => onPersistPreferences({ ...preferences, lineHeight: Math.min(2.4, Number((preferences.lineHeight + 0.1).toFixed(1))) })} palette={palette} />
                  </SettingRow>
                ) : null}
                <SettingRow icon={{ android: 'space_bar', ios: 'distribute.vertical.center', web: 'space_bar' }} label="段距" palette={palette}>
                  <Stepper label={`${preferences.paragraphSpacing.toFixed(1)} em`} onDecrease={() => onPersistPreferences({ ...preferences, paragraphSpacing: Math.max(0, Number((preferences.paragraphSpacing - 0.1).toFixed(1))) })} onIncrease={() => onPersistPreferences({ ...preferences, paragraphSpacing: Math.min(1.5, Number((preferences.paragraphSpacing + 0.1).toFixed(1))) })} palette={palette} />
                </SettingRow>
                <SettingRow icon={{ android: 'padding', ios: 'rectangle.inset.filled', web: 'padding' }} label="页边距" palette={palette}>
                  <Stepper label={`${preferences.pageMargin} px`} onDecrease={() => onPersistPreferences({ ...preferences, pageMargin: Math.max(12, preferences.pageMargin - 2) })} onIncrease={() => onPersistPreferences({ ...preferences, pageMargin: Math.min(44, preferences.pageMargin + 2) })} palette={palette} />
                </SettingRow>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: preferences.firstLineIndent }} onPress={() => onPersistPreferences({ ...preferences, firstLineIndent: !preferences.firstLineIndent })} style={({ pressed }) => [styles.settingRow, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
                  <View style={styles.settingLabelWrap}>
                    <SymbolView name={{ android: 'format_indent_increase', ios: 'increase.indent', web: 'format_indent_increase' }} size={15} tintColor={palette.muted} type="hierarchical" />
                    <Text style={[styles.settingRowLabel, { color: palette.text }]}>首行缩进</Text>
                  </View>
                  <View style={[styles.switchTrack, { backgroundColor: preferences.firstLineIndent ? palette.accent : palette.line }]}>
                    <View style={[styles.switchThumb, preferences.firstLineIndent && styles.switchThumbOn]} />
                  </View>
                </Pressable>
                <SettingRow icon={{ android: 'font_download', ios: 'textformat', web: 'font_download' }} label="字体" palette={palette}>
                  <Pressable
                    accessibilityLabel={`当前字体：${selectedFontLabel}`}
                    accessibilityRole="button"
                    onPress={() => { setFontSearch(''); setFontPickerOpen(true); }}
                    style={({ pressed }) => [styles.fontSettingBtn, { backgroundColor: palette.background, borderColor: palette.line }, pressed && styles.pressed]}
                  >
                    <Text numberOfLines={1} style={[styles.fontSettingValue, { color: palette.text }]}>{selectedFontLabel}</Text>
                    <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={14} tintColor={palette.muted} type="hierarchical" />
                  </Pressable>
                </SettingRow>
                <SettingRow icon={{ android: 'auto_stories', ios: 'book.pages', web: 'auto_stories' }} label="阅读方式" palette={palette}>
                  <View style={[styles.segmented, { backgroundColor: palette.background, borderColor: palette.line }]}>
                    <Segment active={effectivePageTurnMode(preferences) === 'curl'} label="仿真" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'curl'))} palette={palette} />
                    <Segment active={effectivePageTurnMode(preferences) === 'slide'} label="左右" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'slide'))} palette={palette} />
                    <Segment active={effectivePageTurnMode(preferences) === 'scroll'} label="上下" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'scroll'))} palette={palette} />
                  </View>
                </SettingRow>
              </>
            ) : null}

            {capabilities.zoom ? (
              <>
                <Text style={[styles.settingSectionLabel, { color: palette.muted }]}>PDF 页面</Text>
                <SettingRow icon={{ android: 'auto_stories', ios: 'book.pages', web: 'auto_stories' }} label="阅读方式" palette={palette}>
                  <View style={[styles.segmented, { backgroundColor: palette.background, borderColor: palette.line }]}>
                    <Segment active={effectivePageTurnMode(preferences) === 'curl'} label="仿真" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'curl'))} palette={palette} />
                    <Segment active={effectivePageTurnMode(preferences) === 'slide'} label="左右" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'slide'))} palette={palette} />
                    <Segment active={effectivePageTurnMode(preferences) === 'scroll'} label="上下" onPress={() => onPersistPreferences(applyPageTurnMode(preferences, 'scroll'))} palette={palette} />
                  </View>
                </SettingRow>
                <SettingRow label="配色" palette={palette}>
                  <View style={[styles.segmented, { backgroundColor: palette.background, borderColor: palette.line }]}>
                    <Segment active={preferences.pdfThemeEnabled} label="跟随主题" onPress={() => onPersistPreferences({ ...preferences, pdfThemeEnabled: true })} palette={palette} />
                    <Segment active={!preferences.pdfThemeEnabled} label="保留原色" onPress={() => onPersistPreferences({ ...preferences, pdfThemeEnabled: false })} palette={palette} />
                  </View>
                </SettingRow>
                <SettingRow label="缩放" palette={palette}>
                  <Stepper label={`${preferences.pdfScale.toFixed(1)}x`} onDecrease={() => onSetPdfZoom(preferences.pdfScale - 0.25)} onIncrease={() => onSetPdfZoom(preferences.pdfScale + 0.25)} palette={palette} />
                </SettingRow>
                <SettingRow label="快捷缩放" palette={palette}>
                  <View style={[styles.segmented, { backgroundColor: palette.background, borderColor: palette.line }]}>
                    <Segment active={preferences.pdfScale === 1} label="适合宽度" onPress={() => onSetPdfZoom(1)} palette={palette} />
                    <Segment active={preferences.pdfScale === 1.5} label="150%" onPress={() => onSetPdfZoom(1.5)} palette={palette} />
                  </View>
                </SettingRow>
              </>
            ) : null}

            <Pressable accessibilityRole="button" onPress={onSaveAsDefault} style={({ pressed }) => [styles.defaultPrefBtn, { borderColor: palette.line, backgroundColor: palette.background }, pressed && styles.pressed]}>
              <Text style={[styles.defaultPrefText, { color: palette.accent }]}>设为新书的默认阅读设置</Text>
            </Pressable>
          </ScrollView>
        )
      ) : null}
    </View>
  );
}

export function DesktopInfoCard({
  book,
  cover,
  file,
  locationLabel,
  onClose,
  outlineCount,
  palette,
  progress,
  progressLabel,
}: {
  book: Book;
  cover: Media | null;
  file: Media | null;
  locationLabel: string;
  outlineCount: number;
  progress: number;
  progressLabel: string;
  palette: ReaderPalette;
  onClose(): void;
}) {
  return (
    <Pressable accessibilityLabel="关闭阅读信息" onPress={onClose} style={styles.modalBackdrop}>
      <Pressable
        testID="desktop-reader-info-card"
        onPress={(event) => event.stopPropagation()}
        style={[
          styles.modalCard,
          FROSTED_CHROME_STYLE,
          darkSafeShadow(palette.isNight, 'lg'),
          {
            backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.94 : 0.97),
            borderColor: palette.line,
          },
        ]}
      >
        <View style={styles.modalHeader}>
          <Text style={[styles.modalTitle, { color: palette.text }]}>书籍信息</Text>
          <Pressable accessibilityLabel="关闭" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={15} tintColor={palette.muted} type="hierarchical" />
          </Pressable>
        </View>
        <View style={styles.infoHero}>
          <BookMiniCover book={book} media={cover ? [cover] : []} width={54} />
          <View style={styles.infoHeroCopy}>
            <Text numberOfLines={2} style={[styles.infoTitle, { color: palette.text }]}>{book.title}</Text>
            <Text numberOfLines={1} style={[styles.infoAuthor, { color: palette.muted }]}>{book.author?.trim() || '未知作者'}</Text>
          </View>
          <ReadingProgressRing
            accentColor={palette.accent}
            progress={progress}
            size={50}
            strokeWidth={4}
            textColor={palette.text}
            trackColor={palette.line}
          />
        </View>
        <View style={[styles.infoRows, { borderTopColor: palette.line }]}>
          <InfoRow label="阅读进度" palette={palette} value={progressLabel} />
          <InfoRow label="当前位置" palette={palette} value={locationLabel} />
          <InfoRow label="文件格式" palette={palette} value={book.format.toUpperCase()} />
          <InfoRow label="目录章节" palette={palette} value={outlineCount ? `${outlineCount} 项` : '无可用大纲'} />
          <InfoRow label="原始文件" palette={palette} value={file?.originalName?.trim() || '未知'} />
          <InfoRow label="文件大小" palette={palette} value={formatFileSize(file?.sizeBytes ?? null)} />
        </View>
      </Pressable>
    </Pressable>
  );
}

export function DesktopJumpCard({
  currentPage,
  jumpDraft,
  onChangeDraft,
  onClose,
  onJumpTo,
  onSubmit,
  pageCount,
  palette,
}: {
  pageCount: number | null;
  currentPage: number;
  jumpDraft: string;
  palette: ReaderPalette;
  onChangeDraft(value: string): void;
  onSubmit(): void;
  onJumpTo(page: number): void;
  onClose(): void;
}) {
  return (
    <Pressable accessibilityLabel="关闭页码跳转" onPress={onClose} style={styles.modalBackdrop}>
      <Pressable
        testID="desktop-reader-jump-card"
        onPress={(event) => event.stopPropagation()}
        style={[
          styles.modalCard,
          styles.jumpCard,
          FROSTED_CHROME_STYLE,
          darkSafeShadow(palette.isNight, 'lg'),
          {
            backgroundColor: withAlpha(palette.chrome, palette.isNight ? 0.94 : 0.97),
            borderColor: palette.line,
          },
        ]}
      >
        <View style={styles.modalHeader}>
          <Text style={[styles.modalTitle, { color: palette.text }]}>跳转页码</Text>
          <Pressable accessibilityLabel="关闭" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={15} tintColor={palette.muted} type="hierarchical" />
          </Pressable>
        </View>
        {pageCount ? <Text style={[styles.jumpHint, { color: palette.muted }]}>全书共 {pageCount} 页 · 当前第 {currentPage} 页</Text> : null}
        <TextInput
          autoFocus
          keyboardType="number-pad"
          maxLength={6}
          onChangeText={onChangeDraft}
          onSubmitEditing={onSubmit}
          placeholder="输入页码"
          placeholderTextColor={palette.muted}
          returnKeyType="done"
          selectTextOnFocus
          style={[styles.jumpInput, { backgroundColor: palette.background, borderColor: palette.line, color: palette.text }]}
          value={jumpDraft}
        />
        <View style={styles.jumpQuickRow}>
          <Pressable onPress={() => onJumpTo(1)} style={({ pressed }) => [styles.jumpQuickBtn, { borderColor: palette.line, backgroundColor: palette.background }, pressed && styles.pressed]}>
            <Text style={[styles.jumpQuickText, { color: palette.text }]}>首页</Text>
          </Pressable>
          <Pressable disabled={currentPage <= 1} onPress={() => onJumpTo(Math.max(1, currentPage - 1))} style={({ pressed }) => [styles.jumpQuickBtn, { borderColor: palette.line, backgroundColor: palette.background }, currentPage <= 1 && styles.disabled, pressed && styles.pressed]}>
            <Text style={[styles.jumpQuickText, { color: palette.text }]}>-1 页</Text>
          </Pressable>
          <Pressable disabled={pageCount !== null && currentPage >= pageCount} onPress={() => onJumpTo(pageCount ? Math.min(pageCount, currentPage + 1) : currentPage + 1)} style={({ pressed }) => [styles.jumpQuickBtn, { borderColor: palette.line, backgroundColor: palette.background }, pageCount !== null && currentPage >= pageCount && styles.disabled, pressed && styles.pressed]}>
            <Text style={[styles.jumpQuickText, { color: palette.text }]}>+1 页</Text>
          </Pressable>
          {pageCount ? (
            <Pressable onPress={() => onJumpTo(pageCount)} style={({ pressed }) => [styles.jumpQuickBtn, { borderColor: palette.line, backgroundColor: palette.background }, pressed && styles.pressed]}>
              <Text style={[styles.jumpQuickText, { color: palette.text }]}>末页</Text>
            </Pressable>
          ) : null}
        </View>
        <Pressable accessibilityRole="button" onPress={onSubmit} style={({ pressed }) => [styles.jumpSubmitBtn, { backgroundColor: palette.accent }, pressed && styles.pressed]}>
          <Text style={[styles.jumpSubmitText, { color: palette.isNight ? '#111612' : '#FFFFFF' }]}>前往该页</Text>
        </Pressable>
      </Pressable>
    </Pressable>
  );
}

function InfoRow({ label, palette, value }: { label: string; palette: ReaderPalette; value: string }) {
  return (
    <View style={[styles.infoRow, { borderBottomColor: palette.line }]}>
      <Text style={[styles.infoRowLabel, { color: palette.muted }]}>{label}</Text>
      <Text numberOfLines={2} style={[styles.infoRowValue, { color: palette.text }]}>{value}</Text>
    </View>
  );
}

function SettingRow({ children, icon, label, palette }: PropsWithChildren<{ icon?: ComponentProps<typeof SymbolView>['name']; label: string; palette: ReaderPalette }>) {
  return (
    <View style={[styles.settingRow, { borderBottomColor: palette.line }]}>
      <View style={styles.settingLabelWrap}>
        {icon ? <SymbolView name={icon} size={15} tintColor={palette.muted} type="hierarchical" /> : null}
        <Text style={[styles.settingRowLabel, { color: palette.text }]}>{label}</Text>
      </View>
      <View style={styles.settingRowControl}>{children}</View>
    </View>
  );
}

function Stepper({ label, onDecrease, onIncrease, palette }: { label: string; onDecrease(): void; onIncrease(): void; palette: ReaderPalette }) {
  return (
    <View style={[styles.stepper, { backgroundColor: palette.background, borderColor: palette.line }]}>
      <Pressable accessibilityLabel="减小" accessibilityRole="button" onPress={onDecrease} style={({ pressed }) => [styles.stepperBtn, pressed && styles.pressed]}>
        <SymbolView name={{ android: 'remove', ios: 'minus', web: 'remove' }} size={15} tintColor={palette.text} type="hierarchical" />
      </Pressable>
      <Text style={[styles.stepperValue, { color: palette.text }]}>{label}</Text>
      <Pressable accessibilityLabel="增大" accessibilityRole="button" onPress={onIncrease} style={({ pressed }) => [styles.stepperBtn, pressed && styles.pressed]}>
        <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={15} tintColor={palette.text} type="hierarchical" />
      </Pressable>
    </View>
  );
}

function Segment({ active, label, onPress, palette }: { active: boolean; label: string; onPress(): void; palette: ReaderPalette }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[styles.segment, active && { backgroundColor: palette.chrome }]}>
      <Text numberOfLines={1} style={[styles.segmentText, { color: active ? palette.accent : palette.muted }]}>{label}</Text>
    </Pressable>
  );
}

function InlineFontOption({ active, label, onPress, palette, previewFontFamily }: { active: boolean; label: string; onPress(): void; palette: ReaderPalette; previewFontFamily: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.fontOption, { borderBottomColor: palette.line }, pressed && styles.pressed]}>
      <View style={styles.fontOptionCopy}>
        <Text numberOfLines={1} style={[styles.fontOptionLabel, { color: active ? palette.accent : palette.text }]}>{label}</Text>
        <Text numberOfLines={1} style={[styles.fontOptionPreview, { color: palette.muted, fontFamily: previewFontFamily }]}>山川湖海 Aa 123</Text>
      </View>
      {active ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={16} tintColor={palette.accent} type="hierarchical" /> : null}
    </Pressable>
  );
}

const styles = createThemedStyles(() => ({
  popoverCard: {
    position: 'absolute',
    zIndex: 60,
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  popoverActionBar: {
    minHeight: 42,
    paddingHorizontal: 5,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  popoverBtn: {
    height: 34,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 9,
  },
  popoverBtnText: { fontSize: 11.5, fontWeight: '600' },
  popoverDivider: { width: StyleSheet.hairlineWidth, height: 18, marginHorizontal: 3 },
  popoverNoteBox: { padding: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  popoverNoteInput: {
    minHeight: 58,
    maxHeight: 108,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    fontSize: 12,
    lineHeight: 18,
  },
  popoverNoteFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  popoverMiniBtn: { height: 28, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  popoverMiniBtnText: { fontSize: 11, fontWeight: '600' },
  popoverSaveBtn: { height: 28, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  popoverSaveBtnText: { fontSize: 11, fontWeight: '700' },
  highlightPopover: {
    position: 'absolute',
    zIndex: 60,
    padding: 12,
    borderWidth: 1,
    borderRadius: 15,
    gap: 9,
  },
  highlightPopoverHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  highlightPopoverLocation: { flex: 1, minWidth: 0, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  iconMiniClose: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  highlightQuoteBlock: { paddingLeft: 10, borderLeftWidth: 2.5 },
  highlightQuoteText: { fontFamily: typography.display, fontSize: 13, lineHeight: 20 },
  highlightNoteDisplay: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9 },
  highlightNoteText: { fontSize: 12, lineHeight: 18 },
  highlightEditBox: { gap: 8 },
  highlightFooterBar: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2 },
  highlightDeleteBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  dockAnchor: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 18,
    zIndex: 32,
    alignItems: 'center',
    gap: 8,
  },
  jumpBackPill: {
    maxWidth: 340,
    minHeight: 32,
    paddingLeft: 12,
    paddingRight: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderWidth: 1,
    borderRadius: 999,
  },
  jumpBackMain: { minHeight: 30, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 4 },
  jumpBackText: { fontSize: 11.5, fontWeight: '600' },
  jumpBackClose: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  dockCapsule: {
    width: '100%',
    maxWidth: 660,
    minHeight: 46,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 999,
  },
  dockChapterBtn: { maxWidth: 168, flexShrink: 1, minHeight: 30, justifyContent: 'center' },
  dockChapterText: { fontSize: 11.5, fontWeight: '500' },
  dockScrubberWrap: { flex: 1, minWidth: 120, height: 34, justifyContent: 'center', position: 'relative' },
  scrubberTooltip: {
    position: 'absolute',
    top: -30,
    transform: [{ translateX: '-50%' as unknown as number }],
    maxWidth: 220,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  scrubberTooltipText: { color: '#F5F6F2', fontFamily: typography.mono, fontSize: 10.5, fontWeight: '600', ...TABULAR_NUMS },
  scrubberRail: { width: '100%', height: 4, borderRadius: 2, justifyContent: 'center', position: 'relative' },
  scrubberTick: { position: 'absolute', width: 2, height: 4, marginLeft: -1, borderRadius: 1, zIndex: 1 },
  scrubberFill: { height: '100%', borderRadius: 2 },
  scrubberThumb: { position: 'absolute', width: 12, height: 12, marginLeft: -6, borderRadius: 6, borderWidth: 2, zIndex: 2 },
  dockLocationBtn: { minHeight: 30, paddingHorizontal: 4, justifyContent: 'center' },
  dockLocationText: { fontFamily: typography.mono, fontSize: 11.5, fontWeight: '600', ...TABULAR_NUMS },
  dockZoomCapsule: { paddingLeft: 10, borderLeftWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 2 },
  dockZoomBtn: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  dockZoomValueBtn: { minWidth: 40, height: 26, alignItems: 'center', justifyContent: 'center' },
  dockZoomText: { fontFamily: typography.mono, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  mobileScrubberHit: { height: 26, justifyContent: 'center', marginHorizontal: -2 },
  mobileScrubberRail: { width: '100%', height: 3.5, borderRadius: 2, justifyContent: 'center', position: 'relative' },
  mobileScrubberFill: { height: '100%', borderRadius: 2 },
  mobileScrubberThumb: { position: 'absolute', width: 13, height: 13, marginLeft: -6.5, borderRadius: 6.5, borderWidth: 2 },
  floatingDrawer: {
    position: 'absolute',
    bottom: 16,
    zIndex: 42,
    borderWidth: 1,
    borderRadius: 16,
    overflow: 'hidden',
  },
  floatingDrawerLeft: { left: 14, width: 292 },
  floatingDrawerRight: { right: 14, width: 320 },
  drawerHeader: {
    minHeight: 50,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  drawerTabRail: {
    flex: 1,
    minWidth: 0,
    padding: 3,
    flexDirection: 'row',
    gap: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
  },
  drawerTabPill: { flex: 1, minHeight: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  drawerTabText: { fontSize: 11.5, fontWeight: '600', ...TABULAR_NUMS },
  drawerBackBtn: { flex: 1, minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 4 },
  drawerBackTitle: { fontFamily: typography.display, fontSize: 15, fontWeight: '600' },
  drawerCloseBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  drawerBody: { flex: 1, minHeight: 0, paddingHorizontal: 12, paddingTop: 10 },
  drawerMetaRow: { minHeight: 22, marginBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  drawerMetaText: { fontFamily: typography.mono, fontSize: 10.5, ...TABULAR_NUMS },
  inlineHeadingAction: { minHeight: 24, justifyContent: 'center' },
  inlineHeadingActionText: { fontSize: 11.5, fontWeight: '600' },
  searchField: { minHeight: 34, marginBottom: 8, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  searchFieldInput: { flex: 1, minWidth: 0, paddingVertical: 0, fontSize: 12, lineHeight: 16 },
  searchClearBtn: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  drawerScroll: { flex: 1, minHeight: 0 },
  drawerListContent: { paddingBottom: 18, gap: 4 },
  tocRow: { minHeight: 36, paddingVertical: 5, paddingRight: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 8 },
  tocMark: { width: 2.5, height: 15, marginRight: 7, flexShrink: 0, borderRadius: 1.5 },
  tocLabel: { flex: 1, minWidth: 0, fontFamily: typography.display, fontSize: 12.5, lineHeight: 18 },
  tocRootLabel: { fontSize: 13.5, fontWeight: '600' },
  tocPage: { width: 28, marginLeft: 6, fontFamily: typography.mono, fontSize: 10.5, textAlign: 'right', ...TABULAR_NUMS },
  searchResultCard: { padding: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, gap: 5 },
  searchResultSnippet: { fontFamily: typography.display, fontSize: 12.5, lineHeight: 19 },
  searchResultChapter: { fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  selectionChip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  selectionChipDot: { width: 6, height: 6, borderRadius: 3 },
  selectionChipText: { fontSize: 10.5, fontWeight: '600' },
  manualExcerptInput: { minHeight: 62, maxHeight: 106, padding: 9, borderWidth: StyleSheet.hairlineWidth, borderRadius: 9, fontSize: 12, lineHeight: 18 },
  manualSaveBtn: { minHeight: 32, marginTop: 6, marginBottom: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  manualSaveBtnText: { fontSize: 11.5, fontWeight: '700' },
  excerptCard: { marginBottom: 6, padding: 11, borderWidth: StyleSheet.hairlineWidth, borderLeftWidth: 2.5, borderRadius: 10, gap: 6 },
  excerptQuote: { fontFamily: typography.display, fontSize: 12.5, lineHeight: 20 },
  excerptNoteEdit: { gap: 6, marginTop: 2 },
  excerptNoteBlock: { paddingLeft: 8, borderLeftWidth: 2 },
  excerptNoteText: { fontSize: 11.5, lineHeight: 17 },
  excerptMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  excerptMetaText: { flex: 1, minWidth: 0, fontFamily: typography.mono, fontSize: 10, ...TABULAR_NUMS },
  excerptMetaDate: { fontFamily: typography.mono, fontSize: 9.5, ...TABULAR_NUMS },
  excerptActionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  excerptActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  excerptActionLink: { minHeight: 22, justifyContent: 'center' },
  excerptActionLinkText: { fontSize: 10.5, fontWeight: '600' },
  noteCard: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  noteMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteDate: { flex: 1, fontFamily: typography.mono, fontSize: 10.5, ...TABULAR_NUMS },
  noteQuoteCount: { fontSize: 10 },
  notePreview: { marginTop: 5, fontFamily: typography.display, fontSize: 13, lineHeight: 20 },
  noteSnapshot: { marginTop: 7, paddingLeft: 8, borderLeftWidth: 2, fontSize: 11, lineHeight: 16 },
  displayBody: { paddingHorizontal: 14, paddingBottom: 18 },
  settingSectionLabel: { marginTop: 14, marginBottom: 8, fontSize: 11, fontWeight: '700' },
  themeOptions: { flexDirection: 'row', gap: 8 },
  themePaperCard: { flex: 1, minWidth: 0, height: 74, padding: 8, justifyContent: 'space-between', alignItems: 'flex-start', borderRadius: 10, position: 'relative', overflow: 'hidden' },
  themePaperAa: { fontFamily: typography.display, fontSize: 16, fontWeight: '600', lineHeight: 18 },
  themePaperLines: { width: '100%', gap: 3 },
  themePaperLine: { height: 2, borderRadius: 1 },
  themePaperDot: { position: 'absolute', top: 6, right: 6, width: 6, height: 6, borderRadius: 3 },
  themeLabel: { fontSize: 10.5, fontWeight: '700' },
  settingRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  settingLabelWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: spacing.sm },
  settingRowLabel: { flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: '600' },
  settingRowControl: { width: 174 },
  switchTrack: { width: 38, height: 22, padding: 2, borderRadius: 11 },
  switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.paper },
  switchThumbOn: { alignSelf: 'flex-end' },
  stepper: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  stepperBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { fontFamily: typography.mono, fontSize: 12, ...TABULAR_NUMS },
  segmented: { minHeight: 34, padding: 2, flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  segment: { flex: 1, minWidth: 0, minHeight: 28, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  segmentText: { fontSize: 11, fontWeight: '600' },
  fontSettingBtn: { minHeight: 34, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  fontSettingValue: { flex: 1, minWidth: 0, marginRight: 4, fontSize: 11.5, fontWeight: '600', textAlign: 'right' },
  fontOption: { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  fontOptionCopy: { flex: 1, minWidth: 0, marginRight: 10 },
  fontOptionLabel: { fontSize: 12, fontWeight: '600' },
  fontOptionPreview: { marginTop: 3, fontSize: 14 },
  defaultPrefBtn: { minHeight: 40, marginTop: 16, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  defaultPrefText: { fontSize: 11.5, fontWeight: '700' },
  emptyCentered: { alignItems: 'center', paddingTop: 28, gap: 6 },
  emptyCopy: { paddingVertical: 22, fontSize: 11.5, lineHeight: 18, textAlign: 'center' },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 70,
    backgroundColor: 'rgba(12, 16, 14, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    padding: 20,
    borderWidth: 1,
    borderRadius: 18,
  },
  jumpCard: { maxWidth: 360 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  modalTitle: { fontFamily: typography.display, fontSize: 18, fontWeight: '600' },
  infoHero: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16 },
  infoHeroCopy: { flex: 1, minWidth: 0, gap: 4 },
  infoTitle: { fontFamily: typography.display, fontSize: 17, lineHeight: 23, fontWeight: '600' },
  infoAuthor: { fontSize: 12 },
  infoRows: { borderTopWidth: StyleSheet.hairlineWidth },
  infoRow: { minHeight: 38, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  infoRowLabel: { width: 76, flexShrink: 0, fontSize: 11.5 },
  infoRowValue: { flex: 1, minWidth: 0, fontSize: 11.5, textAlign: 'right', ...TABULAR_NUMS },
  jumpHint: { marginBottom: 10, fontSize: 12, ...TABULAR_NUMS },
  jumpInput: { minHeight: 46, paddingHorizontal: 14, borderWidth: 1, borderRadius: 11, fontFamily: typography.mono, fontSize: 18, textAlign: 'center', ...TABULAR_NUMS },
  jumpQuickRow: { marginTop: 10, flexDirection: 'row', gap: 6 },
  jumpQuickBtn: { flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  jumpQuickText: { fontSize: 11.5, fontWeight: '600' },
  jumpSubmitBtn: { minHeight: 40, marginTop: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  jumpSubmitText: { fontSize: 12.5, fontWeight: '700' },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.6 },
}));
