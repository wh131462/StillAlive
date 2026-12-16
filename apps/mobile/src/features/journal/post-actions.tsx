import { useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SymbolView } from 'expo-symbols';
import type { Post } from '@still-alive/types';
import { colors } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { feedback } from '../../shared/feedback';
import { createThemedStyles } from '../../shared/theme/app-theme';

type ActionIcon = ComponentProps<typeof SymbolView>['name'];

export function PostActionButton({ accessibilityLabel, accessibilityState, disabled = false, icon, label, onPress, selected = false }: { accessibilityLabel: string; accessibilityState?: ComponentProps<typeof Pressable>['accessibilityState']; disabled?: boolean; icon: ActionIcon; label: string; onPress(): void; selected?: boolean }) {
  return <Pressable
    accessibilityLabel={accessibilityLabel}
    accessibilityRole="button"
    accessibilityState={accessibilityState}
    disabled={disabled}
    hitSlop={4}
    onPress={(event) => {
      event.stopPropagation();
      onPress();
    }}
    style={({ pressed }) => [styles.actionButton, selected && styles.actionButtonSelected, disabled && styles.actionButtonDisabled, pressed && styles.actionButtonPressed]}
  >
    <SymbolView name={icon} size={14} tintColor={selected ? colors.life : colors.inkFaint} type="hierarchical" />
    <Text style={[styles.actionLabel, selected && styles.actionLabelSelected]}>{label}</Text>
  </Pressable>;
}

export function PostLikeButton({ post }: { post: Post }) {
  const { setPostLiked } = useAppState();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const toggle = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await setPostLiked(post.id, !post.liked);
    } catch (cause) {
      feedback.alert('操作失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return <PostActionButton
    accessibilityLabel={post.liked ? '取消喜欢这条记录' : '喜欢这条记录'}
    accessibilityState={{ selected: post.liked, disabled: busy }}
    disabled={busy}
    icon={post.liked ? { android: 'favorite', ios: 'heart.fill', web: 'favorite' } : { android: 'favorite_border', ios: 'heart', web: 'favorite_border' }}
    label={post.liked ? '已喜欢' : '喜欢'}
    onPress={() => void toggle()}
    selected={post.liked}
  />;
}

export function PostLikedMark() {
  return <SymbolView accessibilityLabel="已喜欢" name={{ android: 'favorite', ios: 'heart.fill', web: 'favorite' }} size={12} tintColor={colors.life} style={styles.likedMark} type="hierarchical" />;
}

const styles = createThemedStyles(() => StyleSheet.create({
  actionButton: { minHeight: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12 },
  actionButtonSelected: { backgroundColor: colors.lifeLight },
  actionButtonDisabled: { opacity: 0.55 },
  actionButtonPressed: { backgroundColor: colors.lineSoft, opacity: 0.72 },
  actionLabel: { color: colors.inkFaint, fontSize: 12, fontWeight: '500' },
  actionLabelSelected: { color: colors.life, fontWeight: '600' },
  likedMark: { marginLeft: 2 },
}));
