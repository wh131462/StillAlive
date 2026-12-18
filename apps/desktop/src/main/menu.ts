import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { CHANNELS } from '../shared/channels';

export type DesktopMenuAction =
  | 'new-post'
  | 'open-search'
  | 'toggle-sidebar'
  | 'open-settings'
  | 'backup-import'
  | 'backup-export'
  | 'check-update';

export function installApplicationMenu(window: BrowserWindow): void {
  const send = (action: DesktopMenuAction): void => {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.menuAction, action);
  };
  const isMac = process.platform === 'darwin';
  const appName = app.getName();

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          label: appName,
          submenu: [
            { role: 'about' as const },
            { label: '检查更新…', click: () => send('check-update') },
            { type: 'separator' as const },
            { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => send('open-settings') },
            { type: 'separator' as const },
            { role: 'services' as const },
            { type: 'separator' as const },
            { role: 'hide' as const },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            { type: 'separator' as const },
            { role: 'quit' as const }
          ]
        }]
      : []),
    {
      label: '文件',
      submenu: [
        { label: '新建记录', accelerator: 'CmdOrCtrl+N', click: () => send('new-post') },
        { type: 'separator' },
        { label: '导入备份…', click: () => send('backup-import') },
        { label: '导出备份…', click: () => send('backup-export') },
        { type: 'separator' },
        ...(isMac ? [{ role: 'close' as const }] : [{ label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => send('open-settings') }, { type: 'separator' as const }, { role: 'quit' as const }])
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: '搜索…', accelerator: 'CmdOrCtrl+K', click: () => send('open-search') }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '切换侧栏', accelerator: 'CmdOrCtrl+B', click: () => send('toggle-sidebar') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }])
      ]
    },
    {
      label: '窗口',
      submenu: isMac
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }]
    },
    {
      label: '帮助',
      submenu: [
        { label: '打开项目主页', click: () => void shell.openExternal('https://github.com/wh131462/StillAlive') },
        ...(isMac ? [] : [{ label: '检查更新…', click: () => send('check-update') }]),
        ...(isMac ? [] : [{ role: 'about' as const }])
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
