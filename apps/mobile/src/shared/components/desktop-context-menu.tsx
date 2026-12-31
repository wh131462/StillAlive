import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, floatingShadow } from '../theme/app-theme';

export interface DesktopContextMenuItem {
  id: string;
  label: string;
  onPress(): void;
  destructive?: boolean;
  separatorBefore?: boolean;
}

interface DesktopContextMenuProps {
  items: DesktopContextMenuItem[];
  onClose(): void;
  x: number;
  y: number;
}

/** 跟随右键位置的桌面上下文菜单；点击空白处、Esc、滚轮或窗口失焦时关闭。 */
export function DesktopContextMenu({ items, onClose, x, y }: DesktopContextMenuProps) {
  const { height, width } = useWindowDimensions();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const separatorCount = items.filter((item) => item.separatorBefore).length;
  const menuWidth = 188;
  const menuHeight = items.length * 30 + separatorCount * 9 + 10;
  const left = Math.max(8, Math.min(x, width - menuWidth - 8));
  const top = Math.max(8, Math.min(y, height - menuHeight - 8));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    const onDismiss = (): void => onClose();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onDismiss);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('wheel', onDismiss, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('wheel', onDismiss);
    };
  }, [onClose]);

  return (
    <View style={[styles.overlay, { pointerEvents: 'box-none' }]}>
      <Pressable accessible={false} onPress={onClose} style={styles.dismiss} />
      <View accessibilityLabel="上下文菜单" accessibilityRole="menu" style={[styles.menu, { left, top }]}>
        {items.map((item) => {
          const hovered = hoveredId === item.id;
          return (
            <View key={item.id}>
              {item.separatorBefore ? <View style={styles.separator} /> : null}
              <Pressable
                accessibilityRole="menuitem"
                onHoverIn={() => setHoveredId(item.id)}
                onHoverOut={() => setHoveredId((current) => current === item.id ? null : current)}
                onPress={() => {
                  onClose();
                  item.onPress();
                }}
                style={({ pressed }) => [
                  styles.item,
                  hovered && (item.destructive ? styles.itemDestructiveHover : styles.itemHover),
                  pressed && styles.itemPressed,
                ]}
              >
                <Text numberOfLines={1} style={[styles.itemText, item.destructive && styles.itemTextDestructive]}>{item.label}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 110 },
  dismiss: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  menu: {
    position: 'absolute',
    width: 188,
    padding: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    backgroundColor: colors.sheet,
    ...floatingShadow(),
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 6,
    backgroundColor: colors.line,
  },
  item: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radius.sm + 2,
  },
  itemHover: { backgroundColor: colors.chrome.hover },
  itemDestructiveHover: { backgroundColor: colors.dangerLight },
  itemPressed: { opacity: 0.72 },
  itemText: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '500' },
  itemTextDestructive: { color: colors.danger },
}));
