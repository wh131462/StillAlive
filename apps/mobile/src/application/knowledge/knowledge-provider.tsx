import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { useSerializedSQLiteDatabase } from '../../infrastructure/database/use-serialized-sqlite';
import { useAppState } from '../state/app-state';
import { useAi } from '../ai/ai-provider';
import { SQLiteStillAliveRepository } from '../../infrastructure/database/sqlite-repository';
import { buildKnowledgeData, ensureKnowledgeIndex } from './indexer';
import type { KnowledgeIndexResult } from './indexer';
import { birthdayFromDateString } from '../../features/people/person-profile';
import { buildQueryTerms, packKnowledgeHits, routeForKnowledgeSource, scoreChunks } from '../../features/ai/domain/retrieval';
import { parseQuestionDayRange, routeStructuredQueries, resolveStructuredQueries } from '../../features/ai/domain/intent-resolvers';
import type { CombinedStructuredResult } from '../../features/ai/domain/intent-resolvers';
import { createMemoryRevisionJson, normalizeMemoryEvidence, packRecalledMemories, planMemoryWrite, scoreMemories, selectCoreMemories } from '../../features/ai/domain/memory-rules';
import type { MemoryHit } from '../../features/ai/domain/memory-rules';
import { buildChatAnswerMessages, buildMemoryExtractMessages, buildMemoryVerifyMessages, parseMemoryExtractionResponse, parseMemoryVerificationResponse } from '../ai/ai-tasks';
import type { ChatPromptInput } from '../ai/ai-tasks';
import { createLocalEntityId, estimateTokens, hashText } from '../../features/ai/domain/knowledge-types';
import type {
  KnowledgeDataInput,
  KnowledgeHit,
  KnowledgeQuery,
  KnowledgeStats,
  MemoryItem,
  MemoryKind,
  MemorySourceRef,
  MemorySubject,
} from '../../features/ai/domain/knowledge-types';
import { writePersistentError } from '../../infrastructure/platform/persistent-log';
import { CORE_MEMORY_SHARE, profileContextBudget } from '../../features/ai/domain/context-budget';

export interface KnowledgeSearchResult {
  hits: KnowledgeHit[];
  structured: CombinedStructuredResult;
  usedTokens: number;
  truncated: boolean;
  scopeLabel: string;
}

export interface KnowledgeContextValue {
  knowledgeEnabled: boolean;
  memoryEnabled: boolean;
  autoExtract: boolean;
  indexing: boolean;
  indexError: string | null;
  lastIndexedAt: string | null;
  memories: MemoryItem[];
  setKnowledgeEnabled(value: boolean): Promise<void>;
  setMemoryEnabled(value: boolean): Promise<void>;
  setAutoExtract(value: boolean): Promise<void>;
  ensureIndexed(force?: boolean): Promise<KnowledgeIndexResult>;
  search(input: KnowledgeQuery): Promise<KnowledgeSearchResult>;
  buildChatMessages(input: { question: string; history: ChatPromptInput['history']; scopeLabel?: string; pinnedContext?: string; pinnedPostId?: string; pinnedTruncated?: boolean; now?: Date }): Promise<{ messages: ReturnType<typeof buildChatAnswerMessages>; result: KnowledgeSearchResult; coreMemories: MemoryItem[]; recalledMemories: MemoryHit[] }>;
  recallMemories(question: string, subject?: MemorySubject): Promise<{ core: MemoryItem[]; recalled: MemoryHit[] }>;
  rememberMemory(input: { content: string; kind?: MemoryKind; subject?: MemorySubject }): Promise<void>;
  forgetMemory(memoryId: string): Promise<void>;
  restoreMemory(memoryId: string): Promise<void>;
  suppressMemory(memoryId: string): Promise<void>;
  purgeMemory(memoryId: string): Promise<void>;
  undoAutoMemories(): Promise<number>;
  clearMemories(): Promise<void>;
  markMemoriesUsed(memoryIds: string[]): Promise<void>;
  extractMemories(input: { question: string; answer: string; sourcesSummary: string }): Promise<number>;
  refreshMemories(): Promise<void>;
  stats(): Promise<KnowledgeStats>;
  clearIndex(): Promise<void>;
}

const KnowledgeContext = createContext<KnowledgeContextValue | null>(null);

export function KnowledgeProvider({ children }: PropsWithChildren) {
  const database = useSerializedSQLiteDatabase();
  const repository = useMemo(() => new SQLiteStillAliveRepository(database), [database]);
  const appState = useAppState();
  const ai = useAi();
  const [knowledgeEnabled, setKnowledgeEnabledState] = useState(true);
  const [memoryEnabled, setMemoryEnabledState] = useState(true);
  const [autoExtract, setAutoExtractState] = useState(true);
  const [indexing, setIndexing] = useState(false);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [lastIndexedAt, setLastIndexedAt] = useState<string | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const indexPromise = useRef<Promise<KnowledgeIndexResult> | null>(null);

  const refreshMemories = useCallback(async () => {
    const items = await repository.listMemoryItems();
    setMemories(items);
  }, [repository]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      repository.getAiSetting('knowledge.enabled'),
      repository.getAiSetting('memory.enabled'),
      repository.getAiSetting('memory.autoExtract'),
      repository.getKnowledgeState('last_indexed_at'),
      repository.listMemoryItems(),
    ]).then(([knowledgeValue, memoryValue, autoValue, indexedAt, memoryItems]) => {
      if (!active) return;
      setKnowledgeEnabledState(knowledgeValue !== 'false');
      setMemoryEnabledState(memoryValue !== 'false');
      setAutoExtractState(autoValue !== 'false');
      setLastIndexedAt(indexedAt);
      setMemories(memoryItems);
    }).catch((cause: unknown) => writePersistentError('knowledge.settings.load.failed', cause));
    return () => { active = false; };
  }, [repository]);

  const setSetting = useCallback(async (key: string, value: boolean, apply: (next: boolean) => void) => {
    await repository.setAiSetting(key, value ? 'true' : 'false');
    apply(value);
  }, [repository]);

  const buildData = useCallback(async (): Promise<KnowledgeDataInput> => {
    const rawPostPersons = await repository.listPostPersons();
    // 隐私人物整体不进 AI：人物、关联记录、事件、收藏都在数据边界过滤，索引和结构化查询才不会各走一套口径。
    const privatePersonIds = new Set(appState.people.filter((person) => person.privacyMode === 'private').map((person) => person.id));
    const privatePostIds = new Set(rawPostPersons.filter((relation) => privatePersonIds.has(relation.personId)).map((relation) => relation.postId));
    const posts = appState.posts.filter((post) => !privatePostIds.has(post.id));
    const people = appState.people.filter((person) => !privatePersonIds.has(person.id));
    const postPersons = rawPostPersons.filter((relation) => !privatePostIds.has(relation.postId) && !privatePersonIds.has(relation.personId));
    return buildKnowledgeData({
      posts,
      people,
      personEvents: appState.personEvents.filter((event) => !privatePersonIds.has(event.personId) && !event.participantIds.some((id) => privatePersonIds.has(id))),
      postPersons,
      personTags: appState.personTags.filter((tag) => !privatePersonIds.has(tag.personId)),
      bookExcerpts: appState.bookExcerpts,
      books: appState.books,
      ledgerTransactions: appState.ledgerTransactions,
      checkIns: appState.checkIns,
      musicTracks: appState.musicTracks,
      musicCollectionEntries: appState.musicCollectionEntries.filter((entry) => !(entry.targetType === 'person' && entry.targetId !== null && privatePersonIds.has(entry.targetId))),
      personBooks: appState.personBooks.filter((entry) => !privatePersonIds.has(entry.personId)),
      self: {
        name: appState.preferences.nickname.trim() || appState.preferences.profileName.trim(),
        birthday: appState.preferences.birthDate
          ? birthdayFromDateString(appState.preferences.birthDate, appState.preferences.birthDateCalendar, appState.preferences.birthDateIsLeapMonth)
          : null,
      },
      today: appState.today,
    });
  }, [appState.bookExcerpts, appState.books, appState.checkIns, appState.ledgerTransactions, appState.musicCollectionEntries, appState.musicTracks, appState.people, appState.personBooks, appState.personEvents, appState.personTags, appState.posts, appState.preferences.birthDate, appState.preferences.birthDateCalendar, appState.preferences.birthDateIsLeapMonth, appState.preferences.nickname, appState.preferences.profileName, appState.today, repository]);

  const ensureIndexed = useCallback(async (force = false): Promise<KnowledgeIndexResult> => {
    if (indexPromise.current) return indexPromise.current;
    setIndexing(true);
    setIndexError(null);
    const task = (async () => {
      try {
        const data = await buildData();
        const result = await ensureKnowledgeIndex({ repository, data, force });
        setLastIndexedAt(await repository.getKnowledgeState('last_indexed_at'));
        return result;
      } catch (cause) {
        setIndexError(cause instanceof Error ? cause.message : '整理记录失败');
        throw cause;
      } finally {
        setIndexing(false);
        indexPromise.current = null;
      }
    })();
    indexPromise.current = task;
    return task;
  }, [buildData, repository]);

  const search = useCallback(async (input: KnowledgeQuery): Promise<KnowledgeSearchResult> => {
    const empty: KnowledgeSearchResult = { hits: [], structured: { facts: [], renderedText: '', entityIds: { postIds: [], personIds: [], trackIds: [], bookIds: [] } }, usedTokens: 0, truncated: false, scopeLabel: '' };
    if (!knowledgeEnabled) return empty;
    const data = await buildData();
    const query = input.text.trim();
    const scopeLabel = describeScope(input);
    const now = input.now ? new Date(input.now) : new Date();
    const structured = resolveStructuredQueries(routeStructuredQueries(query, data, now, input.focusPostId ? { focusPostId: input.focusPostId } : {}), data, now);
    if (!query) return { ...empty, structured, scopeLabel };
    await ensureIndexed();
    const dateRange = resolveDateRange(input.dateRange);
    const terms = buildQueryTerms(query);
    // trigram 至少要三个字；两字人名（唐慧、慧慧）用 LIKE 补一条精确词。
    for (const person of appState.people) {
      for (const name of [person.name.trim(), person.nickname.trim()]) {
        if (name.length < 2 || !query.includes(name) || terms.terms.includes(name)) continue;
        terms.terms.push(name);
        terms.likePatterns.push(`%${name}%`);
      }
    }
    const [ftsChunks, likeChunks, dateChunks] = await Promise.all([
      terms.ftsMatch ? repository.searchKnowledgeFts(terms.ftsMatch, 120) : Promise.resolve([]),
      terms.likePatterns.length ? repository.searchKnowledgeLike(terms.likePatterns, 60) : Promise.resolve([]),
      // 「昨天/上周」这类问题几乎没有关键词可匹配，直接按日期补一批记录片段，否则会误报「没有记录」。
      dateRange ? repository.listKnowledgeChunksByDayRange(dateRange.from, dateRange.to, 60) : Promise.resolve([]),
    ]);
    const matches = new Map<string, Array<'fts' | 'like' | 'filter'>>();
    for (const chunk of ftsChunks) matches.set(chunk.id, ['fts']);
    for (const chunk of likeChunks) {
      const current = matches.get(chunk.id) ?? [];
      if (!current.includes('like')) current.push('like');
      matches.set(chunk.id, current);
    }
    for (const chunk of dateChunks) {
      const current = matches.get(chunk.id) ?? [];
      if (!current.includes('filter')) current.push('filter');
      matches.set(chunk.id, current);
    }
    const chunks = [...new Map([...ftsChunks, ...likeChunks, ...dateChunks].map((chunk) => [chunk.id, chunk])).values()];
    const personNames = new Map(appState.people.map((person) => [person.id, person.nickname.trim() || person.name]));
    const preferredSourceIds = new Set([...structured.entityIds.postIds, ...structured.entityIds.personIds, ...structured.entityIds.trackIds, ...structured.entityIds.bookIds, ...(input.focusPostId ? [input.focusPostId] : [])]);
    const scored = scoreChunks({ chunks, terms, matches, personNames: { get: (id) => personNames.get(id) }, scope: input.scope, preferredSourceIds, excludePrivate: true });
    const packed = packKnowledgeHits({
      scored,
      personNames: { get: (id) => personNames.get(id) },
      tokenBudget: input.tokenBudget ?? 5200,
      limit: input.limit ?? 8,
      routeFor: (chunk) => routeForKnowledgeSource(chunk.sourceKind, chunk.sourceId),
    });
    return { hits: packed.hits, structured, usedTokens: packed.usedTokens, truncated: packed.truncated, scopeLabel };
  }, [appState.people, buildData, ensureIndexed, knowledgeEnabled, repository]);

  const recallMemories = useCallback(async (question: string, subject?: MemorySubject) => {
    if (!memoryEnabled) return { core: [], recalled: [] };
    const { memoryTokens } = profileContextBudget(ai.defaultProvider);
    const items = await repository.listMemoryItems();
    // 指向隐私人物的记忆同样不进 AI，否则「人物不进」只挡住了记录，记忆仍会把 ta 带进来。
    const privatePersonIds = new Set(appState.people.filter((person) => person.privacyMode === 'private').map((person) => person.id));
    const active = items.filter((item) => item.status === 'active' && item.validTo === null && !(item.subjectType === 'person' && item.subjectId !== null && privatePersonIds.has(item.subjectId)));
    const core = selectCoreMemories(active, Math.round(memoryTokens * CORE_MEMORY_SHARE));
    const coreIds = new Set(core.map((item) => item.id));
    const coreTokens = core.reduce((sum, item) => sum + estimateTokens(item.content), 0);
    const recalled = packRecalledMemories(
      scoreMemories({ memories: active.filter((item) => !coreIds.has(item.id)), question, subject }),
      Math.max(0, memoryTokens - coreTokens),
    );
    return { core, recalled };
  }, [ai.defaultProvider?.contextTier, ai.defaultProvider?.modelId, ai.defaultProvider?.modelsJson, appState.people, memoryEnabled, repository]);

  const writeMemoryPlan = useCallback(async (draft: { content: string; kind: MemoryKind; subject: MemorySubject; origin: MemoryItem['origin']; confidence?: number; importance?: 1 | 2 | 3; sources: MemorySourceRef[]; extractionBatchId?: string }) => {
    const existing = await repository.listMemoryItems();
    const plan = planMemoryWrite({ content: draft.content, kind: draft.kind, subject: draft.subject, origin: draft.origin, confidence: draft.confidence, importance: draft.importance, sources: draft.sources, extractionBatchId: draft.extractionBatchId ?? null }, existing);
    if (plan.reason === 'empty') return null;
    if (plan.mergedMemoryId) {
      await repository.updateMemoryItem(plan.item);
      await repository.saveMemorySources(plan.item.id, draft.sources);
      await repository.saveMemoryRevision({
        id: createLocalEntityId('memory_revision'), memoryId: plan.item.id, action: plan.revisionAction,
        beforeJson: null, afterJson: createMemoryRevisionJson(plan.item), reason: plan.reason, createdAt: new Date().toISOString(),
      });
      return plan.item;
    }
    await repository.saveMemoryItem(plan.item);
    await repository.saveMemorySources(plan.item.id, draft.sources);
    await repository.saveMemoryRevision({
      id: createLocalEntityId('memory_revision'), memoryId: plan.item.id, action: plan.revisionAction,
      beforeJson: null, afterJson: createMemoryRevisionJson(plan.item), reason: plan.reason, createdAt: new Date().toISOString(),
    });
    for (const invalidatedId of plan.invalidatedMemoryIds) {
      const invalidated = existing.find((item) => item.id === invalidatedId);
      if (!invalidated) continue;
      const updated: MemoryItem = { ...invalidated, validTo: new Date().toISOString(), status: 'archived', updatedAt: new Date().toISOString() };
      await repository.updateMemoryItem(updated);
      await repository.saveMemoryRevision({
        id: createLocalEntityId('memory_revision'), memoryId: invalidated.id, action: 'invalidate',
        beforeJson: createMemoryRevisionJson(invalidated), afterJson: createMemoryRevisionJson(updated),
        reason: `auto_extract:${draft.extractionBatchId ?? ''}`, createdAt: new Date().toISOString(),
      });
    }
    return plan.item;
  }, [repository]);

  const rememberMemory = useCallback(async (input: { content: string; kind?: MemoryKind; subject?: MemorySubject }) => {
    await writeMemoryPlan({
      content: input.content,
      kind: input.kind ?? 'semantic',
      subject: input.subject ?? { type: 'self', id: null },
      origin: 'user',
      confidence: 1,
      importance: 3,
      sources: [],
    });
    await refreshMemories();
  }, [refreshMemories, writeMemoryPlan]);

  const markMemoryStatus = useCallback(async (memoryId: string, status: MemoryItem['status'], validTo: string | null) => {
    const item = await repository.getMemoryItem(memoryId);
    if (!item) return;
    const action = status === 'deleted' ? 'forget' : status === 'suppressed' ? 'suppress' : 'archive';
    await repository.updateMemoryItem({ ...item, status, validTo, updatedAt: new Date().toISOString() });
    await repository.saveMemoryRevision({
      id: createLocalEntityId('memory_revision'), memoryId, action,
      beforeJson: createMemoryRevisionJson(item), afterJson: null, reason: null, createdAt: new Date().toISOString(),
    });
    await refreshMemories();
  }, [refreshMemories, repository]);

  const forgetMemory = useCallback(async (memoryId: string) => markMemoryStatus(memoryId, 'deleted', new Date().toISOString()), [markMemoryStatus]);
  const restoreMemory = useCallback(async (memoryId: string) => markMemoryStatus(memoryId, 'active', null), [markMemoryStatus]);
  const suppressMemory = useCallback(async (memoryId: string) => markMemoryStatus(memoryId, 'suppressed', new Date().toISOString()), [markMemoryStatus]);

  const purgeMemory = useCallback(async (memoryId: string) => {
    await repository.deleteMemoryItem(memoryId);
    await refreshMemories();
  }, [refreshMemories, repository]);

  const undoAutoMemories = useCallback(async (): Promise<number> => {
    const items = await repository.listMemoryItems();
    const autoItems = items.filter((item) => item.origin === 'ai_auto' && item.status === 'active' && item.extractionBatchId);
    const batches = autoItems.map((item) => item.extractionBatchId ?? '').sort();
    const latestBatch = batches[batches.length - 1] ?? '';
    if (!latestBatch) return 0;
    const batchItems = autoItems.filter((item) => item.extractionBatchId === latestBatch);
    for (const item of batchItems) {
      await repository.updateMemoryItem({ ...item, status: 'deleted', updatedAt: new Date().toISOString() });
      await repository.saveMemoryRevision({
        id: createLocalEntityId('memory_revision'), memoryId: item.id, action: 'undo',
        beforeJson: createMemoryRevisionJson(item), afterJson: null, reason: `undo:${latestBatch}`, createdAt: new Date().toISOString(),
      });
    }
    await refreshMemories();
    return batchItems.length;
  }, [refreshMemories, repository]);

  const clearMemories = useCallback(async () => {
    await repository.clearAllMemory();
    setMemories([]);
  }, [repository]);

  const markMemoriesUsed = useCallback(async (memoryIds: string[]) => {
    const now = new Date().toISOString();
    for (const memoryId of memoryIds) {
      const item = await repository.getMemoryItem(memoryId);
      if (!item) continue;
      await repository.updateMemoryItem({ ...item, lastUsedAt: now, useCount: item.useCount + 1, updatedAt: now });
    }
  }, [repository]);

  const extractMemories = useCallback(async (input: { question: string; answer: string; sourcesSummary: string }): Promise<number> => {
    if (!memoryEnabled || !autoExtract || !ai.enabled) return 0;
    let batchId: string | null = null;
    try {
      const knownPeople = appState.people.filter((person) => person.privacyMode !== 'private').map((person) => ({ id: person.id, name: person.nickname.trim() || person.name }));
      const existing = await repository.listMemoryItems();
      const result = await ai.chat(buildMemoryExtractMessages({
        question: input.question,
        answer: input.answer,
        sourcesSummary: input.sourcesSummary,
        knownPeople,
        existingMemories: existing.filter((item) => item.status === 'active').slice(0, 20).map((item) => item.content),
      }), { taskId: 'memory.extract', maxOutputTokens: 400, temperature: 0.2, reasoningEffort: 'off' });
      const parsedDrafts = parseMemoryExtractionResponse(result.text, new Set(knownPeople.map((person) => person.id)));
      if (!parsedDrafts.length) return 0;
      // 只有能在用户问题或检索资料里找到原文依据、且模型有基本把握的记忆才写入。
      const groundedText = normalizeMemoryEvidence(`${input.question}\n${input.sourcesSummary}`);
      const questionIsAssertive = !/[?？]|[吗呢吧]|多少|几个|几号|谁|什么|哪|是否|是不是/u.test(input.question);
      const drafts = parsedDrafts.filter((draft) => {
        if (draft.confidence < 0.55) return false;
        const evidence = normalizeMemoryEvidence(draft.evidence);
        if (evidence.length < 4 || !groundedText.includes(evidence)) return false;
        // 问题本身是提问时，不能只拿问题里的话当依据。
        if (!normalizeMemoryEvidence(input.sourcesSummary).includes(evidence) && !questionIsAssertive) return false;
        return true;
      });
      if (!drafts.length) return 0;
      // 第二道校验：让模型只依据原文判断候选是否被支持，不支持就不存。
      const verified = await ai.chat(buildMemoryVerifyMessages({
        candidates: drafts.map((draft) => ({ content: draft.content, evidence: draft.evidence })),
        sourceText: `${input.question}\n${input.sourcesSummary}`,
      }), { taskId: 'memory.verify', maxOutputTokens: 300, temperature: 0.1, reasoningEffort: 'off' });
      const supported = parseMemoryVerificationResponse(verified.text, drafts.length);
      const verifiedDrafts = drafts.filter((_draft, index) => supported.has(index));
      if (!verifiedDrafts.length) return 0;
      batchId = createLocalEntityId('memory_batch');
      let created = 0;
      for (const draft of verifiedDrafts) {
        const written = await writeMemoryPlan({
          content: draft.content,
          kind: draft.kind,
          subject: { type: draft.subjectType, id: draft.subjectId },
          origin: 'ai_auto',
          confidence: draft.confidence,
          importance: 2,
          sources: [{ sourceKind: 'chat', sourceId: hashText(input.question) }],
          extractionBatchId: batchId,
        });
        if (written) created += 1;
      }
      await refreshMemories();
      return created;
    } catch (cause) {
      writePersistentError('ai.memory.extract.failed', cause);
      return 0;
    }
  }, [ai, appState.people, autoExtract, memoryEnabled, refreshMemories, repository, writeMemoryPlan]);

  const stats = useCallback(async (): Promise<KnowledgeStats> => {
    const [sources, aggregates, lastIndexed] = await Promise.all([
      repository.listKnowledgeSources(),
      repository.listKnowledgeAggregates(),
      repository.getKnowledgeState('last_indexed_at'),
    ]);
    return {
      chunks: sources.reduce((sum, source) => sum + source.chunkCount, 0),
      aggregates: aggregates.length,
      lastIndexedAt: lastIndexed,
      backfillDone: Boolean(lastIndexed),
    };
  }, [repository]);

  const clearIndex = useCallback(async () => {
    await repository.clearKnowledgeIndex();
    setLastIndexedAt(null);
  }, [repository]);

  const buildChatMessages = useCallback(async (input: { question: string; history: ChatPromptInput['history']; scopeLabel?: string; pinnedContext?: string; pinnedPostId?: string; pinnedTruncated?: boolean; now?: Date }): Promise<{ messages: ReturnType<typeof buildChatAnswerMessages>; result: KnowledgeSearchResult; coreMemories: MemoryItem[]; recalledMemories: MemoryHit[] }> => {
    const now = input.now ?? new Date();
    const budget = profileContextBudget(ai.defaultProvider);
    const dayRange = parseQuestionDayRange(input.question, now);
    const result = await search({
      text: input.question,
      tokenBudget: budget.recordTokens,
      limit: budget.recordLimit,
      now: now.toISOString(),
      ...(input.pinnedPostId ? { focusPostId: input.pinnedPostId } : {}),
      ...(dayRange ? { dateRange: { from: dayRange.from, to: dayRange.to } } : {}),
    });
    const { core, recalled } = await recallMemories(input.question);
    const messages = buildChatAnswerMessages({
      question: input.question,
      scopeLabel: input.scopeLabel ?? result.scopeLabel,
      ...(dayRange ? { timeHint: dayRange.label } : {}),
      structuredText: result.structured.renderedText,
      ...(input.pinnedContext ? { pinnedContext: input.pinnedContext } : {}),
      ...(input.pinnedTruncated ? { pinnedTruncated: true } : {}),
      hits: result.hits,
      hitsTruncated: result.truncated,
      coreMemories: core,
      recalledMemories: recalled,
      history: input.history,
      now,
    });
    return { messages, result, coreMemories: core, recalledMemories: recalled };
  }, [ai.defaultProvider?.contextTier, ai.defaultProvider?.modelId, ai.defaultProvider?.modelsJson, recallMemories, search]);

  const value = useMemo<KnowledgeContextValue>(() => ({
    knowledgeEnabled,
    memoryEnabled,
    autoExtract,
    indexing,
    indexError,
    lastIndexedAt,
    memories,
    setKnowledgeEnabled: (next: boolean) => setSetting('knowledge.enabled', next, setKnowledgeEnabledState),
    setMemoryEnabled: (next: boolean) => setSetting('memory.enabled', next, setMemoryEnabledState),
    setAutoExtract: (next: boolean) => setSetting('memory.autoExtract', next, setAutoExtractState),
    ensureIndexed,
    search,
    buildChatMessages,
    recallMemories,
    rememberMemory,
    forgetMemory,
    restoreMemory,
    suppressMemory,
    purgeMemory,
    undoAutoMemories,
    clearMemories,
    markMemoriesUsed,
    extractMemories,
    refreshMemories,
    stats,
    clearIndex,
  }), [autoExtract, buildChatMessages, clearIndex, clearMemories, ensureIndexed, extractMemories, forgetMemory, indexError, indexing, knowledgeEnabled, lastIndexedAt, markMemoriesUsed, memories, memoryEnabled, recallMemories, refreshMemories, rememberMemory, restoreMemory, search, setSetting, stats, suppressMemory, purgeMemory, undoAutoMemories]);

  return <KnowledgeContext.Provider value={value}>{children}</KnowledgeContext.Provider>;
}

export function useKnowledge(): KnowledgeContextValue {
  const value = useContext(KnowledgeContext);
  if (!value) throw new Error('useKnowledge must be used inside KnowledgeProvider');
  return value;
}

const MAX_DATE_RANGE_DAYS = 31;

/** 只对短范围按日期补片段；「今年」这种大范围会挤掉真正匹配的检索结果。 */
function resolveDateRange(range: KnowledgeQuery['dateRange']): NonNullable<KnowledgeQuery['dateRange']> | null {
  if (!range || range.from > range.to) return null;
  const from = new Date(`${range.from}T00:00:00`).getTime();
  const to = new Date(`${range.to}T00:00:00`).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  const days = Math.round((to - from) / 86_400_000) + 1;
  return days >= 1 && days <= MAX_DATE_RANGE_DAYS ? range : null;
}

function describeScope(query: KnowledgeQuery): string {
  // 只说明检索范围，不暗示资料完整：实际进 prompt 的永远是一小撮片段。
  if (!query.scope) return '相关片段';
  const parts: string[] = [];
  if (query.scope.personId) parts.push('指定人物');
  if (query.scope.from || query.scope.to) parts.push(`${query.scope.from ?? '—'} 至 ${query.scope.to ?? '—'}`);
  if (query.scope.tag) parts.push(`标签 ${query.scope.tag}`);
  if (query.scope.bookId) parts.push('指定书籍');
  return parts.join('、') || '相关片段';
}

