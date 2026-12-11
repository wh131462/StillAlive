import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { typography } from '@still-alive/tokens';
import { avatarTone, type AvatarToneStyle } from '../theme/app-theme';

/** The ornament stays on the rim: a hairline frame plus a single mark, so the initial keeps the centre. */
const RIM = { diameter: 0.79, stroke: 0.014, opacity: 0.55 };
const MARK = { diameter: 0.076, opacity: 0.8 };

interface InitialAvatarProps {
  label: string;
  seed: string;
  size: number;
  uri?: string | null;
  imageLabel?: string;
  uppercase?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Circular avatar: uploaded image when available, otherwise a seeded toned disc with a serif initial. */
export function InitialAvatar({ imageLabel, label, seed, size, style, uppercase = false, uri = null }: InitialAvatarProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);

  const tone = avatarTone(seed);
  const glyph = uppercase ? label.slice(0, 1).toUpperCase() : label.slice(0, 1);
  return (
    <View style={[styles.disc, { width: size, height: size, borderRadius: size / 2, backgroundColor: tone.backgroundColor }, style]}>
      {uri && !failed
        ? <Image accessibilityLabel={imageLabel} onError={() => setFailed(true)} resizeMode="cover" source={{ uri }} style={styles.image} />
        : <><Rim size={size} tone={tone} /><Text style={{ color: tone.color, fontFamily: typography.display, fontSize: Math.round(size * 0.4) }}>{glyph}</Text></>}
    </View>
  );
}

function Rim({ size, tone }: { size: number; tone: AvatarToneStyle }) {
  const ring = size * RIM.diameter;
  const mark = size * MARK.diameter;
  const angle = (tone.markAngle * Math.PI) / 8;
  const radius = ring / 2;
  return (
    <View pointerEvents="none" style={styles.layer}>
      <View style={{ position: 'absolute', left: (size - ring) / 2, top: (size - ring) / 2, width: ring, height: ring, borderRadius: ring / 2, borderWidth: Math.max(1, size * RIM.stroke), borderColor: tone.accentColor, opacity: RIM.opacity }} />
      <View style={{ position: 'absolute', left: size / 2 + Math.cos(angle) * radius - mark / 2, top: size / 2 + Math.sin(angle) * radius - mark / 2, width: mark, height: mark, borderRadius: mark / 2, backgroundColor: tone.accentColor, opacity: MARK.opacity }} />
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  layer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
});
