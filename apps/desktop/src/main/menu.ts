import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import type { DesktopMenuPageCommand } from '@still-alive/types';
import { CHANNELS } from '../shared/channels';

export type DesktopMenuAction =
  | 'new-post'
  | 'open-search'
  | 'toggle-sidebar'
  | 'open-settings'
  | 'backup-import'
  | 'backup-export'
  | 'check-update'
  | 'go-space'
  | 'go-time'
  | 'go-people'
  | 'go-data'
  | 'go-ai'
  | 'go-albums'
  | 'go-music'
  | 'go-bookshelf'
  | 'go-ledger'
  | 'go-vault'
  | 'go-lan-sync'
  | `page-command:${string}`;

export function installApplicationMenu(window: BrowserWindow, pageCommands: readonly DesktopMenuPageCommand[] = []): void {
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
    ...(pageCommands.length > 0 ? [{
      label: '页面操作',
      submenu: pageCommands.map((command) => ({
        label: command.label,
        click: () => send(`page-command:${command.id}`)
      }))
    } as MenuItemConstructorOptions] : []),
    {
      label: '前往',
      submenu: [
        { label: '空间', accelerator: 'CmdOrCtrl+1', click: () => send('go-space') },
        { label: '日历', accelerator: 'CmdOrCtrl+2', click: () => send('go-time') },
        { label: '人物', accelerator: 'CmdOrCtrl+3', click: () => send('go-people') },
        { label: '对话', accelerator: 'CmdOrCtrl+4', click: () => send('go-ai') },
        { type: 'separator' },
        { label: '相册', accelerator: 'CmdOrCtrl+5', click: () => send('go-albums') },
        { label: '音乐', accelerator: 'CmdOrCtrl+6', click: () => send('go-music') },
        { label: '书架', accelerator: 'CmdOrCtrl+7', click: () => send('go-bookshelf') },
        { label: '账本', accelerator: 'CmdOrCtrl+8', click: () => send('go-ledger') },
        { label: '密码', accelerator: 'CmdOrCtrl+9', click: () => send('go-vault') },
        { label: '互联', click: () => send('go-lan-sync') },
        { type: 'separator' },
        { label: '我的', accelerator: 'CmdOrCtrl+0', click: () => send('go-data') }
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
