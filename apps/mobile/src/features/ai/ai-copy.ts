import type { AiBalance, AiContextTier, AiProviderProfile, AiReasoningEffort, AiUsageRecord } from '../../infrastructure/ai/ai-types';
import { AI_CONTEXT_TIERS, AI_REASONING_EFFORTS } from '../../infrastructure/ai/ai-types';
import { isAiRequestError } from '../../infrastructure/ai/ai-types';
import { providerKindLabel } from '../../infrastructure/ai/ai-adapters';

export function aiErrorMessage(cause: unknown): string {
  if (isAiRequestError(cause)) return cause.message;
  if (cause instanceof Error && cause.message) return cause.message;
  return 'AI 请求失败，请稍后重试';
}

/** OpenAI 系返回 length，Anthropic 返回 max_tokens；两者都表示输出被上限截断。 */
export function isOutputTruncated(finishReason: string | null): boolean {
  return finishReason === 'length' || finishReason === 'max_tokens';
}

export function providerStatusText(profile: AiProviderProfile): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (!profile.lastProbeAt) return { text: '尚未检测', tone: 'muted' };
  if (profile.lastProbeStatus === 'ok') {
    return { text: profile.lastProbeLatencyMs ? `已连接（${profile.lastProbeLatencyMs}ms）` : '已连接', tone: 'ok' };
  }
  if (profile.lastProbeStatus === 'auth_failed') return { text: 'Key 未通过验证', tone: 'warn' };
  if (profile.lastProbeStatus === 'network_failed') return { text: '网络不可达', tone: 'warn' };
  if (profile.lastProbeStatus === 'unsupported') return { text: '地址不兼容', tone: 'warn' };
  return { text: profile.lastProbeMessage || '检测失败', tone: 'warn' };
}

export const AI_REASONING_EFFORT_LABELS: Record<AiReasoningEffort, string> = { off: '关闭', minimal: '极低', low: '低', medium: '中', high: '高', max: '最高' };

export const AI_REASONING_EFFORT_HINTS: Record<AiReasoningEffort, string> = {
  off: '不发送推理强度，保持默认行为',
  minimal: '最少推理，响应最快',
  low: '偏快，适合简单问题',
  medium: '速度和深度平衡',
  high: '更深入，耗时更长',
  max: '尽量深入，耗时和用量最高',
};

export const AI_REASONING_EFFORT_OPTIONS = AI_REASONING_EFFORTS.map((value) => ({ value, label: AI_REASONING_EFFORT_LABELS[value] }));

export const AI_CONTEXT_TIER_LABELS: Record<AiContextTier, string> = { auto: '自动', small: '小', medium: '中', large: '大', xlarge: '1M' };

export const AI_CONTEXT_TIER_OPTIONS = AI_CONTEXT_TIERS.map((value) => ({ value, label: AI_CONTEXT_TIER_LABELS[value] }));

export function providerMetaParts(profile: AiProviderProfile): { kindLabel: string; modelLabel: string; effortLabel: string | null; keyHint: string | null } {
  return {
    kindLabel: providerKindLabel(profile.kind),
    modelLabel: profile.modelId.trim() || '未选择模型',
    effortLabel: profile.kind !== 'anthropic' && profile.reasoningEffort !== 'off' ? `推理${AI_REASONING_EFFORT_LABELS[profile.reasoningEffort]}` : null,
    keyHint: profile.keyHint || null,
  };
}

export function providerSubtitle(profile: AiProviderProfile): string {
  const parts = providerMetaParts(profile);
  return [parts.kindLabel, parts.modelLabel, parts.effortLabel, parts.keyHint].filter(Boolean).join(' / ');
}

export function formatRelativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return '—';
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '—';
  const diff = Math.max(0, now - time);
  const minute = 60_000;
  if (diff < minute) return '刚刚';
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`;
  if (diff < 30 * 24 * 60 * minute) return `${Math.floor(diff / (24 * 60 * minute))} 天前`;
  return iso.slice(0, 10).replaceAll('-', '.');
}

export function formatTokens(value: number | null): string {
  if (value === null) return '—';
  if (value < 1_000) return String(value);
  if (value < 1_000_000) return `${Number((value / 1_000).toFixed(1))}k`;
  return `${Number((value / 1_000_000).toFixed(2))}M`;
}

export function formatBalance(balance: AiBalance): string {
  const symbol = balance.currency === 'CNY' ? '¥' : '$';
  return [
    `可用：${symbol}${balance.total}`,
    `赠送：${symbol}${balance.granted}`,
    `充值：${symbol}${balance.toppedUp}`,
    balance.available ? '状态：可用' : '状态：余额不足',
  ].join('\n');
}

export function usageErrorLabel(code: AiUsageRecord['errorCode']): string {
  if (!code) return '';
  const labels: Record<NonNullable<AiUsageRecord['errorCode']>, string> = {
    auth_failed: '鉴权失败',
    insufficient_balance: '余额不足',
    model_missing: '模型不存在',
    rate_limited: '请求过频',
    provider_error: '服务商异常',
    timeout: '超时',
    cancelled: '已取消',
    network_failed: '网络不可用',
    invalid_config: '配置问题',
    unsupported: '不支持',
    unknown: '未知错误',
  };
  return labels[code];
}

export interface AiUsageSummary {
  requests: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export function summarizeUsage(records: AiUsageRecord[]): AiUsageSummary {
  const summary: AiUsageSummary = { requests: records.length, succeeded: 0, failed: 0, cancelled: 0, inputTokens: 0, outputTokens: 0, durationMs: 0 };
  for (const record of records) {
    if (record.status === 'success') summary.succeeded += 1;
    else if (record.status === 'cancelled') summary.cancelled += 1;
    else summary.failed += 1;
    summary.inputTokens += record.inputTokens ?? 0;
    summary.outputTokens += record.outputTokens ?? 0;
    summary.durationMs += record.durationMs;
  }
  return summary;
}

export function groupUsage(records: AiUsageRecord[]): Array<{ key: string; label: string; summary: AiUsageSummary }> {
  const groups = new Map<string, AiUsageRecord[]>();
  for (const record of records) {
    const key = `${record.providerId}:${record.modelId}`;
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([key, list]) => ({
    key,
    label: list[0]?.modelId?.trim() || '未命名模型',
    summary: summarizeUsage(list),
  }));
}
