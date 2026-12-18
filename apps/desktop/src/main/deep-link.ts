import { APP_ORIGIN } from './paths';

export const DEEP_LINK_SCHEME = 'stillalive';
export const PROFILE_COLLECTION_IMPORT_PATH = '/profile-collection/import';

/**
 * 只接受门户生成的资料收集回信链接，避免外部网页借自定义协议跳到任意页面。
 * 返回渲染层路由所需的 pathname + search。
 */
export function parseDeepLink(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  const pathname = url.hostname ? `/${url.hostname}${url.pathname}` : url.pathname;
  if (pathname !== PROFILE_COLLECTION_IMPORT_PATH) return null;
  const response = url.searchParams.get('response');
  if (!response) return null;
  return `${pathname}?${new URLSearchParams({ response }).toString()}`;
}

export function findDeepLinkArgument(argv: readonly string[]): string | null {
  return argv.find((value) => value.startsWith(`${DEEP_LINK_SCHEME}:`)) ?? null;
}

export function deepLinkUrl(rawUrl: string, origin = APP_ORIGIN): string | null {
  const route = parseDeepLink(rawUrl);
  if (!route) return null;
  return new URL(route, origin.endsWith('/') ? origin : `${origin}/`).toString();
}
