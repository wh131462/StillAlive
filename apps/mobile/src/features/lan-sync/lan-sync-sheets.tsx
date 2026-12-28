import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { Book, LanSyncScope, Media, MusicTrack, Person, Post } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';
import { FeedbackDialog } from '../../shared/components/feedback-dialog';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { ALL_LAN_SYNC_SCOPES, LAN_SYNC_SCOPES } from './lan-sync-merge';
import type { LanShareItemKind, LanSyncMode } from './lan-protocol';

function normalizeEndpointInput(raw: string): string {
  return raw.replace(/：/g, ':').replace(/\s+/g, '');
}

export function ManualConnectDialog({
  onClose,
  onConnect,
  open,
}: {
  onClose(): void;
  onConnect(host: string, port: number): Promise<void>;
  open: boolean;
}) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const normalized = normalizeEndpointInput(address);

  const handleChange = (next: string) => {
    setAddress(normalizeEndpointInput(next));
    if (error) setError(null);
  };

  const handlePaste = async () => {
    try {
      const value = await Clipboard.getStringAsync();
      if (value) handleChange(value);
    } catch {
      // ignore
    }
  };

  const submit = async () => {
    const match = normalized.match(/^([0-9a-zA-Z.:-]+):(\d{1,5})$/);
    if (!match) {
      setError('请输入 IP:端口，例如 192.168.1.20:42426');
      return;
    }
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      setError('端口需在 1–65535 之间');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onConnect(match[1], port);
      setAddress('');
      onClose();
    } catch {
      // error alert already shown by caller
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FeedbackDialog onBackdropPress={onClose} onRequestClose={onClose}>
      <Text style={styles.dialogTitle}>手动连接</Text>
      <View style={styles.inputWithAction}>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          keyboardType="numbers-and-punctuation"
          onChangeText={handleChange}
          onSubmitEditing={() => void submit()}
          placeholder="例如 192.168.1.20:42426"
          placeholderTextColor={colors.inkFaint}
          returnKeyType="go"
          style={styles.inputInline}
          value={address}
        />
        <Pressable accessibilityLabel="粘贴地址" accessibilityRole="button" onPress={() => void handlePaste()} style={({ pressed }) => [styles.pasteButton, pressed && styles.pressed]}>
          <Text style={styles.pasteText}>粘贴</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      <View style={styles.dialogActions}>
        <Pressable onPress={onClose} style={[styles.button, styles.secondaryButton]}>
          <Text style={styles.secondaryText}>取消</Text>
        </Pressable>
        <Pressable
          disabled={submitting || !normalized}
          onPress={() => void submit()}
          style={[styles.button, styles.primaryButton, (submitting || !normalized) && styles.disabled]}
        >
          <Text style={styles.primaryText}>{submitting ? '连接中' : '连接'}</Text>
        </Pressable>
      </View>
    </FeedbackDialog>
  );
}

const SYNC_MODES: ReadonlyArray<{ id: LanSyncMode; label: string }> = [
  { id: 'bidirectional', label: '双向合并' },
  { id: 'push', label: '发送到对方' },
  { id: 'pull', label: '从对方拉取' },
];

export function LanSyncScopeSheet({
  onClose,
  onConfirm,
  open,
}: {
  onClose(): void;
  onConfirm(scopes: LanSyncScope[], mode: LanSyncMode): void;
  open: boolean;
}) {
  const [selected, setSelected] = useState<LanSyncScope[]>(ALL_LAN_SYNC_SCOPES);
  const [mode, setMode] = useState<LanSyncMode>('bidirectional');

  const toggle = (scope: LanSyncScope) => {
    setSelected((current) =>
      current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope],
    );
  };

  return (
    <DraggableBottomSheet accessibilityLabel="选择同步模块" onClose={onClose} open={open} sheetStyle={styles.sheet}>
      <Text style={styles.sheetTitle}>选择同步内容</Text>
      <View style={styles.modeRow}>
        {SYNC_MODES.map((item) => {
          const active = mode === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setMode(item.id)}
              style={[styles.modeChip, active && styles.modeChipActive]}
            >
              <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.scopeList}>
        {LAN_SYNC_SCOPES.map((item) => {
          const checked = selected.includes(item.id);
          return (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              onPress={() => toggle(item.id)}
              style={({ pressed }) => [styles.scopeRow, pressed && styles.pressed]}
            >
              <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                {checked ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={13} tintColor={colors.onLife} type="hierarchical" /> : null}
              </View>
              <View style={styles.scopeCopy}>
                <Text style={styles.scopeLabel}>{item.label}</Text>
                <Text style={styles.scopeDesc}>{item.description}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.vaultNote}>密码本与 API Key 不会参与局域网同步。</Text>
      <View style={styles.dialogActions}>
        <Pressable onPress={onClose} style={[styles.button, styles.secondaryButton]}>
          <Text style={styles.secondaryText}>取消</Text>
        </Pressable>
        <Pressable
          disabled={!selected.length}
          onPress={() => { onConfirm(selected, mode); onClose(); }}
          style={[styles.button, styles.primaryButton, !selected.length && styles.disabled]}
        >
          <Text style={styles.primaryText}>发起同步</Text>
        </Pressable>
      </View>
    </DraggableBottomSheet>
  );
}

const SHARE_TABS: ReadonlyArray<{ id: LanShareItemKind; label: string }> = [
  { id: 'post', label: '记录' },
  { id: 'person', label: '人物' },
  { id: 'book', label: '书籍' },
  { id: 'music', label: '音乐' },
  { id: 'photo', label: '照片' },
];

type ShareCandidate =
  | { id: string; kind: 'post'; title: string; subtitle: string; data: Post }
  | { id: string; kind: 'person'; title: string; subtitle: string; data: Person }
  | { id: string; kind: 'book'; title: string; subtitle: string; data: Book }
  | { id: string; kind: 'music'; title: string; subtitle: string; data: MusicTrack }
  | { id: string; kind: 'photo'; title: string; subtitle: string; data: Media };

export function LanShareItemSheet({
  onClose,
  onSelect,
  open,
}: {
  onClose(): void;
  onSelect(item: { kind: 'post'; data: Post } | { kind: 'person'; data: Person } | { kind: 'book'; data: Book } | { kind: 'music'; data: MusicTrack } | { kind: 'photo'; data: Media }): void;
  open: boolean;
}) {
  const { books, media, musicTracks, people, posts } = useAppState();
  const [tab, setTab] = useState<LanShareItemKind>('post');
  const [query, setQuery] = useState('');

  const items = useMemo<ShareCandidate[]>(() => {
    const q = query.trim().toLowerCase();
    let list: ShareCandidate[] = [];
    if (tab === 'post') {
      list = posts.map((post) => ({
        id: post.id,
        kind: 'post',
        title: post.dayKey,
        subtitle: post.bodyMarkdown.replace(/\s+/g, ' ').trim().slice(0, 60) || '空白记录',
        data: post,
      }));
    } else if (tab === 'person') {
      list = people.map((person) => ({
        id: person.id,
        kind: 'person',
        title: person.nickname || person.name,
        subtitle: person.relationToMe || person.bio || '人物',
        data: person,
      }));
    } else if (tab === 'book') {
      list = books.map((book) => ({
        id: book.id,
        kind: 'book',
        title: book.title,
        subtitle: [book.author, book.format.toUpperCase()].filter(Boolean).join(' · '),
        data: book,
      }));
    } else if (tab === 'music') {
      list = musicTracks.map((track) => ({
        id: track.id,
        kind: 'music',
        title: track.title,
        subtitle: [track.artist, track.album].filter(Boolean).join(' · ') || '音乐',
        data: track,
      }));
    } else {
      list = media
        .filter((item) => item.kind === 'image' || item.mimeType.startsWith('image/'))
        .map((item) => ({
          id: item.id,
          kind: 'photo',
          title: item.originalName || item.id,
          subtitle: item.createdAt.slice(0, 10),
          data: item,
        }));
    }
    if (!q) return list.slice(0, 60);
    return list.filter((item) => item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)).slice(0, 60);
  }, [books, media, musicTracks, people, posts, query, tab]);

  return (
    <DraggableBottomSheet accessibilityLabel="选择要发送的内容" onClose={onClose} open={open} sheetStyle={[styles.sheet, styles.shareSheet]}>
      <Text style={styles.sheetTitle}>发送单条内容</Text>
      <View style={styles.tabs}>
        {SHARE_TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[styles.tabChip, tab === t.id && styles.tabChipActive]}>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        onChangeText={setQuery}
        placeholder="搜索…"
        placeholderTextColor={colors.inkFaint}
        style={styles.searchInput}
        value={query}
      />
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<Text style={styles.emptyText}>没有匹配内容</Text>}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => {
              if (item.kind === 'post') onSelect({ kind: 'post', data: item.data });
              else if (item.kind === 'person') onSelect({ kind: 'person', data: item.data });
              else if (item.kind === 'book') onSelect({ kind: 'book', data: item.data });
              else if (item.kind === 'music') onSelect({ kind: 'music', data: item.data });
              else onSelect({ kind: 'photo', data: item.data });
              onClose();
            }}
            style={({ pressed }) => [styles.candidateRow, pressed && styles.pressed]}
          >
            <Text numberOfLines={1} style={styles.candidateTitle}>{item.title}</Text>
            <Text numberOfLines={1} style={styles.candidateSub}>{item.subtitle}</Text>
          </Pressable>
        )}
        style={styles.candidateList}
      />
    </DraggableBottomSheet>
  );
}

const styles = createThemedStyles(() => ({
  dialogTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 18, fontWeight: '700' },
  inputWithAction: {
    marginTop: spacing.md,
    minHeight: 46,
    paddingLeft: spacing.md,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.paper,
  },
  inputInline: {
    flex: 1,
    minHeight: 44,
    color: colors.ink,
    fontFamily: typography.mono,
    fontSize: 14,
    ...TABULAR_NUMS,
  },
  pasteButton: {
    minHeight: 32,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.lifeLight,
  },
  pasteText: { color: colors.life, fontSize: 12, fontWeight: '600' },
  errorText: { marginTop: spacing.xs, color: colors.danger, fontSize: 12 },
  dialogActions: { marginTop: spacing.lg, flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  button: { minHeight: 42, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  secondaryButton: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet },
  primaryButton: { backgroundColor: colors.life },
  secondaryText: { color: colors.inkSoft, fontSize: 14, fontWeight: '600' },
  primaryText: { color: colors.onLife, fontSize: 14, fontWeight: '700' },
  sheet: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet },
  shareSheet: { maxHeight: '78%' },
  sheetTitle: { marginBottom: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 17, fontWeight: '700' },
  modeRow: { flexDirection: 'row', gap: 6, marginBottom: spacing.sm },
  modeChip: { flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheetSubtle },
  modeChipActive: { borderColor: colors.life, backgroundColor: colors.lifeLight },
  modeChipText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  modeChipTextActive: { color: colors.life, fontWeight: '700' },
  scopeList: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, overflow: 'hidden' },
  scopeRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  checkbox: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.line, borderRadius: 5, backgroundColor: colors.sheet },
  checkboxChecked: { borderColor: colors.life, backgroundColor: colors.life },
  scopeCopy: { flex: 1 },
  scopeLabel: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  scopeDesc: { marginTop: 1, color: colors.inkFaint, fontSize: 11 },
  vaultNote: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 11 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: spacing.sm },
  tabChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheetSubtle },
  tabChipActive: { borderColor: colors.life, backgroundColor: colors.life },
  tabText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: colors.onLife },
  searchInput: {
    minHeight: 40,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    color: colors.ink,
    fontSize: 13,
  },
  candidateList: { maxHeight: 340 },
  candidateRow: { paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  candidateTitle: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  candidateSub: { marginTop: 2, color: colors.inkFaint, fontSize: 12 },
  emptyText: { paddingVertical: spacing.xl, color: colors.inkFaint, fontSize: 13, textAlign: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
}));
