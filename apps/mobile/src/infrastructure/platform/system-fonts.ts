import { requireOptionalNativeModule } from 'expo';
import { isDesktopShell, requireDesktopBridge } from './desktop/desktop-bridge';

interface SystemFontsModule {
  getFontFamiliesAsync(): Promise<string[]>;
}

const systemFonts = requireOptionalNativeModule<SystemFontsModule>('StillAliveSystemFonts');

export async function getSystemFontFamilies(): Promise<string[]> {
  if (isDesktopShell()) {
    try {
      const families = await requireDesktopBridge().fonts.list();
      return [...new Set(families.map((name) => name.trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
    } catch {
      return [];
    }
  }
  if (!systemFonts) return [];
  try {
    const families = await systemFonts.getFontFamiliesAsync();
    return [...new Set(families.map((name) => name.trim()).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right));
  } catch {
    return [];
  }
}
