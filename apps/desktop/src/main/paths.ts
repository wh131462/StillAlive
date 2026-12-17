import path from 'node:path';
import { app } from 'electron';

export const APP_PROTOCOL = 'app';
export const APP_HOST = 'stillalive';
export const APP_ORIGIN = `${APP_PROTOCOL}://${APP_HOST}`;

export interface AppDirectories {
  userData: string;
  data: string;
  cache: string;
  renderer: string;
  windowStateFile: string;
}

/**
 * Electron 的 userData 在开发态会跟随 package name，因此显式固定为 StillAlive，
 * 保证三端与后续升级的数据目录稳定。
 */
export function configureUserDataDirectory(): void {
  app.setName('仍在');
  const override = process.env.STILL_ALIVE_DESKTOP_USER_DATA;
  app.setPath('userData', override ? path.resolve(override) : path.join(app.getPath('appData'), 'StillAlive'));
}

export function getAppDirectories(): AppDirectories {
  const userData = app.getPath('userData');
  return {
    userData,
    data: path.join(userData, 'data'),
    cache: path.join(userData, 'cache'),
    renderer: resolveRendererRoot(),
    windowStateFile: path.join(userData, 'window-state.json')
  };
}

export function resolveRendererRoot(): string {
  if (process.env.STILL_ALIVE_DESKTOP_RENDERER) return path.resolve(process.env.STILL_ALIVE_DESKTOP_RENDERER);
  if (app.isPackaged) return path.join(process.resourcesPath, 'renderer');
  return path.resolve(__dirname, '../../../mobile/dist/web');
}

export function getDevServerUrl(): string | null {
  return process.env.STILL_ALIVE_DESKTOP_DEV_URL || null;
}
