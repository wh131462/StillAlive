import { useEffect, useState } from 'react';
import { Image, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { Asset } from 'expo-asset';
import { SymbolView } from 'expo-symbols';
import type { Media } from '@still-alive/types';
import { colors } from '@still-alive/tokens';
import { createThemedStyles } from '../../shared/theme/app-theme';

export const DEFAULT_MUSIC_COVER = require('../../../assets/music-default-cover.webp');
let defaultCoverUri: string | null = null;
let defaultCoverPromise: Promise<string> | null = null;

export function MusicCover({ media, size, style }: { media?: Media | null; size: number; style?: StyleProp<ImageStyle> }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [media?.localPath]);
  const radius = Math.min(12, Math.max(8, Math.round(size * 0.18)));
  if (media?.localPath && !failed) {
    return (
      <Image
        accessibilityIgnoresInvertColors
        onError={() => setFailed(true)}
        resizeMode="cover"
        source={{ uri: media.localPath }}
       style={[{ width: size, height: size, borderRadius: radius }, style]}
      />
    );
  }
  return (
    <View style={[styles.fallback, { width: size, height: size, borderRadius: radius }, style as StyleProp<ViewStyle>]}>
      <View
        style={[
          styles.grooveOuter,
          {
            width: Math.round(size * 0.82),
            height: Math.round(size * 0.82),
            borderRadius: Math.round(size * 0.41),
            pointerEvents: 'none',
          },
        ]}
      />
      <View
        style={[
          styles.grooveInner,
          {
            width: Math.round(size * 0.62),
            height: Math.round(size * 0.62),
            borderRadius: Math.round(size * 0.31),
            pointerEvents: 'none',
          },
        ]}
      />
      <View
        style={[
          styles.centerLabel,
          {
            width: Math.max(20, Math.round(size * 0.4)),
            height: Math.max(20, Math.round(size * 0.4)),
            borderRadius: Math.round(size * 0.2),
            pointerEvents: 'none',
          },
        ]}
      >
        <SymbolView
          name={{ android: 'music_note', ios: 'music.note', web: 'music_note' }}
          size={Math.max(12, Math.round(size * 0.24))}
          tintColor={colors.life}
          type="hierarchical"
        />
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  fallback: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.sheetSubtle,
  },
  grooveOuter: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: colors.line,
    opacity: 0.72,
  },
  grooveInner: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: colors.lifeLine,
    opacity: 0.55,
  },
  centerLabel: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.lifeLight,
    borderWidth: 1,
    borderColor: colors.lifeLine,
  },
}));

export async function resolveMusicCoverUri(media?: Media | null): Promise<string> {
  if (media?.localPath) return media.localPath;
  if (defaultCoverUri) return defaultCoverUri;
  if (!defaultCoverPromise) {
    defaultCoverPromise = Asset.fromModule(DEFAULT_MUSIC_COVER).downloadAsync().then((asset) => asset.localUri || asset.uri);
  }
  defaultCoverUri = await defaultCoverPromise;
  return defaultCoverUri;
}
