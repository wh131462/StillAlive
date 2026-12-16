import { useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Path, Svg } from 'react-native-svg';
import type { Post } from '@still-alive/types';
import { colors } from '@still-alive/tokens';
import { useAppState } from '../../application/state/app-state';
import { feedback } from '../../shared/feedback';
import { createThemedStyles } from '../../shared/theme/app-theme';

const HEART_PATH = 'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z';
const FILLED_HEART_PATH = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';

export function PostActionButton({ accessibilityLabel, accessibilityState, disabled = false, icon, label, onPress }: { accessibilityLabel: string; accessibilityState?: ComponentProps<typeof Pressable>['accessibilityState']; disabled?: boolean; icon: ReactNode; label: string; onPress(): void }) {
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
    style={({ pressed }) => [styles.actionButton, disabled && styles.actionButtonDisabled, pressed && styles.actionButtonPressed]}
  >
    {icon}
    <Text style={styles.actionLabel}>{label}</Text>
  </Pressable>;
}

function PostLikeIcon({ filled }: { filled: boolean }) {
  return <Svg height={14} viewBox="0 0 24 24" width={14}><Path d={filled ? FILLED_HEART_PATH : HEART_PATH} fill={filled ? colors.life : colors.inkFaint} /></Svg>;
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
    icon={<PostLikeIcon filled={post.liked} />}
    label={post.liked ? '已喜欢' : '喜欢'}
    onPress={() => void toggle()}
  />;
}

const styles = createThemedStyles(() => StyleSheet.create({
  actionButton: { minHeight: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12 },
  actionButtonDisabled: { opacity: 0.55 },
  actionButtonPressed: { opacity: 0.72 },
  actionLabel: { color: colors.inkFaint, fontSize: 12, fontWeight: '500' },
}));
