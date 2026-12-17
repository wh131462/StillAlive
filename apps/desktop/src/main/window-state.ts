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

export const MIN_WINDOW_WIDTH = 1024;
export const MIN_WINDOW_HEIGHT = 720;
const DEFAULT_WINDOW_WIDTH = 1440;
const DEFAULT_WINDOW_HEIGHT = 900;

export function loadWindowState(stateFile: string): WindowState {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<WindowState>;
    const width = typeof state.width === 'number' && Number.isFinite(state.width) ? Math.max(MIN_WINDOW_WIDTH, Math.round(state.width)) : DEFAULT_WINDOW_WIDTH;
    const height = typeof state.height === 'number' && Number.isFinite(state.height) ? Math.max(MIN_WINDOW_HEIGHT, Math.round(state.height)) : DEFAULT_WINDOW_HEIGHT;
    const result: WindowState = { width, height, maximized: Boolean(state.maximized) };
    if (typeof state.x === 'number' && typeof state.y === 'number' && Number.isFinite(state.x) && Number.isFinite(state.y)) {
      result.x = Math.round(state.x);
      result.y = Math.round(state.y);
    }
    return ensureVisible(result);
  } catch {
    return { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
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

export function trackWindowState(window: BrowserWindow, stateFile: string): void {
  let timer: NodeJS.Timeout | null = null;

  const save = () => {
    if (window.isDestroyed()) return;
    try {
      const bounds = window.getNormalBounds();
      const state: WindowState = {
        width: Math.max(MIN_WINDOW_WIDTH, bounds.width),
        height: Math.max(MIN_WINDOW_HEIGHT, bounds.height),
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
