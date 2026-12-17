import { requireDesktopBridge } from './desktop-bridge';

export async function setStringAsync(text: string): Promise<boolean> {
  await requireDesktopBridge().clipboard.writeText(text);
  return true;
}

export async function getStringAsync(): Promise<string> {
  return requireDesktopBridge().clipboard.readText();
}

export async function hasStringAsync(): Promise<boolean> {
  return Boolean(await getStringAsync());
}

export async function isAvailableAsync(): Promise<boolean> {
  return true;
}
