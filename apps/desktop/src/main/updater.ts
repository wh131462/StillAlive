import { app, dialog, shell, type BrowserWindow } from 'electron';

export interface DesktopUpdateCheckResult {
  status: 'available' | 'current' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string;
  releaseUrl: string | null;
  downloadUrl: string | null;
  message: string;
}

interface ParsedDesktopUpdate {
  versionName: string;
  releaseNotes: string;
  releaseUrl: string | null;
  downloads: Record<string, string>;
}

const GITHUB_RELEASE_LATEST = 'https://github.com/wh131462/StillAlive/releases/latest/download/latest-desktop.json';
const GITHUB_PROXY_RELEASE_LATEST = `https://gh-proxy.com/${GITHUB_RELEASE_LATEST}`;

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

export function desktopUpdateKey(platform: string = process.platform, arch: string = process.arch): string {
  return `${platform}-${arch}`;
}

export function parseDesktopUpdatePayload(payload: unknown): ParsedDesktopUpdate | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  // latest-desktop.json 是桌面端专用清单；兼容旧版 latest.json 的 desktop 嵌套结构。
  const desktop = record.desktop && typeof record.desktop === 'object' ? record.desktop as Record<string, unknown> : record;
  const versionName = typeof desktop.versionName === 'string' ? desktop.versionName : typeof record.versionName === 'string' ? record.versionName : '';
  if (!versionName.trim()) return null;
  const downloads: Record<string, string> = {};
  if (desktop.downloads && typeof desktop.downloads === 'object' && !Array.isArray(desktop.downloads)) {
    for (const [key, value] of Object.entries(desktop.downloads as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) downloads[key] = value;
    }
  }
  return {
    versionName: versionName.replace(/^v/u, '').trim(),
    releaseNotes: typeof record.releaseNotes === 'string' ? record.releaseNotes : '',
    releaseUrl: typeof desktop.releaseUrl === 'string' ? desktop.releaseUrl : null,
    downloads
  };
}

export function evaluateDesktopUpdate(payload: unknown, currentVersion: string, platform: string = process.platform, arch: string = process.arch): DesktopUpdateCheckResult {
  const parsed = parseDesktopUpdatePayload(payload);
  if (!parsed) {
    return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '更新清单缺少桌面端信息' };
  }
  const downloadUrl = parsed.downloads[desktopUpdateKey(platform, arch)] ?? null;
  const baseline = { currentVersion, latestVersion: parsed.versionName, releaseNotes: parsed.releaseNotes, releaseUrl: parsed.releaseUrl, downloadUrl };
  if (compareVersions(parsed.versionName, currentVersion) <= 0) {
    return { ...baseline, status: 'current', message: '当前已是最新版本' };
  }
  return { ...baseline, status: 'available', message: `发现新版本 ${parsed.versionName}` };
}

export function getDesktopUpdateManifestUrls(): string[] {
  const override = process.env.STILL_ALIVE_DESKTOP_UPDATE_URL?.trim();
  if (override) return [override.endsWith('.json') ? override : `${override.replace(/\/+$/u, '')}/latest-desktop.json`];
  return [GITHUB_RELEASE_LATEST, GITHUB_PROXY_RELEASE_LATEST];
}

export async function fetchDesktopUpdateCheck(manifestUrl: string, currentVersion: string, platform: string = process.platform, arch: string = process.arch, fetchImpl: typeof fetch = fetch): Promise<DesktopUpdateCheckResult> {
  try {
    const response = await fetchImpl(manifestUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: `更新源返回 HTTP ${response.status}` };
    }
    return evaluateDesktopUpdate(await response.json(), currentVersion, platform, arch);
  } catch (cause) {
    return { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: cause instanceof Error ? cause.message : '检查更新失败' };
  }
}

export async function checkForDesktopUpdate(currentVersion: string = app.getVersion(), platform: string = process.platform, arch: string = process.arch, fetchImpl: typeof fetch = fetch): Promise<DesktopUpdateCheckResult> {
  const outcomes = await Promise.all(getDesktopUpdateManifestUrls().map((url) => fetchDesktopUpdateCheck(url, currentVersion, platform, arch, fetchImpl)));
  const successful = outcomes.filter((outcome) => outcome.status !== 'error' && outcome.latestVersion);
  if (!successful.length) return outcomes[outcomes.length - 1] ?? { status: 'error', currentVersion, latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '没有可用的更新源' };
  return successful.reduce((selected, candidate) => compareVersions(candidate.latestVersion ?? '0', selected.latestVersion ?? '0') > 0 ? candidate : selected);
}

function desktopInstallHint(): string {
  return process.platform === 'darwin' ? '\n\n当前 macOS 安装包未签名。下载后请按发布页说明允许任何来源，或对应用解除隔离。' : '';
}

export async function checkForDesktopUpdates(window: BrowserWindow, options: { manual?: boolean } = {}): Promise<DesktopUpdateCheckResult> {
  const manual = options.manual ?? true;
  if (!app.isPackaged) {
    const result: DesktopUpdateCheckResult = { status: 'current', currentVersion: app.getVersion(), latestVersion: null, releaseNotes: '', releaseUrl: null, downloadUrl: null, message: '开发模式不检查更新' };
    if (manual) await dialog.showMessageBox(window, { type: 'info', message: '当前是开发环境', detail: '打包后的应用才会自动检查更新。' });
    return result;
  }
  const result = await checkForDesktopUpdate();
  if (result.status === 'available') {
    const detail = `${result.releaseNotes || '有新版本可供下载。'}${desktopInstallHint()}`.slice(0, 2200);
    const answer = await dialog.showMessageBox(window, {
      type: 'info',
      message: `发现新版本 ${result.latestVersion}`,
      detail,
      buttons: ['稍后', '下载更新'],
      defaultId: 1,
      cancelId: 0
    });
    if (answer.response === 1) {
      const target = result.downloadUrl ?? result.releaseUrl;
      if (target) await shell.openExternal(target);
      else await dialog.showMessageBox(window, { type: 'error', message: '更新链接不可用', detail: '请前往项目的 GitHub Releases 页面手动下载。' });
    }
  } else if (result.status === 'current' && manual) {
    await dialog.showMessageBox(window, { type: 'info', message: '当前已是最新版本', detail: `当前版本 ${app.getVersion()}` });
  } else if (result.status === 'error' && manual) {
    await dialog.showMessageBox(window, { type: 'error', message: '检查更新失败', detail: result.message });
  }
  return result;
}

/** 启动后静默检查一次 GitHub Releases 的 latest-desktop.json；发现新版本时弹窗并打开对应安装包下载。 */
export function installDesktopUpdater(window: BrowserWindow): void {
  if (!app.isPackaged) return;
  const start = (): void => {
    const timer = setTimeout(() => {
      if (window.isDestroyed()) return;
      void checkForDesktopUpdates(window, { manual: false }).catch((error: unknown) => console.error('[desktop:update] 自动检查失败', error));
    }, 2500);
    window.once('closed', () => clearTimeout(timer));
  };
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', start);
  else start();
}
