import { requireDesktopBridge } from './desktop-bridge';

export interface SecureStoreOptions {
  keychainService?: string;
  requireAuthentication?: boolean;
  authenticationPrompt?: string;
  keychainAccessible?: number;
}

export async function isAvailableAsync(): Promise<boolean> {
  try {
    return await requireDesktopBridge().secure.isAvailable();
  } catch {
    return false;
  }
}

export function canUseBiometricAuthentication(): boolean {
  return false;
}

export async function getItemAsync(key: string, _options?: SecureStoreOptions): Promise<string | null> {
  return requireDesktopBridge().secure.get(key);
}

export async function setItemAsync(key: string, value: string, _options?: SecureStoreOptions): Promise<void> {
  await requireDesktopBridge().secure.set(key, value);
}

export async function deleteItemAsync(key: string, _options?: SecureStoreOptions): Promise<void> {
  await requireDesktopBridge().secure.delete(key);
}
