import { fetch as expoFetch } from 'expo/fetch';
import { AiRequestError } from './ai-types';

const DEFAULT_TIMEOUT_MS = 45_000;

/**
 * 对话按输出上限放大超时：固定 45s 会把开了深度思考、输出上限 4096+ 的长回答误判成超时。
 * 网络不通不会等到这里（fetch 自己会快速失败），所以这个上限只影响真正在出字的请求。
 */
export function chatTimeoutMs(maxOutputTokens: number): number {
  return Math.min(240_000, 60_000 + Math.max(0, maxOutputTokens) * 25);
}

export interface AiHttpRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
  providerLabel: string;
}

/** 只接受 https 地址；拒绝带账号密码、query 或 hash 的地址，避免把 Key 发到意外位置。 */
export function normalizeHttpsBaseUrl(value: string, label = '服务地址'): string {
  const trimmed = value.trim();
  if (!trimmed) throw new AiRequestError('invalid_config', `${label}不能为空`);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AiRequestError('invalid_config', `${label}格式不正确，需要完整的 https 地址`);
  }
  if (url.protocol !== 'https:') throw new AiRequestError('invalid_config', `${label}必须以 https:// 开头`);
  if (url.username || url.password) throw new AiRequestError('invalid_config', `${label}不能包含账号或密码`);
  if (url.search || url.hash) throw new AiRequestError('invalid_config', `${label}不能包含查询参数或锚点`);
  if (!url.hostname) throw new AiRequestError('invalid_config', `${label}缺少域名`);
  const path = url.pathname.replace(/\/+$/u, '');
  return `${url.origin}${path}`;
}

export async function requestAiJson<T>(request: AiHttpRequest): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const externalSignal = request.signal;
  const abortFromExternal = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', abortFromExternal);
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...request.headers };
    if (request.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await expoFetch(request.url, {
      method: request.method ?? 'GET',
      headers,
      redirect: 'manual',
      signal: controller.signal,
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new AiRequestError('invalid_config', '服务地址发生了重定向，请填写最终地址（不要填跳转链接）', response.status);
    }
    if (!response.ok) throw mapHttpError(response.status, request.providerLabel, await readErrorDetail(response));
    const text = await response.text();
    if (!text.trim()) throw new AiRequestError('provider_error', '服务商返回了空响应', response.status);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AiRequestError('provider_error', '服务商返回的内容不是有效 JSON', response.status);
    }
  } catch (cause) {
    // 用户主动停止时，fetch 可能先返回空响应；取消优先于任何服务商错误。
    if (externalSignal?.aborted) throw new AiRequestError('cancelled', '请求已取消');
    if (cause instanceof AiRequestError) throw cause;
    if (timedOut) throw new AiRequestError('timeout', '请求超时，请检查网络后重试');
    if (cause instanceof Error && cause.name === 'AbortError') throw new AiRequestError('cancelled', '请求已取消');
    throw new AiRequestError('network_failed', '网络不可用，AI 功能暂时无法使用');
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', abortFromExternal);
  }
}

const ERROR_DETAIL_MAX_CHARS = 300;

/** 各家错误体的字段名不统一；取到第一条可读文案就够定位问题了。 */
function extractErrorDetail(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const candidates: unknown[] = [
    record.message,
    record.msg,
    record.detail,
    record.error_description,
    typeof record.error === 'string' ? record.error : undefined,
    record.error && typeof record.error === 'object' ? (record.error as Record<string, unknown>).message : undefined,
    record.error && typeof record.error === 'object' ? (record.error as Record<string, unknown>).msg : undefined,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

/** 响应体只在出错时读一次，用来把服务商的原始说明带给用户；读不到就不影响错误分类。 */
async function readErrorDetail(response: { text(): Promise<string> }): Promise<string | null> {
  try {
    const text = (await response.text()).trim();
    if (!text) return null;
    let detail: string | null = null;
    try {
      detail = extractErrorDetail(JSON.parse(text) as unknown);
    } catch {
      detail = null;
    }
    const resolved = detail ?? text.replace(/\s+/gu, ' ');
    return resolved.slice(0, ERROR_DETAIL_MAX_CHARS);
  } catch {
    return null;
  }
}

export function mapHttpError(status: number, providerLabel: string, detail: string | null = null): AiRequestError {
  const suffix = detail ? `：${detail}` : '';
  if (status === 401 || status === 403) return new AiRequestError('auth_failed', `${providerLabel}的 API Key 未通过验证${suffix}`, status);
  if (status === 402) return new AiRequestError('insufficient_balance', `${providerLabel}账户余额不足，请充值后重试${suffix}`, status);
  if (status === 404) return new AiRequestError('model_missing', `${providerLabel}找不到该模型或接口${suffix}`, status);
  if (status === 429) return new AiRequestError('rate_limited', `${providerLabel}请求过于频繁，请稍后再试${suffix}`, status);
  if (status >= 500) return new AiRequestError('provider_error', `${providerLabel}暂时不可用，请稍后重试${suffix}`, status);
  return new AiRequestError('provider_error', `${providerLabel}返回了错误（HTTP ${status}）${suffix}`, status);
}

export function normalizeError(cause: unknown): AiRequestError {
  if (cause instanceof AiRequestError) return cause;
  if (cause instanceof Error && cause.name === 'AbortError') return new AiRequestError('cancelled', '请求已取消');
  return new AiRequestError('unknown', cause instanceof Error && cause.message ? cause.message : 'AI 请求失败');
}
