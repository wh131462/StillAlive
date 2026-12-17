import { app, dialog, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

export interface UpdateFeedProbe {
  status: 'update-available' | 'no-update' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  message: string;
}

export function parseLatestVersion(manifest: string): string | null {
  const match = /^version:\s*['"]?([^'"\s]+)/mu.exec(manifest);
  return match?.[1] ?? null;
}

export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] => value.replace(/^v/u, '').split(/[.+-]/u).map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference > 0 ? 1 : -1;
  }
  return 0;
}

/** Checks a generic update feed without relying on Electron's updater UI. Used by the update smoke test. */
export async function probeUpdateFeed(feedUrl: string, currentVersion: string, fetchImpl: typeof fetch = fetch): Promise<UpdateFeedProbe> {
  const file = process.platform === 'darwin' ? 'latest-mac.yml' : process.platform === 'win32' ? 'latest.yml' : 'latest-linux.yml';
  const response = await fetchImpl(`${feedUrl.replace(/\/+$/u, '')}/${file}`, { headers: { Accept: 'text/yaml, text/plain' } });
  if (!response.ok) {
    return { status: 'error', currentVersion, latestVersion: null, message: `更新源返回 HTTP ${response.status}` };
  }
  const latestVersion = parseLatestVersion(await response.text());
  if (!latestVersion) return { status: 'error', currentVersion, latestVersion: null, message: '更新源缺少版本号' };
  if (compareVersions(latestVersion, currentVersion) > 0) {
    return { status: 'update-available', currentVersion, latestVersion, message: `发现新版本 ${latestVersion}` };
  }
  return { status: 'no-update', currentVersion, latestVersion, message: '当前已是最新版本' };
}

export function configuredUpdateFeed(): string | null {
  return process.env.STILL_ALIVE_DESKTOP_UPDATE_URL?.trim() || null;
}

export async function checkForDesktopUpdates(window: BrowserWindow): Promise<UpdateFeedProbe> {
  if (!app.isPackaged) {
    const result: UpdateFeedProbe = { status: 'no-update', currentVersion: app.getVersion(), latestVersion: null, message: '开发模式不会应用更新' };
    await dialog.showMessageBox(window, { type: 'info', message: '当前是开发环境', detail: '打包后的应用才会检查并安装桌面更新。' });
    return result;
  }
  const feed = configuredUpdateFeed();
  if (!feed) {
    const result: UpdateFeedProbe = { status: 'error', currentVersion: app.getVersion(), latestVersion: null, message: '尚未配置更新源' };
    await dialog.showMessageBox(window, { type: 'info', message: '尚未配置更新源', detail: '启动时设置 STILL_ALIVE_DESKTOP_UPDATE_URL 指向静态更新目录。' });
    return result;
  }
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: feed });
    const result = await autoUpdater.checkForUpdates();
    const latestVersion = result?.updateInfo?.version ?? null;
    if (latestVersion && compareVersions(latestVersion, app.getVersion()) > 0) {
      const answer = await dialog.showMessageBox(window, {
        type: 'info',
        message: `发现新版本 ${latestVersion}`,
        detail: '下载完成后会提示重启安装。',
        buttons: ['稍后', '下载更新'],
        defaultId: 1,
        cancelId: 0
      });
      if (answer.response === 1) void autoUpdater.downloadUpdate().catch((error: unknown) => console.error('[desktop:update] 下载失败', error));
      return { status: 'update-available', currentVersion: app.getVersion(), latestVersion, message: `发现新版本 ${latestVersion}` };
    }
    await dialog.showMessageBox(window, { type: 'info', message: '当前已是最新版本', detail: `当前版本 ${app.getVersion()}` });
    return { status: 'no-update', currentVersion: app.getVersion(), latestVersion, message: '当前已是最新版本' };
  } catch (error) {
    const message = error instanceof Error ? error.message : '检查更新失败';
    await dialog.showMessageBox(window, { type: 'error', message: '检查更新失败', detail: message });
    return { status: 'error', currentVersion: app.getVersion(), latestVersion: null, message };
  }
}

export function installDesktopUpdater(window: BrowserWindow): void {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', () => {
    void dialog.showMessageBox(window, {
      type: 'info',
      message: '更新已下载',
      detail: '重启后安装新版本。',
      buttons: ['稍后', '重启并安装'],
      defaultId: 1,
      cancelId: 0
    }).then((answer) => { if (answer.response === 1) autoUpdater.quitAndInstall(); });
  });
  autoUpdater.on('error', (error) => console.error('[desktop:update] 更新失败', error));
}
