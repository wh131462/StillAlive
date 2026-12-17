import type { DesktopBridge } from '@still-alive/types';

export function getDesktopBridge(): DesktopBridge | null {
  return typeof window === 'undefined' ? null : window.stillAliveDesktop ?? null;
}

export function isDesktopShell(): boolean {
  return getDesktopBridge() !== null;
}

export function requireDesktopBridge(): DesktopBridge {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('桌面平台桥不可用：请通过桌面应用启动');
  return bridge;
}
