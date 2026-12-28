import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StatusBar } from 'expo-status-bar';
import {
  Animated,
  FlatList,
  type ImageLoadEventData,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PanResponder,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, getActiveColorTheme, typography } from '@still-alive/tokens';
import type { SelectedPreviewFile } from './file-preview.types';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { MediaVideo } from '../../shared/components/media-video';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { getDesktopBridge, isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import {
  classifyPreviewFile,
  isDarkPreviewKind,
  isHorizontalInteractiveKind,
  previewFormatLabel,
  previewKindTitle,
  previewStageColor,
  usesDomDocumentRenderer,
  type PreviewKind,
} from './file-preview-kind';
import {
  AudioDocumentPreview,
  DomDocumentPreview,
  HtmlDocumentPreview,
  openOrSharePreviewFile,
  PdfDocumentPreview,
  UnsupportedDocumentPreview,
} from './file-preview-renderers';

const DOUBLE_TAP_DELAY_MS = 280;
const DOUBLE_TAP_DISTANCE = 36;
const DOUBLE_TAP_SCALE = 2.5;
const MAX_SCALE = 100;
const MIN_GESTURE_DISTANCE = 4;

interface Size {
  width: number;
  height: number;
}

interface GestureStart {
  mode: 'idle' | 'pan' | 'pinch';
  scale: number;
  translateX: number;
  translateY: number;
  distance: number;
  imagePointX: number;
  imagePointY: number;
  moved: boolean;
}

interface InfoRow {
  detail?: string;
  icon: ComponentProps<typeof SymbolView>['name'];
  label: string;
  value: string;
}

interface ImageTransformState {
  scale: number;
  rotation: number;
}

export default function FilePreviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
  const { files: filesParam, index: indexParam } = useLocalSearchParams<{ files?: string; index?: string }>();
  const initialFiles = useMemo(() => parsePreviewFiles(filesParam), [filesParam]);
  const [currentIndex, setCurrentIndex] = useState(() => clampIndex(Number(indexParam), initialFiles.length));
  const [imageSizes, setImageSizes] = useState<Record<number, Size>>({});
  const [pdfPages, setPdfPages] = useState<Record<number, number>>({});
  const [infoOpen, setInfoOpen] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [imageZoomed, setImageZoomed] = useState(false);
  const [imageTransform, setImageTransform] = useState<ImageTransformState>({ scale: 1, rotation: 0 });
  const [rotateRequest, setRotateRequest] = useState(0);
  const [resetRequest, setResetRequest] = useState(0);

  const flatListRef = useRef<FlatList<SelectedPreviewFile>>(null);
  const chromeOpacity = useRef(new Animated.Value(1)).current;

  const appTheme = getActiveColorTheme();
  const currentFile = initialFiles[currentIndex];
  const currentKind: PreviewKind = currentFile ? classifyPreviewFile(currentFile) : 'unsupported';
  const isNativeImage = currentKind === 'image' && Boolean(currentFile) && !usesDomDocumentRenderer(currentKind, currentFile!);
  const darkStage = !currentFile || isDarkPreviewKind(currentKind);
  const isDarkChrome = darkStage || appTheme === 'midnight';
  const stageColor = previewStageColor(appTheme, darkStage);
  const currentSize = imageSizes[currentIndex] ?? previewFileSize(currentFile);
  const currentPageCount = pdfPages[currentIndex];
  const interactiveHorizontal = currentFile ? isHorizontalInteractiveKind(currentKind, currentFile) : false;
  const showBottomFileNav = initialFiles.length > 1 && interactiveHorizontal;

  // 非原生图片切换时自动恢复顶栏并重置缩放锁定状态
  useEffect(() => {
    setImageZoomed(false);
    setImageTransform({ scale: 1, rotation: 0 });
    if (!isNativeImage) {
      setChromeHidden(false);
    }
  }, [currentIndex, isNativeImage]);

  useEffect(() => {
    Animated.timing(chromeOpacity, {
      toValue: chromeHidden ? 0 : 1,
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [chromeHidden, chromeOpacity]);

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setCurrentIndex(clampIndex(Math.round(event.nativeEvent.contentOffset.x / width), initialFiles.length));
  };

  const navigateToIndex = useCallback((target: number) => {
    const next = clampIndex(target, initialFiles.length);
    if (next === currentIndex) return;
    setCurrentIndex(next);
    flatListRef.current?.scrollToIndex({ index: next, animated: true });
  }, [currentIndex, initialFiles.length]);

  const handleImageSize = useCallback((index: number, size: Size) => {
    setImageSizes((current) =>
      current[index]?.width === size.width && current[index]?.height === size.height
        ? current
        : { ...current, [index]: size },
    );
  }, []);

  const handlePdfPageCount = useCallback((index: number, count: number) => {
    setPdfPages((current) => (current[index] === count ? current : { ...current, [index]: count }));
  }, []);

  const handleShare = useCallback(() => {
    if (!currentFile) return;
    void openOrSharePreviewFile(currentFile)
      .then((res) => { if (res === 'saved') feedback.notice('已保存文件'); })
      .catch((cause: unknown) => feedback.alert('操作失败', cause instanceof Error ? cause.message : '请稍后重试'));
  }, [currentFile]);

  const toggleImmersive = useCallback(() => {
    if (!isNativeImage) return;
    setChromeHidden((current) => !current);
  }, [isNativeImage]);

  const handleTransformChange = useCallback((next: ImageTransformState) => {
    setImageTransform(next);
    setImageZoomed(next.scale > 1.05);
  }, []);

  const desktopPlatform = getDesktopBridge()?.app.platform ?? '';
  const desktopTopInset = desktopPlatform === 'darwin' ? 44 : 0;
  const desktopWindowControlsInset = desktopPlatform === 'win32' || desktopPlatform === 'linux' ? 138 : 0;
  const desktopPageHeight = desktopPlatform ? Math.max(1, windowHeight - 52 - desktopTopInset) : null;

  useEffect(() => {
    if (!desktopPlatform) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      if (router.canGoBack()) router.back();
      else router.replace('/' as never);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktopPlatform, router]);

  const iconTint = isDarkChrome ? '#F2F4EE' : colors.ink;
  const headerBtnStyle = darkStage
    ? styles.headerButtonDark
    : appTheme === 'midnight'
      ? styles.headerButtonMidnight
      : styles.headerButtonLight;
  const headerBgStyle = darkStage
    ? { backgroundColor: 'rgba(17, 20, 18, 0.88)', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255, 255, 255, 0.08)' }
    : appTheme === 'midnight'
      ? { backgroundColor: 'rgba(24, 31, 27, 0.94)', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#28332C' }
      : { backgroundColor: colors.sheet, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line };

  const hasImageTransform = imageTransform.scale > 1.05 || imageTransform.rotation !== 0;
  const transformBadgeText = `${imageTransform.scale.toFixed(1)}×${imageTransform.rotation ? ` · ${imageTransform.rotation}°` : ''}`;

  return (
    <View style={[styles.screen, { backgroundColor: stageColor }]}>
      <StatusBar style={isDarkChrome ? 'light' : 'dark'} />
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <Animated.View
          testID="file-preview-header"
          style={[
            styles.header,
            headerBgStyle,
            {
              height: 52 + desktopTopInset,
              paddingTop: desktopTopInset,
              paddingRight: 12 + desktopWindowControlsInset,
              opacity: chromeOpacity,
              pointerEvents: chromeHidden ? 'none' : 'auto',
            },
          ]}
        >
          <Pressable
            accessibilityLabel="关闭预览"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.back()}
            style={({ pressed }) => [styles.headerButton, headerBtnStyle, pressed && styles.controlPressed]}
          >
            <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={20} tintColor={iconTint} type="hierarchical" />
          </Pressable>
          <View style={styles.headerCenter}>
            {initialFiles.length > 1 ? (
              <Text accessibilityLiveRegion="polite" style={[styles.counter, isDarkChrome ? styles.counterDark : styles.counterLight]}>
                {`${currentIndex + 1} / ${initialFiles.length}`}
              </Text>
            ) : null}
            {currentFile?.name ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.headerName,
                  isDarkChrome ? styles.headerNameDark : styles.headerNameLight,
                  initialFiles.length <= 1 && styles.headerNameSolo,
                ]}
              >
                {currentFile.name}
              </Text>
            ) : null}
          </View>
          {currentFile ? (
            <View style={styles.headerActions}>
              <Pressable
                accessibilityLabel={isDesktopShell() ? '另存为' : '分享或用其他应用打开'}
                accessibilityRole="button"
                hitSlop={6}
                onPress={handleShare}
                style={({ pressed }) => [styles.headerButton, headerBtnStyle, pressed && styles.controlPressed]}
              >
                <SymbolView
                  name={{
                    android: isDesktopShell() ? 'download' : 'share',
                    ios: isDesktopShell() ? 'square.and.arrow.down' : 'square.and.arrow.up',
                    web: 'download',
                  }}
                  size={19}
                  tintColor={iconTint}
                  type="hierarchical"
                />
              </Pressable>
              <Pressable
                accessibilityLabel="查看文件信息"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setInfoOpen(true)}
                style={({ pressed }) => [styles.headerButton, headerBtnStyle, pressed && styles.controlPressed]}
              >
                <SymbolView name={{ android: 'info', ios: 'info.circle', web: 'info' }} size={20} tintColor={iconTint} type="hierarchical" />
              </Pressable>
            </View>
          ) : <View style={styles.headerSpacer} />}
        </Animated.View>

        <FlatList
          ref={flatListRef}
          data={initialFiles}
          getItemLayout={(_data, index) => ({ index, length: width, offset: width * index })}
          horizontal
          initialScrollIndex={currentIndex}
          keyExtractor={(item, index) => `${item.url}_${index}`}
          ListEmptyComponent={
            <View style={[styles.empty, { width }]}>
              <Text style={[styles.emptyText, !isDarkChrome && styles.emptyTextLight]}>文件不可用</Text>
            </View>
          }
          onMomentumScrollEnd={handleScrollEnd}
          onScrollToIndexFailed={({ index }) => {
            setTimeout(() => {
              flatListRef.current?.scrollToOffset({ offset: width * index, animated: true });
            }, 50);
          }}
          pagingEnabled
          renderItem={({ item, index }) => {
            const kind = classifyPreviewFile(item);
            const active = index === currentIndex;
            const useDomDoc = usesDomDocumentRenderer(kind, item);
            const itemDarkStage = isDarkPreviewKind(kind);

            return (
              <View style={[styles.page, { width }, desktopPageHeight ? { height: desktopPageHeight } : null]}>
                {kind === 'video' ? (
                  <MediaVideo active={active} style={styles.video} uri={item.url} />
                ) : useDomDoc ? (
                  active ? (
                    <DomDocumentPreview file={item} isDarkMedia={itemDarkStage} />
                  ) : (
                    <View style={[styles.empty, { backgroundColor: previewStageColor(appTheme, itemDarkStage) }]}>
                      <Text numberOfLines={1} style={[styles.placeholderName, !isDarkChrome && styles.emptyTextLight]}>
                        {item.name}
                      </Text>
                    </View>
                  )
                ) : kind === 'image' ? (
                  <ZoomableImage
                    active={active}
                    index={index}
                    onSingleTap={toggleImmersive}
                    onSourceSize={(size) => handleImageSize(index, size)}
                    onTransformChange={active ? handleTransformChange : undefined}
                    resetSignal={active ? resetRequest : 0}
                    rotateSignal={active ? rotateRequest : 0}
                    uri={item.url}
                  />
                ) : kind === 'pdf' ? (
                  active ? (
                    <PdfDocumentPreview
                      bottomInset={insets.bottom}
                      file={item}
                      floatingOffset={showBottomFileNav ? 56 : 0}
                      onPageCount={(count) => handlePdfPageCount(index, count)}
                    />
                  ) : (
                    <View style={[styles.empty, { backgroundColor: stageColor }]}>
                      <Text numberOfLines={1} style={[styles.placeholderName, !isDarkChrome && styles.emptyTextLight]}>
                        {item.name}
                      </Text>
                    </View>
                  )
                ) : kind === 'audio' ? (
                  <AudioDocumentPreview active={active} file={item} />
                ) : kind === 'html' ? (
                  <HtmlDocumentPreview file={item} />
                ) : (
                  <UnsupportedDocumentPreview file={item} />
                )}
              </View>
            );
          }}
          scrollEnabled={initialFiles.length > 1 && !interactiveHorizontal && !imageZoomed}
          showsHorizontalScrollIndicator={false}
          style={styles.preview}
        />

        {isNativeImage ? (
          <Animated.View
            style={[
              styles.imageToolbarWrap,
              {
                bottom: Math.max(14, insets.bottom + 8),
                opacity: chromeOpacity,
                pointerEvents: chromeHidden ? 'none' : 'box-none',
              },
            ]}
          >
            <View style={styles.imageToolbar}>
              <Pressable
                accessibilityLabel="向右旋转 90 度"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setRotateRequest((v) => v + 1)}
                style={({ pressed }) => [styles.imageToolBtn, pressed && styles.controlPressed]}
              >
                <SymbolView name={{ android: 'rotate_right', ios: 'rotate.right', web: 'rotate_right' }} size={18} tintColor="#F2F4EE" type="hierarchical" />
              </Pressable>
              {hasImageTransform ? (
                <>
                  <View style={styles.imageToolDivider} />
                  <Pressable
                    accessibilityHint="点击还原缩放与角度"
                    accessibilityLabel={`当前 ${transformBadgeText}，点击还原`}
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() => setResetRequest((v) => v + 1)}
                    style={({ pressed }) => [styles.imageResetBtn, pressed && styles.controlPressed]}
                  >
                    <Text style={styles.imageResetText}>{transformBadgeText}</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </Animated.View>
        ) : null}

        {showBottomFileNav ? (
          <View style={[styles.fileNavWrap, { bottom: Math.max(12, insets.bottom), pointerEvents: 'box-none' }]}>
            <View style={[styles.fileNavPill, isDarkChrome ? styles.fileNavPillDark : styles.fileNavPillLight]}>
              <Pressable
                accessibilityLabel="上一个文件"
                accessibilityRole="button"
                disabled={currentIndex <= 0}
                hitSlop={6}
                onPress={() => navigateToIndex(currentIndex - 1)}
                style={({ pressed }) => [styles.fileNavBtn, currentIndex <= 0 && styles.disabled, pressed && styles.controlPressed]}
              >
                <SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} size={18} tintColor={iconTint} type="hierarchical" />
              </Pressable>
              <Text style={[styles.fileNavText, { color: iconTint }]}>{`${currentIndex + 1} / ${initialFiles.length}`}</Text>
              <Pressable
                accessibilityLabel="下一个文件"
                accessibilityRole="button"
                disabled={currentIndex >= initialFiles.length - 1}
                hitSlop={6}
                onPress={() => navigateToIndex(currentIndex + 1)}
                style={({ pressed }) => [styles.fileNavBtn, currentIndex >= initialFiles.length - 1 && styles.disabled, pressed && styles.controlPressed]}
              >
                <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={iconTint} type="hierarchical" />
              </Pressable>
            </View>
          </View>
        ) : null}
      </SafeAreaView>
      <FileInfoSheet
        appTheme={appTheme}
        darkStage={darkStage}
        file={currentFile}
        kind={currentKind}
        onClose={() => setInfoOpen(false)}
        open={infoOpen}
        pageCount={currentPageCount}
        size={currentSize}
      />
    </View>
  );
}

function infoIconForKind(kind: PreviewKind): ComponentProps<typeof SymbolView>['name'] {
  switch (kind) {
    case 'video':
      return { android: 'videocam', ios: 'video', web: 'videocam' };
    case 'image':
      return { android: 'image', ios: 'photo', web: 'image' };
    case 'audio':
      return { android: 'music_note', ios: 'music.note', web: 'music_note' };
    case 'epub':
    case 'mobi':
    case 'pdf':
      return { android: 'menu_book', ios: 'book', web: 'menu_book' };
    case 'xlsx':
    case 'csv':
      return { android: 'table_chart', ios: 'tablecells', web: 'table_chart' };
    case 'pptx':
    case 'ppt':
      return { android: 'slideshow', ios: 'rectangle.on.rectangle', web: 'slideshow' };
    case 'zip':
      return { android: 'folder_zip', ios: 'archivebox', web: 'folder_zip' };
    case 'cad':
      return { android: 'view_in_ar', ios: 'cube', web: 'view_in_ar' };
    case 'font':
      return { android: 'text_fields', ios: 'textformat', web: 'text_fields' };
    case 'msg':
      return { android: 'mail', ios: 'envelope', web: 'mail' };
    default:
      return { android: 'description', ios: 'doc', web: 'description' };
  }
}

function FileInfoSheet({
  appTheme,
  darkStage,
  file,
  kind,
  onClose,
  open,
  pageCount,
  size,
}: {
  appTheme: 'moss' | 'sand' | 'midnight';
  darkStage: boolean;
  file: SelectedPreviewFile | undefined;
  kind: PreviewKind;
  onClose(): void;
  open: boolean;
  pageCount: number | undefined;
  size: Size | undefined;
}) {
  const insets = useSafeAreaInsets();
  if (!file) return null;
  const darkSheet = darkStage || appTheme === 'midnight';
  const rows: InfoRow[] = [];
  if (kind === 'image' || kind === 'video') {
    rows.push({
      icon: { android: 'aspect_ratio', ios: 'aspectratio', web: 'aspect_ratio' },
      label: '分辨率',
      value: size ? `${Math.round(size.width)} × ${Math.round(size.height)}` : '未知',
    });
  }
  if (kind === 'pdf' && pageCount && pageCount > 0) {
    rows.push({
      icon: { android: 'menu_book', ios: 'book.pages', web: 'menu_book' },
      label: '页数',
      value: `${pageCount} 页`,
    });
  }
  rows.push({
    detail: file.type,
    icon: infoIconForKind(kind),
    label: '格式',
    value: previewFormatLabel(file),
  });
  rows.push({
    icon: { android: 'hard_drive', ios: 'externaldrive', web: 'hard_drive' },
    label: '文件大小',
    value: typeof file.size === 'number' ? formatBytes(file.size) : '未知',
  });
  if (file.createdAt) {
    rows.push({ icon: { android: 'schedule', ios: 'clock', web: 'schedule' }, label: '添加时间', value: formatDateTime(file.createdAt) });
  }
  const sheetTitle = previewKindTitle(kind);
  const iconTint = darkSheet ? 'rgba(242, 244, 238, 0.72)' : colors.inkSoft;
  const closeTint = darkSheet ? 'rgba(242, 244, 238, 0.8)' : colors.inkSoft;

  return (
    <DraggableBottomSheet
      accessibilityLabel="文件信息，向下拖动关闭"
      backdropStyle={styles.infoBackdrop}
      handleStyle={darkSheet ? styles.infoHandleDark : styles.infoHandleLight}
      onClose={onClose}
      open={open}
      sheetStyle={[
        darkSheet ? styles.infoSheetDark : styles.infoSheetLight,
        { paddingBottom: Math.max(22, insets.bottom + 12) },
      ]}
      statusBarTranslucent
    >
      <View style={styles.infoHeader}>
        <View style={styles.infoTitleCopy}>
          <Text style={[styles.infoTitle, darkSheet ? styles.infoTitleDark : styles.infoTitleLight]}>{sheetTitle}</Text>
          <Text numberOfLines={2} style={[styles.infoName, darkSheet ? styles.infoNameDark : styles.infoNameLight]}>{file.name}</Text>
        </View>
        <Pressable accessibilityLabel="关闭文件信息" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.infoClose, pressed && styles.controlPressed]}>
          <SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={19} tintColor={closeTint} type="hierarchical" />
        </Pressable>
      </View>
      <View style={[styles.infoRows, darkSheet ? styles.infoRowsDark : styles.infoRowsLight]}>
        {rows.map((row) => (
          <View key={row.label} style={[styles.infoRow, darkSheet ? styles.infoRowDark : styles.infoRowLight]}>
            <View style={styles.infoRowIcon}>
              <SymbolView name={row.icon} size={20} tintColor={iconTint} type="hierarchical" />
            </View>
            <View style={styles.infoRowCopy}>
              <Text style={[styles.infoRowLabel, darkSheet ? styles.infoRowLabelDark : styles.infoRowLabelLight]}>{row.label}</Text>
              <Text numberOfLines={1} style={[styles.infoRowValue, darkSheet ? styles.infoRowValueDark : styles.infoRowValueLight]}>{row.value}</Text>
              {row.detail ? (
                <Text numberOfLines={1} style={[styles.infoRowDetail, darkSheet ? styles.infoRowDetailDark : styles.infoRowDetailLight]}>{row.detail}</Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </DraggableBottomSheet>
  );
}

function ZoomableImage({
  active,
  index,
  onSingleTap,
  onSourceSize,
  onTransformChange,
  resetSignal,
  rotateSignal,
  uri,
}: {
  active: boolean;
  index: number;
  onSingleTap?: () => void;
  onSourceSize(size: Size): void;
  onTransformChange?: (state: ImageTransformState) => void;
  resetSignal: number;
  rotateSignal: number;
  uri: string;
}) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [source, setSource] = useState<Size>({ width: 0, height: 0 });
  const [rotationDeg, setRotationDeg] = useState(0);
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const rotateAnim = useRef(new Animated.Value(0)).current;
  const scaleRef = useRef(1);
  const translateRef = useRef({ x: 0, y: 0 });
  const rotationRef = useRef(0);
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 });
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureRef = useRef<GestureStart>({ mode: 'idle', scale: 1, translateX: 0, translateY: 0, distance: 0, imagePointX: 0, imagePointY: 0, moved: false });
  const fittedSize = useMemo(() => containSize(source, viewport), [source, viewport]);
  const displaySize = fittedSize.width && fittedSize.height ? fittedSize : viewport;
  const maxScaleRef = useRef(MAX_SCALE);
  const viewportRef = useRef(viewport);
  const fittedSizeRef = useRef(fittedSize);
  const onTransformChangeRef = useRef(onTransformChange);
  const onSingleTapRef = useRef(onSingleTap);
  const lastRotateSignalRef = useRef(rotateSignal);
  const lastResetSignalRef = useRef(resetSignal);

  useEffect(() => { viewportRef.current = viewport; }, [viewport]);
  useEffect(() => { fittedSizeRef.current = fittedSize; }, [fittedSize]);
  useEffect(() => { onTransformChangeRef.current = onTransformChange; }, [onTransformChange]);
  useEffect(() => { onSingleTapRef.current = onSingleTap; }, [onSingleTap]);

  useEffect(() => () => {
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
  }, []);

  const emitTransform = useCallback(() => {
    onTransformChangeRef.current?.({
      scale: scaleRef.current,
      rotation: ((rotationRef.current % 360) + 360) % 360,
    });
  }, []);

  const applyTransform = useCallback((nextScale: number, nextX: number, nextY: number, animated = false) => {
    const boundedScale = clamp(nextScale, 1, maxScaleRef.current);
    const boundedTranslation = clampTranslation(nextX, nextY, boundedScale, fittedSizeRef.current, viewportRef.current);
    scaleRef.current = boundedScale;
    translateRef.current = boundedTranslation;
    emitTransform();
    if (animated) {
      Animated.parallel([
        Animated.spring(scale, { toValue: boundedScale, damping: 22, stiffness: 240, mass: 0.75, overshootClamping: true, useNativeDriver: Platform.OS !== 'web' }),
        Animated.spring(translateX, { toValue: boundedTranslation.x, damping: 22, stiffness: 240, mass: 0.75, overshootClamping: true, useNativeDriver: Platform.OS !== 'web' }),
        Animated.spring(translateY, { toValue: boundedTranslation.y, damping: 22, stiffness: 240, mass: 0.75, overshootClamping: true, useNativeDriver: Platform.OS !== 'web' }),
      ]).start();
      return;
    }
    scale.setValue(boundedScale);
    translateX.setValue(boundedTranslation.x);
    translateY.setValue(boundedTranslation.y);
  }, [emitTransform, scale, translateX, translateY]);

  const reset = useCallback((animated = true) => {
    applyTransform(1, 0, 0, animated);
  }, [applyTransform]);

  const resetAll = useCallback((animated = true) => {
    rotationRef.current = 0;
    setRotationDeg(0);
    if (animated) {
      Animated.spring(rotateAnim, { toValue: 0, damping: 20, stiffness: 200, useNativeDriver: Platform.OS !== 'web' }).start();
    } else {
      rotateAnim.setValue(0);
    }
    applyTransform(1, 0, 0, animated);
  }, [applyTransform, rotateAnim]);

  useEffect(() => {
    if (!active) resetAll(false);
  }, [active, resetAll]);

  useEffect(() => {
    if (rotateSignal === lastRotateSignalRef.current) return;
    lastRotateSignalRef.current = rotateSignal;
    if (!active) return;
    const next = rotationRef.current + 90;
    rotationRef.current = next;
    setRotationDeg(next);
    Animated.spring(rotateAnim, {
      toValue: next,
      damping: 20,
      stiffness: 210,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
    emitTransform();
  }, [active, emitTransform, rotateAnim, rotateSignal]);

  useEffect(() => {
    if (resetSignal === lastResetSignalRef.current) return;
    lastResetSignalRef.current = resetSignal;
    if (!active) return;
    resetAll(true);
  }, [active, resetAll, resetSignal]);

  useEffect(() => {
    const boundedScale = clamp(scaleRef.current, 1, MAX_SCALE);
    applyTransform(boundedScale, translateRef.current.x, translateRef.current.y);
  }, [applyTransform, viewport]);

  const handleTap = useCallback((x: number, y: number) => {
    const now = Date.now();
    const lastTap = lastTapRef.current;
    const isDoubleTap = now - lastTap.time <= DOUBLE_TAP_DELAY_MS && distanceBetween(x, y, lastTap.x, lastTap.y) <= DOUBLE_TAP_DISTANCE;
    lastTapRef.current = { time: now, x, y };
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    if (isDoubleTap && maxScaleRef.current > 1) {
      lastTapRef.current.time = 0;
      if (scaleRef.current > 1) {
        reset();
        return;
      }
      const targetScale = Math.min(DOUBLE_TAP_SCALE, maxScaleRef.current);
      const offsetX = x - viewportRef.current.width / 2;
      const offsetY = y - viewportRef.current.height / 2;
      applyTransform(targetScale, offsetX * (1 - targetScale), offsetY * (1 - targetScale), true);
      return;
    }
    if (onSingleTapRef.current) {
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        onSingleTapRef.current?.();
      }, DOUBLE_TAP_DELAY_MS);
    }
  }, [applyTransform, reset]);

  const beginPinch = useCallback((touches: readonly { locationX: number; locationY: number }[]) => {
    const first = touches[0];
    const second = touches[1];
    if (!first || !second) return;
    const focalX = (first.locationX + second.locationX) / 2;
    const focalY = (first.locationY + second.locationY) / 2;
    gestureRef.current = {
      mode: 'pinch',
      scale: scaleRef.current,
      translateX: translateRef.current.x,
      translateY: translateRef.current.y,
      distance: distanceBetween(first.locationX, first.locationY, second.locationX, second.locationY),
      imagePointX: (focalX - viewportRef.current.width / 2 - translateRef.current.x) / scaleRef.current,
      imagePointY: (focalY - viewportRef.current.height / 2 - translateRef.current.y) / scaleRef.current,
      moved: true,
    };
  }, []);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: (event) => event.nativeEvent.touches.length >= 2 || scaleRef.current > 1,
    onMoveShouldSetPanResponderCapture: (event, gesture) => event.nativeEvent.touches.length >= 2 || (scaleRef.current > 1 && (Math.abs(gesture.dx) > MIN_GESTURE_DISTANCE || Math.abs(gesture.dy) > MIN_GESTURE_DISTANCE)),
    onPanResponderGrant: (event) => {
      scale.stopAnimation();
      translateX.stopAnimation();
      translateY.stopAnimation();
      if (event.nativeEvent.touches.length >= 2) {
        beginPinch(event.nativeEvent.touches);
        return;
      }
      gestureRef.current = { mode: 'pan', scale: scaleRef.current, translateX: translateRef.current.x, translateY: translateRef.current.y, distance: 0, imagePointX: 0, imagePointY: 0, moved: false };
    },
    onPanResponderMove: (event, gesture) => {
      const touches = event.nativeEvent.touches;
      if (touches.length >= 2) {
        if (gestureRef.current.mode !== 'pinch') beginPinch(touches);
        const first = touches[0];
        const second = touches[1];
        if (!first || !second) return;
        const start = gestureRef.current;
        const pinchDistance = distanceBetween(first.locationX, first.locationY, second.locationX, second.locationY);
        const nextScale = start.distance > 0 ? start.scale * pinchDistance / start.distance : start.scale;
        const focalX = (first.locationX + second.locationX) / 2 - viewportRef.current.width / 2;
        const focalY = (first.locationY + second.locationY) / 2 - viewportRef.current.height / 2;
        applyTransform(nextScale, focalX - start.imagePointX * nextScale, focalY - start.imagePointY * nextScale);
        return;
      }
      const start = gestureRef.current;
      if (start.mode !== 'pan') return;
      start.moved ||= Math.abs(gesture.dx) > MIN_GESTURE_DISTANCE || Math.abs(gesture.dy) > MIN_GESTURE_DISTANCE;
      applyTransform(start.scale, start.translateX + gesture.dx, start.translateY + gesture.dy);
    },
    onPanResponderRelease: (event) => {
      const gesture = gestureRef.current;
      if (gesture.mode === 'pan' && !gesture.moved) handleTap(event.nativeEvent.locationX, event.nativeEvent.locationY);
      if (scaleRef.current <= 1) reset();
      gestureRef.current.mode = 'idle';
    },
    onPanResponderTerminate: () => {
      if (scaleRef.current <= 1) reset();
      gestureRef.current.mode = 'idle';
    },
  }), [applyTransform, beginPinch, handleTap, reset, scale, translateX, translateY]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport({ width, height });
  };

  const handleLoad = (event: NativeSyntheticEvent<ImageLoadEventData>) => {
    const sourceSize = event.nativeEvent.source;
    const target = event.target as unknown as { naturalWidth?: number; naturalHeight?: number } | null;
    const width = sourceSize?.width || target?.naturalWidth || 0;
    const height = sourceSize?.height || target?.naturalHeight || 0;
    if (!width || !height) return;
    onSourceSize({ width, height });
    const pixelRatio = PixelRatio.get();
    setSource({ width: width / pixelRatio, height: height / pixelRatio });
  };

  const rotateInterpolate = rotateAnim.interpolate({
    inputRange: [rotationDeg - 90, rotationDeg, rotationDeg + 90],
    outputRange: [`${rotationDeg - 90}deg`, `${rotationDeg}deg`, `${rotationDeg + 90}deg`],
  });

  return (
    <View onLayout={handleLayout} style={styles.zoomViewport} {...panResponder.panHandlers}>
      <Pressable onPress={(event) => handleTap(event.nativeEvent.locationX, event.nativeEvent.locationY)} style={styles.zoomPressable}>
        <Animated.Image
          accessibilityLabel={`第 ${index + 1} 张图片`}
          onLoad={handleLoad}
          resizeMode="contain"
          source={{ uri }}
          style={[
            styles.zoomImage,
            displaySize,
            { transform: [{ translateX }, { translateY }, { scale }, { rotate: rotateInterpolate }] },
          ]}
        />
      </Pressable>
    </View>
  );
}

function containSize(source: Size, viewport: Size): Size {
  if (!source.width || !source.height || !viewport.width || !viewport.height) return { width: 0, height: 0 };
  const scale = Math.min(viewport.width / source.width, viewport.height / source.height);
  return { width: source.width * scale, height: source.height * scale };
}

function previewFileSize(file: SelectedPreviewFile | undefined): Size | undefined {
  if (!file || typeof file.width !== 'number' || typeof file.height !== 'number' || file.width <= 0 || file.height <= 0) return undefined;
  return { width: file.width, height: file.height };
}

function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${Math.round(bytes)} B`;
  if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
  if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function clampTranslation(x: number, y: number, scale: number, fitted: Size, viewport: Size): { x: number; y: number } {
  const maxX = Math.max(0, (fitted.width * scale - viewport.width) / 2);
  const maxY = Math.max(0, (fitted.height * scale - viewport.height) / 2);
  return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
}

function distanceBetween(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function parsePreviewFiles(value: string | string[] | undefined): SelectedPreviewFile[] {
  if (!value || Array.isArray(value)) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPreviewFile);
  } catch {
    return [];
  }
}

function isPreviewFile(value: unknown): value is SelectedPreviewFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<SelectedPreviewFile>;
  return typeof file.name === 'string' && typeof file.type === 'string' && typeof file.url === 'string';
}

function clampIndex(value: number, length: number): number {
  if (!length || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, value), length - 1);
}

const styles = createThemedStyles(() => ({
  screen: { flex: 1, backgroundColor: '#111412' },
  safeArea: { flex: 1 },
  header: {
    height: 52,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 10,
  },
  headerButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  headerButtonDark: { backgroundColor: 'rgba(255, 255, 255, 0.12)' },
  headerButtonMidnight: { backgroundColor: 'rgba(240, 242, 235, 0.1)' },
  headerButtonLight: { backgroundColor: colors.sheetSubtle },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  controlPressed: { opacity: 0.62 },
  counter: { fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '600', letterSpacing: 0.6 },
  counterDark: { color: 'rgba(242, 244, 238, 0.85)' },
  counterLight: { color: colors.inkSoft },
  headerSpacer: { width: 38 },
  preview: { flex: 1 },
  video: { width: '100%', height: '100%' },
  page: { flex: 1, alignItems: 'stretch', justifyContent: 'center' },
  zoomViewport: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  zoomPressable: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' },
  zoomImage: { flexGrow: 0, flexShrink: 0 },
  imageToolbarWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  imageToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(22, 26, 23, 0.82)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  imageToolBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
  },
  imageToolDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    marginHorizontal: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  imageResetBtn: {
    paddingHorizontal: 10,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
  },
  imageResetText: {
    color: '#F2F4EE',
    fontFamily: typography.mono,
    fontSize: 12,
    fontWeight: '600',
    ...TABULAR_NUMS,
  },
  fileNavWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  fileNavPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.16)',
  },
  fileNavPillDark: {
    backgroundColor: 'rgba(22, 26, 23, 0.9)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  fileNavPillLight: {
    backgroundColor: 'rgba(250, 249, 245, 0.94)',
    borderColor: colors.line,
  },
  fileNavBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
  },
  fileNavText: {
    minWidth: 52,
    textAlign: 'center',
    fontFamily: typography.mono,
    fontSize: 12,
    fontWeight: '600',
    ...TABULAR_NUMS,
  },
  infoBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.48)' },
  infoSheetDark: { paddingTop: 10, paddingHorizontal: 20, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: '#161B18' },
  infoSheetLight: { paddingTop: 10, paddingHorizontal: 20, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: colors.sheet, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  infoHandleDark: { backgroundColor: 'rgba(242, 244, 238, 0.22)' },
  infoHandleLight: { backgroundColor: colors.line },
  infoHeader: { minHeight: 62, flexDirection: 'row', alignItems: 'flex-start' },
  infoTitleCopy: { flex: 1, minWidth: 0, paddingTop: 3 },
  infoTitle: { fontFamily: typography.display, fontSize: 18, fontWeight: '700' },
  infoTitleDark: { color: '#F2F4EE' },
  infoTitleLight: { color: colors.ink },
  infoName: { marginTop: 5, fontSize: 11, lineHeight: 16 },
  infoNameDark: { color: 'rgba(242, 244, 238, 0.6)' },
  infoNameLight: { color: colors.inkSoft },
  infoClose: { width: 42, height: 42, marginLeft: 12, alignItems: 'center', justifyContent: 'center' },
  infoRows: { marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  infoRowsDark: { borderTopColor: 'rgba(242, 244, 238, 0.12)' },
  infoRowsLight: { borderTopColor: colors.line },
  infoRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  infoRowDark: { borderBottomColor: 'rgba(242, 244, 238, 0.1)' },
  infoRowLight: { borderBottomColor: colors.lineSoft },
  infoRowIcon: { width: 38, alignItems: 'flex-start', justifyContent: 'center' },
  infoRowCopy: { flex: 1, minWidth: 0, paddingVertical: 10 },
  infoRowLabel: { fontSize: 11 },
  infoRowLabelDark: { color: 'rgba(242, 244, 238, 0.52)' },
  infoRowLabelLight: { color: colors.inkFaint },
  infoRowValue: { marginTop: 3, fontSize: 14, fontWeight: '600', ...TABULAR_NUMS },
  infoRowValueDark: { color: '#F2F4EE' },
  infoRowValueLight: { color: colors.ink },
  infoRowDetail: { marginTop: 2, fontSize: 11 },
  infoRowDetailDark: { color: 'rgba(242, 244, 238, 0.42)' },
  infoRowDetailLight: { color: colors.inkFaint },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  emptyText: { color: 'rgba(242, 244, 238, 0.64)', fontSize: 14 },
  emptyTextLight: { color: colors.inkFaint },
  placeholderName: { color: 'rgba(242, 244, 238, 0.55)', fontSize: 13 },
  headerCenter: { flex: 1, minWidth: 0, alignItems: 'center' },
  headerName: { maxWidth: '100%', marginTop: 1, fontSize: 11 },
  headerNameDark: { color: 'rgba(242, 244, 238, 0.62)' },
  headerNameLight: { color: colors.inkSoft },
  headerNameSolo: { marginTop: 0, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.35 },
}));
