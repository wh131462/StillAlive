import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Constants, { AppOwnership } from 'expo-constants';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { SymbolView } from 'expo-symbols';
import type Pdf from 'react-native-pdf';
import type { PdfRef } from 'react-native-pdf';
import type { WebView } from 'react-native-webview';
import { colors, getActiveColorTheme, radius, spacing, typography } from '@still-alive/tokens';
import type { SelectedPreviewFile } from './file-preview.types';
import FilePreviewEmbedDom from './file-preview-embed.dom';
import {
  previewFormatLabel,
  previewStageColor,
  sanitizePreviewHtml,
} from './file-preview-kind';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { feedback } from '../../shared/feedback';
import { FileTypeIcon } from '../../shared/components/file-type-icon';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';

const MAX_RICH_PREVIEW_BYTES = 2 * 1024 * 1024;
const AUDIO_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

function loadPdfComponent(): typeof Pdf | null {
  if (Platform.OS === 'web' || Constants.appOwnership === AppOwnership.Expo) return null;
  try {
    const mod = require('react-native-pdf') as { default?: typeof Pdf };
    return mod.default ?? (mod as unknown as typeof Pdf);
  } catch {
    return null;
  }
}

function loadWebViewComponent(): typeof WebView | null {
  if (Platform.OS === 'web') return null;
  try {
    const mod = require('react-native-webview') as { WebView?: typeof WebView; default?: typeof WebView };
    return mod.WebView ?? mod.default ?? null;
  } catch {
    return null;
  }
}

export async function openOrSharePreviewFile(file: SelectedPreviewFile): Promise<'saved' | 'shared' | 'canceled'> {
  if (isDesktopShell()) {
    const ext = file.name.includes('.') ? file.name.split('.').pop() ?? '' : '';
    const result = await requireDesktopBridge().dialog.saveFile({
      title: '另存为',
      defaultName: file.name,
      sourceUri: file.url,
      filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined,
    });
    return result.canceled ? 'canceled' : 'saved';
  }
  const available = await Sharing.isAvailableAsync();
  if (!available) throw new Error('当前设备不支持系统分享');
  await Sharing.shareAsync(file.url, {
    dialogTitle: file.name,
    mimeType: file.type && file.type !== 'application/octet-stream' ? file.type : undefined,
  });
  return 'shared';
}

function resolveDomPreviewUrl(file: SelectedPreviewFile): string {
  if (Platform.OS === 'web' || /^https?:\/\//i.test(file.url) || /^data:/i.test(file.url) || /^blob:/i.test(file.url)) {
    return file.url;
  }
  let normalizedUri = file.url;
  try {
    normalizedUri = new URL(file.url).href;
  } catch {
    normalizedUri = file.url;
  }
  const routeName = encodeURIComponent(file.name || 'file');
  const mime = file.type || 'application/octet-stream';
  const query = `uri=${encodeURIComponent(normalizedUri)}&mime=${encodeURIComponent(mime)}`;
  if (Platform.OS === 'android') {
    return `https://media.stillalive.local/local/${routeName}?${query}`;
  }
  return `stillalive-media://local/${routeName}?${query}`;
}

async function readPreviewText(uri: string, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`读取失败 (${response.status})`);
    const full = await response.text();
    if (full.length > maxBytes) {
      return { text: full.slice(0, maxBytes), truncated: true };
    }
    return { text: full, truncated: false };
  }
  const file = new File(uri);
  if (!file.exists) throw new Error('文件不存在或已被移动');
  const full = await file.text();
  if (full.length > maxBytes) {
    return { text: full.slice(0, maxBytes), truncated: true };
  }
  return { text: full, truncated: false };
}

function formatBytesShort(bytes: number | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '未知大小';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function buildPreviewHtmlDocument(bodyHtml: string): string {
  const appTheme = getActiveColorTheme();
  const isDark = appTheme === 'midnight';
  const palette = isDark
    ? {
        bg: '#0E1310',
        fg: '#F0F2EB',
        border: '#28332C',
        muted: '#A4B0A7',
        accent: '#78C99A',
        surface: '#1A211C',
        scheme: 'dark',
      }
    : appTheme === 'sand'
      ? {
          bg: '#FBF7F0',
          fg: '#2E261F',
          border: '#DFD4C4',
          muted: '#5F5246',
          accent: '#9A5A3A',
          surface: '#EFE7DA',
          scheme: 'light',
        }
      : {
          bg: '#FAF9F5',
          fg: '#1D2420',
          border: '#DFDDD3',
          muted: '#55635A',
          accent: '#1E5C45',
          surface: '#ECECE4',
          scheme: 'light',
        };
  const sanitized = sanitizePreviewHtml(bodyHtml);
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http: file:; style-src 'unsafe-inline'; font-src data: https: http:;" />`;
  const viewport = `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0" />`;
  const baseStyle = `<style>
    :root { color-scheme: ${palette.scheme}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px 16px 40px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
      font-size: 15px;
      line-height: 1.72;
      color: ${palette.fg};
      background: ${palette.bg};
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    h1, h2, h3, h4, h5, h6 { margin: 1.2em 0 0.55em; line-height: 1.35; font-weight: 700; }
    h1 { font-size: 1.55em; border-bottom: 1px solid ${palette.border}; padding-bottom: 0.25em; }
    h2 { font-size: 1.3em; }
    p, ul, ol, blockquote, pre, table { margin: 0 0 0.9em; }
    ul, ol { padding-left: 1.4em; }
    blockquote {
      margin-left: 0;
      padding: 0.2em 0 0.2em 12px;
      border-left: 3px solid ${palette.accent};
      color: ${palette.muted};
    }
    pre {
      padding: 12px;
      border-radius: 10px;
      background: ${palette.surface};
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      line-height: 1.5;
    }
    code {
      padding: 1px 5px;
      border-radius: 5px;
      background: ${palette.surface};
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.9em;
    }
    pre code { padding: 0; background: transparent; }
    table { width: 100%; border-collapse: collapse; display: block; overflow-x: auto; }
    th, td { border: 1px solid ${palette.border}; padding: 6px 10px; text-align: left; font-size: 13px; }
    th { background: ${palette.surface}; font-weight: 600; }
    img { max-width: 100%; height: auto; border-radius: 8px; }
    a { color: ${palette.accent}; text-decoration: none; }
    hr { border: none; border-top: 1px solid ${palette.border}; margin: 1.4em 0; }
  </style>`;

  return `<!doctype html><html><head><meta charset="utf-8" />${viewport}${csp}${baseStyle}</head><body>${sanitized}</body></html>`;
}

function handleExternalOpen(file: SelectedPreviewFile) {
  void openOrSharePreviewFile(file)
    .then((result) => {
      if (result === 'saved') feedback.notice('已保存文件');
    })
    .catch((cause: unknown) => {
      feedback.alert('打开失败', cause instanceof Error ? cause.message : '请稍后重试');
    });
}

export function DomDocumentPreview({
  file,
  isDarkMedia = false,
}: {
  file: SelectedPreviewFile;
  isDarkMedia?: boolean;
}) {
  const appTheme = getActiveColorTheme();
  const stageColor = previewStageColor(appTheme, isDarkMedia);
  const resolvedUrl = useMemo(() => resolveDomPreviewUrl(file), [file]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setReady(false);
    setError(null);
    const timer = setTimeout(() => setReady(true), 2500);
    return () => clearTimeout(timer);
  }, [resolvedUrl, reloadKey]);

  const handleCopyText = useCallback(async (text: string) => {
    await Clipboard.setStringAsync(text);
    feedback.notice('已复制内容');
  }, []);

  const handleOpenExternalUrl = useCallback(async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      feedback.notice('无法打开该链接');
    }
  }, []);

  const handleReady = useCallback(() => {
    setReady(true);
  }, []);

  const handleError = useCallback((message: string) => {
    setError(message || '预览加载失败');
    setReady(true);
  }, []);

  if (error) {
    return (
      <View style={[styles.centerCardWrap, { backgroundColor: stageColor }]}>
        <View style={styles.centerCard}>
          <FileTypeIcon fileName={file.name} mimeType={file.type} size={64} />
          <Text style={styles.cardTitle}>预览加载失败</Text>
          <Text numberOfLines={3} style={styles.cardMeta}>{error}</Text>
          <View style={styles.cardActionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError(null);
                setReady(false);
                setReloadKey((v) => v + 1);
              }}
              style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryActionText}>重试</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleExternalOpen(file)}
              style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed]}
            >
              <Text style={styles.primaryActionText}>{isDesktopShell() ? '另存为' : '用其他应用打开'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.domContainer, { backgroundColor: stageColor }]}>
      <FilePreviewEmbedDom
        key={`${resolvedUrl}_${reloadKey}`}
        appTheme={appTheme}
        dom={{
          allowFileAccess: true,
          allowFileAccessFromFileURLs: true,
          allowingReadAccessToURL: 'file://',
          containerStyle: [styles.domContainer, { backgroundColor: stageColor }],
          keyboardDisplayRequiresUserAction: false,
          nestedScrollEnabled: true,
          scrollEnabled: true,
          style: [styles.domView, { backgroundColor: stageColor }],
        }}
        fileName={file.name}
        fileSize={file.size}
        fileType={file.type || 'application/octet-stream'}
        fileUrl={resolvedUrl}
        isDarkMedia={isDarkMedia}
        onCopyText={handleCopyText}
        onOpenExternalUrl={handleOpenExternalUrl}
        onPreviewError={handleError}
        onPreviewReady={handleReady}
      />
      {!ready ? (
        <View style={[styles.domLoadingOverlay, { backgroundColor: stageColor, pointerEvents: 'none' }]}>
          <ActivityIndicator color={isDarkMedia ? '#78C99A' : colors.life} size="small" />
          <Text style={[styles.loadingText, isDarkMedia && styles.loadingTextDark]}>正在载入预览</Text>
        </View>
      ) : null}
    </View>
  );
}

export function PdfDocumentPreview({
  file,
  onPageCount,
  bottomInset = 16,
  floatingOffset = 0,
}: {
  file: SelectedPreviewFile;
  onPageCount?: (count: number) => void;
  bottomInset?: number;
  floatingOffset?: number;
}) {
  const PdfComponent = useMemo(loadPdfComponent, []);
  const pdfRef = useRef<PdfRef>(null);
  const appTheme = getActiveColorTheme();
  const stageColor = previewStageColor(appTheme, false);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setPage(1);
    setPageCount(0);
    setError(null);
  }, [file.url]);

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.fill, { backgroundColor: stageColor }]}>
        {createElement('iframe', {
          src: file.url,
          title: file.name,
          style: { width: '100%', height: '100%', border: 'none', background: '#FFFFFF' },
        })}
      </View>
    );
  }

  if (!PdfComponent) {
    return (
      <UnsupportedDocumentPreview
        file={file}
        reason="当前运行环境不包含原生 PDF 模块（Expo Go 不支持），可使用其他应用打开。"
      />
    );
  }

  if (error) {
    return (
      <View style={[styles.centerCardWrap, { backgroundColor: stageColor }]}>
        <View style={styles.centerCard}>
          <FileTypeIcon fileName={file.name} mimeType={file.type} size={64} />
          <Text style={styles.cardTitle}>PDF 加载失败</Text>
          <Text numberOfLines={3} style={styles.cardMeta}>{error}</Text>
          <View style={styles.cardActionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError(null);
                setReloadKey((v) => v + 1);
              }}
              style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryActionText}>重试</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleExternalOpen(file)}
              style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed]}
            >
              <Text style={styles.primaryActionText}>用其他应用打开</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  const goToPage = (target: number) => {
    const clamped = Math.max(1, Math.min(pageCount || 1, target));
    pdfRef.current?.setPage(clamped);
    setPage(clamped);
  };

  const promptJumpPage = () => {
    if (pageCount <= 1) return;
    feedback.prompt(
      '跳转页码',
      `请输入 1 - ${pageCount} 之间的页码`,
      (raw) => {
        const parsed = Number.parseInt(raw.trim(), 10);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > pageCount) {
          feedback.notice(`请输入 1 - ${pageCount} 的页码`);
          return;
        }
        goToPage(parsed);
      },
      String(page),
    );
  };

  return (
    <View style={[styles.pdfRoot, { backgroundColor: stageColor }]}>
      <PdfComponent
        key={`${file.url}_${reloadKey}`}
        ref={pdfRef}
        enableAnnotationRendering
        enableAntialiasing
        enableDoubleTapZoom
        enableTextSelection
        fitPolicy={0}
        maxScale={5}
        minScale={1}
        onError={(cause) => setError(cause instanceof Error ? cause.message : String(cause))}
        onLoadComplete={(count) => {
          setPageCount(count);
          setPage((current) => Math.min(count, Math.max(1, current)));
          onPageCount?.(count);
        }}
        onPageChanged={(nextPage, count) => {
          setPage(nextPage);
          if (count > 0 && count !== pageCount) {
            setPageCount(count);
            onPageCount?.(count);
          }
        }}
        progressContainerStyle={[styles.pdfProgress, { backgroundColor: stageColor }]}
        renderActivityIndicator={(progress) => (
          <View style={[styles.loadingWrap, { backgroundColor: stageColor }]}>
            <ActivityIndicator color={colors.life} size="small" />
            <Text style={styles.loadingText}>{progress > 0 ? `正在载入 ${Math.round(progress * 100)}%` : '正在载入 PDF'}</Text>
          </View>
        )}
        scrollEnabled
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator
        source={{ uri: file.url }}
        spacing={12}
        style={[styles.pdfSurface, { backgroundColor: stageColor }]}
      />
      {pageCount > 1 ? (
        <View style={[styles.pdfPillWrap, { bottom: Math.max(12, bottomInset) + floatingOffset, pointerEvents: 'box-none' }]}>
          <View style={[styles.pdfPill, appTheme === 'midnight' && styles.pdfPillDark]}>
            <Pressable
              accessibilityLabel="上一页"
              accessibilityRole="button"
              disabled={page <= 1}
              hitSlop={6}
              onPress={() => goToPage(page - 1)}
              style={({ pressed }) => [styles.pageNavBtn, page <= 1 && styles.disabled, pressed && styles.pressed]}
            >
              <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={18} tintColor={colors.ink} type="hierarchical" />
            </Pressable>
            <Pressable
              accessibilityHint="点击输入页码跳转"
              accessibilityLabel={`第 ${page} 页，共 ${pageCount} 页`}
              accessibilityRole="button"
              hitSlop={4}
              onPress={promptJumpPage}
              style={({ pressed }) => [styles.pageCounterBtn, pressed && styles.pressed]}
            >
              <Text style={styles.pageCounter}>{`${page} / ${pageCount}`}</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="下一页"
              accessibilityRole="button"
              disabled={page >= pageCount}
              hitSlop={6}
              onPress={() => goToPage(page + 1)}
              style={({ pressed }) => [styles.pageNavBtn, page >= pageCount && styles.disabled, pressed && styles.pressed]}
            >
              <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.ink} type="hierarchical" />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function AudioDocumentPreview({
  active,
  file,
}: {
  active: boolean;
  file: SelectedPreviewFile;
}) {
  const appTheme = getActiveColorTheme();
  const stageColor = previewStageColor(appTheme, false);
  const player = useAudioPlayer(file.url, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const [barWidth, setBarWidth] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);

  useEffect(() => {
    if (!active && status.playing) {
      player.pause();
    }
  }, [active, player, status.playing]);

  const duration = status.duration || 0;
  const currentTime = Math.min(duration || Number.MAX_SAFE_INTEGER, status.currentTime || 0);
  const ratio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const finished = duration > 0 && currentTime >= duration - 0.15;
  const playbackRate = AUDIO_PLAYBACK_RATES[rateIndex] ?? 1;

  const togglePlay = async () => {
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      if (status.playing) {
        player.pause();
        return;
      }
      if (finished) await player.seekTo(0);
      player.play();
    } catch (cause) {
      feedback.alert('播放失败', cause instanceof Error ? cause.message : '无法播放此音频文件');
    }
  };

  const handleSeek = (locationX: number) => {
    if (!barWidth || duration <= 0) return;
    const nextRatio = Math.max(0, Math.min(1, locationX / barWidth));
    void player.seekTo(nextRatio * duration).catch(() => undefined);
  };

  const skipBy = (seconds: number) => {
    if (duration <= 0) return;
    const target = Math.max(0, Math.min(duration, currentTime + seconds));
    void player.seekTo(target).catch(() => undefined);
  };

  const cycleRate = () => {
    const nextIndex = (rateIndex + 1) % AUDIO_PLAYBACK_RATES.length;
    const nextRate = AUDIO_PLAYBACK_RATES[nextIndex] ?? 1;
    setRateIndex(nextIndex);
    try {
      player.setPlaybackRate(nextRate, 'high');
    } catch {
      // 忽略部分平台对倍速的限制
    }
  };

  return (
    <View style={[styles.centerCardWrap, { backgroundColor: stageColor }]}>
      <View style={styles.audioCard}>
        <View style={styles.audioDiscOuter}>
          <View style={styles.audioDisc}>
            <FileTypeIcon fileName={file.name} mimeType={file.type} size={56} />
          </View>
        </View>
        <Text numberOfLines={2} style={styles.audioTitle}>{file.name}</Text>
        <View style={styles.formatPill}>
          <Text style={styles.formatPillText}>{`${previewFormatLabel(file)} · ${formatBytesShort(file.size)}`}</Text>
        </View>

        <View style={styles.seekSection}>
          <Pressable
            accessibilityLabel="音频进度条"
            onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
            onPress={(event) => handleSeek(event.nativeEvent.locationX)}
            style={styles.seekTouchArea}
          >
            <View style={styles.seekTrackWrap}>
              <View style={styles.seekTrack}>
                <View style={[styles.seekFill, { width: `${ratio * 100}%` }]} />
              </View>
              <View style={[styles.seekThumb, { left: `${ratio * 100}%` }]} />
            </View>
          </Pressable>
          <View style={styles.seekTimes}>
            <Text style={styles.seekTimeText}>{formatClock(currentTime)}</Text>
            <Text style={styles.seekTimeText}>{formatClock(duration)}</Text>
          </View>
        </View>

        <View style={styles.audioControlsRow}>
          <Pressable
            accessibilityLabel="快退 15 秒"
            accessibilityRole="button"
            disabled={duration <= 0}
            hitSlop={6}
            onPress={() => skipBy(-15)}
            style={({ pressed }) => [styles.audioSkipBtn, duration <= 0 && styles.disabled, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'replay_10', ios: 'gobackward.15', web: 'replay_10' }} size={22} tintColor={colors.inkSoft} type="hierarchical" />
            <Text style={styles.audioSkipLabel}>-15s</Text>
          </Pressable>

          <Pressable
            accessibilityLabel={status.playing ? '暂停' : '播放'}
            accessibilityRole="button"
            onPress={() => void togglePlay()}
            style={({ pressed }) => [styles.audioPlayBtn, pressed && styles.pressed]}
          >
            <SymbolView
              name={{
                android: status.playing ? 'pause' : 'play_arrow',
                ios: status.playing ? 'pause.fill' : 'play.fill',
                web: status.playing ? 'pause' : 'play_arrow',
              }}
              size={30}
              tintColor={colors.onLife}
              type="hierarchical"
            />
          </Pressable>

          <Pressable
            accessibilityLabel="快进 15 秒"
            accessibilityRole="button"
            disabled={duration <= 0}
            hitSlop={6}
            onPress={() => skipBy(15)}
            style={({ pressed }) => [styles.audioSkipBtn, duration <= 0 && styles.disabled, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'forward_10', ios: 'goforward.15', web: 'forward_10' }} size={22} tintColor={colors.inkSoft} type="hierarchical" />
            <Text style={styles.audioSkipLabel}>+15s</Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityLabel={`播放倍速 ${playbackRate} 倍`}
          accessibilityRole="button"
          hitSlop={6}
          onPress={cycleRate}
          style={({ pressed }) => [styles.ratePill, playbackRate !== 1 && styles.ratePillActive, pressed && styles.pressed]}
        >
          <Text style={[styles.ratePillText, playbackRate !== 1 && styles.ratePillTextActive]}>
            {`${playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2).replace(/\.?0+$/, '')}×`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function HtmlDocumentPreview({ file }: { file: SelectedPreviewFile }) {
  const WebViewComponent = useMemo(loadWebViewComponent, []);
  const appTheme = getActiveColorTheme();
  const stageColor = previewStageColor(appTheme, false);
  const [rawText, setRawText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'rendered' | 'source'>('rendered');

  useEffect(() => {
    let active = true;
    setRawText(null);
    setError(null);
    setTruncated(false);
    void readPreviewText(file.url, MAX_RICH_PREVIEW_BYTES)
      .then((res) => {
        if (!active) return;
        setRawText(res.text);
        setTruncated(res.truncated);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : '无法读取文件');
      });
    return () => { active = false; };
  }, [file.url]);

  const htmlDoc = useMemo(() => {
    if (rawText === null) return '';
    return buildPreviewHtmlDocument(rawText);
  }, [rawText]);

  const handleCopy = useCallback(() => {
    if (!rawText) return;
    void Clipboard.setStringAsync(rawText).then(() => feedback.notice('已复制内容'));
  }, [rawText]);

  if (error) {
    return <UnsupportedDocumentPreview file={file} reason={error} />;
  }

  if (rawText === null) {
    return (
      <View style={[styles.loadingWrap, { backgroundColor: stageColor }]}>
        <ActivityIndicator color={colors.life} size="small" />
        <Text style={styles.loadingText}>正在读取网页</Text>
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: stageColor }]}>
      <View style={styles.docToolbar}>
        <View style={styles.segmentWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'rendered' }}
            onPress={() => setMode('rendered')}
            style={[styles.segmentBtn, mode === 'rendered' && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentText, mode === 'rendered' && styles.segmentTextActive]}>渲染</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'source' }}
            onPress={() => setMode('source')}
            style={[styles.segmentBtn, mode === 'source' && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentText, mode === 'source' && styles.segmentTextActive]}>源码</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={handleCopy} style={({ pressed }) => [styles.toolbarBtn, pressed && styles.pressed]}>
          <SymbolView name={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} size={14} tintColor={colors.inkSoft} type="hierarchical" />
          <Text style={styles.toolbarBtnText}>复制</Text>
        </Pressable>
      </View>
      {truncated ? (
        <View style={styles.truncationBanner}>
          <Text style={styles.truncationText}>文件超过 2 MB，仅显示前部分内容</Text>
        </View>
      ) : null}
      {mode === 'source' ? (
        <ScrollView contentContainerStyle={styles.textScrollContent} style={styles.fill}>
          <Text selectable style={styles.monoText}>{rawText}</Text>
        </ScrollView>
      ) : Platform.OS === 'web' ? (
        createElement('iframe', {
          sandbox: '',
          srcDoc: htmlDoc,
          title: file.name,
          style: { width: '100%', height: '100%', border: 'none', background: stageColor },
        })
      ) : WebViewComponent ? (
        <WebViewComponent
          javaScriptEnabled={false}
          onShouldStartLoadWithRequest={(req) => req.url === 'about:blank' || req.url.startsWith('data:')}
          originWhitelist={['*']}
          scalesPageToFit={false}
          source={{ html: htmlDoc }}
          style={[styles.fill, { backgroundColor: stageColor }]}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.textScrollContent} style={styles.fill}>
          <Text selectable style={styles.monoText}>{rawText}</Text>
        </ScrollView>
      )}
    </View>
  );
}

export function UnsupportedDocumentPreview({
  file,
  reason,
}: {
  file: SelectedPreviewFile;
  reason?: string;
}) {
  const stageColor = previewStageColor(getActiveColorTheme(), false);
  return (
    <View style={[styles.centerCardWrap, { backgroundColor: stageColor }]}>
      <View style={styles.centerCard}>
        <View style={styles.unsupportedIcon}>
          <FileTypeIcon fileName={file.name} mimeType={file.type} size={64} />
        </View>
        <Text numberOfLines={2} style={styles.cardTitle}>{file.name}</Text>
        <View style={styles.formatPill}>
          <Text style={styles.formatPillText}>{`${previewFormatLabel(file)} · ${formatBytesShort(file.size)}`}</Text>
        </View>
        {reason ? <Text style={styles.cardMeta}>{reason}</Text> : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => handleExternalOpen(file)}
          style={({ pressed }) => [styles.primaryAction, styles.singleAction, pressed && styles.pressed]}
        >
          <SymbolView
            name={{
              android: isDesktopShell() ? 'download' : 'open_in_new',
              ios: isDesktopShell() ? 'square.and.arrow.down' : 'arrow.up.forward.app',
              web: 'download',
            }}
            size={17}
            tintColor={colors.onLife}
            type="hierarchical"
          />
          <Text style={styles.primaryActionText}>{isDesktopShell() ? '另存为' : '用其他应用打开'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  fill: { flex: 1, backgroundColor: colors.paper },
  domContainer: { flex: 1, width: '100%', height: '100%', overflow: 'hidden' },
  domView: { flex: 1, width: '100%', height: '100%' },
  domLoadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  pdfRoot: { flex: 1 },
  pdfSurface: { flex: 1, width: '100%' },
  pdfProgress: { flex: 1 },
  pdfPillWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  pdfPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: 'rgba(250, 249, 245, 0.94)',
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.12)',
  },
  pdfPillDark: {
    backgroundColor: 'rgba(24, 31, 27, 0.92)',
  },
  pageNavBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
  },
  pageCounterBtn: {
    minWidth: 64,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageCounter: { color: colors.ink, fontSize: 13, fontWeight: '600', fontFamily: typography.mono, ...TABULAR_NUMS },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.paper },
  loadingText: { color: colors.inkFaint, fontSize: 13 },
  loadingTextDark: { color: 'rgba(242, 244, 238, 0.72)' },
  centerCardWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.paper },
  centerCard: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.xl,
    backgroundColor: colors.sheet,
    gap: spacing.sm,
  },
  unsupportedIcon: {
    width: 76,
    height: 76,
    marginBottom: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: colors.lifeLight,
  },
  cardTitle: { color: colors.ink, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  cardMeta: { color: colors.inkFaint, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  formatPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: colors.sheetSubtle },
  formatPillText: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  cardActionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  singleAction: { marginTop: spacing.md },
  primaryAction: {
    minHeight: 42,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    backgroundColor: colors.life,
  },
  primaryActionText: { color: colors.onLife, fontSize: 14, fontWeight: '700' },
  secondaryAction: {
    minHeight: 42,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.sheet,
  },
  secondaryActionText: { color: colors.inkSoft, fontSize: 14, fontWeight: '600' },
  audioCard: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.xl,
    backgroundColor: colors.sheet,
    gap: spacing.sm,
  },
  audioDiscOuter: {
    width: 108,
    height: 108,
    marginBottom: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 54,
    borderWidth: 1,
    borderColor: colors.lifeLine,
    backgroundColor: colors.sheetSubtle,
  },
  audioDisc: {
    width: 84,
    height: 84,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 42,
    backgroundColor: colors.lifeLight,
  },
  audioTitle: { color: colors.ink, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  seekSection: { width: '100%', marginTop: spacing.sm },
  seekTouchArea: { paddingVertical: 12 },
  seekTrackWrap: { position: 'relative', justifyContent: 'center', height: 14 },
  seekTrack: { height: 5, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  seekFill: { height: '100%', backgroundColor: colors.life },
  seekThumb: {
    position: 'absolute',
    width: 13,
    height: 13,
    marginLeft: -6.5,
    borderRadius: 7,
    backgroundColor: colors.life,
    borderWidth: 2,
    borderColor: colors.sheet,
  },
  seekTimes: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  seekTimeText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  audioControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
    marginTop: spacing.sm,
  },
  audioSkipBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 48,
    height: 48,
    borderRadius: 24,
    gap: 1,
  },
  audioSkipLabel: {
    color: colors.inkFaint,
    fontFamily: typography.mono,
    fontSize: 9,
    fontWeight: '600',
    ...TABULAR_NUMS,
  },
  audioPlayBtn: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 32,
    backgroundColor: colors.life,
  },
  ratePill: {
    marginTop: spacing.xs,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.paper,
  },
  ratePillActive: {
    borderColor: colors.lifeLine,
    backgroundColor: colors.lifeLight,
  },
  ratePillText: {
    color: colors.inkSoft,
    fontFamily: typography.mono,
    fontSize: 12,
    fontWeight: '600',
    ...TABULAR_NUMS,
  },
  ratePillTextActive: {
    color: colors.life,
  },
  docToolbar: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.sheet,
  },
  segmentWrap: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: 10,
    backgroundColor: colors.sheetSubtle,
  },
  segmentBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  segmentBtnActive: { backgroundColor: colors.sheet },
  segmentText: { color: colors.inkFaint, fontSize: 12, fontWeight: '600' },
  segmentTextActive: { color: colors.ink },
  toolbarBtn: {
    minHeight: 30,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    backgroundColor: colors.sheet,
  },
  toolbarBtnText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  truncationBanner: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: colors.lifeLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.lifeLine,
  },
  truncationText: { color: colors.life, fontSize: 11, fontWeight: '600' },
  textScrollContent: { padding: spacing.md, paddingBottom: spacing.xxl },
  monoText: { color: colors.ink, fontFamily: typography.mono, fontSize: 13, lineHeight: 20 },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.7 },
}));
