import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { Media } from '@still-alive/types';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { MediaThumbnail } from '../../shared/components/media-thumbnail';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, floatingShadow, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { personDisplayName } from './person-profile';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { AlbumDetail } from './person-album-screen';

export default function PersonAlbumsScreen() {
  const router = useRouter();
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  const { albumMedia, albums, createAlbum, deleteAlbum, media, people, updateAlbum } = useAppState();
  const ownerId = personId ?? null;
  const person = personId ? people.find((item) => item.id === personId) : null;
  const displayName = person ? personDisplayName(person) : '';
  const ownerAlbums = useMemo(() => albums.filter((item) => item.personId === ownerId).sort((a, b) => a.sortOrder - b.sortOrder), [albums, ownerId]);
  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [renamingAlbumId, setRenamingAlbumId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<{ albumId: string; x: number; y: number } | null>(null);
  const [desktopAlbumId, setDesktopAlbumId] = useState<string | null>(null);
  const visibleAlbums = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return ownerAlbums;
    return ownerAlbums.filter((album) => album.name.toLocaleLowerCase().includes(query));
  }, [ownerAlbums, search]);
  const totalMediaCount = useMemo(() => {
    const albumIds = new Set(ownerAlbums.map((album) => album.id));
    return albumMedia.filter((item) => albumIds.has(item.albumId) && mediaById.has(item.mediaId)).length;
  }, [albumMedia, mediaById, ownerAlbums]);
  useEffect(() => {
    if (!desktopAlbumId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      setDesktopAlbumId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktopAlbumId]);
  const desktop = isDesktopShell();
  const { width: windowWidth } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const availableWidth = gridWidth || Math.max(240, windowWidth - 224 - 48);
  const albumGap = spacing.lg;
  const albumColumns = Math.max(2, Math.floor((availableWidth + albumGap) / (220 + albumGap)));
  const albumWidth = (availableWidth - albumGap * (albumColumns - 1)) / albumColumns;

  const move = async (index: number, offset: number) => {
    const other = ownerAlbums[index + offset];
    const current = ownerAlbums[index];
    if (!other || !current) return;
    await Promise.all([updateAlbum(current.id, { sortOrder: other.sortOrder }), updateAlbum(other.id, { sortOrder: current.sortOrder })]);
  };

  const createNewAlbum = async () => {
    if (!name.trim()) return;
    try {
      const album = await createAlbum(ownerId, name);
      setCreating(false);
      setName('');
      if (desktop) setDesktopAlbumId(album.id);
    } catch (cause) {
      feedback.alert('创建失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const openAlbum = (albumId: string) => {
    if (desktop) {
      setDesktopAlbumId(albumId);
      return;
    }
    router.push({ pathname: '/person/album', params: { albumId } });
  };

  const openRenameAlbum = (albumId: string) => {
    const target = ownerAlbums.find((item) => item.id === albumId);
    if (!target) return;
    setRenamingAlbumId(albumId);
    setRenameDraft(target.name);
  };

  const saveRenameAlbum = async () => {
    if (!renamingAlbumId || !renameDraft.trim()) return;
    try {
      await updateAlbum(renamingAlbumId, { name: renameDraft.trim() });
      setRenamingAlbumId(null);
      setRenameDraft('');
    } catch (cause) {
      feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  };

  const confirmDeleteAlbum = (albumId: string) => {
    const target = ownerAlbums.find((item) => item.id === albumId);
    if (!target) return;
    const count = albumMedia.filter((item) => item.albumId === albumId && mediaById.has(item.mediaId)).length;
    feedback.alert(`删除相册“${target.name}”？`, `将永久删除应用内的 ${count} 个媒体，不影响系统相册原文件。`, [
      { text: '取消', style: 'cancel' },
      { text: '删除相册', style: 'destructive', onPress: () => void deleteAlbum(albumId).catch((cause: unknown) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')) },
    ]);
  };

  const desktopAlbum = desktopAlbumId ? ownerAlbums.find((album) => album.id === desktopAlbumId) ?? null : null;
  const contextAlbumIndex = contextMenu ? ownerAlbums.findIndex((item) => item.id === contextMenu.albumId) : -1;
  const contextAlbum = contextAlbumIndex >= 0 ? ownerAlbums[contextAlbumIndex] : null;

  if (personId && !person) return <SafeAreaView style={styles.safeArea}><ToolPageHeader onBack={() => router.back()} title="人物相册" /><Text style={styles.missing}>人物不存在或已删除。</Text></SafeAreaView>;
  return <SafeAreaView style={styles.safeArea}>
    {desktopAlbum ? null : <ToolPageHeader
      onBack={() => router.back()}
      right={desktopAlbum ? undefined : desktop ? (
        <View style={styles.headerActions}>
          <ToolPageHeaderTextAction accessibilityLabel={managing ? '完成整理' : '整理相册'} label={managing ? '完成' : '整理'} onPress={() => setManaging((value) => !value)} />
          <ToolPageHeaderTextAction accessibilityLabel="新建相册" emphasized label="新建相册" onPress={() => setCreating(true)} />
        </View>
      ) : <><ToolPageHeaderAction accessibilityLabel={managing ? '完成整理' : '整理相册'} active={managing} onPress={() => setManaging((value) => !value)}><SymbolView name={{ android: managing ? 'done' : 'swap_vert', ios: managing ? 'checkmark' : 'arrow.up.arrow.down', web: managing ? 'done' : 'swap_vert' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction><ToolPageHeaderAction accessibilityLabel="新建相册" onPress={() => setCreating(true)}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction></>}
      showBackOnDesktop={Boolean(personId)}
      title={person ? `${displayName}的相册` : '相册'}
    />}
    {desktopAlbum ? (
      <AlbumDetail albumId={desktopAlbum.id} embedded onClose={() => setDesktopAlbumId(null)} />
    ) : (
    <ScrollView contentContainerStyle={[styles.content, desktop && styles.desktopContent]} showsVerticalScrollIndicator={false}>
      {desktop && ownerAlbums.length > 0 ? (
        <View style={styles.desktopToolbar}>
          <Text style={styles.desktopSummary}>{ownerAlbums.length} 个相册 · 共 {totalMediaCount} 项媒体</Text>
          <View accessibilityRole="search" style={styles.desktopSearch}>
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
            <TextInput accessibilityLabel="搜索相册" onChangeText={setSearch} placeholder="搜索相册名称" placeholderTextColor={colors.inkFaint} style={styles.desktopSearchInput} value={search} />
            {search ? <Pressable accessibilityLabel="清除相册搜索" accessibilityRole="button" onPress={() => setSearch('')} style={styles.desktopSearchClear}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={14} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
          </View>
        </View>
      ) : null}
      {visibleAlbums.length ? (
        <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={[styles.grid, desktop && styles.desktopGrid]}>
          {visibleAlbums.map((album) => {
            const index = ownerAlbums.findIndex((item) => item.id === album.id);
            const relations = albumMedia.filter((item) => item.albumId === album.id).sort((a, b) => a.sortOrder - b.sortOrder);
            const items = relations.map((rel) => mediaById.get(rel.mediaId)).filter((item): item is Media => Boolean(item));
            const coverItem = album.coverMediaId ? mediaById.get(album.coverMediaId) : undefined;
            const previewItems = coverItem
              ? [coverItem, ...items.filter((item) => item.id !== coverItem.id)].slice(0, 3)
              : items.slice(0, 3);
            const videoCount = items.filter((item) => item.mimeType.startsWith('video/')).length;
            const photoCount = items.length - videoCount;
            const metaText = desktop ? formatAlbumMeta(photoCount, videoCount) : `${items.length} 个媒体`;
            if (desktop) {
              return (
                <DesktopAlbumCard
                  key={album.id}
                  albumName={album.name}
                  canMoveNext={index < ownerAlbums.length - 1}
                  canMovePrev={index > 0}
                  managing={managing}
                  metaText={metaText}
                  onContextMenu={(x, y) => setContextMenu({ albumId: album.id, x, y })}
                  onMove={(offset) => void move(index, offset)}
                  onOpen={() => openAlbum(album.id)}
                  previewItems={previewItems}
                  width={albumWidth}
                />
              );
            }
            return (
              <Pressable accessibilityLabel={`${album.name}，${relations.length} 个媒体`} accessibilityRole={managing ? undefined : 'button'} disabled={managing} key={album.id} onPress={() => openAlbum(album.id)} style={({ pressed }) => [styles.album, pressed && styles.pressed]}>
                <View>
                  <AlbumCollageCover previewItems={previewItems} />
                  {managing ? (
                    <View style={styles.sortOverlay}>
                      <Pressable accessibilityLabel="上移相册" accessibilityRole="button" disabled={index === 0} onPress={(event) => { event.stopPropagation(); void move(index, -1); }} style={[styles.sortButton, index === 0 && styles.disabled]}><SymbolView name={{ android: 'arrow_back', ios: 'arrow.left', web: 'arrow_back' }} size={17} tintColor={colors.life} type="hierarchical" /></Pressable>
                      <View style={styles.sortDivider} />
                      <Pressable accessibilityLabel="下移相册" accessibilityRole="button" disabled={index === ownerAlbums.length - 1} onPress={(event) => { event.stopPropagation(); void move(index, 1); }} style={[styles.sortButton, index === ownerAlbums.length - 1 && styles.disabled]}><SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} size={17} tintColor={colors.life} type="hierarchical" /></Pressable>
                    </View>
                  ) : null}
                </View>
                <View style={styles.albumCopy}><Text numberOfLines={1} style={styles.albumName}>{album.name}</Text><Text style={styles.albumMeta}>{metaText}</Text></View>
              </Pressable>
            );
          })}
        </View>
      ) : search.trim() ? (
        <View style={[styles.empty, desktop && styles.desktopEmpty]}>
          <View style={styles.emptyIcon}><SymbolView name={{ android: 'search_off', ios: 'magnifyingglass', web: 'search_off' }} size={24} tintColor={colors.inkFaint} type="hierarchical" /></View>
          <Text style={styles.emptyTitle}>没有匹配的相册</Text>
          <Pressable accessibilityRole="button" onPress={() => setSearch('')} style={styles.emptyActionBtn}><Text style={styles.emptyAction}>清除搜索</Text></Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={[styles.empty, desktop && styles.desktopEmpty]}>
          <View style={styles.emptyIcon}><SymbolView name={{ android: 'create_new_folder', ios: 'folder.badge.plus', web: 'create_new_folder' }} size={26} tintColor={colors.life} type="hierarchical" /></View>
          <Text style={styles.emptyTitle}>还没有相册</Text>
          <Text style={styles.emptyAction}>新建相册</Text>
        </Pressable>
      )}
    </ScrollView>
    )}
    <DraggableBottomSheet keyboardAvoiding onClose={() => setCreating(false)} open={creating} sheetStyle={styles.sheet}><Text style={styles.sheetTitle}>新建相册</Text><TextInput autoFocus maxLength={40} onChangeText={setName} onSubmitEditing={() => void createNewAlbum()} placeholder="相册名称" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.input} value={name} /><Pressable accessibilityRole="button" disabled={!name.trim()} onPress={() => void createNewAlbum()} style={[styles.confirm, !name.trim() && styles.disabled]}><Text style={styles.confirmText}>创建相册</Text></Pressable></DraggableBottomSheet>
    <DraggableBottomSheet keyboardAvoiding onClose={() => setRenamingAlbumId(null)} open={Boolean(renamingAlbumId)} sheetStyle={styles.sheet}><Text style={styles.sheetTitle}>重命名相册</Text><TextInput autoFocus maxLength={40} onChangeText={setRenameDraft} onSubmitEditing={() => void saveRenameAlbum()} placeholder="相册名称" placeholderTextColor={colors.inkFaint} returnKeyType="done" selectTextOnFocus style={styles.input} value={renameDraft} /><Pressable accessibilityRole="button" disabled={!renameDraft.trim()} onPress={() => void saveRenameAlbum()} style={[styles.confirm, !renameDraft.trim() && styles.disabled]}><Text style={styles.confirmText}>保存</Text></Pressable></DraggableBottomSheet>
    {contextMenu && contextAlbum ? (
      <DesktopContextMenu
        items={[
          { id: 'open', label: '打开相册', onPress: () => openAlbum(contextAlbum.id) },
          { id: 'rename', label: '重命名相册', onPress: () => openRenameAlbum(contextAlbum.id) },
          ...(contextAlbumIndex > 0 ? [{ id: 'prev', label: '前移', onPress: () => void move(contextAlbumIndex, -1) }] : []),
          ...(contextAlbumIndex >= 0 && contextAlbumIndex < ownerAlbums.length - 1 ? [{ id: 'next', label: '后移', onPress: () => void move(contextAlbumIndex, 1) }] : []),
          { id: 'delete', label: '删除相册', destructive: true, separatorBefore: true, onPress: () => confirmDeleteAlbum(contextAlbum.id) },
        ]}
        onClose={() => setContextMenu(null)}
        x={contextMenu.x}
        y={contextMenu.y}
      />
    ) : null}
  </SafeAreaView>;
}

function formatAlbumMeta(photoCount: number, videoCount: number): string {
  if (!photoCount && !videoCount) return '0 个媒体';
  const parts: string[] = [];
  if (photoCount > 0) parts.push(`${photoCount} 张照片`);
  if (videoCount > 0) parts.push(`${videoCount} 段视频`);
  return parts.join(' · ');
}

function DesktopAlbumCard({
  albumName,
  canMoveNext,
  canMovePrev,
  managing,
  metaText,
  onContextMenu,
  onMove,
  onOpen,
  previewItems,
  width,
}: {
  albumName: string;
  canMoveNext: boolean;
  canMovePrev: boolean;
  managing: boolean;
  metaText: string;
  onContextMenu(x: number, y: number): void;
  onMove(offset: number): void;
  onOpen(): void;
  previewItems: Media[];
  width: number;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.desktopAlbumCard,
        { width },
        hovered && !managing && styles.desktopAlbumCardHover,
      ]}
      {...({
        onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
          event.preventDefault();
          onContextMenu(event.clientX, event.clientY);
        },
      } as object)}
    >
      <Pressable
        accessibilityLabel={`${albumName}，${metaText}`}
        accessibilityRole={managing ? undefined : 'button'}
        disabled={managing}
        onPress={onOpen}
        style={({ pressed }) => [styles.desktopAlbumPressable, pressed && !managing && styles.pressed]}
      >
        <View style={styles.desktopCoverWrap}>
          <AlbumCollageCover previewItems={previewItems} />
          {managing ? (
            <View style={styles.sortOverlay}>
              <Pressable accessibilityLabel="上移相册" accessibilityRole="button" disabled={!canMovePrev} onPress={(event) => { event.stopPropagation(); onMove(-1); }} style={[styles.sortButton, !canMovePrev && styles.disabled]}><SymbolView name={{ android: 'arrow_back', ios: 'arrow.left', web: 'arrow_back' }} size={16} tintColor={colors.life} type="hierarchical" /></Pressable>
              <View style={styles.sortDivider} />
              <Pressable accessibilityLabel="下移相册" accessibilityRole="button" disabled={!canMoveNext} onPress={(event) => { event.stopPropagation(); onMove(1); }} style={[styles.sortButton, !canMoveNext && styles.disabled]}><SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} size={16} tintColor={colors.life} type="hierarchical" /></Pressable>
            </View>
          ) : null}
        </View>
        <View style={styles.desktopAlbumCopy}>
          <Text numberOfLines={1} style={styles.desktopAlbumName}>{albumName}</Text>
          <Text numberOfLines={1} style={styles.desktopAlbumMeta}>{metaText}</Text>
        </View>
      </Pressable>
      {!managing && hovered ? (
        <Pressable
          accessibilityLabel={`管理相册 ${albumName}`}
          accessibilityRole="button"
          onPress={(event) => {
            const native = event.nativeEvent as { pageX?: number; pageY?: number };
            onContextMenu(native.pageX ?? 160, native.pageY ?? 160);
          }}
          style={({ pressed }) => [styles.desktopAlbumMore, pressed && styles.pressed]}
        >
          <SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={16} tintColor="rgba(255,255,255,0.95)" type="hierarchical" />
        </Pressable>
      ) : null}
    </View>
  );
}

function AlbumCollageCover({ previewItems }: { previewItems: Media[] }) {
  if (!previewItems.length) {
    return (
      <View style={[styles.cover, styles.coverEmptyBox]}>
        <View style={styles.coverPlaceholder}>
          <SymbolView name={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }} size={24} tintColor={colors.inkFaint} type="hierarchical" />
          <Text style={styles.coverEmpty}>暂无媒体</Text>
        </View>
      </View>
    );
  }
  if (previewItems.length === 1) {
    return (
      <View style={styles.cover}>
        <MediaThumbnail item={previewItems[0]} style={styles.collageFull} />
      </View>
    );
  }
  if (previewItems.length === 2) {
    return (
      <View style={[styles.cover, styles.collageRow]}>
        <MediaThumbnail item={previewItems[0]} style={styles.collageHalf} />
        <MediaThumbnail item={previewItems[1]} style={styles.collageHalf} />
      </View>
    );
  }
  return (
    <View style={[styles.cover, styles.collageRow]}>
      <MediaThumbnail item={previewItems[0]} style={styles.collagePrimary} />
      <View style={styles.collageSide}>
        <MediaThumbnail item={previewItems[1]} style={styles.collageSub} />
        <MediaThumbnail item={previewItems[2]} style={styles.collageSub} />
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 }, safeArea: { flex: 1, backgroundColor: colors.paper }, content: { padding: spacing.lg, paddingBottom: spacing.xxl }, grid: { marginTop: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.lg }, album: { width: '48%' }, cover: { width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.lifeLight }, coverImage: { width: '100%', height: '100%' }, coverPlaceholder: { alignItems: 'center', gap: 6 }, coverEmpty: { color: colors.inkFaint, fontSize: 11 }, albumCopy: { paddingTop: spacing.sm }, albumName: { color: colors.ink, fontFamily: typography.display, fontSize: 16 }, albumMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS }, sortOverlay: { position: 'absolute', right: spacing.sm, bottom: spacing.sm, height: 38, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 19, backgroundColor: colors.sheet }, sortButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }, sortDivider: { width: StyleSheet.hairlineWidth, height: 18, backgroundColor: colors.line }, disabled: { opacity: 0.3 }, pressed: { opacity: 0.72 }, empty: { marginTop: spacing.lg, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper }, emptyTitle: { marginTop: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 19 }, emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' }, backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop }, sheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, handle: { width: 36, height: 4, marginBottom: spacing.lg, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line }, sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 }, input: { minHeight: 52, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, color: colors.ink }, confirm: { minHeight: 52, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, confirmText: { color: colors.onLife, fontSize: 12, fontWeight: '700' }, missing: { margin: spacing.lg, color: colors.inkSoft, fontSize: 16 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopContent: { paddingHorizontal: 24, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  desktopToolbar: { minHeight: 36, marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  desktopSummary: { color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopSearch: { width: 240, height: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSearchInput: { flex: 1, minWidth: 0, height: 30, padding: 0, color: colors.ink, fontSize: typography.size.caption },
  desktopSearchClear: { padding: 2 },
  desktopGrid: { marginTop: spacing.xs, columnGap: spacing.lg, rowGap: spacing.lg, justifyContent: 'flex-start' },
  desktopAlbumCard: { position: 'relative', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  desktopAlbumCardHover: { borderColor: colors.lifeLine, transform: [{ translateY: -2 }], ...floatingShadow() },
  desktopAlbumPressable: { width: '100%' },
  desktopCoverWrap: { position: 'relative', width: '100%', padding: 6, paddingBottom: 0 },
  desktopAlbumCopy: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12 },
  desktopAlbumName: { color: colors.ink, fontFamily: typography.display, fontSize: 15.5, fontWeight: '600' },
  desktopAlbumMeta: { marginTop: 3, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopAlbumMore: { position: 'absolute', top: 12, right: 12, width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: 'rgba(16, 20, 18, 0.62)' },
  coverEmptyBox: { borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.sheetSubtle },
  collageFull: { width: '100%', height: '100%' },
  collageRow: { flexDirection: 'row', alignItems: 'stretch', gap: 2, backgroundColor: colors.sheet },
  collageHalf: { flex: 1, minWidth: 0, height: '100%' },
  collagePrimary: { flex: 1.65, minWidth: 0, height: '100%' },
  collageSide: { flex: 1, minWidth: 0, gap: 2 },
  collageSub: { flex: 1, width: '100%', minHeight: 0 },
  emptyActionBtn: { marginTop: spacing.md, minHeight: 34, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  desktopEmpty: { width: '100%', maxWidth: 520, marginTop: spacing.xl, alignSelf: 'center' },
}));
