import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { getCurrentAndroidVersion } from './android-update';

export interface CurrentAppVersion {
  versionName: string;
  versionCode: number | null;
}

export function getCurrentAppVersion(): CurrentAppVersion {
  const desktop = getDesktopBridge();
  if (desktop) return { versionName: desktop.app.version, versionCode: null };
  if (Platform.OS === 'android') return getCurrentAndroidVersion();
  const buildNumber = Constants.expoConfig?.ios?.buildNumber;
  const versionCode = buildNumber ? Number.parseInt(buildNumber, 10) : Number.NaN;
  return {
    versionName: Constants.expoConfig?.version ?? '0.1.0',
    versionCode: Number.isFinite(versionCode) ? versionCode : null,
  };
}
