import type { DesktopBridge } from '@still-alive/types';

declare global {
  interface Window {
    stillAliveDesktop?: DesktopBridge;
  }
}

export {};
