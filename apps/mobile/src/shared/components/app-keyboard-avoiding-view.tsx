import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { Dimensions, Keyboard, LayoutAnimation, Platform, StyleSheet, View } from 'react-native';
import type { KeyboardEvent, KeyboardMetrics, LayoutChangeEvent } from 'react-native';

type AppKeyboardAvoidingViewProps = ComponentProps<typeof View> & {
  behavior?: 'height' | 'position' | 'padding';
  enabled?: boolean;
  keyboardVerticalOffset?: number;
  mode?: 'active' | 'system';
};

function readKeyboardScreenY(metrics: KeyboardMetrics | undefined): number | null {
  if (!metrics || metrics.height <= 0 || metrics.screenY <= 0) return null;
  return metrics.screenY;
}

function readBasePaddingBottom(style: ComponentProps<typeof View>['style']): number {
  const flattened = StyleSheet.flatten(style);
  if (!flattened) return 0;
  if (typeof flattened.paddingBottom === 'number') return flattened.paddingBottom;
  if (typeof flattened.paddingVertical === 'number') return flattened.paddingVertical;
  if (typeof flattened.padding === 'number') return flattened.padding;
  return 0;
}

export function AppKeyboardAvoidingView({
  behavior: _behavior,
  enabled = true,
  keyboardVerticalOffset = 0,
  mode = 'active',
  onLayout,
  style,
  ...props
}: AppKeyboardAvoidingViewProps) {
  const active = Platform.OS !== 'web' && mode === 'active' && enabled;
  const viewRef = useRef<View>(null);
  const keyboardScreenYRef = useRef<number | null>(null);
  const bottomOffsetRef = useRef(0);
  const mountedRef = useRef(true);
  const measureTokenRef = useRef(0);
  const activeRef = useRef(active);
  const verticalOffsetRef = useRef(keyboardVerticalOffset);
  const [bottomOffset, setBottomOffset] = useState(0);

  activeRef.current = active;
  verticalOffsetRef.current = keyboardVerticalOffset;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyBottomOffset = useCallback((nextOffset: number, event?: KeyboardEvent) => {
    const clamped = Math.max(0, Math.ceil(nextOffset));
    if (clamped === bottomOffsetRef.current) return;
    if (Platform.OS === 'ios' && event && event.duration > 0) {
      LayoutAnimation.configureNext({
        duration: Math.max(event.duration, 10),
        update: {
          duration: Math.max(event.duration, 10),
          type: LayoutAnimation.Types[event.easing] || 'keyboard',
        },
      });
    }
    bottomOffsetRef.current = clamped;
    setBottomOffset(clamped);
  }, []);

  const updateOffset = useCallback((event?: KeyboardEvent) => {
    const token = ++measureTokenRef.current;
    const keyboardScreenY = keyboardScreenYRef.current;
    if (!activeRef.current || keyboardScreenY === null) {
      applyBottomOffset(0, event);
      return;
    }
    viewRef.current?.measureInWindow((_x, y, _width, height) => {
      if (!mountedRef.current || token !== measureTokenRef.current || !activeRef.current || keyboardScreenYRef.current === null) {
        return;
      }
      if (!Number.isFinite(y) || !Number.isFinite(height) || height <= 0) return;
      // 使用 screen.height 而非 window.height：Android edge-to-edge 下 window 高度不包含系统栏。
      const screenHeight = Dimensions.get('screen').height;
      const viewBottom = Math.min(y + height, screenHeight);
      const keyboardTop = keyboardScreenYRef.current - verticalOffsetRef.current;
      applyBottomOffset(viewBottom - keyboardTop, event);
    });
  }, [applyBottomOffset]);

  useEffect(() => {
    if (!active) {
      keyboardScreenYRef.current = null;
      measureTokenRef.current += 1;
      applyBottomOffset(0);
      return;
    }

    let frameId: number | null = null;
    if (Keyboard.isVisible()) {
      const initialScreenY = readKeyboardScreenY(Keyboard.metrics());
      if (initialScreenY !== null) {
        keyboardScreenYRef.current = initialScreenY;
        frameId = requestAnimationFrame(() => updateOffset());
      }
    }

    const onShow = (event: KeyboardEvent) => {
      keyboardScreenYRef.current = readKeyboardScreenY(event.endCoordinates);
      updateOffset(event);
    };

    const onHide = (event: KeyboardEvent) => {
      keyboardScreenYRef.current = null;
      measureTokenRef.current += 1;
      applyBottomOffset(0, event);
    };

    const subscriptions = Platform.OS === 'ios'
      ? [
          Keyboard.addListener('keyboardWillShow', onShow),
          Keyboard.addListener('keyboardWillChangeFrame', onShow),
          Keyboard.addListener('keyboardWillHide', onHide),
        ]
      : [
          Keyboard.addListener('keyboardDidShow', onShow),
          Keyboard.addListener('keyboardDidHide', onHide),
        ];

    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      subscriptions.forEach((subscription) => subscription.remove());
    };
  }, [active, applyBottomOffset, updateOffset]);

  useEffect(() => {
    if (active && keyboardScreenYRef.current !== null) updateOffset();
  }, [active, keyboardVerticalOffset, updateOffset]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    onLayout?.(event);
    if (activeRef.current && keyboardScreenYRef.current !== null) updateOffset();
  }, [onLayout, updateOffset]);

  if (!active) {
    return <View {...props} collapsable={false} onLayout={onLayout} ref={viewRef} style={style} />;
  }

  const basePaddingBottom = readBasePaddingBottom(style);
  const resolvedStyle = bottomOffset > 0
    ? [style, { paddingBottom: basePaddingBottom + bottomOffset }]
    : style;

  return <View {...props} collapsable={false} onLayout={handleLayout} ref={viewRef} style={resolvedStyle} />;
}
