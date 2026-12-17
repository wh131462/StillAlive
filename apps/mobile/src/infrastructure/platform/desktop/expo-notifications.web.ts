import type { DesktopNotificationInput, DesktopNotificationPermission } from '@still-alive/types';
import { requireDesktopBridge } from './desktop-bridge';

export const AndroidImportance = { DEFAULT: 3, HIGH: 4, LOW: 2, MIN: 1, NONE: 0, UNSPECIFIED: 5 } as const;

export const SchedulableTriggerInputTypes = {
  DATE: 'date',
  CALENDAR: 'calendar',
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
  TIME_INTERVAL: 'timeInterval'
} as const;

export const IosAuthorizationStatus = {
  NOT_DETERMINED: 0,
  DENIED: 1,
  AUTHORIZED: 2,
  PROVISIONAL: 3,
  EPHEMERAL: 4
} as const;

function toPermissionStatus(permission: DesktopNotificationPermission) {
  return {
    status: permission,
    granted: permission === 'granted',
    canAskAgain: permission !== 'denied',
    expires: 'never' as const,
    ios: {
      status: permission === 'granted'
        ? IosAuthorizationStatus.AUTHORIZED
        : permission === 'denied'
          ? IosAuthorizationStatus.DENIED
          : IosAuthorizationStatus.NOT_DETERMINED
    }
  };
}

function responseFor(data: Record<string, unknown>) {
  return {
    notification: {
      request: {
        identifier: 'desktop',
        content: { title: '', body: '', data }
      }
    },
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT'
  };
}

export async function getPermissionsAsync() {
  return toPermissionStatus(await requireDesktopBridge().notifications.getPermission());
}

export async function requestPermissionsAsync(_options?: unknown) {
  return toPermissionStatus(await requireDesktopBridge().notifications.requestPermission());
}

export function setNotificationHandler(_handler: unknown): void {}

export async function setNotificationChannelAsync(_channelId: string, _channel?: unknown): Promise<void> {}

export async function scheduleNotificationAsync(request: {
  content?: { title?: string; body?: string; data?: Record<string, unknown> };
  trigger?: { date?: Date | number | string } | null;
}): Promise<string> {
  const trigger = request?.trigger ?? undefined;
  const triggerDate = trigger?.date;
  const triggerAt = triggerDate instanceof Date
    ? triggerDate.getTime()
    : typeof triggerDate === 'number'
      ? triggerDate
      : typeof triggerDate === 'string'
        ? Date.parse(triggerDate)
        : Number.NaN;
  if (!Number.isFinite(triggerAt)) throw new Error('桌面端只支持指定时间的本地通知');
  const input: DesktopNotificationInput = {
    title: request?.content?.title ?? '',
    body: request?.content?.body ?? '',
    triggerAt
  };
  if (request?.content?.data && typeof request.content.data === 'object') input.data = request.content.data;
  return requireDesktopBridge().notifications.schedule(input);
}

export async function cancelScheduledNotificationAsync(identifier: string): Promise<void> {
  await requireDesktopBridge().notifications.cancel(identifier);
}

export async function getAllScheduledNotificationsAsync() {
  return (await requireDesktopBridge().notifications.list()).map((item) => ({
    identifier: item.identifier,
    content: { title: item.title, body: item.body, data: item.data ?? {} },
    trigger: { type: SchedulableTriggerInputTypes.DATE, date: item.triggerAt }
  }));
}

export function getLastNotificationResponse() {
  const last = requireDesktopBridge().notifications.getLastResponse();
  return last ? responseFor(last.data) : null;
}

export function addNotificationResponseReceivedListener(listener: (response: unknown) => void) {
  const off = requireDesktopBridge().notifications.onResponse((data) => listener(responseFor(data)));
  return { remove: off };
}
