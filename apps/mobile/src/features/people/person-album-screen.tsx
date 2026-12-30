import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ImagePickerAsset } from 'expo-image-picker';
import { File } from 'expo-file-system';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { persistAlbumMedia } from '../../infrastructure/files/local-media';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { toSelectedPreviewFile } from '../files/file-preview.types';
import { openFilePreview } from '../files/open-file-preview';
import { pickMediaFromCamera, pickMediaFromLibrary } from '../../infrastructure/platform/media-picker';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { MediaThumbnail } from '../../shared/components/media-thumbnail';

export default function AlbumScreen() {
  const { albumId } = useLocalSearchParams<{ albumId?: string }>();
  return <AlbumDetail albumId={typeof albumId === 'string' ? albumId : null} />;
}

export function AlbumDetail({ albumId, embedded = false, onClose }: { albumId: string | null; embedded?: boolean; onClose?(): void }) {
  const router = useRouter();
  const { addPhotoToAlbum, albumMedia, albums, deleteAlbum, media, people, removePhotoFromAlbum, reorderAlbumPhotos, updateAlbum } = useAppState();
  const album = albums.find((item) => item.id === albumId);
  const person = people.find((item) => item.id === album?.personId);
  const relations = useMemo(() => albumMedia.filter((item) => item.albumId === albumId).sort((a, b) => a.sortOrder - b.sortOrder), [albumId, albumMedia]);
  const photos = relations.map((relation) => media.find((item) => item.id === relation.mediaId)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const [editing, setEditing] = useState(false);
  const [albumActionsOpen, setAlbumActionsOpen] = useState(false);
  const [imageSourcePickerOpen, setImageSourcePickerOpen] = useState(false);
  const [name, setName] = useState(album?.name ?? '');
  const [importing, setImporting] = useState(false);
  const [actionPhotoId, setActionPhotoId] = useState<string | null>(null);
  const actionIndex = photos.findIndex((photo) => photo.id === actionPhotoId);
  const actionPhoto = actionIndex >= 0 ? photos[actionIndex] : null;
  const desktop = isDesktopShell();
  const { width: windowWidth } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const availableWidth = gridWidth || Math.max(240, windowWidth - 224 - 48);
  const photoGap = spacing.sm;
  const photoColumns = Math.max(3, Math.floor((availableWidth + photoGap) / (168 + photoGap)));
  const photoWidth = (availableWidth - photoGap * (photoColumns - 1)) / photoColumns;

  const importMedia = async (assets: ImagePickerAsset[]) => {
    if (!album) return;
    setImporting(true);
    let failed = 0;
    for (const asset of assets) {
      let item = null;
      try { item = await persistAlbumMedia(album.personId, album.id, asset); await addPhotoToAlbum(album.id, item); }
      catch { failed += 1; if (item) { const file = new File(item.localPath); if (file.exists) file.delete(); } }
    }
    setImporting(false);
    if (failed) feedback.alert('部分媒体未添加', `${failed} 个媒体处理失败，已清理未完成文件。`);
  };

  const openImageSourcePicker = () => {
    if (!importing) setImageSourcePickerOpen(true);
  };

  const takeMedia = async (mediaType: 'images' | 'videos') => {
    setImageSourcePickerOpen(false);
    const result = await pickMediaFromCamera({ mediaTypes: [mediaType], quality: 0.9 });
    if (!result.canceled) await importMedia(result.assets);
  };

  const pickPhotos = async () => {
    setImageSourcePickerOpen(false);
    const result = await pickMediaFromLibrary({ allowsMultipleSelection: true, mediaTypes: ['images', 'videos'], quality: 0.9, selectionLimit: 20 });
    if (!result.canceled) await importMedia(result.assets);
  };

  const leave = () => {
    if (embedded) onClose?.();
    else router.back();
  };

  const confirmDelete = () => {
    if (!album) return;
    feedback.alert(`删除相册“${album.name}”？`, `将永久删除应用内的 ${photos.length} 个媒体，不影响系统相册原文件。`, [{ text: '取消', style: 'cancel' }, { text: '删除相册', style: 'destructive', onPress: () => void deleteAlbum(album.id).then(leave) }]);
  };

  if (!album || (album.personId && !person)) return embedded
    ? <View style={styles.embeddedRoot}><ToolPageHeader onBack={leave} showBackOnDesktop title="相册" /><Text style={styles.missing}>相册不存在或已删除。</Text></View>
    : <SafeAreaView style={styles.safeArea}><ToolPageHeader onBack={() => router.back()} title="相册" /><Text style={styles.missing}>相册不存在或已删除。</Text></SafeAreaView>;
  const content = <>
    <ToolPageHeader
      onBack={leave}
      right={desktop ? (
        <View style={styles.headerActions}>
          <ToolPageHeaderTextAction accessibilityLabel="添加照片或视频" disabled={importing} label="添加媒体" onPress={openImageSourcePicker} />
          <ToolPageHeaderTextAction accessibilityLabel="更多相册操作" label="相册操作" onPress={() => setAlbumActionsOpen(true)} />
        </View>
      ) : <><ToolPageHeaderAction accessibilityLabel="添加照片或视频" disabled={importing} onPress={openImageSourcePicker}><SymbolView name={{ android: 'add_photo_alternate', ios: 'photo.badge.plus', web: 'add_photo_alternate' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction><ToolPageHeaderAction accessibilityLabel="更多相册操作" onPress={() => setAlbumActionsOpen(true)}><SymbolView name={{ android: 'more_horiz', ios: 'ellipsis.circle', web: 'more_horiz' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction></>}
      subtitle={`${person?.name ?? '我'} / ${photos.length} 个媒体`}
      showBackOnDesktop={embedded}
      title={album.name}
    />
    <ScrollView contentContainerStyle={[styles.content, desktop && styles.desktopContent]}>
      {photos.length ? <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={[styles.grid, desktop && styles.desktopGrid]}>{photos.map((photo, index) => <View key={photo.id} style={[styles.photoCard, desktop && { width: photoWidth }]}><Pressable accessibilityHint="长按打开媒体操作" accessibilityLabel={`预览第 ${index + 1} 个媒体`} accessibilityRole="button" delayLongPress={360} onLongPress={() => setActionPhotoId(photo.id)} onPress={() => openFilePreview(router, photos.map(toSelectedPreviewFile), index)} style={({ pressed }) => [styles.photoPressable, pressed && styles.photoPressed]}><MediaThumbnail item={photo} style={styles.photo} /></Pressable>{album.coverMediaId === photo.id || (!album.coverMediaId && index === 0) ? <View style={styles.coverBadge}><Text style={styles.coverBadgeText}>封面</Text></View> : null}{desktop ? <Pressable accessibilityLabel={`管理第 ${index + 1} 个媒体`} accessibilityRole="button" onPress={() => setActionPhotoId(photo.id)} style={({ pressed }) => [styles.photoMore, pressed && styles.photoPressed]}><SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={18} tintColor={colors.inkSoft} type="hierarchical" /></Pressable> : null}</View>)}</View> : <Pressable onPress={openImageSourcePicker} style={[styles.empty, desktop && styles.desktopEmpty]}><View style={styles.emptyIcon}><SymbolView name={{ android: 'add_photo_alternate', ios: 'photo.badge.plus', web: 'add_photo_alternate' }} size={26} tintColor={colors.life} type="hierarchical" /></View><Text style={styles.emptyTitle}>相册还是空的</Text><Text style={styles.emptyAction}>添加媒体</Text></Pressable>}
    </ScrollView>
    <DraggableBottomSheet accessibilityLabel="选择媒体来源，向下拖动关闭" accessibilityRole="menu" onClose={() => setImageSourcePickerOpen(false)} open={imageSourcePickerOpen} sheetStyle={styles.sourceSheet}>{isDesktopShell() ? <ImageSourceOption label="从电脑选择媒体" onPress={() => void pickPhotos()} /> : <><ImageSourceOption label="拍摄照片" onPress={() => void takeMedia('images')} /><ImageSourceOption label="拍摄视频" onPress={() => void takeMedia('videos')} /><ImageSourceOption label="从手机相册选择" onPress={() => void pickPhotos()} /></>}<Pressable accessibilityRole="button" onPress={() => setImageSourcePickerOpen(false)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet onClose={() => setAlbumActionsOpen(false)} open={albumActionsOpen} sheetStyle={styles.actionSheet}><View style={styles.actionPreview}><View style={styles.albumActionIcon}><SymbolView name={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }} size={23} tintColor={colors.life} type="hierarchical" /></View><View style={styles.actionCopy}><Text numberOfLines={1} style={styles.actionTitle}>{album.name}</Text><Text style={styles.actionMeta}>{person?.name ?? '我'} / {photos.length} 个媒体</Text></View></View><PhotoAction disabled={false} icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="重命名相册" onPress={() => { setAlbumActionsOpen(false); setName(album.name); setEditing(true); }} /><PhotoAction destructive disabled={false} icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除相册" onPress={() => { setAlbumActionsOpen(false); confirmDelete(); }} /><Pressable accessibilityRole="button" onPress={() => setAlbumActionsOpen(false)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet onClose={() => setActionPhotoId(null)} open={Boolean(actionPhoto)} sheetStyle={styles.actionSheet}><View style={styles.actionPreview}><MediaThumbnail item={actionPhoto} style={styles.actionThumb} /><View style={styles.actionCopy}><Text style={styles.actionTitle}>媒体操作</Text><Text style={styles.actionMeta}>{actionPhoto ? `第 ${actionIndex + 1} 个 / 共 ${photos.length} 个媒体` : ''}</Text></View></View><PhotoAction disabled={!actionPhoto} icon={{ android: 'wallpaper', ios: 'rectangle.on.rectangle', web: 'wallpaper' }} label="设为封面" onPress={() => { if (actionPhoto) void updateAlbum(album.id, { coverMediaId: actionPhoto.id }); setActionPhotoId(null); }} /><PhotoAction disabled={actionIndex <= 0} icon={{ android: 'arrow_back', ios: 'arrow.left', web: 'arrow_back' }} label="前移" onPress={() => { if (actionIndex > 0) { const ids = relations.map((item) => item.mediaId); [ids[actionIndex - 1], ids[actionIndex]] = [ids[actionIndex], ids[actionIndex - 1]]; void reorderAlbumPhotos(album.id, ids); } setActionPhotoId(null); }} /><PhotoAction disabled={actionIndex < 0 || actionIndex >= photos.length - 1} icon={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} label="后移" onPress={() => { if (actionIndex >= 0 && actionIndex < relations.length - 1) { const ids = relations.map((item) => item.mediaId); [ids[actionIndex], ids[actionIndex + 1]] = [ids[actionIndex + 1], ids[actionIndex]]; void reorderAlbumPhotos(album.id, ids); } setActionPhotoId(null); }} /><PhotoAction destructive disabled={!actionPhoto} icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="从相册移除" onPress={() => { if (!actionPhoto) return; const photoId = actionPhoto.id; setActionPhotoId(null); feedback.alert('从相册移除这个媒体？', '只删除应用内副本，不影响系统相册原文件。', [{ text: '取消', style: 'cancel' }, { text: '移除', style: 'destructive', onPress: () => void removePhotoFromAlbum(album.id, photoId) }]); }} /><Pressable accessibilityRole="button" onPress={() => setActionPhotoId(null)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet keyboardAvoiding onClose={() => setEditing(false)} open={editing} sheetStyle={styles.sheet}><Text style={styles.sheetTitle}>重命名相册</Text><TextInput maxLength={40} onChangeText={setName} onSubmitEditing={() => name.trim() && void updateAlbum(album.id, { name }).then(() => setEditing(false), (cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'))} returnKeyType="done" style={styles.input} value={name} /><Pressable disabled={!name.trim()} onPress={() => void updateAlbum(album.id, { name }).then(() => setEditing(false), (cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'))} style={[styles.confirm, !name.trim() && styles.disabled]}><Text style={styles.confirmText}>保存</Text></Pressable></DraggableBottomSheet>
  </>;

  if (embedded) return <View style={styles.embeddedRoot}>{content}</View>;
  return <SafeAreaView style={styles.safeArea}>{content}</SafeAreaView>;
}

function ImageSourceOption({ label, onPress }: { label: string; onPress(): void }) {
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.sourceOption, pressed && styles.actionRowPressed]}><Text style={styles.sourceOptionText}>{label}</Text></Pressable>;
}

function PhotoAction({ destructive = false, disabled, icon, label, onPress }: { destructive?: boolean; disabled: boolean; icon: React.ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  const color = destructive ? colors.danger : colors.ink;
  return <Pressable accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.actionRow, disabled && styles.disabled, pressed && styles.actionRowPressed]}><SymbolView name={icon} size={19} tintColor={color} type="hierarchical" /><Text style={[styles.actionRowText, { color }]}>{label}</Text></Pressable>;
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 }, safeArea: { flex: 1, backgroundColor: colors.paper }, content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  embeddedRoot: { flex: 1, minHeight: 0, backgroundColor: colors.paper },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }, photoCard: { width: '32.4%', overflow: 'hidden', borderRadius: 10, backgroundColor: colors.sheet }, photoPressable: { width: '100%' }, photoPressed: { opacity: 0.76, transform: [{ scale: 0.97 }] }, photo: { width: '100%', aspectRatio: 1, backgroundColor: colors.lifeLight }, coverBadge: { position: 'absolute', top: 6, left: 6, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 10, backgroundColor: colors.life }, coverBadgeText: { color: colors.onLife, fontSize: 10, fontWeight: '700' }, disabled: { opacity: 0.3 },
  empty: { marginTop: spacing.lg, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper }, emptyTitle: { marginTop: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 20 }, emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' }, backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop }, sourceSheet: { padding: spacing.lg, paddingBottom: spacing.xl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, sourceOption: { minHeight: 60, alignItems: 'center', justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line }, sourceOptionText: { color: colors.ink, fontSize: 15, fontWeight: '600' }, sheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, actionSheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, handle: { width: 36, height: 4, marginBottom: spacing.lg, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line }, actionPreview: { marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center' }, albumActionIcon: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.lifeLight }, actionThumb: { width: 52, height: 52, overflow: 'hidden', borderRadius: 10, backgroundColor: colors.lifeLight }, actionCopy: { flex: 1, marginLeft: spacing.md }, actionTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20 }, actionMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS }, actionRow: { minHeight: 52, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }, actionRowPressed: { backgroundColor: colors.sheet }, actionRowText: { flex: 1, marginLeft: spacing.md, fontSize: 12 }, actionCancel: { minHeight: 50, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle }, actionCancelText: { color: colors.inkSoft, fontSize: 12, fontWeight: '700' }, sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 }, input: { minHeight: 52, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, color: colors.ink }, confirm: { minHeight: 52, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, confirmText: { color: colors.onLife, fontSize: 12, fontWeight: '700' }, missing: { margin: spacing.lg, color: colors.inkSoft, fontSize: 16 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopContent: { paddingHorizontal: 24, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  desktopGrid: { gap: spacing.sm },
  desktopEmpty: { width: '100%', maxWidth: 520, marginTop: spacing.xl, alignSelf: 'center' },
  photoMore: { position: 'absolute', top: 6, right: 6, width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
}));
