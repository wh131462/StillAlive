import type { AiContextTier } from '../../../infrastructure/ai/ai-types';

export type ResolvedAiContextTier = Exclude<AiContextTier, 'auto'>;

export interface AiContextBudget {
  /** 进入 <records> 的检索正文 token 预算。 */
  recordTokens: number;
  /** 最多带入多少条检索结果。 */
  recordLimit: number;
  /** 「问问这条记录」时置顶正文的字符上限。 */
  pinnedChars: number;
  /** 输出 token 相对任务基础额度的系数。 */
  outputScale: number;
  /** 输出 token 的硬顶；开了深度思考时直接取这个值。 */
  outputCeiling: number;
}

/**
 * 档位是我们自己的预算选择，不是对厂商上下文的声明：厂商数字会变，写死就会变成负债。
 * 小档保持历史行为（5200 / 8 / 1500），中大档只放大检索与输出额度。
 */
const BUDGETS: Record<ResolvedAiContextTier, AiContextBudget> = {
  small: { recordTokens: 5200, recordLimit: 8, pinnedChars: 1500, outputScale: 1, outputCeiling: 1600 },
  medium: { recordTokens: 16000, recordLimit: 14, pinnedChars: 5000, outputScale: 1.5, outputCeiling: 3000 },
  large: { recordTokens: 32000, recordLimit: 24, pinnedChars: 12000, outputScale: 2, outputCeiling: 4096 },
};

/** 只按模型名前缀做保守判断：认不出来一律小档，避免对未知端点发超长请求。 */
const LARGE_PREFIXES = ['gpt-5', 'gpt-4.1', 'gpt-4o', 'o1', 'o3', 'o4', 'claude', 'gemini', 'grok', 'kimi', 'moonshot', 'glm', 'qwen-max', 'qwen-plus', 'llama-3', 'llama-4', 'mistral-large', 'yi-large'];
const MEDIUM_PREFIXES = ['deepseek', 'qwen', 'yi', 'doubao', 'ernie', 'hunyuan', 'gpt-4', 'mistral'];

export function resolveContextTier(input: { modelId: string; tier: AiContextTier }): ResolvedAiContextTier {
  if (input.tier !== 'auto') return input.tier;
  const model = input.modelId.trim().toLowerCase();
  if (!model) return 'small';
  if (LARGE_PREFIXES.some((prefix) => model.startsWith(prefix))) return 'large';
  if (MEDIUM_PREFIXES.some((prefix) => model.startsWith(prefix))) return 'medium';
  return 'small';
}

export function resolveContextBudget(input: { modelId: string; tier: AiContextTier }): AiContextBudget {
  return BUDGETS[resolveContextTier(input)];
}

/**
 * 输出上限 = 任务基础额度 × 档位系数。
 * 开了深度思考时直接给到档位硬顶：CoT 计入输出额度，额度太小会让正文为空。
 */
export function resolveMaxOutputTokens(base: number, budget: AiContextBudget, reasoning: boolean): number {
  if (reasoning) return budget.outputCeiling;
  return Math.min(budget.outputCeiling, Math.round(base * budget.outputScale));
}
