import type { AiContextTier, AiMessage, AiProviderProfile } from '../../../infrastructure/ai/ai-types';
import { findAiModelOption } from '../../../infrastructure/ai/ai-model-catalog';
import { estimateTokens } from './knowledge-types';

export type ResolvedAiContextTier = Exclude<AiContextTier, 'auto'>;

export interface AiContextBudget {
  /** 本档一次请求的输入预算：记录 + 历史 + 记忆 + 置顶正文。 */
  inputTokens: number;
  /** 进入 <records> 的检索正文 token 预算。 */
  recordTokens: number;
  /** 最多带入多少条检索结果。 */
  recordLimit: number;
  /** 对话历史可用的 token 预算。 */
  historyTokens: number;
  /** 核心记忆与召回记忆共用的 token 预算。 */
  memoryTokens: number;
  /** 「问问这条记录」时置顶正文的字符上限。 */
  pinnedChars: number;
  /** 输出 token 相对任务基础额度的系数。 */
  outputScale: number;
  /** 输出 token 的硬顶；开了深度思考时直接取这个值。 */
  outputCeiling: number;
}

/** 置顶正文按字符算，中文约 0.88 token/字，与 estimateTokens 的估算保持一致。 */
const PINNED_TOKEN_PER_CHAR = 0.88;

/** 核心记忆占记忆预算的比例，其余留给召回。 */
export const CORE_MEMORY_SHARE = 0.7;

/**
 * 档位是我们自己的预算选择，不是对厂商上下文的声明：厂商数字会变，写死就会变成负债。
 * 小档保持历史行为（5200 / 8 / 1500），中大档只放大检索与输出额度。
 * 1M 档只在用户明确选了它、或服务商确实声明了大窗口时才生效：
 * 检索只适当放大（长上下文里多塞块反而增加干扰项），额度主要给历史与置顶正文。
 */
const BUDGETS: Record<ResolvedAiContextTier, Omit<AiContextBudget, 'inputTokens'>> = {
  small: { recordTokens: 5200, recordLimit: 8, historyTokens: 2400, memoryTokens: 1400, pinnedChars: 1500, outputScale: 1, outputCeiling: 1600 },
  medium: { recordTokens: 16000, recordLimit: 14, historyTokens: 5600, memoryTokens: 2400, pinnedChars: 5000, outputScale: 1.5, outputCeiling: 3000 },
  large: { recordTokens: 32000, recordLimit: 24, historyTokens: 11000, memoryTokens: 4800, pinnedChars: 12000, outputScale: 2, outputCeiling: 4096 },
  xlarge: { recordTokens: 48000, recordLimit: 32, historyTokens: 36000, memoryTokens: 8000, pinnedChars: 40000, outputScale: 2.5, outputCeiling: 8192 },
};

/** 只按模型名前缀做保守判断：认不出来一律小档，避免对未知端点发超长请求。 */
const LARGE_PREFIXES = ['gpt-5', 'gpt-4.1', 'gpt-4o', 'o1', 'o3', 'o4', 'claude', 'gemini', 'grok', 'kimi', 'moonshot', 'glm', 'qwen-max', 'qwen-plus', 'llama-3', 'llama-4', 'mistral-large', 'yi-large'];
const MEDIUM_PREFIXES = ['deepseek', 'qwen', 'yi', 'doubao', 'ernie', 'hunyuan', 'gpt-4', 'mistral'];

/** 服务商声明的窗口按经验分档；只有真的声明了大窗口才升到 1M 档。 */
const WINDOW_TIERS: ReadonlyArray<{ min: number; tier: ResolvedAiContextTier }> = [
  { min: 500_000, tier: 'xlarge' },
  { min: 150_000, tier: 'large' },
  { min: 50_000, tier: 'medium' },
];

export interface ContextBudgetInput {
  modelId: string;
  tier: AiContextTier;
  /** 服务商 /models 声明的窗口；没有声明时 undefined。 */
  contextWindow?: number | undefined;
}

function tierForWindow(contextWindow: number): ResolvedAiContextTier {
  return WINDOW_TIERS.find((entry) => contextWindow >= entry.min)?.tier ?? 'small';
}

export function resolveContextTier(input: ContextBudgetInput): ResolvedAiContextTier {
  if (input.tier !== 'auto') return input.tier;
  const contextWindow = input.contextWindow;
  if (contextWindow !== undefined && Number.isFinite(contextWindow) && contextWindow > 0) return tierForWindow(contextWindow);
  const model = input.modelId.trim().toLowerCase();
  if (!model) return 'small';
  if (LARGE_PREFIXES.some((prefix) => model.startsWith(prefix))) return 'large';
  if (MEDIUM_PREFIXES.some((prefix) => model.startsWith(prefix))) return 'medium';
  return 'small';
}

export function resolveContextBudget(input: ContextBudgetInput): AiContextBudget {
  const budget = BUDGETS[resolveContextTier(input)];
  return {
    ...budget,
    inputTokens: budget.recordTokens + budget.historyTokens + budget.memoryTokens + Math.round(budget.pinnedChars * PINNED_TOKEN_PER_CHAR),
  };
}

/** 从服务商配置直接取预算：声明过窗口的模型按窗口分档，没声明才退回模型名。 */
export function profileContextBudget(
  profile: Pick<AiProviderProfile, 'modelId' | 'contextTier' | 'modelsJson'> | null | undefined,
): AiContextBudget {
  if (!profile) return resolveContextBudget({ modelId: '', tier: 'auto' });
  const declared = findAiModelOption(profile.modelsJson, profile.modelId);
  return resolveContextBudget({
    modelId: profile.modelId,
    tier: profile.contextTier,
    ...(declared?.contextWindow === undefined ? {} : { contextWindow: declared.contextWindow }),
  });
}

/** 服务商为当前模型声明过的最大输出 token；没声明时为 undefined。 */
export function profileDeclaredOutputTokens(
  profile: Pick<AiProviderProfile, 'modelId' | 'modelsJson'> | null | undefined,
): number | undefined {
  if (!profile) return undefined;
  return findAiModelOption(profile.modelsJson, profile.modelId)?.maxOutputTokens;
}

/** 从最新一条往前按预算装历史，超出预算的旧消息直接丢掉。 */
export function packHistory(messages: readonly AiMessage[], tokenBudget: number): AiMessage[] {
  if (!messages.length || tokenBudget <= 0) return [];
  const packed: AiMessage[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    // 每条消息还有角色与分隔开销，按 4 token 记，避免预算刚好卡满。
    const cost = estimateTokens(message.content) + 4;
    if (used + cost > tokenBudget) break;
    packed.unshift(message);
    used += cost;
  }
  return packed;
}

/** 输出上限取「档位算出的值」与「服务商声明」的较小值，避免被端点拒绝。 */
export function clampOutputTokens(requested: number | undefined, declared: number | undefined): number | undefined {
  if (requested === undefined) return undefined;
  if (declared === undefined) return requested;
  return Math.min(requested, declared);
}

/**
 * 输出上限 = 任务基础额度 × 档位系数。
 * 开了深度思考时直接给到档位硬顶：CoT 计入输出额度，额度太小会让正文为空。
 */
export function resolveMaxOutputTokens(base: number, budget: AiContextBudget, reasoning: boolean): number {
  if (reasoning) return budget.outputCeiling;
  return Math.min(budget.outputCeiling, Math.round(base * budget.outputScale));
}
