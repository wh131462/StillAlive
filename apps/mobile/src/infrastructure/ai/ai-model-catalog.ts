import type { AiModelOption } from './ai-types';

/** 声明的能力只接受正整数，其余一律当作没有声明。 */
function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** 解析 profile 里缓存的模型清单；坏数据当作空清单，不影响请求。 */
function parseAiModelOptions(modelsJson: string | null | undefined): AiModelOption[] {
  if (!modelsJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(modelsJson) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id) return [];
    const contextWindow = positiveInteger(record.contextWindow);
    const maxOutputTokens = positiveInteger(record.maxOutputTokens);
    return [{
      id: record.id,
      label: typeof record.label === 'string' && record.label ? record.label : record.id,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    }];
  });
}

/** 缓存一次模型清单；没有可用条目时写 null，避免留下过期能力。 */
export function serializeAiModelOptions(models: readonly AiModelOption[]): string | null {
  const usable = models.filter((model) => model.id.trim().length > 0).map((model) => ({
    id: model.id,
    label: model.label || model.id,
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
  }));
  return usable.length ? JSON.stringify(usable) : null;
}

/** 从缓存的模型清单里取当前模型声明的能力；没列过就返回 null。 */
export function findAiModelOption(modelsJson: string | null | undefined, modelId: string): AiModelOption | null {
  const id = modelId.trim();
  if (!id) return null;
  return parseAiModelOptions(modelsJson).find((model) => model.id === id) ?? null;
}
