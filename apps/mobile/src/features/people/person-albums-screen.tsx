import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { useAppState } from '../../application/state/app-state';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { ToolPageHeader, ToolPageHeaderAction, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { personDisplayName } from './person-profile';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { AlbumDetail } from './person-album-screen';

export default function PersonAlbumsScreen() {
  const router = useRouter();
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  const { albumMedia, albums, createAlbum, media, people, updateAlbum } = useAppState();
  const ownerId = personId ?? null;
  const person = personId ? people.find((item) => item.id === personId) : null;
  const displayName = person ? personDisplayName(person) : '';
  const ownerAlbums = useMemo(() => albums.filter((item) => item.personId === ownerId).sort((a, b) => a.sortOrder - b.sortOrder), [albums, ownerId]);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const [name, setName] = useState('');
  const [desktopAlbumId, setDesktopAlbumId] = useState<string | null>(null);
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

  const desktopAlbum = desktopAlbumId ? ownerAlbums.find((album) => album.id === desktopAlbumId) ?? null : null;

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
    <ScrollView contentContainerStyle={[styles.content, desktop && styles.desktopContent]}>
      {ownerAlbums.length ? <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={[styles.grid, desktop && styles.desktopGrid]}>{ownerAlbums.map((album, index) => {
        const relations = albumMedia.filter((item) => item.albumId === album.id).sort((a, b) => a.sortOrder - b.sortOrder);
        const coverId = album.coverMediaId ?? relations[0]?.mediaId;
        const cover = media.find((item) => item.id === coverId);
        return <Pressable accessibilityLabel={`${album.name}，${relations.length} 个媒体`} accessibilityRole={managing ? undefined : 'button'} disabled={managing} key={album.id} onPress={() => openAlbum(album.id)} style={({ pressed }) => [styles.album, desktop && { width: albumWidth }, pressed && styles.pressed]}>
          <View><AlbumCover uri={cover?.localPath} />{managing ? <View style={styles.sortOverlay}><Pressable accessibilityLabel="上移相册" accessibilityRole="button" disabled={index === 0} onPress={(event) => { event.stopPropagation(); void move(index, -1); }} style={[styles.sortButton, index === 0 && styles.disabled]}><SymbolView name={{ android: 'arrow_back', ios: 'arrow.left', web: 'arrow_back' }} size={17} tintColor={colors.life} type="hierarchical" /></Pressable><View style={styles.sortDivider} /><Pressable accessibilityLabel="下移相册" accessibilityRole="button" disabled={index === ownerAlbums.length - 1} onPress={(event) => { event.stopPropagation(); void move(index, 1); }} style={[styles.sortButton, index === ownerAlbums.length - 1 && styles.disabled]}><SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} size={17} tintColor={colors.life} type="hierarchical" /></Pressable></View> : null}</View>
          <View style={styles.albumCopy}><Text numberOfLines={1} style={styles.albumName}>{album.name}</Text><Text style={styles.albumMeta}>{relations.length} 个媒体</Text></View>
        </Pressable>;
      })}</View> : <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={[styles.empty, desktop && styles.desktopEmpty]}><View style={styles.emptyIcon}><SymbolView name={{ android: 'create_new_folder', ios: 'folder.badge.plus', web: 'create_new_folder' }} size={26} tintColor={colors.life} type="hierarchical" /></View><Text style={styles.emptyTitle}>还没有相册</Text><Text style={styles.emptyAction}>新建相册</Text></Pressable>}
    </ScrollView>
    )}
    <DraggableBottomSheet keyboardAvoiding onClose={() => setCreating(false)} open={creating} sheetStyle={styles.sheet}><Text style={styles.sheetTitle}>新建相册</Text><TextInput maxLength={40} onChangeText={setName} onSubmitEditing={() => void createNewAlbum()} placeholder="相册名称" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={styles.input} value={name} /><Pressable accessibilityRole="button" disabled={!name.trim()} onPress={() => void createNewAlbum()} style={[styles.confirm, !name.trim() && styles.disabled]}><Text style={styles.confirmText}>创建相册</Text></Pressable></DraggableBottomSheet>
  </SafeAreaView>;
}

function AlbumCover({ uri }: { uri?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  const isVideo = Boolean(uri?.match(/\.(?:mp4|mov|m4v|webm|3gp)(?:[?#]|$)/i));
  return <View style={styles.cover}>{isVideo ? <View style={styles.coverPlaceholder}><SymbolView name={{ android: 'play_circle', ios: 'play.circle.fill', web: 'play_circle' }} size={30} tintColor={colors.life} type="hierarchical" /><Text style={styles.coverEmpty}>视频</Text></View> : uri && !failed ? <Image onError={() => setFailed(true)} resizeMode="cover" source={{ uri }} style={styles.coverImage} /> : <View style={styles.coverPlaceholder}><SymbolView name={{ android: 'photo_library', ios: 'photo.on.rectangle', web: 'photo_library' }} size={24} tintColor={colors.inkFaint} type="hierarchical" /><Text style={styles.coverEmpty}>暂无媒体</Text></View>}</View>;
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 }, safeArea: { flex: 1, backgroundColor: colors.paper }, content: { padding: spacing.lg, paddingBottom: spacing.xxl }, grid: { marginTop: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.lg }, album: { width: '48%' }, cover: { width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.lifeLight }, coverImage: { width: '100%', height: '100%' }, coverPlaceholder: { alignItems: 'center', gap: 6 }, coverEmpty: { color: colors.inkFaint, fontSize: 11 }, albumCopy: { paddingTop: spacing.sm }, albumName: { color: colors.ink, fontFamily: typography.display, fontSize: 16 }, albumMeta: { marginTop: 4, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS }, sortOverlay: { position: 'absolute', right: spacing.sm, bottom: spacing.sm, height: 38, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 19, backgroundColor: colors.sheet }, sortButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }, sortDivider: { width: StyleSheet.hairlineWidth, height: 18, backgroundColor: colors.line }, disabled: { opacity: 0.3 }, pressed: { opacity: 0.72 }, empty: { marginTop: spacing.lg, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper }, emptyTitle: { marginTop: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 19 }, emptyAction: { marginTop: spacing.lg, color: colors.life, fontSize: 12, fontWeight: '700' }, backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop }, sheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, handle: { width: 36, height: 4, marginBottom: spacing.lg, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line }, sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 }, input: { minHeight: 52, marginTop: spacing.lg, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, color: colors.ink }, confirm: { minHeight: 52, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, confirmText: { color: colors.onLife, fontSize: 12, fontWeight: '700' }, missing: { margin: spacing.lg, color: colors.inkSoft, fontSize: 16 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopContent: { paddingHorizontal: 24, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  desktopGrid: { columnGap: spacing.lg, justifyContent: 'flex-start' },
  desktopEmpty: { width: '100%', maxWidth: 520, marginTop: spacing.xl, alignSelf: 'center' },
}));
