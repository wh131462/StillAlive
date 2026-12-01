import type { AiMessage } from '../../../infrastructure/ai/ai-types';
import { estimateTokens } from './knowledge-types';

/** 摘要本身最多占多少 token；同时用作压缩请求的输出上限。 */
export const SUMMARY_MAX_TOKENS = 600;

/** 摘要正文的字符上限：按中文 0.88 token/字换算，和 estimateTokens 一致。 */
const SUMMARY_MAX_CHARS = Math.round(SUMMARY_MAX_TOKENS / 0.88);

/** 一次压缩至少要丢掉这么多 token 才值得多跑一次模型。 */
const MIN_COMPACT_TOKENS = 1200;

/** 一次压缩最多处理几段，避免首次压缩在长会话里跑太久。 */
const MAX_COMPACT_STEPS = 6;

const SUMMARY_SYSTEM_PROMPT = [
  '你在压缩一段对话的历史。压缩后原文会被丢掉，摘要要能替代原文继续支撑后面的问答。',
  '只保留以后还会用到的内容：用户问过什么、得到的结论、出现的人和日期、给出的数字、用户的偏好和限制。',
  '删掉寒暄、重复和已被推翻的说法；不要添加原文里没有的内容。',
  '用简体中文，200 字以内，只输出摘要正文。',
].join('\n');

export interface CompactionEntry {
  id: string;
  message: AiMessage;
}

export interface CompactionStep {
  /** 这一段要送给模型的对话。 */
  messages: AiMessage[];
  /** 这一段覆盖到的最后一条消息 id，压缩成功后作为新的边界。 */
  throughId: string;
}

export interface CompactionPlan {
  /** 按时间顺序逐段摘要，前一段的摘要作为后一段的输入。 */
  steps: CompactionStep[];
  /** 本次会压缩掉的总 token。 */
  tokens: number;
}

/**
 * 把「装不进预算、即将被丢掉」的旧消息切成若干段。
 * 只有真的丢了足够多内容才返回计划：压缩本身也是一次模型请求，不值得为几条消息跑。
 */
export function planCompaction(input: { dropped: readonly CompactionEntry[]; historyTokens: number }): CompactionPlan | null {
  if (input.dropped.length < 2) return null;
  const stepBudget = Math.max(1500, Math.min(4000, Math.round(input.historyTokens * 0.3)));
  const steps: CompactionStep[] = [];
  let current: AiMessage[] = [];
  let currentTokens = 0;
  let currentLastId = '';
  let tokens = 0;
  for (const entry of input.dropped) {
    if (steps.length >= MAX_COMPACT_STEPS) break;
    const cost = estimateTokens(entry.message.content) + 4;
    if (current.length && currentTokens + cost > stepBudget) {
      steps.push({ messages: current, throughId: currentLastId });
      current = [];
      currentTokens = 0;
    }
    current.push(entry.message);
    currentTokens += cost;
    tokens += cost;
    currentLastId = entry.id;
  }
  if (current.length && steps.length < MAX_COMPACT_STEPS) {
    steps.push({ messages: current, throughId: currentLastId });
  }
  const minimum = Math.max(MIN_COMPACT_TOKENS, Math.round(input.historyTokens * 0.15));
  if (!steps.length || tokens < minimum) return null;
  return { steps, tokens };
}

/** 压缩请求：已有摘要 + 新增对话，要求合并成一段新摘要。 */
export function buildCompactionMessages(input: { previousSummary: string | null; messages: readonly AiMessage[] }): AiMessage[] {
  const blocks: string[] = [];
  if (input.previousSummary) blocks.push(`已有摘要：\n${input.previousSummary}`);
  blocks.push(`新增对话：\n${input.messages.map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content}`).join('\n\n')}`);
  return [
    { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
    { role: 'user', content: `${blocks.join('\n\n')}\n\n把已有摘要和新增对话合并成一段新摘要，要求同上。` },
  ];
}

/** 清洗模型返回的摘要；太短或为空视为压缩失败，保持原样继续。 */
export function normalizeSummary(text: string): string | null {
  const cleaned = text.replace(/```[\s\S]*?```/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (cleaned.length < 8) return null;
  return cleaned.length > SUMMARY_MAX_CHARS ? `${cleaned.slice(0, SUMMARY_MAX_CHARS)}…` : cleaned;
}

/** 历史里代表已压缩内容的系统消息，放在最前面。 */
export function summaryHistoryMessage(summary: string): AiMessage {
  return { role: 'system', content: `（更早的对话已经压缩成摘要，供你继续回答时参考）\n${summary}` };
}
