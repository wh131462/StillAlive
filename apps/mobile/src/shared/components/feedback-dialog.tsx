import { useEffect, type PropsWithChildren } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing } from '@still-alive/tokens';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { AppKeyboardAvoidingView } from './app-keyboard-avoiding-view';
import { createThemedStyles, floatingShadow } from '../theme/app-theme';

interface FeedbackDialogProps extends PropsWithChildren {
  onBackdropPress?: () => void;
  onRequestClose(): void;
}

export function FeedbackDialog({ children, onBackdropPress, onRequestClose }: FeedbackDialogProps) {
  const insets = useSafeAreaInsets();
  const desktop = isDesktopShell();

  useEffect(() => {
    if (!desktop || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onRequestClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [desktop, onRequestClose]);

  return (
    <Modal animationType="fade" onRequestClose={onRequestClose} transparent visible>
      <AppKeyboardAvoidingView style={[styles.backdrop, { paddingTop: Math.max(spacing.lg, insets.top) }]}>
        <Pressable accessible={false} onPress={onBackdropPress} style={StyleSheet.absoluteFill} />
        <View accessibilityRole="none" accessibilityViewIsModal style={[styles.surface, desktop && styles.desktopSurface]}>
          {children}
        </View>
      </AppKeyboardAvoidingView>
    </Modal>
  );
}

const styles = createThemedStyles(() => ({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.backdropStrong },
  surface: { width: '100%', maxWidth: 420, maxHeight: '100%', padding: spacing.xl, borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.sheet, ...floatingShadow(), elevation: 8 },
  desktopSurface: { padding: 22, borderRadius: 12 },
}));
