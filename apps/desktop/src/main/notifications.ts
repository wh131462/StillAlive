import crypto from 'node:crypto';
import { BrowserWindow, Notification } from 'electron';
import type { DesktopNotificationInput, DesktopNotificationPermission, DesktopScheduledNotification } from '@still-alive/types';
import { CHANNELS } from '../shared/channels';

interface ScheduledEntry extends DesktopScheduledNotification {
  timer: NodeJS.Timeout | null;
}

const MAX_TIMER_DELAY = 2_147_000_000;

/**
 * 桌面端本地通知调度。应用运行期间由主进程计时，到点通过系统通知中心展示。
 * 应用退出后不保留计时器；下次启动时由现有的提醒同步逻辑重新安排。
 */
export class NotificationService {
  private readonly entries = new Map<string, ScheduledEntry>();
  private lastResponse: { data: Record<string, unknown> } | null = null;

  getPermission(): DesktopNotificationPermission {
    return Notification.isSupported() ? 'granted' : 'denied';
  }

  requestPermission(): DesktopNotificationPermission {
    return this.getPermission();
  }

  schedule(input: DesktopNotificationInput): string {
    if (!Notification.isSupported()) throw new Error('当前系统不支持桌面通知');
    if (!input.title.trim() && !input.body.trim()) throw new Error('通知内容不能为空');
    if (!Number.isFinite(input.triggerAt)) throw new Error('通知时间无效');
    const identifier = `desktop-${crypto.randomUUID()}`;
    const entry: ScheduledEntry = {
      identifier,
      title: input.title,
      body: input.body,
      triggerAt: input.triggerAt,
      timer: null
    };
    if (input.data !== undefined) entry.data = input.data;
    this.entries.set(identifier, entry);
    this.arm(entry);
    return identifier;
  }

  cancel(identifier: string): void {
    const entry = this.entries.get(identifier);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    this.entries.delete(identifier);
  }

  list(): DesktopScheduledNotification[] {
    return [...this.entries.values()].map((entry) => {
      const result: DesktopScheduledNotification = {
        identifier: entry.identifier,
        title: entry.title,
        body: entry.body,
        triggerAt: entry.triggerAt
      };
      if (entry.data !== undefined) result.data = entry.data;
      return result;
    });
  }

  getLastResponse(): { data: Record<string, unknown> } | null {
    return this.lastResponse;
  }

  closeAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.entries.clear();
  }

  private arm(entry: ScheduledEntry): void {
    const delay = entry.triggerAt - Date.now();
    if (delay > MAX_TIMER_DELAY) {
      entry.timer = setTimeout(() => this.arm(entry), MAX_TIMER_DELAY);
      entry.timer.unref?.();
      return;
    }
    entry.timer = setTimeout(() => this.fire(entry), Math.max(0, delay));
  }

  private fire(entry: ScheduledEntry): void {
    this.entries.delete(entry.identifier);
    if (!Notification.isSupported()) return;
    const notification = new Notification({ title: entry.title, body: entry.body });
    notification.on('click', () => {
      this.lastResponse = { data: entry.data ?? {} };
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(CHANNELS.notificationResponse, this.lastResponse);
      }
    });
    notification.show();
  }
}
