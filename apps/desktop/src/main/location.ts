import { net } from 'electron';
import type { DesktopLocationResult } from '@still-alive/types';

interface LocationProvider {
  url: string;
  parse(payload: unknown): DesktopLocationResult | null;
}

function recordOf(payload: unknown): Record<string, unknown> | null {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null;
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value.trim() : '';
}

function resultOf(record: Record<string, unknown>, city: string, region: string, country: string, countryCode: string): DesktopLocationResult | null {
  const resolvedCity = city || region || country;
  if (!resolvedCity) return null;
  return {
    city: resolvedCity.slice(0, 40),
    region: region.slice(0, 60),
    country: country.slice(0, 60),
    countryCode: countryCode.toUpperCase().slice(0, 8)
  };
}

function parseIpWho(payload: unknown): DesktopLocationResult | null {
  const record = recordOf(payload);
  if (!record || record.success === false) return null;
  return resultOf(record, text(record, 'city'), text(record, 'region'), text(record, 'country'), text(record, 'country_code'));
}

function parseIpApiCo(payload: unknown): DesktopLocationResult | null {
  const record = recordOf(payload);
  if (!record || record.error === true) return null;
  return resultOf(record, text(record, 'city'), text(record, 'region'), text(record, 'country_name') || text(record, 'country'), text(record, 'country_code'));
}

function parseIpInfo(payload: unknown): DesktopLocationResult | null {
  const record = recordOf(payload);
  if (!record) return null;
  return resultOf(record, text(record, 'city'), text(record, 'region'), text(record, 'country'), text(record, 'country'));
}

// 桌面端没有 GPS，也没有系统级反向地理编码。用多个免 Key 的 IP 定位服务估算城市，
// 竞速取最先成功的结果；都失败时由渲染层回退到手动填写。
const PROVIDERS: LocationProvider[] = [
  { url: 'https://ipwho.is/?lang=zh-CN', parse: parseIpWho },
  { url: 'https://ipapi.co/json/', parse: parseIpApiCo },
  { url: 'https://ipinfo.io/json', parse: parseIpInfo }
];

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function locateByIp(): Promise<DesktopLocationResult> {
  const overrideUrl = process.env.STILL_ALIVE_DESKTOP_LOCATION_URL?.trim();
  const providers = overrideUrl ? [{ url: overrideUrl, parse: parseIpWho }] : PROVIDERS;
  const failures: string[] = [];
  const attempts = providers.map(async (provider) => {
    try {
      const response = await net.fetch(provider.url, {
        headers: { Accept: 'application/json', 'User-Agent': 'StillAlive-Desktop' },
        signal: AbortSignal.timeout(5_000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = provider.parse(await response.json());
      if (!result) throw new Error('定位服务未返回城市');
      return result;
    } catch (cause) {
      failures.push(`${provider.url}: ${errorMessage(cause)}`);
      throw cause;
    }
  });
  try {
    return await Promise.any(attempts);
  } catch {
    console.warn('[desktop:location] 网络定位服务不可用', failures);
    throw new Error('无法获取当前城市，请手动填写地点');
  }
}
