import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ImagePickerAsset } from 'expo-image-picker';
import { File } from 'expo-file-system';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { Media } from '@still-alive/types';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { persistAlbumMedia } from '../../infrastructure/files/local-media';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { toSelectedPreviewFile } from '../files/file-preview.types';
import { openFilePreview } from '../files/open-file-preview';
import { pickMediaFromCamera, pickMediaFromLibrary } from '../../infrastructure/platform/media-picker';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { MediaThumbnail } from '../../shared/components/media-thumbnail';

type MediaFilter = 'all' | 'image' | 'video';
type GridDensity = 'compact' | 'normal' | 'large';
const DENSITY_TARGET_WIDTH: Record<GridDensity, number> = { compact: 132, normal: 184, large: 248 };
const DENSITY_LABEL: Record<GridDensity, string> = { compact: '紧', normal: '适中', large: '大' };
const DROPPED_MEDIA_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.bmp', '.avif', '.mp4', '.mov', '.m4v', '.webm', '.3gp']);

function isDroppedMediaFile(file: { name: string; type: string }): boolean {
  if (file.type.startsWith('image/') || file.type.startsWith('video/')) return true;
  const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
  return DROPPED_MEDIA_EXTENSIONS.has(ext);
}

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
  const [photoContextMenu, setPhotoContextMenu] = useState<{ photoId: string; x: number; y: number } | null>(null);
  const [albumMenuPos, setAlbumMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [density, setDensity] = useState<GridDensity>('normal');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const albumMenuAnchorRef = useRef<View>(null);
  const actionIndex = photos.findIndex((photo) => photo.id === actionPhotoId);
  const actionPhoto = actionIndex >= 0 ? photos[actionIndex] : null;
  const contextIndex = photoContextMenu ? photos.findIndex((photo) => photo.id === photoContextMenu.photoId) : -1;
  const contextPhoto = contextIndex >= 0 ? photos[contextIndex] : null;
  const desktop = isDesktopShell();
  const { width: windowWidth } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const videoCount = useMemo(() => photos.filter((item) => item.mimeType.startsWith('video/')).length, [photos]);
  const imageCount = photos.length - videoCount;
  const visiblePhotos = useMemo(() => {
    if (!desktop || mediaFilter === 'all') return photos;
    return photos.filter((item) => mediaFilter === 'video' ? item.mimeType.startsWith('video/') : !item.mimeType.startsWith('video/'));
  }, [desktop, mediaFilter, photos]);
  const availableWidth = gridWidth || Math.max(240, windowWidth - 224 - 48);
  const photoGap = desktop && density === 'compact' ? spacing.xs : spacing.sm;
  const targetCell = DENSITY_TARGET_WIDTH[density];
  const photoColumns = Math.max(desktop ? 2 : 3, Math.floor((availableWidth + photoGap) / (targetCell + photoGap)));
  const photoWidth = (availableWidth - photoGap * (photoColumns - 1)) / photoColumns;
  const effectiveCoverId = album?.coverMediaId ?? photos[0]?.id ?? null;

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

  useEffect(() => {
    if (!desktop || !album) return;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
    };
    const onDragLeave = () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onDrop = (event: DragEvent) => {
      dragDepthRef.current = 0;
      setDragActive(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (importing) return;
      const files = Array.from(event.dataTransfer?.files ?? []).filter(isDroppedMediaFile);
      if (!files.length) return;
      void (async () => {
        const bridge = requireDesktopBridge();
        const tempUris: string[] = [];
        try {
          const assets: ImagePickerAsset[] = [];
          for (const [index, file] of files.entries()) {
            const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp)$/i.test(file.name);
            const extension = file.name.split('.').pop()?.toLowerCase() || (isVideo ? 'mp4' : 'png');
            const uri = `${bridge.paths.cache}dropped-album-${Date.now()}-${index}.${extension}`;
            tempUris.push(uri);
            await bridge.fs.write(uri, new Uint8Array(await file.arrayBuffer()));
            assets.push({
              uri,
              width: 0,
              height: 0,
              type: isVideo ? 'video' : 'image',
              fileName: file.name,
              fileSize: file.size,
              mimeType: file.type || (isVideo ? 'video/mp4' : 'image/png'),
            });
          }
          await importMedia(assets);
        } catch (cause) {
          feedback.alert('拖入媒体失败', cause instanceof Error ? cause.message : '请稍后重试。');
        } finally {
          for (const uri of tempUris) {
            try { const temp = new File(uri); if (temp.exists) temp.delete(); } catch { /* ignore */ }
          }
        }
      })();
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [album, desktop, importing]);

  const toggleSelect = (photoId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((current) => current.size === visiblePhotos.length && visiblePhotos.length > 0
      ? new Set()
      : new Set(visiblePhotos.map((item) => item.id)));
  };

  const confirmRemoveSelected = () => {
    if (!album || !selectedIds.size) return;
    const ids = [...selectedIds];
    feedback.alert(`从相册移除 ${ids.length} 个媒体？`, '只删除应用内副本，不影响系统相册原文件。', [
      { text: '取消', style: 'cancel' },
      {
        text: '移除',
        style: 'destructive',
        onPress: () => void (async () => {
          for (const id of ids) await removePhotoFromAlbum(album.id, id);
          setSelectedIds(new Set());
          setBatchMode(false);
        })(),
      },
    ]);
  };

  const movePhotoByIndex = (fromIndex: number, offset: number) => {
    if (!album) return;
    const toIndex = fromIndex + offset;
    if (fromIndex < 0 || toIndex < 0 || toIndex >= relations.length) return;
    const ids = relations.map((item) => item.mediaId);
    [ids[fromIndex], ids[toIndex]] = [ids[toIndex], ids[fromIndex]];
    void reorderAlbumPhotos(album.id, ids);
  };

  const openImageSourcePicker = () => {
    if (importing) return;
    if (desktop) {
      void pickPhotos();
      return;
    }
    setImageSourcePickerOpen(true);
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
          {photos.length ? (
            <ToolPageHeaderTextAction
              accessibilityLabel={batchMode ? '退出批量选择' : '选择媒体'}
              label={batchMode ? '完成' : '选择'}
              onPress={() => { setBatchMode((value) => !value); setSelectedIds(new Set()); }}
            />
          ) : null}
          <ToolPageHeaderTextAction accessibilityLabel="添加照片或视频" disabled={importing} emphasized label={importing ? '添加中…' : '添加媒体'} onPress={openImageSourcePicker} />
          <View collapsable={false} ref={albumMenuAnchorRef}>
            <ToolPageHeaderTextAction
              accessibilityLabel="更多相册操作"
              label="相册操作"
              onPress={() => {
                if (albumMenuAnchorRef.current?.measureInWindow) {
                  albumMenuAnchorRef.current.measureInWindow((x, y, width, height) => {
                    setAlbumMenuPos({ x: x + width - 188, y: y + height + 6 });
                  });
                } else {
                  setAlbumMenuPos({ x: windowWidth - 204, y: 58 });
                }
              }}
            />
          </View>
        </View>
      ) : <><ToolPageHeaderAction accessibilityLabel="添加照片或视频" disabled={importing} onPress={openImageSourcePicker}><SymbolView name={{ android: 'add_photo_alternate', ios: 'photo.badge.plus', web: 'add_photo_alternate' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction><ToolPageHeaderAction accessibilityLabel="更多相册操作" onPress={() => setAlbumActionsOpen(true)}><SymbolView name={{ android: 'more_horiz', ios: 'ellipsis.circle', web: 'more_horiz' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction></>}
      subtitle={`${person?.name ?? '我'} / ${photos.length} 个媒体`}
      showBackOnDesktop={embedded}
      title={album.name}
    />
    {desktop && photos.length > 0 ? (
      <View style={styles.desktopToolbar}>
        {batchMode ? (
          <>
            <View style={styles.desktopToolbarLeft}>
              <Text style={styles.desktopBatchCount}>已选 {selectedIds.size} 项</Text>
              <Pressable accessibilityRole="button" onPress={toggleSelectAllVisible} style={({ pressed }) => [styles.desktopTextBtn, pressed && styles.pressed]}>
                <Text style={styles.desktopTextBtnLabel}>{selectedIds.size === visiblePhotos.length && visiblePhotos.length ? '取消全选' : '全选'}</Text>
              </Pressable>
            </View>
            <View style={styles.desktopToolbarRight}>
              <Pressable accessibilityRole="button" disabled={!selectedIds.size} onPress={confirmRemoveSelected} style={({ pressed }) => [styles.desktopDangerBtn, !selectedIds.size && styles.disabled, pressed && styles.pressed]}>
                <Text style={styles.desktopDangerBtnText}>移除所选</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <View style={styles.desktopSegmented}>
              {([
                { id: 'all', label: `全部 ${photos.length}` },
                { id: 'image', label: `照片 ${imageCount}` },
                { id: 'video', label: `视频 ${videoCount}` },
              ] as Array<{ id: MediaFilter; label: string }>).map((option) => (
                <Pressable accessibilityRole="button" accessibilityState={{ selected: mediaFilter === option.id }} key={option.id} onPress={() => setMediaFilter(option.id)} style={[styles.desktopSegItem, mediaFilter === option.id && styles.desktopSegItemActive]}>
                  <Text style={[styles.desktopSegText, mediaFilter === option.id && styles.desktopSegTextActive]}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.desktopSegmented}>
              {(['compact', 'normal', 'large'] as GridDensity[]).map((item) => (
                <Pressable accessibilityLabel={`网格密度：${DENSITY_LABEL[item]}`} accessibilityRole="button" accessibilityState={{ selected: density === item }} key={item} onPress={() => setDensity(item)} style={[styles.desktopSegItem, density === item && styles.desktopSegItemActive]}>
                  <Text style={[styles.desktopSegText, density === item && styles.desktopSegTextActive]}>{DENSITY_LABEL[item]}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </View>
    ) : null}
    <ScrollView contentContainerStyle={[styles.content, desktop && styles.desktopContent]} showsVerticalScrollIndicator={false}>
      {visiblePhotos.length ? (
        <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={[styles.grid, desktop && { gap: photoGap }]}>
          {visiblePhotos.map((photo, index) => {
            const isCover = effectiveCoverId === photo.id;
            if (desktop) {
              return (
                <DesktopPhotoCard
                  key={photo.id}
                  batchMode={batchMode}
                  index={index}
                  isCover={isCover}
                  onContextMenu={(x, y) => setPhotoContextMenu({ photoId: photo.id, x, y })}
                  onPress={() => batchMode ? toggleSelect(photo.id) : openFilePreview(router, visiblePhotos.map(toSelectedPreviewFile), index)}
                  onSetCover={() => void updateAlbum(album.id, { coverMediaId: photo.id })}
                  photo={photo}
                  selected={selectedIds.has(photo.id)}
                  width={photoWidth}
                />
              );
            }
            return (
              <View key={photo.id} style={styles.photoCard}>
                <Pressable accessibilityHint="长按打开媒体操作" accessibilityLabel={`预览第 ${index + 1} 个媒体`} accessibilityRole="button" delayLongPress={360} onLongPress={() => setActionPhotoId(photo.id)} onPress={() => openFilePreview(router, photos.map(toSelectedPreviewFile), index)} style={({ pressed }) => [styles.photoPressable, pressed && styles.photoPressed]}>
                  <MediaThumbnail item={photo} style={styles.photo} />
                </Pressable>
                {isCover ? <View style={styles.coverBadge}><Text style={styles.coverBadgeText}>封面</Text></View> : null}
              </View>
            );
          })}
        </View>
      ) : photos.length ? (
        <View style={[styles.empty, desktop && styles.desktopEmpty]}>
          <Text style={styles.emptyTitle}>{mediaFilter === 'video' ? '没有视频' : '没有照片'}</Text>
          <Pressable accessibilityRole="button" onPress={() => setMediaFilter('all')} style={styles.emptyActionBtn}><Text style={styles.emptyAction}>查看全部</Text></Pressable>
        </View>
      ) : (
        <Pressable onPress={openImageSourcePicker} style={[styles.empty, desktop && styles.desktopEmpty]}>
          <View style={styles.emptyIcon}><SymbolView name={{ android: 'add_photo_alternate', ios: 'photo.badge.plus', web: 'add_photo_alternate' }} size={26} tintColor={colors.life} type="hierarchical" /></View>
          <Text style={styles.emptyTitle}>相册还是空的</Text>
          <Text style={styles.emptyAction}>{desktop ? '添加或拖入媒体' : '添加媒体'}</Text>
        </Pressable>
      )}
    </ScrollView>
    {desktop && dragActive ? (
      <View style={[styles.dropOverlay, { pointerEvents: 'none' }]}>
        <View style={styles.dropBox}>
          <SymbolView name={{ android: 'add_photo_alternate', ios: 'photo.badge.plus', web: 'add_photo_alternate' }} size={30} tintColor={colors.life} type="hierarchical" />
          <Text style={styles.dropText}>松开以添加到相册“{album.name}”</Text>
        </View>
      </View>
    ) : null}
    {albumMenuPos ? (
      <DesktopContextMenu
        items={[
          { id: 'rename', label: '重命名相册', onPress: () => { setName(album.name); setEditing(true); } },
          { id: 'delete', label: '删除相册', destructive: true, separatorBefore: true, onPress: confirmDelete },
        ]}
        onClose={() => setAlbumMenuPos(null)}
        x={albumMenuPos.x}
        y={albumMenuPos.y}
      />
    ) : null}
    {photoContextMenu && contextPhoto ? (
      <DesktopContextMenu
        items={[
          { id: 'preview', label: '预览', onPress: () => { const idx = visiblePhotos.findIndex((item) => item.id === contextPhoto.id); if (idx >= 0) openFilePreview(router, visiblePhotos.map(toSelectedPreviewFile), idx); } },
          ...(effectiveCoverId !== contextPhoto.id ? [{ id: 'cover', label: '设为封面', onPress: () => void updateAlbum(album.id, { coverMediaId: contextPhoto.id }) }] : []),
          ...(contextIndex > 0 ? [{ id: 'prev', label: '前移', onPress: () => movePhotoByIndex(contextIndex, -1) }] : []),
          ...(contextIndex >= 0 && contextIndex < relations.length - 1 ? [{ id: 'next', label: '后移', onPress: () => movePhotoByIndex(contextIndex, 1) }] : []),
          {
            id: 'remove',
            label: '从相册移除',
            destructive: true,
            separatorBefore: true,
            onPress: () => {
              const photoId = contextPhoto.id;
              feedback.alert('从相册移除这个媒体？', '只删除应用内副本，不影响系统相册原文件。', [
                { text: '取消', style: 'cancel' },
                { text: '移除', style: 'destructive', onPress: () => void removePhotoFromAlbum(album.id, photoId) },
              ]);
            },
          },
        ]}
        onClose={() => setPhotoContextMenu(null)}
        x={photoContextMenu.x}
        y={photoContextMenu.y}
      />
    ) : null}
    <DraggableBottomSheet accessibilityLabel="选择媒体来源，向下拖动关闭" accessibilityRole="menu" onClose={() => setImageSourcePickerOpen(false)} open={imageSourcePickerOpen} sheetStyle={styles.sourceSheet}>{isDesktopShell() ? <ImageSourceOption label="从电脑选择媒体" onPress={() => void pickPhotos()} /> : <><ImageSourceOption label="拍摄照片" onPress={() => void takeMedia('images')} /><ImageSourceOption label="拍摄视频" onPress={() => void takeMedia('videos')} /><ImageSourceOption label="从手机相册选择" onPress={() => void pickPhotos()} /></>}<Pressable accessibilityRole="button" onPress={() => setImageSourcePickerOpen(false)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet onClose={() => setAlbumActionsOpen(false)} open={albumActionsOpen} sheetStyle={styles.actionSheet}><View style={styles.actionPreview}><View style={styles.albumActionIcon}><SymbolView name={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }} size={23} tintColor={colors.life} type="hierarchical" /></View><View style={styles.actionCopy}><Text numberOfLines={1} style={styles.actionTitle}>{album.name}</Text><Text style={styles.actionMeta}>{person?.name ?? '我'} / {photos.length} 个媒体</Text></View></View><PhotoAction disabled={false} icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="重命名相册" onPress={() => { setAlbumActionsOpen(false); setName(album.name); setEditing(true); }} /><PhotoAction destructive disabled={false} icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除相册" onPress={() => { setAlbumActionsOpen(false); confirmDelete(); }} /><Pressable accessibilityRole="button" onPress={() => setAlbumActionsOpen(false)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet onClose={() => setActionPhotoId(null)} open={Boolean(actionPhoto)} sheetStyle={styles.actionSheet}><View style={styles.actionPreview}><MediaThumbnail item={actionPhoto} style={styles.actionThumb} /><View style={styles.actionCopy}><Text style={styles.actionTitle}>媒体操作</Text><Text style={styles.actionMeta}>{actionPhoto ? `第 ${actionIndex + 1} 个 / 共 ${photos.length} 个媒体` : ''}</Text></View></View><PhotoAction disabled={!actionPhoto} icon={{ android: 'wallpaper', ios: 'rectangle.on.rectangle', web: 'wallpaper' }} label="设为封面" onPress={() => { if (actionPhoto) void updateAlbum(album.id, { coverMediaId: actionPhoto.id }); setActionPhotoId(null); }} /><PhotoAction disabled={actionIndex <= 0} icon={{ android: 'arrow_back', ios: 'arrow.left', web: 'arrow_back' }} label="前移" onPress={() => { if (actionIndex > 0) { const ids = relations.map((item) => item.mediaId); [ids[actionIndex - 1], ids[actionIndex]] = [ids[actionIndex], ids[actionIndex - 1]]; void reorderAlbumPhotos(album.id, ids); } setActionPhotoId(null); }} /><PhotoAction disabled={actionIndex < 0 || actionIndex >= photos.length - 1} icon={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} label="后移" onPress={() => { if (actionIndex >= 0 && actionIndex < relations.length - 1) { const ids = relations.map((item) => item.mediaId); [ids[actionIndex], ids[actionIndex + 1]] = [ids[actionIndex + 1], ids[actionIndex]]; void reorderAlbumPhotos(album.id, ids); } setActionPhotoId(null); }} /><PhotoAction destructive disabled={!actionPhoto} icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="从相册移除" onPress={() => { if (!actionPhoto) return; const photoId = actionPhoto.id; setActionPhotoId(null); feedback.alert('从相册移除这个媒体？', '只删除应用内副本，不影响系统相册原文件。', [{ text: '取消', style: 'cancel' }, { text: '移除', style: 'destructive', onPress: () => void removePhotoFromAlbum(album.id, photoId) }]); }} /><Pressable accessibilityRole="button" onPress={() => setActionPhotoId(null)} style={styles.actionCancel}><Text style={styles.actionCancelText}>取消</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet keyboardAvoiding onClose={() => setEditing(false)} open={editing} sheetStyle={styles.sheet}><Text style={styles.sheetTitle}>重命名相册</Text><TextInput maxLength={40} onChangeText={setName} onSubmitEditing={() => name.trim() && void updateAlbum(album.id, { name }).then(() => setEditing(false), (cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'))} returnKeyType="done" style={styles.input} value={name} /><Pressable disabled={!name.trim()} onPress={() => void updateAlbum(album.id, { name }).then(() => setEditing(false), (cause: unknown) => feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'))} style={[styles.confirm, !name.trim() && styles.disabled]}><Text style={styles.confirmText}>保存</Text></Pressable></DraggableBottomSheet>
  </>;

  if (embedded) return <View style={styles.embeddedRoot}>{content}</View>;
  return <SafeAreaView style={styles.safeArea}>{content}</SafeAreaView>;
}

function DesktopPhotoCard({
  batchMode,
  index,
  isCover,
  onContextMenu,
  onPress,
  onSetCover,
  photo,
  selected,
  width,
}: {
  batchMode: boolean;
  index: number;
  isCover: boolean;
  onContextMenu(x: number, y: number): void;
  onPress(): void;
  onSetCover(): void;
  photo: Media;
  selected: boolean;
  width: number;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.desktopPhotoCard,
        { width },
        hovered && !batchMode && styles.desktopPhotoCardHover,
        selected && styles.desktopPhotoCardSelected,
      ]}
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      <Pressable
        accessibilityLabel={batchMode ? `${selected ? '取消选择' : '选择'}第 ${index + 1} 个媒体` : `预览第 ${index + 1} 个媒体`}
        accessibilityRole={batchMode ? 'checkbox' : 'button'}
        accessibilityState={batchMode ? { checked: selected } : undefined}
        onPress={onPress}
        style={({ pressed }) => [styles.photoPressable, pressed && styles.photoPressed]}
      >
        <MediaThumbnail item={photo} style={styles.photo} />
      </Pressable>
      {hovered && !batchMode ? <View style={[styles.desktopPhotoShade, { pointerEvents: 'none' }]} /> : null}
      {isCover ? <View style={styles.desktopCoverBadge}><Text style={styles.desktopCoverBadgeText}>封面</Text></View> : null}
      {batchMode ? (
        <View style={[styles.desktopCheckCircle, selected && styles.desktopCheckCircleActive, { pointerEvents: 'none' }]}>
          {selected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={13} tintColor={colors.onLife} type="hierarchical" /> : null}
        </View>
      ) : hovered ? (
        <View style={styles.desktopPhotoActions}>
          {!isCover ? (
            <Pressable accessibilityLabel={`将第 ${index + 1} 个媒体设为封面`} accessibilityRole="button" onPress={onSetCover} style={({ pressed }) => [styles.desktopPhotoIconBtn, pressed && styles.photoPressed]}>
              <SymbolView name={{ android: 'wallpaper', ios: 'photo.badge.checkmark', web: 'wallpaper' }} size={14} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel={`管理第 ${index + 1} 个媒体`}
            accessibilityRole="button"
            onPress={(event) => {
              const native = event.nativeEvent as { pageX?: number; pageY?: number };
              onContextMenu(native.pageX ?? 160, native.pageY ?? 160);
            }}
            style={({ pressed }) => [styles.desktopPhotoIconBtn, pressed && styles.photoPressed]}
          >
            <SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={15} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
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
  desktopToolbar: { minHeight: 44, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  desktopToolbarLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopToolbarRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  desktopBatchCount: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '700', ...TABULAR_NUMS },
  desktopTextBtn: { minHeight: 28, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopTextBtnLabel: { color: colors.life, fontSize: typography.size.caption, fontWeight: '600' },
  desktopDangerBtn: { minHeight: 30, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.dangerLine, borderRadius: 7, backgroundColor: colors.dangerLight },
  desktopDangerBtnText: { color: colors.danger, fontSize: typography.size.meta, fontWeight: '700' },
  desktopSegmented: { padding: 2, flexDirection: 'row', gap: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSegItem: { minHeight: 26, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopSegItemActive: { backgroundColor: colors.lifeLight },
  desktopSegText: { color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopSegTextActive: { color: colors.lifeDeep, fontWeight: '700' },
  desktopContent: { paddingHorizontal: 24, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  desktopEmpty: { width: '100%', maxWidth: 520, marginTop: spacing.xl, alignSelf: 'center' },
  emptyActionBtn: { marginTop: spacing.md, minHeight: 34, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  desktopPhotoCard: { position: 'relative', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.sheet },
  desktopPhotoCardHover: { borderColor: colors.lifeLine },
  desktopPhotoCardSelected: { borderWidth: 2, borderColor: colors.life },
  desktopPhotoShade: { position: 'absolute', top: 0, left: 0, right: 0, height: 48, backgroundColor: 'rgba(12, 16, 14, 0.24)' },
  desktopCoverBadge: { position: 'absolute', top: 7, left: 7, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: 'rgba(16, 20, 18, 0.68)' },
  desktopCoverBadgeText: { color: 'rgba(255,255,255,0.95)', fontSize: 10, fontWeight: '600' },
  desktopPhotoActions: { position: 'absolute', top: 7, right: 7, flexDirection: 'row', alignItems: 'center', gap: 4 },
  desktopPhotoIconBtn: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: 'rgba(16, 20, 18, 0.64)' },
  desktopCheckCircle: { position: 'absolute', top: 8, right: 8, width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', borderRadius: 11, backgroundColor: 'rgba(16, 20, 18, 0.35)' },
  desktopCheckCircleActive: { borderColor: colors.life, backgroundColor: colors.life },
  dropOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 40, padding: spacing.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: withAlpha(colors.paper, 0.84) },
  dropBox: { width: '100%', maxWidth: 420, paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.sm, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.life, borderRadius: 14, backgroundColor: colors.sheet },
  dropText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
