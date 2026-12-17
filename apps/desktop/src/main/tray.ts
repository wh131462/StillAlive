import path from 'node:path';
import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import { CHANNELS } from '../shared/channels';

let tray: Tray | null = null;

function loginItemEnabled(): boolean {
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

export function installApplicationTray(getWindow: () => BrowserWindow | null): void {
  if (tray) return;
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app-icon.png')
    : path.resolve(__dirname, '../../build/icon.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  if (icon.isEmpty()) return;
  tray = new Tray(icon);
  tray.setToolTip('仍在');

  const rebuildMenu = (): void => {
    const window = getWindow();
    const showWindow = (): BrowserWindow | null => {
      const current = getWindow();
      if (!current || current.isDestroyed()) return null;
      current.show();
      current.focus();
      return current;
    };
    const menu = Menu.buildFromTemplate([
      { label: '显示仍在', click: () => { showWindow(); } },
      {
        label: '新建记录',
        click: () => {
          const current = showWindow();
          if (current) current.webContents.send(CHANNELS.menuAction, 'new-post');
        }
      },
      { type: 'separator' },
      {
        label: '登录时启动',
        type: 'checkbox',
        checked: loginItemEnabled(),
        click: (item) => {
          try {
            app.setLoginItemSettings({ openAtLogin: item.checked });
          } catch {
            // Some Linux desktops do not expose login-item integration.
          }
          rebuildMenu();
        }
      },
      { type: 'separator' },
      { label: '退出仍在', click: () => { app.quit(); } }
    ]);
    tray?.setContextMenu(menu);
    tray?.setToolTip(window && !window.isDestroyed() ? `仍在 — ${window.getTitle()}` : '仍在');
  };

  rebuildMenu();
  tray.on('click', () => {
    const window = getWindow();
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
  });
}
