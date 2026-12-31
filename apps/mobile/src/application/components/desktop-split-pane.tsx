import { useCallback, useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { colors } from '@still-alive/tokens';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { DESKTOP_SECONDARY_RAIL_WIDTH } from '../../shared/theme/desktop-layout';

const STORAGE_PREFIX = 'still-alive:pane-width:';
const KEYBOARD_STEP = 16;
const KEYBOARD_STEP_LARGE = 40;
const DEFAULT_MIN_WIDTH = 180;
const DEFAULT_MAX_WIDTH = 420;
const DEFAULT_MIN_MAIN_WIDTH = 360;

const widthMemoryCache = new Map<string, number>();

function readStoredWidth(storageKey?: string): number | null {
  if (!storageKey) return null;
  if (widthMemoryCache.has(storageKey)) {
    return widthMemoryCache.get(storageKey) ?? null;
  }
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${storageKey}`);
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    widthMemoryCache.set(storageKey, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredWidth(storageKey: string | undefined, value: number): void {
  if (!storageKey) return;
  widthMemoryCache.set(storageKey, value);
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${storageKey}`, String(Math.round(value)));
  } catch {
    // 忽略受限环境中的 localStorage 写入失败
  }
}

function removeStoredWidth(storageKey: string | undefined): void {
  if (!storageKey) return;
  widthMemoryCache.delete(storageKey);
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${storageKey}`);
  } catch {
    // 忽略受限环境中的 localStorage 删除失败
  }
}

function clampWidth(value: number, minWidth: number, maxWidth: number): number {
  return Math.round(Math.max(minWidth, Math.min(maxWidth, value)));
}

export interface ResizablePaneWidthOptions {
  storageKey?: string;
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  containerWidth?: number;
  minMainWidth?: number;
}

export interface ResizablePaneWidthResult {
  width: number;
  maxWidth: number;
  setWidth(next: number): void;
  reset(): void;
}

/** 桌面端可拖拽分栏宽度状态，支持内存缓存与 localStorage 持久化。 */
export function useResizablePaneWidth({
  storageKey,
  defaultWidth,
  minWidth = DEFAULT_MIN_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  containerWidth = 0,
  minMainWidth = DEFAULT_MIN_MAIN_WIDTH,
}: ResizablePaneWidthOptions): ResizablePaneWidthResult {
  const [storedWidth, setStoredWidth] = useState<number | null>(() => readStoredWidth(storageKey));
  const lastKeyRef = useRef(storageKey);

  useEffect(() => {
    if (lastKeyRef.current === storageKey) return;
    lastKeyRef.current = storageKey;
    setStoredWidth(readStoredWidth(storageKey));
  }, [storageKey]);

  const effectiveMax = containerWidth > 0
    ? Math.max(minWidth, Math.min(maxWidth, containerWidth - minMainWidth))
    : maxWidth;

  const width = clampWidth(storedWidth ?? defaultWidth, minWidth, effectiveMax);

  const setWidth = useCallback((next: number) => {
    const clamped = clampWidth(next, minWidth, effectiveMax);
    setStoredWidth(clamped);
    writeStoredWidth(storageKey, clamped);
  }, [effectiveMax, minWidth, storageKey]);

  const reset = useCallback(() => {
    setStoredWidth(null);
    removeStoredWidth(storageKey);
  }, [storageKey]);

  return { width, maxWidth: effectiveMax, setWidth, reset };
}

export interface DesktopResizeHandleProps {
  edge: 'right' | 'left';
  width: number;
  minWidth: number;
  maxWidth: number;
  onResize(next: number): void;
  onReset(): void;
  accessibilityLabel?: string;
  testID?: string;
}

/** 覆盖在分栏边界上的 9px 透明拖拽手柄（零净占位宽度），支持双击重置与方向键微调。 */
export function DesktopResizeHandle({
  accessibilityLabel = '调整分栏宽度（双击重置）',
  edge,
  maxWidth,
  minWidth,
  onReset,
  onResize,
  testID = 'desktop-resize-handle',
  width,
}: DesktopResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const latestRef = useRef({ edge, maxWidth, minWidth, onResize, width });
  latestRef.current = { edge, maxWidth, minWidth, onResize, width };

  const stopDrag = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    dragRef.current = null;
    setDragging(false);
  }, []);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  if (Platform.OS !== 'web') return null;

  const shieldStyle: ViewStyle = {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 99999,
    cursor: 'col-resize',
  } as unknown as ViewStyle;

  return (
    <>
      {dragging ? <View style={shieldStyle} /> : null}
      <View
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="adjustable"
        accessibilityValue={{ min: minWidth, max: maxWidth, now: width }}
        style={styles.handle}
        testID={testID}
        {...({
          tabIndex: 0,
          onDoubleClick: () => {
            onReset();
          },
          onMouseDown: (event: { button?: number; detail?: number; clientX: number; preventDefault(): void }) => {
            if (event.button !== undefined && event.button !== 0) return;
            event.preventDefault();
            if (event.detail && event.detail >= 2) {
              stopDrag();
              onReset();
              return;
            }
            if (typeof window === 'undefined' || typeof document === 'undefined') return;
            stopDrag();
            dragRef.current = { startX: event.clientX, startWidth: width };
            setDragging(true);
            const prevCursor = document.body.style.cursor;
            const prevUserSelect = document.body.style.userSelect;
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';

            const onMove = (moveEvent: MouseEvent) => {
              const drag = dragRef.current;
              if (!drag) return;
              const latest = latestRef.current;
              const delta = latest.edge === 'right' ? moveEvent.clientX - drag.startX : drag.startX - moveEvent.clientX;
              latest.onResize(clampWidth(drag.startWidth + delta, latest.minWidth, latest.maxWidth));
            };

            const endDrag = () => {
              stopDrag();
            };

            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', endDrag);
            window.addEventListener('blur', endDrag);
            cleanupRef.current = () => {
              document.body.style.cursor = prevCursor;
              document.body.style.userSelect = prevUserSelect;
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', endDrag);
              window.removeEventListener('blur', endDrag);
            };
          },
          onKeyDown: (event: { key: string; shiftKey?: boolean; preventDefault(): void }) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const step = event.shiftKey ? KEYBOARD_STEP_LARGE : KEYBOARD_STEP;
            const sign = event.key === 'ArrowRight'
              ? (edge === 'right' ? 1 : -1)
              : (edge === 'right' ? -1 : 1);
            onResize(clampWidth(width + sign * step, minWidth, maxWidth));
          },
        } as object)}
      >
        <View style={[styles.handleLine, { pointerEvents: 'none' }]} testID={dragging ? 'desktop-resize-line-active' : 'desktop-resize-line'} />
      </View>
    </>
  );
}

interface DesktopSplitPaneProps extends PropsWithChildren {
  sidebar: ReactNode;
  side?: 'left' | 'right';
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  minMainWidth?: number;
  sidebarHidden?: boolean;
  resizeLabel?: string;
}

/** 桌面端的列表 / 详情并排容器，支持拖拽边界调整宽度。 */
export function DesktopSplitPane({
  children,
  defaultWidth = DESKTOP_SECONDARY_RAIL_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  minMainWidth = DEFAULT_MIN_MAIN_WIDTH,
  minWidth = DEFAULT_MIN_WIDTH,
  resizeLabel = '调整分栏宽度（双击重置）',
  side = 'left',
  sidebar,
  sidebarHidden = false,
  storageKey,
}: DesktopSplitPaneProps) {
  const [containerWidth, setContainerWidth] = useState(0);
  const pane = useResizablePaneWidth({
    storageKey,
    defaultWidth,
    minWidth,
    maxWidth,
    containerWidth,
    minMainWidth,
  });

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    setContainerWidth((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  const sidebarNode = !sidebarHidden ? (
    <View
      style={[styles.sidebar, { width: pane.width }]}
      testID={storageKey ? `desktop-split-sidebar:${storageKey}` : undefined}
    >
      {sidebar}
    </View>
  ) : null;

  const handleNode = !sidebarHidden ? (
    <DesktopResizeHandle
      accessibilityLabel={resizeLabel}
      edge={side === 'left' ? 'right' : 'left'}
      maxWidth={pane.maxWidth}
      minWidth={minWidth}
      onReset={pane.reset}
      onResize={pane.setWidth}
      testID={storageKey ? `desktop-resize-handle:${storageKey}` : 'desktop-resize-handle'}
      width={pane.width}
    />
  ) : null;

  return (
    <View onLayout={handleLayout} style={styles.root}>
      {side === 'left' ? sidebarNode : null}
      {side === 'left' ? handleNode : null}
      <View style={styles.main}>{children}</View>
      {side === 'right' ? handleNode : null}
      {side === 'right' ? sidebarNode : null}
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', minHeight: 0, backgroundColor: colors.paper },
  sidebar: { flexShrink: 0, minHeight: 0, minWidth: 0 },
  main: { flex: 1, minWidth: 0, minHeight: 0 },
  handle: {
    width: 9,
    marginLeft: -4,
    marginRight: -5,
    position: 'relative',
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 15,
    flexShrink: 0,
  },
  handleLine: {
    width: 2,
    height: '100%',
    backgroundColor: colors.life,
  },
}));
