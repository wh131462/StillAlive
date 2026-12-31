import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Animated, Dimensions, Easing, Modal, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComponentProps, ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { colors, radius, spacing } from '@still-alive/tokens';
import { AppKeyboardAvoidingView } from './app-keyboard-avoiding-view';
import { createThemedStyles, floatingShadow } from '../theme/app-theme';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

const DISMISS_THRESHOLD = 110;
const DISMISS_VELOCITY = 0.85;
const ANIMATION_DURATION = 240;

interface DraggableBottomSheetProps {
  children: ReactNode;
  open: boolean;
  onClose(): void;
  onRequestClose?(): void;
  accessibilityLabel?: string;
  accessibilityRole?: ComponentProps<typeof View>['accessibilityRole'];
  backdropStyle?: StyleProp<ViewStyle>;
  dismissDisabled?: boolean;
  handleStyle?: StyleProp<ViewStyle>;
  keyboardAvoiding?: boolean;
  sheetStyle?: StyleProp<ViewStyle>;
  /** 仅桌面弹窗生效：用于覆盖居中 Dialog 的宽度与内边距等。 */
  desktopSheetStyle?: StyleProp<ViewStyle>;
  statusBarTranslucent?: boolean;
}

/** Bottom-sheet shell with a consistent grabber and pull-down-to-dismiss gesture. */
export function DraggableBottomSheet(props: DraggableBottomSheetProps) {
  if (isDesktopShell()) return <DesktopDialog {...props} />;
  return <MobileBottomSheet {...props} />;
}

function MobileBottomSheet({ accessibilityLabel, accessibilityRole, backdropStyle, children, dismissDisabled = false, handleStyle, keyboardAvoiding = false, onClose, onRequestClose, open, sheetStyle, statusBarTranslucent = false }: DraggableBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const entryOffset = useRef(Math.max(Dimensions.get('screen').height, 640)).current;
  const translateY = useRef(new Animated.Value(entryOffset)).current;
  const dismissing = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    dismissing.current = false;
    translateY.setValue(entryOffset);
    Animated.timing(translateY, {
      toValue: 0,
      duration: ANIMATION_DURATION,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [entryOffset, open, translateY]);

  const dismiss = useCallback(() => {
    if (dismissDisabled) return;
    if (dismissing.current) return;
    dismissing.current = true;
    Animated.timing(translateY, {
      toValue: entryOffset,
      duration: ANIMATION_DURATION,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      if (finished) onClose();
    });
  }, [dismissDisabled, entryOffset, onClose, translateY]);

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dy > 6 && gesture.dy > Math.abs(gesture.dx),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => translateY.stopAnimation(),
    onPanResponderMove: (_, gesture) => translateY.setValue(Math.max(0, gesture.dy)),
    onPanResponderRelease: (_, gesture) => {
      if (dismissDisabled) {
        Animated.spring(translateY, { toValue: 0, damping: 22, stiffness: 260, mass: 0.8, useNativeDriver: Platform.OS !== 'web' }).start();
        return;
      }
      if (gesture.dy > DISMISS_THRESHOLD || gesture.vy > DISMISS_VELOCITY) {
        dismiss();
        return;
      }
      Animated.spring(translateY, { toValue: 0, damping: 22, stiffness: 260, mass: 0.8, useNativeDriver: Platform.OS !== 'web' }).start();
    },
    onPanResponderTerminate: () => Animated.spring(translateY, { toValue: 0, damping: 22, stiffness: 260, mass: 0.8, useNativeDriver: Platform.OS !== 'web' }).start(),
  }), [dismiss, dismissDisabled, translateY]);

  return (
    <Modal animationType="none" onRequestClose={onRequestClose ?? dismiss} statusBarTranslucent={statusBarTranslucent} transparent visible={open}>
      <AppKeyboardAvoidingView enabled={open && keyboardAvoiding} style={[styles.backdrop, { paddingTop: insets.top }, backdropStyle]}>
        <Pressable accessible={false} onPress={dismiss} style={styles.backdropDismiss} />
        <Animated.View accessibilityRole={accessibilityRole} accessibilityViewIsModal style={[styles.sheet, sheetStyle, styles.sheetTopAligned, { transform: [{ translateY }] }]}>
          <View {...pan.panHandlers} accessibilityLabel={accessibilityLabel ?? '向下拖动关闭'} accessibilityRole="button" hitSlop={{ top: 12, right: 24, bottom: 8, left: 24 }} style={styles.grabber}><View style={[styles.handle, handleStyle]} /></View>
          {children}
        </Animated.View>
      </AppKeyboardAvoidingView>
    </Modal>
  );
}

function DesktopDialog({ accessibilityLabel, accessibilityRole, backdropStyle, children, desktopSheetStyle, dismissDisabled = false, onClose, onRequestClose, open, sheetStyle }: DraggableBottomSheetProps) {
  const flattenedSheetStyle = StyleSheet.flatten(sheetStyle) ?? {};
  const hasTopInset = flattenedSheetStyle.paddingTop !== undefined || flattenedSheetStyle.padding !== undefined || flattenedSheetStyle.paddingVertical !== undefined;
  const hasBottomInset = flattenedSheetStyle.paddingBottom !== undefined || flattenedSheetStyle.padding !== undefined || flattenedSheetStyle.paddingVertical !== undefined;
  const normalizedLabel = accessibilityLabel?.replace('，向下拖动关闭', '，按 Escape 关闭');
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (dismissDisabled) return;
      (onRequestClose ?? onClose)();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismissDisabled, onClose, onRequestClose, open]);

  return (
    <Modal animationType="fade" onRequestClose={dismissDisabled ? () => undefined : (onRequestClose ?? onClose)} transparent visible={open}>
      <View style={[styles.dialogBackdrop, backdropStyle]}>
        <Pressable accessible={false} onPress={dismissDisabled ? undefined : onClose} style={styles.dialogDismiss} />
        <View accessibilityLabel={normalizedLabel} accessibilityRole={accessibilityRole} accessibilityViewIsModal style={[sheetStyle, styles.dialogSheet, !hasTopInset && styles.dialogTopInset, !hasBottomInset && styles.dialogBottomInset, desktopSheetStyle]}>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = createThemedStyles(() => ({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop },
  backdropDismiss: { flex: 1, width: '100%' },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.sheet,
    ...floatingShadow(),
    elevation: 6,
  },
  dialogBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.backdrop },
  dialogDismiss: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  dialogTopInset: { paddingTop: spacing.lg },
  dialogBottomInset: { paddingBottom: spacing.lg },
  dialogSheet: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '88%',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    backgroundColor: colors.sheet,
    ...floatingShadow()
  },
  sheetTopAligned: { paddingTop: 0 },
  grabber: { width: 64, height: 20, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  handle: { width: 38, height: 4, borderRadius: 2, backgroundColor: colors.line },
}));
