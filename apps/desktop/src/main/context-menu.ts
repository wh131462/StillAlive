import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';

/**
 * 可编辑区域的右键菜单。粘贴不读 editFlags.canPaste：剪贴板里只有图片/文件时，
 * Chromium 仍允许触发 paste 事件，由渲染层按媒体/文件载荷处理。
 */
export function editableContextMenuTemplate(flags: ContextMenuParams['editFlags']): MenuItemConstructorOptions[] {
  return [
    { role: 'cut', enabled: flags.canCut },
    { role: 'copy', enabled: flags.canCopy },
    { role: 'paste', enabled: true },
    { role: 'delete', enabled: flags.canDelete },
    { type: 'separator' },
    { role: 'selectAll', enabled: true }
  ];
}

export function installEditableContextMenu(window: BrowserWindow): void {
  window.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    Menu.buildFromTemplate(editableContextMenuTemplate(params.editFlags)).popup({ window });
  });
}
