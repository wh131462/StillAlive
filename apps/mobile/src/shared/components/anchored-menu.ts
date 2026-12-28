import { spacing } from '@still-alive/tokens';

export interface AnchoredMenuPosition {
  right: number;
  top: number;
}

interface WindowRect {
  x: number;
  y: number;
  width: number;
}

/**
 * 锚定菜单是相对菜单容器绝对定位的，而 measureInWindow 返回窗口坐标。
 * 必须先减去容器偏移，否则在桌面壳等有顶部栏/侧栏的布局里菜单会整体错位。
 */
export function anchoredMenuPosition(
  anchor: WindowRect & { height: number },
  container: WindowRect
): AnchoredMenuPosition {
  return {
    right: Math.max(spacing.md, container.width - (anchor.x - container.x) - anchor.width),
    top: anchor.y - container.y + anchor.height + 4
  };
}
