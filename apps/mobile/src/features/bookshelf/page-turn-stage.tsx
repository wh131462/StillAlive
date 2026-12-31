import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import type { ReaderPageTurnMode } from '@still-alive/types';
import { withAlpha } from '../../shared/theme/app-theme';

export interface PageTurnEvent {
  seq: number;
  direction: 'next' | 'prev';
  snapshotDataUrl?: string | null;
}

export interface PageTurnPalette {
  background: string;
  surface: string;
  line: string;
  accent: string;
  isNight?: boolean;
}

const CURL_DOUBLE_MS = 520;
const CURL_SINGLE_MS = 460;
const SLIDE_MS = 260;

/**
 * 桌面端翻页动效层：支持 3D 仿真翻页（含单页/双页书脊铰链与右下/左下角可拖拽卷边折角）
 * 以及轻量左右滑页光影过渡。所有动效均为 pointerEvents: none（折角触发区除外），不阻塞正文选区。
 */
export function DesktopPageTurnOverlay({
  doubleSpread,
  interactiveCorners = false,
  mode,
  onTurn,
  palette,
  turnEvent,
}: {
  mode: ReaderPageTurnMode;
  doubleSpread: boolean;
  turnEvent: PageTurnEvent | null;
  palette: PageTurnPalette;
  interactiveCorners?: boolean;
  onTurn(direction: 'next' | 'prev'): void;
}) {
  const [activeEvent, setActiveEvent] = useState<PageTurnEvent | null>(null);
  const [dragPeel, setDragPeel] = useState<{ direction: 'next' | 'prev'; progress: number } | null>(null);
  const dragRef = useRef<{ direction: 'next' | 'prev'; startX: number; moved: boolean } | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (mode === 'scroll' || !turnEvent) return;
    setActiveEvent(turnEvent);
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    const duration = mode === 'curl' ? (doubleSpread ? CURL_DOUBLE_MS + 40 : CURL_SINGLE_MS + 40) : SLIDE_MS + 40;
    clearTimerRef.current = setTimeout(() => {
      setActiveEvent((current) => (current?.seq === turnEvent.seq ? null : current));
      clearTimerRef.current = null;
    }, duration);
  }, [doubleSpread, mode, turnEvent?.seq]);

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || !dragPeel) return;
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = drag.direction === 'next' ? drag.startX - event.clientX : event.clientX - drag.startX;
      if (Math.abs(dx) > 4) drag.moved = true;
      const progress = Math.max(0.08, Math.min(1, dx / 220));
      setDragPeel({ direction: drag.direction, progress });
    };
    const onUp = (event: MouseEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragPeel(null);
      if (!drag) return;
      const dx = drag.direction === 'next' ? drag.startX - event.clientX : event.clientX - drag.startX;
      if (!drag.moved || dx >= 60) {
        onTurn(drag.direction);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragPeel !== null, onTurn]);

  if (mode === 'scroll' || Platform.OS !== 'web') return null;

  const isNight = palette.isNight === true;
  const shadowColor = isNight ? 'rgba(0, 0, 0, 0.56)' : 'rgba(18, 26, 22, 0.22)';
  const shadowSoft = isNight ? 'rgba(0, 0, 0, 0.28)' : 'rgba(18, 26, 22, 0.1)';
  const leafEdge = isNight ? 'rgba(255, 255, 255, 0.08)' : 'rgba(18, 26, 22, 0.1)';
  const sheenFront = isNight
    ? 'linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.06) 24%, rgba(255,255,255,0.02) 72%, rgba(0,0,0,0.24) 100%)'
    : 'linear-gradient(90deg, rgba(18,26,22,0.12) 0%, rgba(255,255,255,0.26) 22%, rgba(255,255,255,0.04) 72%, rgba(18,26,22,0.12) 100%)';
  const sheenBack = isNight
    ? 'linear-gradient(270deg, rgba(0,0,0,0.34) 0%, rgba(255,255,255,0.04) 30%, rgba(0,0,0,0.18) 100%)'
    : 'linear-gradient(270deg, rgba(18,26,22,0.16) 0%, rgba(255,255,255,0.18) 32%, rgba(18,26,22,0.08) 100%)';

  const startCornerDrag = (direction: 'next' | 'prev') => (event: { clientX: number; preventDefault(): void; stopPropagation(): void }) => {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { direction, startX: event.clientX, moved: false };
    setDragPeel({ direction, progress: 0.14 });
  };

  return (
    <>
      {activeEvent && mode === 'slide' ? (
        <View
          key={`slide-${activeEvent.seq}`}
          style={[
            StyleSheet.absoluteFill,
            styles.stage,
            { pointerEvents: 'none' },
          ]}
        >
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: activeEvent.direction === 'next'
                  ? `linear-gradient(90deg, transparent 0%, ${shadowSoft} 50%, transparent 100%)`
                  : `linear-gradient(270deg, transparent 0%, ${shadowSoft} 50%, transparent 100%)`,
                animation: `${activeEvent.direction === 'next' ? 'still-slide-veil-next' : 'still-slide-veil-prev'} ${SLIDE_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1) forwards`,
              } as unknown as ViewStyle,
            ]}
          />
        </View>
      ) : null}

      {activeEvent && mode === 'curl' ? (
        <View
          key={`curl-${activeEvent.seq}`}
          style={[
            StyleSheet.absoluteFill,
            styles.stage,
            {
              perspective: '1900px',
              pointerEvents: 'none',
            } as unknown as ViewStyle,
          ]}
        >
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: activeEvent.direction === 'next'
                  ? `linear-gradient(90deg, transparent 0%, ${shadowColor} 52%, transparent 100%)`
                  : `linear-gradient(270deg, transparent 0%, ${shadowColor} 52%, transparent 100%)`,
                animation: `${activeEvent.direction === 'next' ? 'still-curl-shadow-next' : 'still-curl-shadow-prev'} ${doubleSpread ? CURL_DOUBLE_MS : CURL_SINGLE_MS}ms cubic-bezier(0.22, 0.68, 0.28, 1) forwards`,
              } as unknown as ViewStyle,
            ]}
          />

          {doubleSpread ? (
            <View
              style={[
                styles.doubleLeaf,
                activeEvent.direction === 'next' ? styles.doubleLeafRight : styles.doubleLeafLeft,
                {
                  transformOrigin: activeEvent.direction === 'next' ? 'left center' : 'right center',
                  transformStyle: 'preserve-3d',
                  animation: `${activeEvent.direction === 'next' ? 'still-curl-double-next' : 'still-curl-double-prev'} ${CURL_DOUBLE_MS}ms cubic-bezier(0.22, 0.68, 0.28, 1) forwards`,
                } as unknown as ViewStyle,
              ]}
            >
              <View
                style={[
                  StyleSheet.absoluteFill,
                  styles.leafFace,
                  {
                    backgroundColor: palette.background,
                    borderColor: leafEdge,
                    borderLeftWidth: activeEvent.direction === 'next' ? StyleSheet.hairlineWidth : 1,
                    borderRightWidth: activeEvent.direction === 'prev' ? StyleSheet.hairlineWidth : 1,
                    boxShadow: isNight ? '0 10px 34px rgba(0,0,0,0.52)' : '0 8px 28px rgba(18,26,22,0.18)',
                    backfaceVisibility: 'hidden',
                  } as unknown as ViewStyle,
                ]}
              >
                <View style={[StyleSheet.absoluteFill, { backgroundImage: sheenFront } as unknown as ViewStyle]} />
                <FaintPaperLines color={palette.line} />
              </View>
              <View
                style={[
                  StyleSheet.absoluteFill,
                  styles.leafFace,
                  {
                    backgroundColor: palette.surface,
                    borderColor: leafEdge,
                    borderWidth: StyleSheet.hairlineWidth,
                    transform: [{ rotateY: '180deg' }],
                    backfaceVisibility: 'hidden',
                  } as unknown as ViewStyle,
                ]}
              >
                <View style={[StyleSheet.absoluteFill, { backgroundImage: sheenBack } as unknown as ViewStyle]} />
                <FaintPaperLines color={withAlpha(palette.line, 0.65)} />
              </View>
            </View>
          ) : (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  transformOrigin: 'left center',
                  transformStyle: 'preserve-3d',
                  animation: `${activeEvent.direction === 'next' ? 'still-curl-single-next' : 'still-curl-single-prev'} ${CURL_SINGLE_MS}ms cubic-bezier(0.22, 0.68, 0.28, 1) forwards`,
                } as unknown as ViewStyle,
              ]}
            >
              <View
                style={[
                  StyleSheet.absoluteFill,
                  styles.leafFace,
                  {
                    backgroundColor: palette.background,
                    borderRightWidth: 1,
                    borderRightColor: leafEdge,
                    boxShadow: isNight ? '12px 0 36px rgba(0,0,0,0.54)' : '10px 0 32px rgba(18,26,22,0.2)',
                    backfaceVisibility: 'hidden',
                  } as unknown as ViewStyle,
                ]}
              >
                {activeEvent.snapshotDataUrl ? (
                  <Image
                    resizeMode="contain"
                    source={{ uri: activeEvent.snapshotDataUrl }}
                    style={StyleSheet.absoluteFill}
                  />
                ) : (
                  <FaintPaperLines color={palette.line} wide />
                )}
                <View style={[StyleSheet.absoluteFill, { backgroundImage: sheenFront } as unknown as ViewStyle]} />
              </View>
            </View>
          )}
        </View>
      ) : null}

      {dragPeel && mode === 'curl' ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.stage,
            { perspective: '1600px', pointerEvents: 'none' } as unknown as ViewStyle,
          ]}
        >
          <View
            style={[
              styles.dragPeelLeaf,
              dragPeel.direction === 'next' ? styles.dragPeelRight : styles.dragPeelLeft,
              {
                width: `${Math.round(Math.max(10, dragPeel.progress * (doubleSpread ? 50 : 62)))}%`,
                backgroundColor: palette.surface,
                borderColor: leafEdge,
                backgroundImage: dragPeel.direction === 'next'
                  ? `linear-gradient(135deg, ${palette.surface} 0%, ${palette.background} 58%, ${shadowColor} 100%)`
                  : `linear-gradient(225deg, ${palette.surface} 0%, ${palette.background} 58%, ${shadowColor} 100%)`,
                boxShadow: isNight ? '0 0 36px rgba(0,0,0,0.6)' : '0 0 28px rgba(18,26,22,0.2)',
              } as unknown as ViewStyle,
            ]}
          />
        </View>
      ) : null}

      {mode === 'curl' && interactiveCorners ? (
        <>
          <View
            accessibilityLabel="卷角上一页"
            accessibilityRole="button"
            testID="reader-curl-corner-prev"
            style={[styles.cornerZone, styles.cornerLeft]}
            {...({ onMouseDown: startCornerDrag('prev') } as object)}
          >
            <View
              style={[
                styles.dogEar,
                styles.dogEarLeft,
                {
                  backgroundImage: `linear-gradient(45deg, ${withAlpha(palette.surface, 0.96)} 0%, ${withAlpha(palette.background, 0.98)} 48%, ${shadowSoft} 52%, transparent 56%)`,
                  borderColor: withAlpha(palette.line, 0.7),
                  pointerEvents: 'none',
                } as unknown as ViewStyle,
              ]}
            />
          </View>
          <View
            accessibilityLabel="卷角下一页"
            accessibilityRole="button"
            testID="reader-curl-corner-next"
            style={[styles.cornerZone, styles.cornerRight]}
            {...({ onMouseDown: startCornerDrag('next') } as object)}
          >
            <View
              style={[
                styles.dogEar,
                styles.dogEarRight,
                {
                  backgroundImage: `linear-gradient(315deg, ${withAlpha(palette.surface, 0.96)} 0%, ${withAlpha(palette.background, 0.98)} 48%, ${shadowSoft} 52%, transparent 56%)`,
                  borderColor: withAlpha(palette.line, 0.7),
                  pointerEvents: 'none',
                } as unknown as ViewStyle,
              ]}
            />
          </View>
        </>
      ) : null}
    </>
  );
}

function FaintPaperLines({ color, wide = false }: { color: string; wide?: boolean }) {
  const widths: Array<`${number}%`> = wide
    ? ['58%', '86%', '84%', '88%', '76%', '85%', '82%', '64%']
    : ['72%', '88%', '84%', '90%', '78%', '86%', '62%'];
  return (
    <View style={[styles.faintLines, { paddingHorizontal: wide ? '12%' : '14%' }]}>
      {widths.map((w, idx) => (
        <View
          key={idx}
          style={{
            width: w,
            height: idx === 0 ? 12 : 7,
            marginBottom: idx === 0 ? 18 : 11,
            borderRadius: 4,
            backgroundColor: withAlpha(color, idx === 0 ? 0.48 : 0.3),
          }}
        />
      ))}
    </View>
  );
}

/**
 * 移动端翻页动效层（iOS / Android Native Animated），在仿真与左右模式切换页时提供物理过渡反馈。
 */
export function MobilePageTurnOverlay({
  mode,
  palette,
  turnEvent,
}: {
  mode: ReaderPageTurnMode;
  turnEvent: PageTurnEvent | null;
  palette: PageTurnPalette;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const [visible, setVisible] = useState<{ direction: 'next' | 'prev'; seq: number } | null>(null);

  useEffect(() => {
    if (mode === 'scroll' || !turnEvent) return;
    setVisible({ direction: turnEvent.direction, seq: turnEvent.seq });
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: mode === 'curl' ? 380 : 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setVisible(null);
    });
  }, [mode, progress, turnEvent?.seq]);

  if (mode === 'scroll' || !visible) return null;

  const isNext = visible.direction === 'next';
  if (mode === 'slide') {
    const translateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: isNext ? [220, -220] : [-220, 220],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.25, 1],
      outputRange: [0, 0.16, 0],
    });
    return (
      <View style={[StyleSheet.absoluteFill, styles.stage, { pointerEvents: 'none' }]}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: palette.isNight ? '#000000' : '#18221D',
              opacity,
              transform: [{ translateX }],
            },
          ]}
        />
      </View>
    );
  }

  const rotateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: isNext ? ['0deg', '-92deg'] : ['-92deg', '0deg'],
  });
  const opacity = progress.interpolate({
    inputRange: [0, 0.65, 1],
    outputRange: [0.92, 0.55, 0],
  });

  return (
    <View style={[StyleSheet.absoluteFill, styles.stage, { pointerEvents: 'none' }]}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: palette.surface,
            borderRightWidth: 1,
            borderRightColor: palette.line,
            opacity,
            transformOrigin: 'left center',
            transform: [{ perspective: 1200 }, { rotateY }],
          } as unknown as ViewStyle,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { zIndex: 14, overflow: 'hidden' },
  doubleLeaf: { position: 'absolute', top: 0, bottom: 0, width: '50%' },
  doubleLeafRight: { left: '50%' },
  doubleLeafLeft: { left: 0 },
  leafFace: { overflow: 'hidden' },
  faintLines: { flex: 1, justifyContent: 'center', opacity: 0.42 },
  dragPeelLeaf: { position: 'absolute', top: 0, bottom: 0, borderWidth: StyleSheet.hairlineWidth },
  dragPeelRight: { right: 0 },
  dragPeelLeft: { left: 0 },
  cornerZone: { position: 'absolute', bottom: 0, width: 64, height: 64, zIndex: 22 },
  cornerLeft: { left: 0 },
  cornerRight: { right: 0 },
  dogEar: { position: 'absolute', bottom: 0, width: 42, height: 42 },
  dogEarLeft: { left: 0, borderTopRightRadius: 10 },
  dogEarRight: { right: 0, borderTopLeftRadius: 10 },
});
