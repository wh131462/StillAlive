import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Sharing from 'expo-sharing';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { DayKey } from '@still-alive/types';
import { feedback } from '../../shared/feedback';
import { FeedbackDialog } from '../../shared/components/feedback-dialog';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';

interface PostShareDialogProps {
  children: ReactNode;
  centerContent?: boolean;
  contentReady: boolean;
  createdAt: string;
  dayKey: DayKey;
  locationName: string | null;
  onClose(): void;
}

const SHARE_CARD_MIN_HEIGHT = 420;

export function PostShareDialog({ centerContent = false, children, contentReady, createdAt, dayKey, locationName, onClose }: PostShareDialogProps) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const [busyAction, setBusyAction] = useState<'share' | 'copy' | 'save' | null>(null);
  const { height } = useWindowDimensions();
  const desktop = isDesktopShell();
  const busy = busyAction !== null;
  const ready = contentReady && contentHeight > 0;
  const previewHeight = Math.min(430, Math.max(240, Math.round(height * 0.48)));

  const captureImage = async (): Promise<string> => {
    await waitForPaint();
    const options = { format: 'png' as const, result: 'tmpfile' as const, snapshotContentContainer: true };
    return desktop ? captureRef(contentRef, options) : captureRef(scrollRef, options);
  };

  const share = async () => {
    if (!ready || busy) return;
    let captureUri: string | null = null;
    try {
      setBusyAction('share');
      captureUri = await captureImage();
      if (!await Sharing.isAvailableAsync()) {
        onClose();
        feedback.alert('当前设备不支持分享', '完整长图已经生成，但无法打开系统分享面板。');
        return;
      }
      await Sharing.shareAsync(toFileUri(captureUri), {
        dialogTitle: '分享这条记录',
        mimeType: 'image/png',
        UTI: 'public.png',
      });
    } catch {
      onClose();
      feedback.alert('长图生成失败', '无法生成完整长图。记录可能过长或媒体尚未加载，请稍后重试。');
    } finally {
      if (captureUri) releaseCapture(captureUri);
      setBusyAction(null);
    }
  };

  const copyImage = async () => {
    if (!ready || busy) return;
    let captureUri: string | null = null;
    try {
      setBusyAction('copy');
      captureUri = await captureImage();
      await requireDesktopBridge().clipboard.writeImage(captureUri);
      feedback.notice('已复制长图');
    } catch (cause) {
      feedback.alert('复制长图失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      if (captureUri) releaseCapture(captureUri);
      setBusyAction(null);
    }
  };

  const saveImage = async () => {
    if (!ready || busy) return;
    const bridge = requireDesktopBridge();
    let captureUri: string | null = null;
    let tempUri: string | null = null;
    try {
      setBusyAction('save');
      captureUri = await captureImage();
      tempUri = `${bridge.paths.cache}share-image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
      bridge.fs.write(tempUri, imageBase64(captureUri), { encoding: 'base64' });
      const result = await bridge.dialog.saveFile({
        title: '保存记录长图',
        defaultName: `仍在-记录长图-${dayKey}.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
        sourceUri: tempUri,
      });
      if (!result.canceled) feedback.notice('长图已保存');
    } catch (cause) {
      feedback.alert('保存长图失败', cause instanceof Error ? cause.message : '请稍后重试。');
    } finally {
      if (tempUri) {
        try { bridge.fs.remove(tempUri, { idempotent: true }); } catch { /* 临时文件清理失败不影响保存结果 */ }
      }
      if (captureUri) releaseCapture(captureUri);
      setBusyAction(null);
    }
  };

  return (
    <FeedbackDialog onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={styles.dialogHeader}>
        <View>
          <Text style={styles.dialogTitle}>{desktop ? '导出完整长图' : '分享完整长图'}</Text>
        </View>
      </View>

      <View style={[styles.previewFrame, { height: previewHeight }]}>
        <ScrollView
          alwaysBounceVertical
          bounces={false}
          canCancelContentTouches
          contentContainerStyle={styles.shareContent}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          onContentSizeChange={(_width, height) => setContentHeight(height)}
          removeClippedSubviews={false}
          ref={scrollRef}
          showsVerticalScrollIndicator
          style={styles.preview}
        >
          <View collapsable={false} ref={contentRef} style={[styles.shareCanvas, { minHeight: SHARE_CARD_MIN_HEIGHT }]}>
            <View collapsable={false} style={[[styles.cardBody, centerContent && styles.cardBodyCentered], { pointerEvents: 'none' }]}>{children}</View>
            <View style={styles.cardFooter}>
              <Text style={styles.cardMeta}>{locationName ? `${locationName} / ` : ''}记录于 {formatDate(dayKey)} {formatTime(createdAt)}</Text>
              <View style={styles.brandRow}><View style={styles.brandMark} /><Text style={styles.brand}>仍在 STILL ALIVE</Text></View>
            </View>
          </View>
        </ScrollView>
      </View>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={({ pressed }) => [styles.cancelButton, busy && styles.disabled, pressed && styles.pressed]}><Text style={styles.cancelText}>取消</Text></Pressable>
        {desktop ? <>
          <Pressable accessibilityRole="button" disabled={!ready || busy} onPress={() => void copyImage()} style={({ pressed }) => [styles.copyButton, (!ready || busy) && styles.disabled, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} size={17} tintColor={colors.inkSoft} type="hierarchical" />
            <Text style={styles.copyText}>{busyAction === 'copy' ? '正在生成…' : '复制图片'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={!ready || busy} onPress={() => void saveImage()} style={({ pressed }) => [styles.shareButton, (!ready || busy) && styles.disabled, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'save_alt', ios: 'square.and.arrow.down', web: 'save_alt' }} size={18} tintColor={colors.onLife} type="hierarchical" />
            <Text style={styles.shareText}>{busyAction === 'save' ? '正在生成…' : '保存长图'}</Text>
          </Pressable>
        </> : <Pressable accessibilityRole="button" disabled={!ready || busy} onPress={() => void share()} style={({ pressed }) => [styles.shareButton, (!ready || busy) && styles.disabled, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'share', ios: 'square.and.arrow.up', web: 'share' }} size={18} tintColor={colors.onLife} type="hierarchical" />
          <Text style={styles.shareText}>{busyAction === 'share' ? '正在生成…' : ready ? '分享长图' : '正在准备…'}</Text>
        </Pressable>}
      </View>
    </FeedbackDialog>
  );
}

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function toFileUri(uri: string): string {
  return uri.startsWith('file://') ? uri : `file://${uri}`;
}

function imageBase64(uri: string): string {
  const match = /^data:image\/png;base64,(.+)$/.exec(uri);
  if (!match) throw new Error('长图数据格式无效');
  return match[1];
}

function formatDate(dayKey: string): string {
  const [year, month, day] = dayKey.split('-');
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  dialogHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dialogTitle: { marginTop: 4, color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  previewFrame: { height: 430, marginTop: spacing.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  preview: { flex: 1, minHeight: 0, backgroundColor: colors.sheet },
  shareContent: { flexGrow: 1 },
  shareCanvas: { width: '100%', flexGrow: 1, padding: spacing.xl, backgroundColor: colors.paper },
  cardBody: { width: '100%', flexGrow: 1 },
  cardBodyCentered: { justifyContent: 'center', paddingVertical: spacing.lg },
  cardFooter: { marginTop: spacing.xl, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  cardMeta: { color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS },
  brandRow: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'center' },
  brandMark: { width: 6, height: 6, marginRight: spacing.xs, borderRadius: 3, backgroundColor: colors.life },
  brand: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  actions: { marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm },
  cancelButton: { minHeight: 48, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle },
  cancelText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  copyButton: { minHeight: 48, flex: 1.3, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle },
  copyText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  shareButton: { minHeight: 48, flex: 1.6, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  shareText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.66 },
}));
