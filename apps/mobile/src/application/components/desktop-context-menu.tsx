import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { createThemedStyles, floatingShadow } from '../../shared/theme/app-theme';

export interface DesktopContextMenuItem {
  id: string;
  label: string;
  onPress(): void;
  destructive?: boolean;
}

interface DesktopContextMenuProps {
  items: DesktopContextMenuItem[];
  onClose(): void;
  x: number;
  y: number;
}

/** 跟随右键位置的桌面上下文菜单；点击空白处或 Esc 关闭。 */
export function DesktopContextMenu({ items, onClose, x, y }: DesktopContextMenuProps) {
  const { height, width } = useWindowDimensions();
  const menuWidth = 190;
  const menuHeight = items.length * 34 + 8;
  const left = Math.max(8, Math.min(x, width - menuWidth - 8));
  const top = Math.max(8, Math.min(y, height - menuHeight - 8));

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <View style={[styles.overlay, { pointerEvents: 'box-none' }]}>
      <Pressable accessible={false} onPress={onClose} style={styles.dismiss} />
      <View accessibilityLabel="上下文菜单" accessibilityRole="menu" style={[styles.menu, { left, top }]}>
        {items.map((item) => (
          <Pressable
            accessibilityRole="menuitem"
            key={item.id}
            onPress={() => {
              onClose();
              item.onPress();
            }}
           style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}
          >
            <Text style={[styles.itemText, item.destructive && styles.itemTextDestructive]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 110 },
  dismiss: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  menu: {
    position: 'absolute',
    width: 190,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.sheet,
    ...floatingShadow()
  },
  item: { minHeight: 34, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: 5 },
  itemPressed: { backgroundColor: colors.lifeLight },
  itemText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '600' },
  itemTextDestructive: { color: colors.danger }
}));
