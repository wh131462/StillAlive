import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { colors, getActiveColorTheme, radius, spacing, typography } from '@still-alive/tokens';
import type { LanMessageRecord } from '@still-alive/types';
import { useLanSync } from '../../application/lan-sync/lan-sync-provider';
import { useAppState } from '../../application/state/app-state';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { FileTypeIcon } from '../../shared/components/file-type-icon';
import { classifyFileTypeVisual } from '../../shared/core/file-type-visual';
import { reportLanError } from './lan-errors';
import {
  cleanupStagedAttachment,
  clipboardEventHasAttachments,
  type LanStagedAttachment,
  materializeDataImages,
  materializeDomFiles,
  materializeWebClipboardEvent,
  pickLanAttachments,
  resolveMediaListToAttachments,
} from './lan-clipboard';
import { extractStillAliveMediaRefs, hasExtractableMediaText } from './lan-clipboard-parse';
import { classifyLanFile, previewLanFile, saveOrShareLanFile } from './lan-file-importer';
import {
  buildChatTimelineItems,
  type ChatTimelineItem,
  formatChatTimeCompact,
  formatChatTimeFull,
} from './lan-chat-timeline';
import type { LanShareItemBundle } from './lan-protocol';

const LAN_SCROLLBAR_STYLE_ID = 'still-alive-lan-scrollbar-style';
const COMPOSER_MIN_HEIGHT = 38;
const COMPOSER_MAX_HEIGHT = 120;

function buildLanScrollbarCss(theme: ReturnType<typeof getActiveColorTheme>): string {
  const thumb = theme === 'midnight'
    ? 'rgba(240, 242, 235, 0.22)'
    : theme === 'sand'
      ? 'rgba(46, 38, 31, 0.20)'
      : 'rgba(29, 36, 32, 0.20)';
  const thumbHover = theme === 'midnight'
    ? 'rgba(240, 242, 235, 0.38)'
    : theme === 'sand'
      ? 'rgba(46, 38, 31, 0.36)'
      : 'rgba(29, 36, 32, 0.36)';

  return `
    #lan-composer-input {
      outline: none;
      resize: none;
      scrollbar-gutter: stable;
    }
    #lan-composer-input,
    #lan-composer-tray,
    #lan-chat-list {
      scrollbar-width: thin;
      scrollbar-color: ${thumb} transparent;
    }
    #lan-composer-input::-webkit-scrollbar,
    #lan-composer-tray::-webkit-scrollbar,
    #lan-chat-list::-webkit-scrollbar {
      width: 5px;
      height: 5px;
    }
    #lan-composer-input::-webkit-scrollbar-track,
    #lan-composer-tray::-webkit-scrollbar-track,
    #lan-chat-list::-webkit-scrollbar-track {
      background: transparent;
    }
    #lan-composer-input::-webkit-scrollbar-thumb,
    #lan-composer-tray::-webkit-scrollbar-thumb,
    #lan-chat-list::-webkit-scrollbar-thumb {
      background: ${thumb};
      border-radius: 999px;
    }
    #lan-composer-input::-webkit-scrollbar-thumb:hover,
    #lan-composer-tray::-webkit-scrollbar-thumb:hover,
    #lan-chat-list::-webkit-scrollbar-thumb:hover {
      background: ${thumbHover};
    }
    #lan-composer-input::-webkit-scrollbar-corner,
    #lan-composer-tray::-webkit-scrollbar-corner,
    #lan-chat-list::-webkit-scrollbar-corner {
      background: transparent;
    }
  `;
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface LanChatPaneProps {
  onBack?(): void;
  onOpenSharePicker(): void;
  onOpenSyncSheet(): void;
  peerDeviceId: string;
}

export function LanChatPane({ onBack, onOpenSharePicker, onOpenSyncSheet, peerDeviceId }: LanChatPaneProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { media, savePost, today } = useAppState();
  const activeTheme = getActiveColorTheme();
  const listRef = useRef<FlatList<ChatTimelineItem>>(null);
  const inputRef = useRef<TextInput>(null);
  const composerCardRef = useRef<View>(null);
  const mediaRef = useRef(media);
  const stagedFilesRef = useRef<LanStagedAttachment[]>([]);
  const pastingRef = useRef(false);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const [draft, setDraft] = useState('');
  const [stagedFiles, setStagedFiles] = useState<LanStagedAttachment[]>([]);
  const [expandedTimeIds, setExpandedTimeIds] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const {
    cancelTransfer,
    connectToPeer,
    deletePeerHistory,
    disconnectPeer,
    importReceivedFile,
    importSharedItem,
    messagesByPeer,
    savedPeers,
    sendFiles,
    sendTextMessage,
    sessions,
    toggleTrustPeer,
    transfers,
  } = useLanSync();

  useEffect(() => {
    mediaRef.current = media;
  }, [media]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let styleEl = document.getElementById(LAN_SCROLLBAR_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = LAN_SCROLLBAR_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = buildLanScrollbarCss(activeTheme);
    return () => {
      styleEl?.remove();
    };
  }, [activeTheme]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const raw = (inputRef.current as unknown as HTMLTextAreaElement | null)
      ?? (document.getElementById('lan-composer-input') as HTMLTextAreaElement | null);
    if (!raw || !('style' in raw)) return;
    raw.style.height = 'auto';
    const nextScrollHeight = raw.scrollHeight || COMPOSER_MIN_HEIGHT;
    const clamped = Math.max(COMPOSER_MIN_HEIGHT, Math.min(COMPOSER_MAX_HEIGHT, nextScrollHeight));
    raw.style.height = `${clamped}px`;
    raw.style.overflowY = nextScrollHeight > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden';
  }, [draft, peerDeviceId]);

  useEffect(() => {
    stagedFilesRef.current = stagedFiles;
  }, [stagedFiles]);

  const clearStagedFiles = useCallback((items: LanStagedAttachment[]) => {
    for (const item of items) cleanupStagedAttachment(item);
  }, []);

  useEffect(() => {
    return () => {
      clearStagedFiles(stagedFilesRef.current);
      stagedFilesRef.current = [];
    };
  }, [clearStagedFiles]);

  const peer = savedPeers.find((p) => p.deviceId === peerDeviceId) ?? null;
  const session = sessions[peerDeviceId] ?? null;
  const connected = session?.state === 'connected';
  const messages = useMemo(() => messagesByPeer[peerDeviceId] ?? [], [messagesByPeer, peerDeviceId]);
  const timelineItems = useMemo(() => buildChatTimelineItems(messages), [messages]);
  const toggleTimeDivider = useCallback((id: string) => {
    setExpandedTimeIds((current) => ({ ...current, [id]: !current[id] }));
  }, []);
  const activeTransfers = useMemo(
    () => Object.values(transfers).filter((item) => item.peerDeviceId === peerDeviceId),
    [peerDeviceId, transfers],
  );

  const displayName = session?.peerDeviceName ?? peer?.deviceName ?? '设备';
  const trusted = Boolean(session?.trusted ?? peer?.trusted);

  const scrollToBottom = useCallback((animated: boolean) => {
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated });
    });
  }, []);

  useEffect(() => {
    if (stagedFilesRef.current.length > 0) {
      clearStagedFiles(stagedFilesRef.current);
      stagedFilesRef.current = [];
      setStagedFiles([]);
    }
    setExpandedTimeIds({});
    nearBottomRef.current = true;
    prevCountRef.current = messages.length;
    setShowScrollDown(false);
    scrollToBottom(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerDeviceId, scrollToBottom, clearStagedFiles]);

  useEffect(() => {
    if (messages.length > prevCountRef.current && nearBottomRef.current) {
      scrollToBottom(true);
    }
    prevCountRef.current = messages.length;
  }, [messages.length, scrollToBottom]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      if (nearBottomRef.current) scrollToBottom(true);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [scrollToBottom]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
    const near = distance <= 80;
    nearBottomRef.current = near;
    setShowScrollDown(!near && messages.length > 0);
  }, [messages.length]);

  const appendStagedAttachments = useCallback((items: LanStagedAttachment[]) => {
    if (!items.length) return;
    setStagedFiles((current) => [...current, ...items]);
    if (nearBottomRef.current) scrollToBottom(true);
  }, [scrollToBottom]);

  const removeStagedAttachment = useCallback((id: string) => {
    setStagedFiles((current) => {
      const target = current.find((item) => item.id === id);
      if (target) cleanupStagedAttachment(target);
      return current.filter((item) => item.id !== id);
    });
  }, []);

  const clearAllStagedAttachments = useCallback(() => {
    if (stagedFilesRef.current.length > 0) {
      clearStagedFiles(stagedFilesRef.current);
      stagedFilesRef.current = [];
    }
    setStagedFiles([]);
  }, [clearStagedFiles]);

  const handleDraftChange = useCallback((nextText: string) => {
    if (!hasExtractableMediaText(nextText)) {
      setDraft(nextText);
      return;
    }
    const refs = extractStillAliveMediaRefs(nextText);
    const resolved = resolveMediaListToAttachments(refs.mediaIds, refs.stillAliveDataUris, mediaRef.current);
    if (resolved.length > 0) {
      appendStagedAttachments(resolved);
      setDraft(refs.remainingText);
    }
    if (refs.dataImages.length > 0) {
      if (resolved.length === 0) setDraft(refs.remainingText);
      void materializeDataImages(refs.dataImages)
        .then((created) => {
          if (created.length > 0) appendStagedAttachments(created);
        })
        .catch(() => undefined);
      return;
    }
    if (resolved.length === 0) {
      setDraft(nextText);
    }
  }, [appendStagedAttachments]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !connected || typeof window === 'undefined') return;
    const onPaste = (event: ClipboardEvent) => {
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        const composerNode = composerCardRef.current as unknown as HTMLElement | null;
        if (composerNode && typeof composerNode.contains === 'function' && !composerNode.contains(active)) {
          return;
        }
      }
      const plain = clipboardData.getData('text/plain');
      if (!clipboardEventHasAttachments(clipboardData)) return;
      event.preventDefault();
      if (pastingRef.current) return;
      pastingRef.current = true;
      void materializeWebClipboardEvent(clipboardData, mediaRef.current)
        .then((res) => {
          if (res.attachments.length > 0) {
            appendStagedAttachments(res.attachments);
            if (res.remainingText) {
              setDraft((current) => (current ? `${current}${res.remainingText}` : res.remainingText));
            }
            requestAnimationFrame(() => inputRef.current?.focus());
          } else if (!res.handled && plain) {
            setDraft((current) => (current ? `${current}${plain}` : plain));
          } else if (res.handled) {
            feedback.notice('剪贴板文件暂不支持读取');
          }
        })
        .catch((cause: unknown) => {
          feedback.alert('粘贴失败', reportLanError('lan.clipboard.read.failed', cause, '无法读取剪贴板内容。'));
        })
        .finally(() => {
          pastingRef.current = false;
        });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [appendStagedAttachments, connected]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !connected) {
      setDragOver(false);
      return;
    }
    const node = composerCardRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      setDragOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      const related = event.relatedTarget as Node | null;
      if (related && node.contains(related)) return;
      setDragOver(false);
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files ?? []);
      setDragOver(false);
      if (!files.length) return;
      event.preventDefault();
      void materializeDomFiles(files)
        .then((staged) => appendStagedAttachments(staged))
        .catch((cause: unknown) => {
          feedback.alert('添加文件失败', reportLanError('lan.file.drop.failed', cause, '无法读取拖入的文件。'));
        });
    };
    node.addEventListener('dragover', onDragOver);
    node.addEventListener('dragleave', onDragLeave);
    node.addEventListener('drop', onDrop);
    return () => {
      node.removeEventListener('dragover', onDragOver);
      node.removeEventListener('dragleave', onDragLeave);
      node.removeEventListener('drop', onDrop);
    };
  }, [appendStagedAttachments, connected]);

  const handleSend = async () => {
    const text = draft.trim();
    const files = stagedFiles;
    if ((!text && files.length === 0) || sending || !connected) return;
    setDraft('');
    stagedFilesRef.current = [];
    setStagedFiles([]);
    setSending(true);
    nearBottomRef.current = true;
    setShowScrollDown(false);
    let textSent = false;
    try {
      if (text) {
        await sendTextMessage(peerDeviceId, text);
        textSent = true;
      }
      if (files.length > 0) {
        await sendFiles(peerDeviceId, files);
      }
      scrollToBottom(true);
    } catch (cause) {
      if (text && !textSent) setDraft(text);
      if (files.length > 0) {
        stagedFilesRef.current = files;
        setStagedFiles(files);
      }
      feedback.alert('发送失败', reportLanError('lan.message.send.failed', cause, '发送失败，请确认对方设备仍处于连接状态后重试。'));
    } finally {
      setSending(false);
      if (Platform.OS === 'web') {
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    }
  };

  const handleInputKeyPress = (event: NativeSyntheticEvent<{ key: string }>) => {
    if (Platform.OS !== 'web') return;
    const native = event.nativeEvent as { key?: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
    if (native.key === 'Enter' && !native.shiftKey && !native.isComposing && native.keyCode !== 229) {
      (event as unknown as { preventDefault?: () => void }).preventDefault?.();
      void handleSend();
    }
  };

  const handlePickFiles = async () => {
    try {
      const picked = await pickLanAttachments();
      appendStagedAttachments(picked);
    } catch (cause) {
      feedback.alert('选择文件失败', reportLanError('lan.file.pick.failed', cause, '无法选择文件，请稍后重试。'));
    }
  };

  const handleImportFile = (message: LanMessageRecord) => {
    if (!message.fileName || !message.fileUri) return;
    const category = classifyLanFile(message.fileName, message.fileMimeType);
    const buttons = [];
    if (category === 'image' || category === 'video') {
      buttons.push({ text: '导入相册', onPress: () => void runImport(message, 'album') });
      buttons.push({ text: '创建为记录', onPress: () => void runImport(message, 'post') });
    } else if (category === 'book') {
      buttons.push({ text: '加入书架', onPress: () => void runImport(message, 'book') });
    } else if (category === 'audio') {
      buttons.push({ text: '导入音乐盒', onPress: () => void runImport(message, 'music') });
      buttons.push({ text: '创建为记录', onPress: () => void runImport(message, 'post') });
    } else if (category === 'backup') {
      buttons.push({ text: '合并导入备份', onPress: () => void runImport(message, 'backup') });
    }
    buttons.push({ text: '取消', style: 'cancel' as const });
    feedback.alert('导入到仍在', message.fileName, buttons);
  };

  const runImport = async (message: LanMessageRecord, target: 'album' | 'post' | 'book' | 'music' | 'backup') => {
    try {
      const summary = await importReceivedFile(message, target);
      feedback.notice(summary);
    } catch (cause) {
      feedback.alert('导入失败', reportLanError('lan.file.import.failed', cause, '导入失败，请稍后重试。'));
    }
  };

  const confirmClear = () => {
    feedback.alert('清空此设备消息？', '已接收的本地文件不会自动删除。', [
      { text: '取消', style: 'cancel' },
      { text: '清空', style: 'destructive', onPress: () => void deletePeerHistory(peerDeviceId) },
    ]);
  };

  return (
    <AppKeyboardAvoidingView style={styles.root}>
      <View style={styles.header}>
        {onBack ? (
          <Pressable accessibilityLabel="返回" accessibilityRole="button" onPress={onBack} style={styles.headerIconBtn}>
            <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={22} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
        ) : null}
        <View style={styles.headerCopy}>
          <View style={styles.headerTitleLine}>
            <Text numberOfLines={1} style={styles.headerTitle}>{displayName}</Text>
            {connected ? (
              <SymbolView name={{ android: 'lock', ios: 'lock.fill', web: 'lock' }} size={13} tintColor={colors.life} type="hierarchical" />
            ) : null}
          </View>
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {connected ? '已端到端加密连接' : peer?.lastHost && peer?.lastPort ? `${peer.lastHost}:${peer.lastPort} · 未连接` : '未连接'}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityLabel={trusted ? '取消信任设备' : '信任设备'}
            accessibilityRole="button"
            onPress={() => void toggleTrustPeer(peerDeviceId, !trusted)}
            style={[styles.headerActionChip, trusted && styles.headerActionChipOn]}
          >
            <SymbolView
              name={{ android: 'verified_user', ios: trusted ? 'checkmark.shield.fill' : 'shield', web: 'verified_user' }}
              size={15}
              tintColor={trusted ? colors.life : colors.inkFaint}
              type="hierarchical"
            />
          </Pressable>
          <Pressable accessibilityLabel="清空消息" accessibilityRole="button" onPress={confirmClear} style={styles.headerActionChip}>
            <SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
          </Pressable>
          {connected ? (
            <Pressable accessibilityRole="button" onPress={() => void disconnectPeer(peerDeviceId)} style={styles.headerTextBtn}>
              <Text style={styles.headerTextBtnLabel}>断开</Text>
            </Pressable>
          ) : peer?.lastHost && peer?.lastPort ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void connectToPeer(peer.lastHost!, peer.lastPort!).catch((cause: unknown) => feedback.alert('连接失败', reportLanError('lan.connect.failed', cause, '无法连接到该设备，请确认对方已开启互联，且与本机处于同一局域网。', { host: peer.lastHost, port: peer.lastPort })))}
              style={[styles.headerTextBtn, styles.headerTextBtnPrimary]}
            >
              <Text style={styles.headerTextBtnPrimaryLabel}>连接</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {activeTransfers.length ? (
        <View style={styles.transferBar}>
          {activeTransfers.map((t) => {
            const pct = t.bytesTotal > 0 ? Math.min(100, Math.round((t.bytesDone / t.bytesTotal) * 100)) : 0;
            return (
              <View key={t.transferId} style={styles.transferRow}>
                <Text numberOfLines={1} style={styles.transferLabel}>
                  {`${t.direction === 'outgoing' ? '发送' : '接收'} ${t.fileName ?? ''} · ${pct}%`}
                </Text>
                <Pressable onPress={() => void cancelTransfer(peerDeviceId, t.transferId)} style={styles.transferCancel}>
                  <Text style={styles.transferCancelText}>取消</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={styles.listWrap}>
        <FlatList
          nativeID="lan-chat-list"
          ref={listRef}
          contentContainerStyle={styles.listContent}
          data={timelineItems}
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          ListEmptyComponent={(
            <View style={styles.emptyWrap}>
              <SymbolView name={{ android: 'sync_alt', ios: 'arrow.left.arrow.right', web: 'sync_alt' }} size={28} tintColor={colors.inkFaint} type="hierarchical" />
              <Text style={styles.emptyText}>{connected ? '可发送消息、文件、单条内容或同步数据' : '连接后即可加密收发'}</Text>
            </View>
          )}
          onContentSizeChange={() => {
            if (nearBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
          }}
          onScroll={handleScroll}
          scrollEventThrottle={32}
          renderItem={({ item }) => {
            if (item.type === 'time') {
              return (
                <TimeDividerPill
                  expanded={Boolean(expandedTimeIds[item.id])}
                  iso={item.iso}
                  onToggle={() => toggleTimeDivider(item.id)}
                />
              );
            }
            const message = item.message;
            return (
              <View style={item.afterTimeDivider ? styles.msgRowAfterTime : item.compactTop ? styles.msgRowCompact : styles.msgRowNormal}>
                <MessageBubble
                  connected={connected}
                  isGroupEnd={item.isGroupEnd}
                  isGroupStart={item.isGroupStart}
                  message={message}
                  onImportFile={() => handleImportFile(message)}
                  onImportShare={() => void importSharedItem(message).catch((cause: unknown) => feedback.alert('导入失败', reportLanError('lan.share.import.failed', cause, '导入失败，请确认对方设备仍处于连接状态后重试。')))}
                  onPreview={() => {
                    if (!message.fileUri || !message.fileName) return;
                    previewLanFile(router, {
                      name: message.fileName,
                      uri: message.fileUri,
                      mimeType: message.fileMimeType,
                      sizeBytes: message.fileSizeBytes,
                      createdAt: message.createdAt,
                    });
                  }}
                  onSaveFile={() => {
                    if (!message.fileUri || !message.fileName) return;
                    void saveOrShareLanFile({ name: message.fileName, uri: message.fileUri, mimeType: message.fileMimeType })
                      .then((res) => { if (res === 'saved') feedback.notice('已保存文件'); })
                      .catch((cause: unknown) => feedback.alert('保存失败', reportLanError('lan.file.save.failed', cause, '保存失败，请稍后重试。')));
                  }}
                  onTextAction={() => {
                    const text = message.textContent?.trim();
                    if (!text) return;
                    feedback.alert('消息操作', formatChatTimeFull(message.createdAt) || undefined, [
                      {
                        text: '复制文本',
                        onPress: () => {
                          void Clipboard.setStringAsync(text).then(() => feedback.notice('已复制'));
                        },
                      },
                      {
                        text: '存为今日记录',
                        onPress: () => {
                          void savePost(text, [], today)
                            .then(() => feedback.notice('已保存为今日记录'))
                            .catch((cause: unknown) => feedback.alert('保存失败', reportLanError('lan.file.save.failed', cause, '保存失败，请稍后重试。')));
                        },
                      },
                      { text: '取消', style: 'cancel' },
                    ]);
                  }}
                />
              </View>
            );
          }}
        />
        {showScrollDown ? (
          <Pressable
            accessibilityLabel="回到底部"
            accessibilityRole="button"
            onPress={() => {
              nearBottomRef.current = true;
              setShowScrollDown(false);
              scrollToBottom(true);
            }}
            style={({ pressed }) => [styles.scrollDownButton, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'keyboard_arrow_down', ios: 'chevron.down', web: 'keyboard_arrow_down' }} size={16} tintColor={colors.life} type="hierarchical" />
            <Text style={styles.scrollDownText}>回到底部</Text>
          </Pressable>
        ) : null}
      </View>

      <View
        style={[
          styles.composerWrap,
          { paddingBottom: onBack ? (keyboardVisible ? spacing.xs : Math.max(insets.bottom, spacing.xs)) : spacing.sm },
        ]}
      >
        <View ref={composerCardRef} style={[styles.composerCard, dragOver && styles.composerCardDragOver]}>
          <View style={styles.toolRow}>
            <ToolbarChip
              disabled={!connected}
              icon={{ android: 'attach_file', ios: 'paperclip', web: 'attach_file' }}
              label="发文件"
              onPress={() => void handlePickFiles()}
            />
            <ToolbarChip
              disabled={!connected}
              icon={{ android: 'share', ios: 'square.and.arrow.up', web: 'share' }}
              label="发内容"
              onPress={onOpenSharePicker}
            />
            <ToolbarChip
              disabled={!connected}
              icon={{ android: 'sync', ios: 'arrow.triangle.2.circlepath', web: 'sync' }}
              label="同步"
              onPress={onOpenSyncSheet}
            />
          </View>
          {stagedFiles.length > 0 ? (
            <View style={styles.stagedSection}>
              {stagedFiles.length > 1 ? (
                <View style={styles.stagedHeaderRow}>
                  <Text style={styles.stagedCountText}>{`已添加 ${stagedFiles.length} 个附件`}</Text>
                  <Pressable accessibilityRole="button" hitSlop={6} onPress={clearAllStagedAttachments} style={({ pressed }) => [pressed && styles.pressed]}>
                    <Text style={styles.stagedClearText}>清空</Text>
                  </Pressable>
                </View>
              ) : null}
              <ScrollView
                contentContainerStyle={Platform.OS === 'web' ? styles.stagedTrayWrap : styles.stagedTrayHorizontal}
                horizontal={Platform.OS !== 'web'}
                nativeID="lan-composer-tray"
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={Platform.OS === 'web'}
                style={Platform.OS === 'web' ? styles.stagedScrollWeb : undefined}
              >
                {stagedFiles.map((item) => {
                  const visual = classifyFileTypeVisual(item.name, item.mimeType);
                  const isImg = visual.category === 'image';
                  return (
                    <View key={item.id} style={styles.stagedItemWrap}>
                      {isImg ? (
                        <Pressable
                          accessibilityLabel={`预览 ${item.name}`}
                          accessibilityRole="button"
                          onPress={() => previewLanFile(router, {
                            name: item.name,
                            uri: item.uri,
                            mimeType: item.mimeType,
                            sizeBytes: item.size,
                          })}
                          style={({ pressed }) => [styles.stagedImageCard, pressed && styles.pressed]}
                        >
                          <Image resizeMode="cover" source={{ uri: item.uri }} style={styles.stagedImage} />
                          <View style={styles.stagedImageBadge}>
                            <Text style={styles.stagedImageBadgeText}>{visual.badge}</Text>
                          </View>
                        </Pressable>
                      ) : (
                        <Pressable
                          accessibilityLabel={`预览 ${item.name}`}
                          accessibilityRole="button"
                          onPress={() => previewLanFile(router, {
                            name: item.name,
                            uri: item.uri,
                            mimeType: item.mimeType,
                            sizeBytes: item.size,
                          })}
                          style={({ pressed }) => [styles.stagedFileCard, pressed && styles.pressed]}
                        >
                          <FileTypeIcon fileName={item.name} mimeType={item.mimeType} size={42} />
                          <View style={styles.stagedFileCopy}>
                            <Text numberOfLines={2} style={styles.stagedFileName}>{item.name}</Text>
                            <View style={styles.stagedFileMetaRow}>
                              <View style={[styles.stagedFormatPill, { backgroundColor: visual.surface }]}>
                                <Text style={[styles.stagedFormatPillText, { color: visual.primary }]}>{visual.badge}</Text>
                              </View>
                              {typeof item.size === 'number' ? (
                                <Text numberOfLines={1} style={styles.stagedFileSize}>{formatBytes(item.size)}</Text>
                              ) : null}
                            </View>
                          </View>
                        </Pressable>
                      )}
                      <Pressable
                        accessibilityLabel={`移除 ${item.name}`}
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={() => removeStagedAttachment(item.id)}
                        style={({ pressed }) => [styles.stagedRemoveBtn, pressed && styles.pressed]}
                      >
                        <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={11} tintColor="#FFFFFF" type="hierarchical" />
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}
          <View style={styles.inputRow}>
            <TextInput
              nativeID="lan-composer-input"
              ref={inputRef}
              editable={connected}
              maxLength={4000}
              multiline
              onChangeText={handleDraftChange}
              onKeyPress={handleInputKeyPress}
              placeholder={connected ? (stagedFiles.length > 0 ? '添加附言或直接发送…' : '输入消息，或粘贴图片/文件…') : '请先连接设备'}
              placeholderTextColor={colors.inkFaint}
              style={styles.input}
              textAlignVertical="top"
              value={draft}
            />
            <Pressable
              accessibilityLabel="发送消息"
              accessibilityRole="button"
              disabled={!connected || (!draft.trim() && stagedFiles.length === 0) || sending}
              onPress={() => void handleSend()}
              style={({ pressed }) => [styles.sendButton, (!connected || (!draft.trim() && stagedFiles.length === 0) || sending) && styles.disabled, pressed && styles.pressed]}
            >
              <SymbolView name={{ android: 'send', ios: 'paperplane.fill', web: 'send' }} size={17} tintColor={colors.onLife} type="hierarchical" />
            </Pressable>
          </View>
        </View>
      </View>
    </AppKeyboardAvoidingView>
  );
}

function ToolbarChip({
  disabled,
  icon,
  label,
  onPress,
}: {
  disabled: boolean;
  icon: Parameters<typeof SymbolView>[0]['name'];
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.toolChip, disabled && styles.disabled, pressed && styles.pressed]}>
      <SymbolView name={icon} size={15} tintColor={colors.life} type="hierarchical" />
      <Text style={styles.toolChipText}>{label}</Text>
    </Pressable>
  );
}

function TimeDividerPill({
  expanded,
  iso,
  onToggle,
}: {
  expanded: boolean;
  iso: string;
  onToggle(): void;
}) {
  const label = expanded ? formatChatTimeFull(iso) : formatChatTimeCompact(iso);
  if (!label) return null;
  return (
    <View style={styles.timeDividerWrap}>
      <Pressable
        accessibilityHint="点击切换简洁或完整时间"
        accessibilityLabel={expanded ? `完整时间 ${label}` : `时间 ${label}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        hitSlop={6}
        onPress={onToggle}
        style={({ pressed }) => [styles.timeDividerPill, expanded && styles.timeDividerPillExpanded, pressed && styles.pressed]}
      >
        <Text style={[styles.timeDividerText, expanded && styles.timeDividerTextExpanded]}>{label}</Text>
      </Pressable>
    </View>
  );
}

function OutgoingStatusBadge({ status }: { status: LanMessageRecord['status'] }) {
  if (status === 'sending') {
    return (
      <View style={styles.statusIndicator}>
        <ActivityIndicator color={colors.inkFaint} size="small" />
      </View>
    );
  }
  if (status === 'failed') {
    return (
      <View accessibilityLabel="发送失败" style={styles.failedBadge}>
        <SymbolView name={{ android: 'error_outline', ios: 'exclamationmark.circle.fill', web: 'error_outline' }} size={17} tintColor={colors.danger} type="hierarchical" />
      </View>
    );
  }
  return null;
}

function MessageBubble({
  connected,
  isGroupEnd,
  isGroupStart,
  message,
  onImportFile,
  onImportShare,
  onPreview,
  onSaveFile,
  onTextAction,
}: {
  connected: boolean;
  isGroupEnd: boolean;
  isGroupStart: boolean;
  message: LanMessageRecord;
  onImportFile(): void;
  onImportShare(): void;
  onPreview(): void;
  onSaveFile(): void;
  onTextAction(): void;
}) {
  const outgoing = message.direction === 'outgoing';

  if (message.kind === 'sync') {
    return (
      <View style={styles.syncCard}>
        <SymbolView name={{ android: 'sync', ios: 'arrow.triangle.2.circlepath', web: 'sync' }} size={14} tintColor={message.status === 'failed' ? colors.danger : colors.life} type="hierarchical" />
        <Text style={[styles.syncText, message.status === 'failed' && styles.syncTextFailed]}>{message.textContent || '同步记录'}</Text>
      </View>
    );
  }

  if (message.kind === 'share_item') {
    let bundle: LanShareItemBundle | null = null;
    try { bundle = message.payloadJson ? JSON.parse(message.payloadJson) as LanShareItemBundle : null; } catch { /* ignore */ }
    const kindLabel = bundle?.kind === 'post' ? '记录'
      : bundle?.kind === 'person' ? '人物'
        : bundle?.kind === 'book' ? '书籍'
          : bundle?.kind === 'music' ? '音乐'
            : '照片';
    const needsConnection = Boolean(bundle?.mediaManifest.length) && !connected;
    const showFooter = !outgoing || message.status === 'failed';
    return (
      <View style={[styles.messageRow, outgoing ? styles.alignEndRow : styles.alignStartRow]}>
        {outgoing ? <OutgoingStatusBadge status={message.status} /> : null}
        <View style={[styles.itemCard, outgoing && styles.itemCardOutgoing]}>
          <View style={styles.itemBadge}><Text style={styles.itemBadgeText}>{kindLabel}</Text></View>
          <Text numberOfLines={1} style={styles.itemTitle}>{bundle?.title ?? message.textContent ?? '分享内容'}</Text>
          {bundle?.summary ? <Text numberOfLines={2} style={styles.itemSummary}>{bundle.summary}</Text> : null}
          {showFooter ? (
            <View style={styles.cardFooter}>
              {!outgoing ? (
                message.status === 'imported' ? (
                  <Text style={styles.importedText}>已导入</Text>
                ) : (
                  <Pressable disabled={needsConnection} onPress={onImportShare} style={[styles.cardAction, needsConnection && styles.disabled]}>
                    <Text style={styles.cardActionText}>导入</Text>
                  </Pressable>
                )
              ) : (
                <Text style={styles.failedText}>发送失败</Text>
              )}
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  if (message.kind === 'file') {
    const fileName = message.fileName || message.textContent || '文件';
    const visual = classifyFileTypeVisual(fileName, message.fileMimeType);
    const hasReadyFile = Boolean(message.fileUri) && (message.status === 'received' || message.status === 'imported' || message.status === 'sent' || message.status === 'sending');
    const showActionRow = Boolean(message.fileUri) && (message.status === 'received' || message.status === 'imported' || message.status === 'sent');
    const canImport = !outgoing && message.status === 'received' && Boolean(message.fileUri) && Boolean(message.fileName)
      && classifyLanFile(message.fileName!, message.fileMimeType) !== 'other';
    const showStatusPill = message.status !== 'sent' && message.status !== 'received';

    if (visual.category === 'image' && message.fileUri && hasReadyFile) {
      const showImageFooter = !outgoing && (showActionRow || canImport);
      return (
        <View style={[styles.messageRow, outgoing ? styles.alignEndRow : styles.alignStartRow]}>
          {outgoing ? <OutgoingStatusBadge status={message.status} /> : null}
          <View style={[styles.imageCard, outgoing && styles.imageCardOutgoing]}>
            <Pressable
              accessibilityLabel={`预览图片 ${fileName}`}
              accessibilityRole="button"
              onPress={onPreview}
              style={({ pressed }) => [
                styles.imageThumbWrap,
                !showImageFooter && styles.imageThumbStandalone,
                pressed && styles.pressed,
              ]}
            >
              <Image resizeMode="cover" source={{ uri: message.fileUri }} style={styles.imageThumb} />
              <View style={styles.imageOverlayLeft}>
                <Text style={styles.imageOverlayText}>{visual.badge}</Text>
              </View>
              {message.fileSizeBytes ? (
                <View style={styles.imageOverlayRight}>
                  <Text style={styles.imageOverlayText}>{formatBytes(message.fileSizeBytes)}</Text>
                </View>
              ) : null}
            </Pressable>
            {showImageFooter ? (
              <View style={styles.imageFooter}>
                <Text numberOfLines={1} style={styles.imageName}>{fileName}</Text>
                <View style={styles.imageActionRow}>
                  <Pressable onPress={onSaveFile} style={styles.cardAction}><Text style={styles.cardActionText}>保存</Text></Pressable>
                  {canImport ? <Pressable onPress={onImportFile} style={[styles.cardAction, styles.cardActionPrimary]}><Text style={styles.cardActionPrimaryText}>导入</Text></Pressable> : null}
                </View>
              </View>
            ) : null}
          </View>
        </View>
      );
    }

    return (
      <View style={[styles.messageRow, outgoing ? styles.alignEndRow : styles.alignStartRow]}>
        {outgoing ? <OutgoingStatusBadge status={message.status} /> : null}
        <View style={[styles.fileCard, outgoing && styles.itemCardOutgoing]}>
          <Pressable disabled={!showActionRow} onPress={onPreview} style={({ pressed }) => [styles.fileHeader, showActionRow && pressed && styles.pressed]}>
            <FileTypeIcon fileName={fileName} mimeType={message.fileMimeType} size={44} />
            <View style={styles.fileCopy}>
              <Text numberOfLines={2} style={styles.itemTitle}>{fileName}</Text>
              <View style={styles.fileMetaRow}>
                <View style={[styles.formatPill, { backgroundColor: visual.surface }]}>
                  <Text style={[styles.formatPillText, { color: visual.primary }]}>{visual.badge}</Text>
                </View>
                <Text numberOfLines={1} style={styles.fileMeta}>{formatBytes(message.fileSizeBytes)}</Text>
                {showStatusPill ? (
                  <View style={[styles.statusPill, message.status === 'failed' && styles.statusPillFailed]}>
                    <Text style={[styles.statusPillText, message.status === 'failed' && styles.statusPillTextFailed]}>
                      {statusLabel(message.status)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </Pressable>
          {showActionRow ? (
            <View style={[styles.fileActionBar, outgoing && styles.fileActionBarOutgoing]}>
              <Pressable onPress={onPreview} style={styles.cardAction}><Text style={styles.cardActionText}>预览</Text></Pressable>
              {!outgoing ? <Pressable onPress={onSaveFile} style={styles.cardAction}><Text style={styles.cardActionText}>保存</Text></Pressable> : null}
              {canImport ? <Pressable onPress={onImportFile} style={[styles.cardAction, styles.cardActionPrimary]}><Text style={styles.cardActionPrimaryText}>导入</Text></Pressable> : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  const bubbleCornerStyle = outgoing
    ? {
        borderTopRightRadius: isGroupStart ? 5 : 10,
        borderBottomRightRadius: isGroupEnd ? 16 : 10,
      }
    : {
        borderTopLeftRadius: isGroupStart ? 5 : 10,
        borderBottomLeftRadius: isGroupEnd ? 16 : 10,
      };

  return (
    <View style={[styles.messageRow, outgoing ? styles.alignEndRow : styles.alignStartRow]}>
      {outgoing ? <OutgoingStatusBadge status={message.status} /> : null}
      <Pressable
        accessibilityRole="button"
        onLongPress={onTextAction}
        onPress={onTextAction}
        style={({ pressed }) => [
          styles.textBubble,
          outgoing ? styles.textBubbleOutgoing : styles.textBubbleIncoming,
          bubbleCornerStyle,
          pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.textBody, outgoing && styles.textBodyOutgoing]}>{message.textContent}</Text>
      </Pressable>
    </View>
  );
}

function statusLabel(status: LanMessageRecord['status']): string {
  switch (status) {
    case 'sending': return '发送中';
    case 'receiving': return '接收中';
    case 'sent': return '已发送';
    case 'received': return '已接收';
    case 'imported': return '已导入';
    case 'cancelled': return '已取消';
    case 'failed': return '失败';
    default: return '等待中';
  }
}

const styles = createThemedStyles(() => ({
  root: { flex: 1, backgroundColor: colors.paper },
  header: {
    minHeight: 58,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.sheet,
  },
  headerIconBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  headerSubtitle: { marginTop: 1, color: colors.inkFaint, fontSize: 11, fontFamily: typography.mono, ...TABULAR_NUMS },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerActionChip: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.sheetSubtle },
  headerActionChipOn: { backgroundColor: colors.lifeLight },
  headerTextBtn: { minHeight: 32, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.sheet },
  headerTextBtnPrimary: { borderColor: colors.life, backgroundColor: colors.life },
  headerTextBtnLabel: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  headerTextBtnPrimaryLabel: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  transferBar: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: colors.lifeLight, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lifeLine, gap: 4 },
  transferRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  transferLabel: { flex: 1, color: colors.life, fontSize: 12, fontFamily: typography.mono, ...TABULAR_NUMS },
  transferCancel: { paddingHorizontal: 8, paddingVertical: 2 },
  transferCancelText: { color: colors.danger, fontSize: 12, fontWeight: '600' },
  listWrap: { flex: 1, position: 'relative' },
  listContent: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md, flexGrow: 1 },
  timeDividerWrap: { alignItems: 'center', marginTop: 14, marginBottom: 6 },
  timeDividerPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(29, 36, 32, 0.055)',
  },
  timeDividerPillExpanded: {
    backgroundColor: colors.lifeLight,
  },
  timeDividerText: {
    color: colors.inkFaint,
    fontSize: 11,
    fontFamily: typography.mono,
    ...TABULAR_NUMS,
  },
  timeDividerTextExpanded: {
    color: colors.life,
    fontWeight: '600',
  },
  msgRowAfterTime: { marginTop: 4 },
  msgRowNormal: { marginTop: 12 },
  msgRowCompact: { marginTop: 4 },
  scrollDownButton: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.sm,
    minHeight: 32,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: colors.lifeLine,
    borderRadius: 16,
    backgroundColor: colors.sheet,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  scrollDownText: { color: colors.life, fontSize: 12, fontWeight: '600' },
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.xxl },
  emptyText: { color: colors.inkFaint, fontSize: 13 },
  messageRow: { width: '100%', flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  alignStartRow: { justifyContent: 'flex-start' },
  alignEndRow: { justifyContent: 'flex-end' },
  statusIndicator: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  failedBadge: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  failedText: { color: colors.danger, fontSize: 11, fontWeight: '600' },
  textBubble: {
    maxWidth: Platform.OS === 'web' ? 520 : '78%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
  },
  textBubbleIncoming: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet },
  textBubbleOutgoing: { backgroundColor: colors.life },
  textBody: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  textBodyOutgoing: { color: colors.onLife },
  syncCard: {
    alignSelf: 'center',
    maxWidth: '88%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: colors.sheetSubtle,
  },
  syncText: { flexShrink: 1, color: colors.inkSoft, fontSize: 12, lineHeight: 17 },
  syncTextFailed: { color: colors.danger },
  itemCard: {
    width: 260,
    maxWidth: '84%',
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    backgroundColor: colors.sheet,
    gap: 6,
  },
  fileCard: {
    width: 268,
    maxWidth: '86%',
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    backgroundColor: colors.sheet,
    gap: 8,
  },
  itemCardOutgoing: { borderColor: colors.lifeLine, backgroundColor: colors.lifeLight },
  itemBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, backgroundColor: colors.lifeLight },
  itemBadgeText: { color: colors.life, fontSize: 10, fontWeight: '700' },
  itemTitle: { color: colors.ink, fontSize: 14, fontWeight: '700', lineHeight: 19 },
  itemSummary: { color: colors.inkSoft, fontSize: 12, lineHeight: 17 },
  cardFooter: { marginTop: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  cardAction: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet },
  cardActionPrimary: { borderColor: colors.life, backgroundColor: colors.life },
  cardActionText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  cardActionPrimaryText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  importedText: { color: colors.life, fontSize: 11, fontWeight: '700' },
  fileHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fileCopy: { flex: 1, minWidth: 0, gap: 4 },
  fileMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  formatPill: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6 },
  formatPillText: { fontSize: 10, fontWeight: '700', fontFamily: typography.mono, ...TABULAR_NUMS },
  fileMeta: { color: colors.inkFaint, fontSize: 11, fontFamily: typography.mono, ...TABULAR_NUMS },
  statusPill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: colors.sheetSubtle },
  statusPillFailed: { backgroundColor: colors.dangerLight },
  statusPillText: { color: colors.inkSoft, fontSize: 10, fontWeight: '600' },
  statusPillTextFailed: { color: colors.danger },
  fileActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  fileActionBarOutgoing: {
    borderTopColor: colors.lifeLine,
  },
  imageCard: {
    width: 228,
    maxWidth: '80%',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.sheet,
  },
  imageCardOutgoing: {
    borderColor: colors.lifeLine,
  },
  imageThumbWrap: { position: 'relative', width: '100%', height: 164, backgroundColor: colors.sheetSubtle },
  imageThumbStandalone: { borderRadius: 13, overflow: 'hidden' },
  imageThumb: { width: '100%', height: '100%' },
  imageOverlayLeft: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
  },
  imageOverlayRight: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
  },
  imageOverlayText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700', fontFamily: typography.mono, ...TABULAR_NUMS },
  imageFooter: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  imageName: { flex: 1, minWidth: 0, color: colors.ink, fontSize: 12, fontWeight: '600' },
  imageActionRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  composerWrap: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.paper,
  },
  composerCard: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.sheet,
    gap: 6,
  },
  composerCardDragOver: {
    borderColor: colors.life,
    backgroundColor: colors.lifeLight,
  },
  toolRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  toolChip: { minHeight: 28, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 14, backgroundColor: colors.lifeLight },
  toolChipText: { color: colors.life, fontSize: 12, fontWeight: '600' },
  stagedSection: {
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    gap: 6,
  },
  stagedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  stagedCountText: { color: colors.inkFaint, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  stagedClearText: { color: colors.danger, fontSize: 11, fontWeight: '600' },
  stagedScrollWeb: { maxHeight: 168 },
  stagedTrayWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2, paddingBottom: 2 },
  stagedTrayHorizontal: { flexDirection: 'row', gap: 8, paddingTop: 2, paddingBottom: 2, alignItems: 'center' },
  stagedItemWrap: { position: 'relative', paddingTop: 5, paddingRight: 5 },
  stagedImageCard: {
    position: 'relative',
    width: 68,
    height: 68,
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.sheetSubtle,
  },
  stagedImage: { width: '100%', height: '100%' },
  stagedImageBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.54)',
  },
  stagedImageBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '700', fontFamily: typography.mono, ...TABULAR_NUMS },
  stagedFileCard: {
    height: 68,
    minWidth: 184,
    maxWidth: 236,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.paper,
  },
  stagedFileCopy: { flex: 1, minWidth: 0, gap: 4 },
  stagedFileName: { color: colors.ink, fontSize: 12.5, fontWeight: '600', lineHeight: 16 },
  stagedFileMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  stagedFormatPill: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5 },
  stagedFormatPillText: { fontSize: 9.5, fontWeight: '700', fontFamily: typography.mono, ...TABULAR_NUMS },
  stagedFileSize: { color: colors.inkFaint, fontSize: 10.5, fontFamily: typography.mono, ...TABULAR_NUMS },
  stagedRemoveBtn: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.sheet,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(29, 36, 32, 0.82)',
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs },
  input: {
    flex: 1,
    minHeight: COMPOSER_MIN_HEIGHT,
    maxHeight: COMPOSER_MAX_HEIGHT,
    paddingLeft: spacing.sm,
    paddingRight: 6,
    paddingVertical: 8,
    color: colors.ink,
    fontSize: 15,
    lineHeight: 21,
  },
  sendButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.life },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.72 },
}));
