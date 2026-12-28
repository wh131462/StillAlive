import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow, Rectangle } from 'electron';
import { screen } from 'electron';

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

export interface WindowStateOptions {
  minWidth?: number;
  minHeight?: number;
  defaultWidth?: number;
  defaultHeight?: number;
}

export const MIN_WINDOW_WIDTH = 1024;
export const MIN_WINDOW_HEIGHT = 720;
const DEFAULT_WINDOW_WIDTH = 1440;
const DEFAULT_WINDOW_HEIGHT = 900;

export function loadWindowState(stateFile: string, options: WindowStateOptions = {}): WindowState {
  const minWidth = options.minWidth ?? MIN_WINDOW_WIDTH;
  const minHeight = options.minHeight ?? MIN_WINDOW_HEIGHT;
  const defaultWidth = options.defaultWidth ?? DEFAULT_WINDOW_WIDTH;
  const defaultHeight = options.defaultHeight ?? DEFAULT_WINDOW_HEIGHT;
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<WindowState>;
    const width = typeof state.width === 'number' && Number.isFinite(state.width) ? Math.max(minWidth, Math.round(state.width)) : defaultWidth;
    const height = typeof state.height === 'number' && Number.isFinite(state.height) ? Math.max(minHeight, Math.round(state.height)) : defaultHeight;
    const result: WindowState = { width, height, maximized: Boolean(state.maximized) };
    if (typeof state.x === 'number' && typeof state.y === 'number' && Number.isFinite(state.x) && Number.isFinite(state.y)) {
      result.x = Math.round(state.x);
      result.y = Math.round(state.y);
    }
    return ensureVisible(result);
  } catch {
    return { width: defaultWidth, height: defaultHeight };
  }
}

function ensureVisible(state: WindowState): WindowState {
  if (state.x == null || state.y == null) return state;
  const displays = screen.getAllDisplays();
  const visible = displays.some((display) => intersects(state, display.workArea));
  if (visible) return state;
  const { x: _x, y: _y, ...withoutPosition } = state;
  return withoutPosition;
}

function intersects(state: WindowState, area: Rectangle): boolean {
  const x = state.x ?? 0;
  const y = state.y ?? 0;
  return x < area.x + area.width && x + state.width > area.x && y < area.y + area.height && y + state.height > area.y;
}

export function trackWindowState(window: BrowserWindow, stateFile: string, options: WindowStateOptions = {}): void {
  const minWidth = options.minWidth ?? MIN_WINDOW_WIDTH;
  const minHeight = options.minHeight ?? MIN_WINDOW_HEIGHT;
  let timer: NodeJS.Timeout | null = null;

  const save = () => {
    if (window.isDestroyed()) return;
    try {
      const bounds = window.getNormalBounds();
      const state: WindowState = {
        width: Math.max(minWidth, bounds.width),
        height: Math.max(minHeight, bounds.height),
        x: bounds.x,
        y: bounds.y,
        maximized: window.isMaximized()
      };
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    } catch {
      // 窗口状态丢失不应影响应用运行。
    }
  };

  const scheduleSave = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      save();
    }, 300);
  };

  window.on('resize', scheduleSave);
  window.on('move', scheduleSave);
  window.on('maximize', scheduleSave);
  window.on('unmaximize', scheduleSave);
  window.on('close', () => {
    if (timer) clearTimeout(timer);
    save();
  });
}
