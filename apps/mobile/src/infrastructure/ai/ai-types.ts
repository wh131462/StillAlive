export type AiProviderKind = 'openai-compatible' | 'anthropic' | 'deepseek';

export const AI_REASONING_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'max'] as const;

export type AiReasoningEffort = (typeof AI_REASONING_EFFORTS)[number];

export function parseAiReasoningEffort(value: unknown): AiReasoningEffort {
  return typeof value === 'string' && (AI_REASONING_EFFORTS as readonly string[]).includes(value) ? value as AiReasoningEffort : 'off';
}

export const AI_CONTEXT_TIERS = ['auto', 'small', 'medium', 'large', 'xlarge'] as const;

/** 上下文档位：auto 按模型名判断，其余为手动覆盖。 */
export type AiContextTier = (typeof AI_CONTEXT_TIERS)[number];

export function parseAiContextTier(value: unknown): AiContextTier {
  return typeof value === 'string' && (AI_CONTEXT_TIERS as readonly string[]).includes(value) ? value as AiContextTier : 'auto';
}

export type AiProviderProbeStatus = 'ok' | 'auth_failed' | 'network_failed' | 'model_missing' | 'unsupported' | 'unknown';

export type AiErrorCode =
  | 'auth_failed'
  | 'insufficient_balance'
  | 'model_missing'
  | 'rate_limited'
  | 'provider_error'
  | 'timeout'
  | 'cancelled'
  | 'network_failed'
  | 'invalid_config'
  | 'unsupported'
  | 'unknown';

export interface AiProviderProfile {
  id: string;
  label: string;
  kind: AiProviderKind;
  baseUrl: string;
  modelId: string;
  /** 供应商默认推理强度；off 表示不发送 reasoning_effort。 */
  reasoningEffort: AiReasoningEffort;
  /** 上下文预算档位；auto 表示按模型名自动判断。 */
  contextTier: AiContextTier;
  keyHint: string;
  supportsStream: boolean;
  supportsBalance: boolean;
  enabled: boolean;
  isDefault: boolean;
  lastProbeAt: string | null;
  lastProbeStatus: AiProviderProbeStatus | null;
  lastProbeLatencyMs: number | null;
  lastProbeMessage: string | null;
  modelsJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiModelOption {
  id: string;
  label: string;
  /** 服务商 /models 声明的上下文窗口（token）；没有声明就不猜。 */
  contextWindow?: number;
  /** 服务商声明的单次最大输出 token；没有声明就不猜。 */
  maxOutputTokens?: number;
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiUsage {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
}

export interface AiChatResult {
  text: string;
  usage: AiUsage;
  latencyMs: number;
  finishReason: string | null;
}

export interface AiBalance {
  available: boolean;
  currency: 'CNY' | 'USD';
  total: string;
  granted: string;
  toppedUp: string;
}

export interface AiProbeResult {
  status: AiProviderProbeStatus;
  latencyMs: number | null;
  modelCount: number | null;
  message: string;
}

export interface AiChatRequest {
  profile: AiProviderProfile;
  key: string;
  messages: AiMessage[];
  maxOutputTokens?: number | undefined;
  temperature?: number | undefined;
  reasoningEffort: AiReasoningEffort;
  signal?: AbortSignal | undefined;
}

export interface AiProviderAdapter {
  listModels(profile: AiProviderProfile, key: string, signal?: AbortSignal): Promise<AiModelOption[]>;
  chat(request: AiChatRequest): Promise<AiChatResult>;
  probe(profile: AiProviderProfile, key: string, signal?: AbortSignal): Promise<AiProbeResult>;
  getBalance(profile: AiProviderProfile, key: string, signal?: AbortSignal): Promise<AiBalance | null>;
}

export const AI_USAGE_TASK_IDS = [
  'connection.probe',
  'chat',
  'chat.answer',
  'chat.compact',
  'editor.polish',
  'editor.continue',
  'editor.title',
  'editor.organize',
  'editor.generate',
  'person.impression',
  'ledger.parse',
  'excerpt.explain',
  'memory.extract',
  'memory.verify',
  'aggregate.summarize',
  'unknown',
] as const;

export type AiUsageTaskId = (typeof AI_USAGE_TASK_IDS)[number];

export type AiUsageStatus = 'success' | 'failed' | 'cancelled';

export interface AiUsageRecord {
  id: string;
  providerId: string;
  providerKind: AiProviderKind;
  modelId: string;
  taskId: AiUsageTaskId;
  status: AiUsageStatus;
  errorCode: AiErrorCode | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  durationMs: number;
  estimatedCostMicros: number | null;
  currency: 'CNY' | 'USD' | null;
  createdAt: string;
}

export interface AiConversationSource {
  citationId: string;
  title: string;
  route: string;
  dayKey: string | null;
  personNames: string[];
  /** 引用到的原文片段；预览时优先展示它，避免只看到整条记录的开头。 */
  snippet?: string;
  /** me：我的信息（记录/账本/记忆等）；people：人物资料 */
  origin?: 'me' | 'people';
}

/** 用户从记录详情提问时，这条消息引用的记录；展示在消息气泡里。 */
export interface AiChatMessageReference {
  kind: 'post';
  id: string;
  dayKey: string | null;
  /** 记录正文摘要。 */
  title: string;
}

export interface AiChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  text: string;
  /** 回答对应的问句；用户消息里与 text 相同，失败重试时复用它 */
  question: string;
  failed: boolean;
  memoryCount: number;
  /** 这次回答实际带入的输入 token；服务商不返回用量时为 null。 */
  inputTokens?: number | null;
  sources: AiConversationSource[];
  /** 用户消息在当前记录页发出时引用的那条记录。 */
  reference?: AiChatMessageReference | null;
  createdAt: string;
}

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  /** 更早对话压缩出的摘要；没有压缩过时为 null。 */
  summary: string | null;
  /** 摘要覆盖到的最后一条消息 id；用它把已经压缩过的消息排除在历史之外。 */
  summaryCoversId: string | null;
}

export class AiRequestError extends Error {
  readonly code: AiErrorCode;
  readonly status: number | null;

  constructor(code: AiErrorCode, message: string, status: number | null = null) {
    super(message);
    this.name = 'AiRequestError';
    this.code = code;
    this.status = status;
  }
}

export function isAiRequestError(cause: unknown): cause is AiRequestError {
  return cause instanceof AiRequestError;
}
